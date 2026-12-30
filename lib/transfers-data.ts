import "server-only";
import { listLabPurchases } from "./lab-purchases-data";
import type { Distribution } from "./lab-purchases";
import { hubGift } from "./production";
import type { IncomingLine } from "./product-surge";
import { loadSupply } from "./request-supply-data";
import { listRequests } from "./store-requests-data";
import { db } from "./supabase";
import { isWarehouse } from "./warehouses";
import { isMoneyCurrency } from "./money";
import {
  isGoods, isItemKind, isLate, isTransferStatus, lateTransfers, nextTransferCode, pendingToSend, sentBySource, type LateTransfer, type PendingRow, type Transfer, type TransferArrival,
  type TransferCost, type TransferFull, type TransferItem, type TransferPoint,
} from "./transfers";

// Compras › Traslados: lectura de la base y archivos (bucket privado transfer-files).

// tablas que todavía no existen (migración sin aplicar): la sección se ve vacía en vez de fallar
const missingTable = (e: { code?: string }) => e.code === "42P01" || e.code === "PGRST205";

export const TRANSFER_BUCKET = "transfer-files";

/** Bodegas (activas e inactivas), en su orden. */
export async function listPoints(): Promise<TransferPoint[]> {
  const { data, error } = await db().from("transfer_points").select("*").order("position").order("name");
  if (error) {
    if (missingTable(error)) return [];
    throw error;
  }
  return ((data ?? []) as TransferPoint[]).map((p) => ({
    ...p,
    goods: isGoods(p.goods) ? p.goods : "both",
    accounts: Array.isArray(p.accounts) ? p.accounts : [],
    drop_warehouse: isWarehouse(p.drop_warehouse) ? p.drop_warehouse : null,
    position: Number(p.position ?? 0),
  }));
}

export const toItem = (i: TransferItem): TransferItem => ({
  ...i,
  kind: isItemKind(i.kind) ? i.kind : "import",
  qty: Number(i.qty),
  courtesy_qty: Number(i.courtesy_qty ?? 0),
  received_qty: i.received_qty === null || i.received_qty === undefined ? null : Number(i.received_qty),
  damaged_qty: Number(i.damaged_qty ?? 0),
  variant: i.variant ?? null,
  variant_id: i.variant_id ?? null,
  position: Number(i.position ?? 0),
});

/** Traslados con sus productos y llegadas, del más reciente al más viejo. */
export async function listTransfers(): Promise<TransferFull[]> {
  const [t, items, arrivals] = await Promise.all([
    db().from("transfers").select("*").order("created_at", { ascending: false }).limit(2000),
    db().from("transfer_items").select("*").order("position").limit(50000),
    db().from("transfer_arrivals").select("*").limit(20000),
  ]);
  if (t.error) {
    if (missingTable(t.error)) return [];
    throw t.error;
  }
  if (items.error) throw items.error;
  if (arrivals.error) throw arrivals.error;
  const itemsBy = new Map<string, TransferItem[]>();
  for (const i of (items.data ?? []) as TransferItem[]) itemsBy.set(i.transfer_id, [...(itemsBy.get(i.transfer_id) ?? []), toItem(i)]);
  const arrivalsBy = new Map<string, TransferArrival[]>();
  for (const a of (arrivals.data ?? []) as TransferArrival[]) arrivalsBy.set(a.transfer_id, [...(arrivalsBy.get(a.transfer_id) ?? []), a]);
  return ((t.data ?? []) as Transfer[]).map((r) => ({
    ...r,
    status: isTransferStatus(r.status) ? r.status : "preparing",
    items: itemsBy.get(r.id) ?? [],
    arrivals: arrivalsBy.get(r.id) ?? [],
  }));
}

/**
 * Crea un traslado con el código que le toca del año (TR-2026-001…); si dos se crean a la vez, se reintenta.
 * Devuelve el id y el código, o el error de la base.
 */
export async function insertTransferRow(row: Record<string, unknown>, by: string): Promise<{ id: string; code: string } | { error: { code?: string; message: string } }> {
  const year = new Date().getFullYear();
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data: codes, error: readErr } = await db().from("transfers").select("code");
    if (readErr) return { error: readErr };
    const code = nextTransferCode(year, ((codes ?? []) as { code: string }[]).map((c) => c.code));
    const now = new Date().toISOString();
    const { data, error } = await db().from("transfers").insert({ ...row, code, created_by: by, created_at: now, updated_at: now }).select("id").single();
    if (!error && data) return { id: (data as { id: string }).id, code };
    if (error && !/duplicate|unique/i.test(error.message)) return { error };
  }
  return { error: { message: "No se pudo crear el traslado. Inténtalo de nuevo." } };
}

/**
 * Los traslados en camino que ya debían haber llegado (lib/transfers.ts lateTransfers), solo con lo que hace
 * falta para avisar: para Inicio y el correo de la mañana, sin cargar todos los traslados.
 */
export async function listLateTransfers(today: string): Promise<LateTransfer[]> {
  const t = await db().from("transfers").select("*").eq("status", "transit").limit(500);
  if (t.error) {
    if (missingTable(t.error)) return [];
    throw t.error;
  }
  // solo los demorados: sus productos y llegadas, nada más
  const list = ((t.data ?? []) as Transfer[]).filter((r) => isLate(r, today));
  if (!list.length) return [];
  const ids = list.map((r) => r.id);
  const [items, arrivals, points] = await Promise.all([
    db().from("transfer_items").select("*").in("transfer_id", ids).order("position"),
    db().from("transfer_arrivals").select("*").in("transfer_id", ids),
    listPoints(),
  ]);
  if (items.error) throw items.error;
  if (arrivals.error) throw arrivals.error;
  const full: TransferFull[] = list.map((r) => ({
    ...r,
    items: ((items.data ?? []) as TransferItem[]).filter((i) => i.transfer_id === r.id).map(toItem),
    arrivals: ((arrivals.data ?? []) as TransferArrival[]).filter((a) => a.transfer_id === r.id),
  }));
  return lateTransfers(full, points, today);
}

/**
 * Líneas de traslados que todavía no llegan a su bodega: el traslado se está preparando o va en ruta y esa
 * bodega no registró su llegada. Para contar lo que viene en camino (lib/product-surge.ts).
 */
export async function pendingTransferLines(): Promise<IncomingLine[]> {
  const t = await db().from("transfers").select("id, code, dest_country, shipped_at, created_at").in("status", ["preparing", "transit"]);
  if (t.error) {
    if (missingTable(t.error)) return [];
    throw t.error;
  }
  const transfers = (t.data ?? []) as { id: string; code: string; dest_country: string; shipped_at?: string | null; created_at?: string | null }[];
  if (!transfers.length) return [];
  const ids = transfers.map((x) => x.id);
  const [items, arrivals, points] = await Promise.all([
    db().from("transfer_items").select("transfer_id, dest_id, account_id, product_external_id, name, qty").in("transfer_id", ids).limit(50000),
    db().from("transfer_arrivals").select("transfer_id, dest_id").in("transfer_id", ids).limit(20000),
    listPoints(),
  ]);
  if (items.error) throw items.error;
  if (arrivals.error) throw arrivals.error;
  const byId = new Map(transfers.map((x) => [x.id, x]));
  const arrived = new Set(((arrivals.data ?? []) as { transfer_id: string; dest_id: string }[]).map((a) => `${a.transfer_id}:${a.dest_id}`));
  const pointAccounts = new Map(points.map((p) => [p.id, p.accounts]));
  type Row = { transfer_id: string; dest_id: string; account_id: string | null; product_external_id: string | null; name: string; qty: number };
  return ((items.data ?? []) as Row[])
    .filter((i) => byId.has(i.transfer_id) && !arrived.has(`${i.transfer_id}:${i.dest_id}`))
    .map((i) => ({
      code: byId.get(i.transfer_id)!.code,
      dest_country: byId.get(i.transfer_id)!.dest_country,
      dest_accounts: pointAccounts.get(i.dest_id) ?? [],
      account_id: i.account_id,
      product_external_id: i.product_external_id,
      name: i.name,
      qty: Number(i.qty),
      since: byId.get(i.transfer_id)!.shipped_at ?? byId.get(i.transfer_id)!.created_at ?? null,
    }));
}

/**
 * Lo que costó un traslado (o, sin id, todos), en el orden en que se cargó, con el comprobante de cada línea.
 * Son montos: se piden para Dinero, para Compras y para quien despacha ese traslado.
 */
export async function listTransferCosts(transferId?: string): Promise<TransferCost[]> {
  const read = (fields: string) => {
    // los filtros van antes de ordenar y limitar
    let q = db().from("transfer_costs").select(fields);
    if (transferId) q = q.eq("transfer_id", transferId);
    return q.order("created_at").limit(20000);
  };
  const base = "id, transfer_id, label, amount, currency, created_at";
  let { data, error } = await read(`${base}, document_id`);
  // sin la migración del candado (columna document_id) los costos se leen igual, sin comprobante
  if (error?.code === "42703") ({ data, error } = await read(base));
  if (error) {
    if (missingTable(error)) return [];
    throw error;
  }
  return ((data ?? []) as unknown as TransferCost[]).map((c) => ({ ...c, amount: Number(c.amount), currency: isMoneyCurrency(c.currency) ? c.currency : "USD", document_id: c.document_id ?? null }));
}

/** Los documentos de varios traslados, solo con su clase (para el candado de envío de cada uno). */
export async function documentsOf(transferIds: readonly string[]): Promise<Map<string, { id: string; kind: string }[]>> {
  const out = new Map<string, { id: string; kind: string }[]>();
  if (!transferIds.length) return out;
  const { data, error } = await db().from("transfer_documents").select("id, transfer_id, kind").in("transfer_id", [...transferIds]).limit(20000);
  if (error) {
    if (missingTable(error)) return out;
    throw error;
  }
  for (const d of (data ?? []) as { id: string; transfer_id: string; kind: string }[]) out.set(d.transfer_id, [...(out.get(d.transfer_id) ?? []), { id: d.id, kind: d.kind }]);
  return out;
}

/** `dest_id`: la bodega a la que pertenece una foto de evidencia de la llegada (null: es del traslado entero). */
export type TransferDocument = { id: string; kind: string; filename: string | null; content_type: string; size_bytes: number | null; uploaded_by: string | null; created_at: string; dest_id?: string | null };
export type TransferEvent = { id: string; note: string; by_user: string | null; at: string };

/** Un traslado con todo: productos, llegadas, documentos, historial y los nombres de quién hizo cada cosa. */
export async function getTransfer(id: string): Promise<(TransferFull & { documents: TransferDocument[]; events: TransferEvent[]; people: Record<string, string> }) | null> {
  const [t, items, arrivals, docs, events, users] = await Promise.all([
    db().from("transfers").select("*").eq("id", id).maybeSingle(),
    db().from("transfer_items").select("*").eq("transfer_id", id).order("position"),
    db().from("transfer_arrivals").select("*").eq("transfer_id", id),
    db().from("transfer_documents").select("id, kind, filename, content_type, size_bytes, uploaded_by, created_at, dest_id").eq("transfer_id", id).order("created_at"),
    db().from("transfer_events").select("id, note, by_user, at").eq("transfer_id", id).order("at", { ascending: false }).limit(200),
    db().from("app_users").select("id, name"),
  ]);
  if (t.error) {
    if (missingTable(t.error)) return null;
    throw t.error;
  }
  if (!t.data) return null;
  const r = t.data as Transfer;
  return {
    ...r,
    status: isTransferStatus(r.status) ? r.status : "preparing",
    items: ((items.data ?? []) as TransferItem[]).map(toItem),
    arrivals: (arrivals.data ?? []) as TransferArrival[],
    documents: (docs.data ?? []) as TransferDocument[],
    events: (events.data ?? []) as TransferEvent[],
    people: Object.fromEntries(((users.data ?? []) as { id: string; name: string }[]).map((u) => [u.id, u.name])),
  };
}

/** Tipos de documento de cada traslado (para marcar en la lista cuáles tienen manifiesto). */
export async function documentKinds(): Promise<Map<string, string[]>> {
  const { data, error } = await db().from("transfer_documents").select("transfer_id, kind").limit(20000);
  if (error) {
    if (missingTable(error)) return new Map();
    throw error;
  }
  const out = new Map<string, string[]>();
  for (const d of (data ?? []) as { transfer_id: string; kind: string }[]) out.set(d.transfer_id, [...(out.get(d.transfer_id) ?? []), d.kind]);
  return out;
}

/** Repartos dados por enviar sin traslado. */
export async function listSettled(): Promise<Set<string>> {
  const { data, error } = await db().from("transfer_settled").select("source").limit(20000);
  if (error) {
    if (missingTable(error)) return new Set();
    throw error;
  }
  return new Set(((data ?? []) as { source: string }[]).map((s) => s.source));
}

/**
 * La cortesía que llegó (o viene) a la bodega de Guatemala de cada orden, ya repartida por cuenta: al destino con
 * más unidades solicitadas, o por igual si empatan. Lo que ya viajó directo a otro país se le descuenta a ese país.
 * `coming`: las órdenes con cortesía que la bodega todavía no cuenta.
 */
export async function courtesyByOrder(labs: readonly { id: string; distribution: Distribution }[]): Promise<{ gift: Map<string, Distribution>; coming: Set<string> }> {
  const gift = new Map<string, Distribution>(), coming = new Set<string>();
  const out = { gift, coming };
  const { data, error } = await db().from("lab_deliveries").select("purchase_id, courtesy_qty, courtesy_received, received_at, received_qty, transfer_id").limit(20000);
  if (error) {
    if (missingTable(error) || error.code === "42703") return out;
    throw error;
  }
  const total = new Map<string, number>(), away = new Map<string, number>();
  type Row = { purchase_id: string; courtesy_qty: number | null; courtesy_received: number | null; received_at: string | null; received_qty: number | null; transfer_id: string | null };
  for (const d of (data ?? []) as Row[]) {
    if (d.transfer_id) {
      away.set(d.purchase_id, (away.get(d.purchase_id) ?? 0) + Number(d.courtesy_qty ?? 0));
      continue;
    }
    // lo que contó la bodega si ya la recibió; si no, lo que dijo el laboratorio
    const counted = !!d.received_at && d.received_qty !== null && d.received_qty !== undefined;
    const units = Number((counted ? d.courtesy_received : d.courtesy_qty) ?? 0);
    if (units > 0 && !counted) coming.add(d.purchase_id);
    if (units > 0) total.set(d.purchase_id, (total.get(d.purchase_id) ?? 0) + units);
  }
  for (const l of labs) {
    const units = total.get(l.id);
    if (units) gift.set(l.id, hubGift(l.distribution, units, away.get(l.id) ?? 0));
  }
  return out;
}

/** Las órdenes abiertas de las que la bodega de Guatemala todavía no cuenta todo: lo suyo no puede salir de ahí. */
async function comingOrders(labs: readonly { id: string; status: string; qty_requested: number }[]): Promise<Set<string>> {
  const open = labs.filter((l) => l.status !== "cancelled" && l.status !== "arrived");
  if (!open.length) return new Set();
  const { data, error } = await db().from("lab_deliveries").select("purchase_id, qty, received_at, transfer_id").in("purchase_id", open.map((l) => l.id)).limit(20000);
  if (error) {
    if (missingTable(error)) return new Set();
    throw error;
  }
  const rows = (data ?? []) as { purchase_id: string; qty: number; received_at: string | null; transfer_id: string | null }[];
  return new Set(open.filter((l) => {
    const mine = rows.filter((d) => d.purchase_id === l.id);
    return mine.reduce((s, d) => s + Number(d.qty), 0) < l.qty_requested || mine.some((d) => !d.transfer_id && !d.received_at);
  }).map((l) => l.id));
}

/** Lo que falta mandar a cada país (repartos de Solicitudes y Laboratorios menos lo enviado). */
export async function listPending(transfers: readonly TransferFull[], points: readonly TransferPoint[]): Promise<PendingRow[]> {
  const [requests, labs, settled] = await Promise.all([
    listRequests().catch((e) => (console.error("traslados: solicitudes", e), [])),
    listLabPurchases().catch((e) => (console.error("traslados: laboratorios", e), [])),
    listSettled(),
  ]);
  const courtesy = await courtesyByOrder(labs).catch((e) => (console.error("traslados: cortesía", e), { gift: new Map<string, Distribution>(), coming: new Set<string>() }));
  const coming = await comingOrders(labs).catch((e) => (console.error("traslados: lo que viene del laboratorio", e), new Set<string>()));
  const sent = sentBySource(transfers);
  // si no se puede leer cómo se atienden, no se arma la lista: podría dejar salir algo que todavía no está completo
  const supply = await loadSupply(requests, points, sent);
  return pendingToSend({ requests, labs, points, sent, settled, courtesy: courtesy.gift, courtesyComing: courtesy.coming, coming, supply });
}

// ─── Archivos ───

/** Enlace firmado para subir un documento directo a Storage desde el navegador. */
export async function signedTransferUpload(transferId: string, ext: string): Promise<{ path: string; url: string }> {
  const path = `${transferId}/${crypto.randomUUID()}.${ext}`;
  const { data, error } = await db().storage.from(TRANSFER_BUCKET).createSignedUploadUrl(path);
  if (error || !data) throw error ?? new Error("Storage no devolvió el enlace de subida");
  return { path, url: data.signedUrl };
}

/** Tipo y tamaño reales del archivo ya subido (de Storage, no del navegador). */
export async function storedTransferFile(path: string): Promise<{ contentType: string; size: number } | null> {
  const { data, error } = await db().storage.from(TRANSFER_BUCKET).info(path);
  if (error || !data) return null;
  return { contentType: String(data.contentType ?? "").toLowerCase(), size: Number(data.size ?? 0) };
}

export async function removeTransferFiles(paths: string[]): Promise<void> {
  if (!paths.length) return;
  const { error } = await db().storage.from(TRANSFER_BUCKET).remove(paths);
  if (error) throw error;
}

export async function signedTransferRead(path: string, seconds: number, download?: string): Promise<string> {
  const { data, error } = await db().storage.from(TRANSFER_BUCKET).createSignedUrl(path, seconds, download ? { download } : undefined);
  if (error || !data) throw error ?? new Error("Storage no devolvió el enlace");
  return data.signedUrl;
}
