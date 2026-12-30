import "server-only";
import { createHash } from "node:crypto";
import { listAccounts } from "./accounts";
import { checkAddress } from "./address-check";
import { customerHistory, type PastOrder } from "./address-history";
import { ADDRESS_DAYS, buildAddressNotices, type AddressGroup, type AddressOrder } from "./address-notices";
import { storeDirectory } from "./contacts";
import { storeGroups, type MarkResult } from "./problem-notices-data";
import { groupById } from "./status";
import { db } from "./supabase";

// Datos de Órdenes › Direcciones incompletas: los pedidos por despachar de las cuentas de Drop con la dirección
// corta (lógica en address-notices.ts). Tablas: supabase/migrations/*_address_notices.sql.

const PAGE = 1000;
const CODES = groupById("dispatch")!.codes;
const missingTable = (e: { code?: string }) => e.code === "42P01" || e.code === "PGRST205";

type OpenOrder = AddressOrder & { customer_name: string | null; customer_phone: string | null };

async function openOrders(now: number): Promise<OpenOrder[]> {
  const [all, directory] = await Promise.all([
    listAccounts(),
    storeDirectory().catch((e) => (console.error("direcciones: store_directory", e), [])),
  ]);
  const accounts = all.filter((a) => a.platform === "soydrop" && !a.catalog_only && a.enabled !== false);
  if (!accounts.length) return [];
  const country = new Map(accounts.map((a) => [a.id, a.country]));
  const names = new Map(directory.map((s) => [`${s.account_id}|${s.store_id}`, s.name]));
  type Row = Omit<OpenOrder, "store_id" | "store_name" | "country"> & { store_id: string | null; dropshipper: string | null };
  const out: OpenOrder[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db()
      .from("orders")
      .select("id, account_id, store_id, dropshipper, external_id, tracking_number, ordered_at, city, address, reference_point, customer_name, customer_phone")
      .in("account_id", accounts.map((a) => a.id))
      .in("status_code", CODES)
      .gte("ordered_at", new Date(now - ADDRESS_DAYS * 86_400_000).toISOString())
      .order("ordered_at", { ascending: false })
      .order("id")
      .range(from, from + PAGE - 1);
    if (error) throw error;
    const rows = (data ?? []) as unknown as Row[];
    for (const { dropshipper, ...r } of rows) {
      if (!dropshipper) continue;
      const storeId = r.store_id ?? `name:${dropshipper}`;
      out.push({ ...r, external_id: String(r.external_id), store_id: storeId, store_name: names.get(`${r.account_id}|${storeId}`) ?? dropshipper, country: country.get(r.account_id)! });
    }
    if (rows.length < PAGE) return out;
  }
}

const PHONES = 100;
const PAST_CODES = [...groupById("delivered")!.codes, ...groupById("failed")!.codes];

/** Pedidos cerrados (entregados o no) de esos teléfonos, en cualquier tienda. */
async function pastOrders(phones: string[]): Promise<PastOrder[]> {
  const chunks = Array.from({ length: Math.ceil(phones.length / PHONES) }, (_, i) => phones.slice(i * PHONES, (i + 1) * PHONES));
  const country = new Map((await listAccounts()).map((a) => [a.id, a.country]));
  const read = async (chunk: string[]) => {
    const out: PastOrder[] = [];
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await db()
        .from("orders")
        .select("id, account_id, customer_phone, customer_name, city, address, reference_point, status_code, ordered_at")
        .in("customer_phone", chunk)
        .in("status_code", PAST_CODES)
        .order("ordered_at", { ascending: false })
        .order("id")
        .range(from, from + PAGE - 1);
      if (error) throw error;
      const rows = (data ?? []) as unknown as (Omit<PastOrder, "country" | "delivered"> & { account_id: string; status_code: string })[];
      for (const { account_id, status_code, ...r } of rows) out.push({ ...r, country: country.get(account_id) ?? "", delivered: groupById("delivered")!.codes.includes(status_code) });
      if (rows.length < PAGE) return out;
    }
  };
  return (await Promise.all(chunks.map(read))).flat();
}

/** Pedidos ya avisados (id → cuándo); null si falta la migración. */
async function notifiedOrders(now: number): Promise<Map<string, string> | null> {
  const out = new Map<string, string>();
  const since = new Date(now - (ADDRESS_DAYS + 1) * 86_400_000).toISOString();
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db().from("address_notices").select("order_id, sent_at").gte("sent_at", since).order("sent_at", { ascending: false }).order("order_id").range(from, from + PAGE - 1);
    if (error) {
      if (missingTable(error)) return null;
      throw error;
    }
    for (const n of (data ?? []) as { order_id: string; sent_at: string }[]) out.set(n.order_id, n.sent_at);
    if (!data || data.length < PAGE) return out;
  }
}

/** `batch_id` es null si no hay nada que avisar o falta la migración. */
export type AddressCard = AddressGroup & { batch_id: string | null };

const batchId = (g: AddressGroup) => createHash("sha256").update(`dir|${g.key}|${g.pending.map((o) => o.id).sort().join(",")}`).digest("hex").slice(0, 20);

/**
 * Direcciones por corregir ahora. Cada aviso queda guardado con su id para marcarlo enviado después con
 * exactamente esos pedidos. `ready` es false si falta la migración: la lista se ve, pero no se puede marcar.
 */
export async function addressesToday(now = Date.now()): Promise<{ groups: AddressCard[]; ready: boolean }> {
  const [orders, contacts, notified] = await Promise.all([openOrders(now), storeGroups(), notifiedOrders(now)]);
  const open = orders.filter((o) => checkAddress(o).level !== "ok");
  const phones = [...new Set(open.map((o) => o.customer_phone).filter((p): p is string => Boolean(p)))];
  // sin el historial la lista sirve igual
  const past = await pastOrders(phones).catch((e) => (console.error("direcciones: historial", e), []));
  const history = customerHistory(open, past);
  const groups = buildAddressNotices({ orders: open.map(({ customer_name: _n, customer_phone: _p, ...o }) => o), history, contacts, notified: notified ?? new Map(), now })
    .map((g): AddressCard => ({ ...g, batch_id: notified && g.message ? batchId(g) : null }));
  const rows = groups.filter((g) => g.batch_id).map((g) => ({
    id: g.batch_id, group_key: g.key, contact_id: g.contact_id, title: g.title, order_ids: g.pending.map((o) => o.id), message: g.message,
  }));
  if (rows.length) {
    const { error } = await db().from("address_notice_batches").upsert(rows, { onConflict: "id", ignoreDuplicates: true });
    if (error) throw error;
  }
  return { groups, ready: notified !== null };
}

/** Marca enviado un aviso: sus pedidos no se vuelven a avisar. */
export async function markAddressNoticeSent(batch: string, via: "mcp" | "panel", by: string): Promise<MarkResult> {
  if (!/^[0-9a-f]{20}$/.test(batch)) return { ok: false, msg: "Ese aviso_id no es válido: cópialo tal cual de la lista de direcciones." };
  const { data, error } = await db().from("address_notice_batches").select("id, title, order_ids, sent_at").eq("id", batch).maybeSingle();
  if (error) {
    if (missingTable(error)) return { ok: false, msg: "Falta aplicar la migración de avisos de direcciones." };
    throw error;
  }
  const b = data as { id: string; title: string; order_ids: string[]; sent_at: string | null } | null;
  if (!b) return { ok: false, msg: "No encuentro ese aviso. Vuelve a pedir la lista de direcciones." };
  if (b.sent_at) return { ok: true, title: b.title, orders: b.order_ids.length, already: true };
  const at = new Date().toISOString();
  // primero los pedidos: si algo falla a la mitad, el aviso sigue sin marcar y se puede repetir
  const up = await db().from("address_notices").upsert(b.order_ids.map((id) => ({ order_id: id, sent_at: at, batch_id: b.id })), { onConflict: "order_id", ignoreDuplicates: true });
  if (up.error) throw up.error;
  const upd = await db().from("address_notice_batches").update({ sent_at: at, sent_via: via, sent_by: by.slice(0, 80) }).eq("id", b.id).is("sent_at", null).select("id");
  if (upd.error) throw upd.error;
  return { ok: true, title: b.title, orders: b.order_ids.length, already: !(upd.data ?? []).length };
}
