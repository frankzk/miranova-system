import "server-only";
import { countryByCode } from "./countries";
import {
  awaitsEntry, checkEntries, dropAccountFor, destProducts, entryLines, entryNote, entryUnits, hubEntryUnits, lateEntries, lateEntryEmail, needsEntry,
  DROP_ENTRY_RECENT_DAYS,
  type CatalogProduct, type DropAccount, type EntryCheck, type EntryReception, type LateEntry,
} from "./drop-entry";
import { appUrl, sendEmail } from "./email";
import { goodUnits as importGood } from "./imports";
import { stockEntries } from "./inventory-data";
import type { Restock } from "./inventory";
import { parseDistribution, type Distribution } from "./lab-purchases";
import { hubGift } from "./production";
import { db } from "./supabase";
import { isReceivingPoint, type Transfer, type TransferArrival, type TransferItem, type TransferPoint } from "./transfers";
import { listPoints, toItem } from "./transfers-data";

// Entrada del inventario en Drop: lectura de la base. Junta lo que las bodegas ya contaron (llegadas de
// traslados, entregas del laboratorio recibidas en Guatemala e importaciones recibidas), lo compara con las
// entradas de mercadería que Drop registró y, en la sincronización, marca solas las que ya entraron.

const DAY = 86_400_000;
/** Hasta cuándo se miran las recepciones para emparejarlas con sus entradas (las más viejas ya no cambian). */
const LOOKBACK_DAYS = 60;

// tablas o columnas que todavía no existen (migración sin aplicar): se ve vacío en vez de fallar
const missing = (e: { code?: string } | null | undefined) => !!e && ["42P01", "PGRST205", "42703", "PGRST204"].includes(e.code ?? "");

/** Las cuentas de Drop que reciben inventario: activas y que no son solo de catálogo. */
export async function dropAccounts(): Promise<DropAccount[]> {
  const { data, error } = await db().from("accounts").select("id, name, country, platform, enabled, catalog_only");
  if (error) throw error;
  type Row = DropAccount & { platform: string; enabled: boolean | null; catalog_only: boolean | null };
  return ((data ?? []) as Row[])
    .filter((a) => a.platform === "soydrop" && a.enabled !== false && !a.catalog_only)
    .sort((a, b) => a.name.localeCompare(b.name, "es"))
    .map((a) => ({ id: a.id, name: a.name, country: a.country }));
}

async function loadCatalog(accountId: string): Promise<CatalogProduct[]> {
  const out: CatalogProduct[] = [];
  // de a 1000 (el máximo por consulta)
  for (let from = 0; from < 10_000; from += 1000) {
    const { data, error } = await db().from("products").select("external_id, name, sku, code").eq("account_id", accountId).order("external_id").range(from, from + 999);
    if (error) throw error;
    out.push(...((data ?? []) as CatalogProduct[]));
    if ((data ?? []).length < 1000) break;
  }
  return out;
}

type Ctx = { points: Map<string, TransferPoint>; accounts: DropAccount[]; catalog: (accountId: string) => Promise<CatalogProduct[]> };

async function context(): Promise<Ctx> {
  const [points, accounts] = await Promise.all([listPoints(), dropAccounts()]);
  const cache = new Map<string, Promise<CatalogProduct[]>>();
  return {
    points: new Map(points.map((p) => [p.id, p])),
    accounts,
    catalog: (id) => {
      if (!cache.has(id)) cache.set(id, loadCatalog(id));
      return cache.get(id)!;
    },
  };
}

/** De dónde sale una recepción, para marcarla en su tabla. */
export type EntryRef = { kind: "transfer"; transfer_id: string; dest_id: string } | { kind: "lab"; delivery_id: string; purchase_id: string; number: number };
type Found = { reception: EntryReception; ref: EntryRef };

type Scope = {
  /** Recepciones registradas desde esta fecha (ISO). */
  since: string;
  /** Solo las que nadie marcó todavía. */
  pending?: boolean;
  /** Sin buscar cada producto en el catálogo de destino: alcanza para saber cuántas unidades son. */
  light?: boolean;
  transferId?: string;
  purchaseId?: string;
};

type ArrivalRow = TransferArrival & { drop_seen_at?: string | null; drop_units?: number | null };

/** Lo que recibió cada bodega en los traslados. */
async function transferReceptions(ctx: Ctx, s: Scope): Promise<Found[]> {
  if (s.purchaseId) return [];
  let q = db().from("transfer_arrivals").select("*").gte("created_at", s.since);
  if (s.pending) q = q.is("stocked_at", null);
  if (s.transferId) q = q.eq("transfer_id", s.transferId);
  const a = await q.limit(5000);
  if (a.error) {
    if (missing(a.error)) return [];
    throw a.error;
  }
  const arrivals = ((a.data ?? []) as ArrivalRow[]).filter((x) => !s.pending || !x.drop_seen_at);
  if (!arrivals.length) return [];
  const ids = [...new Set(arrivals.map((x) => x.transfer_id))];
  const [t, i] = await Promise.all([
    db().from("transfers").select("id, code, status, shipped_at, dest_country").in("id", ids),
    db().from("transfer_items").select("*").in("transfer_id", ids).order("position").limit(50000),
  ]);
  if (t.error) throw t.error;
  if (i.error) throw i.error;
  const transfers = new Map(((t.data ?? []) as Pick<Transfer, "id" | "code" | "status" | "shipped_at" | "dest_country">[]).map((x) => [x.id, x]));
  const items = ((i.data ?? []) as TransferItem[]).map(toItem);
  const out: Found[] = [];
  for (const arr of arrivals) {
    const tr = transfers.get(arr.transfer_id);
    const point = ctx.points.get(arr.dest_id);
    if (!tr || tr.status === "cancelled" || !point) continue;
    const mine = items.filter((x) => x.transfer_id === arr.transfer_id && x.dest_id === arr.dest_id);
    const account = dropAccountFor(point, ctx.accounts);
    // el catálogo de destino: para reconocer lo que salió del de otro país y los productos duplicados
    const lines = account ? entryLines(mine, account, s.light ? [] : await ctx.catalog(account.id)) : [];
    const received = arr.created_at ?? `${arr.arrived_at}T12:00:00Z`;
    out.push({
      ref: { kind: "transfer", transfer_id: arr.transfer_id, dest_id: arr.dest_id },
      reception: {
        key: `tr:${arr.transfer_id}:${arr.dest_id}`, kind: "transfer", code: tr.code, href: `/imports/transfers/${tr.id}`, place: point.name, country: point.country,
        account_id: account?.id ?? null, account: account?.name ?? null,
        // una entrada cuenta desde que salió el traslado (sin fecha de salida: una semana antes de llegar)
        since: tr.shipped_at ? `${tr.shipped_at}T00:00:00Z` : new Date(Date.parse(`${arr.arrived_at}T00:00:00Z`) - 7 * DAY).toISOString(),
        received_at: received, stocked_at: arr.stocked_at ?? null, seen_at: arr.drop_seen_at ?? null, seen_units: arr.drop_units ?? null, lines,
      },
    });
  }
  return out;
}

type DeliveryRow = {
  id: string; purchase_id: string; number: number; dest_point_id: string; dispatched_at: string; transfer_id: string | null;
  received_at: string | null; received_qty: number | null; damaged_qty: number | null; courtesy_qty?: number | null; courtesy_received: number | null; received_logged_at: string | null;
  stocked_at: string | null; drop_seen_at?: string | null; drop_units?: number | null;
  /** Lo que siguió a otro país sin contarse aquí: no entra a Drop de Guatemala. */
  through_qty?: number | null;
  /** De la cortesía, la que siguió a otro país sin contarse aquí. */
  through_courtesy?: number | null;
};

/**
 * Lo que la bodega de Guatemala recibió del laboratorio. De cada entrega entra a Drop de Guatemala solo lo
 * repartido a Guatemala (lo demás sigue viaje), en el orden en que se fue recibiendo.
 */
async function labReceptions(ctx: Ctx, s: Scope): Promise<Found[]> {
  if (s.transferId) return [];
  let q = db().from("lab_deliveries").select("purchase_id").gte("received_logged_at", s.since);
  if (s.pending) q = q.is("stocked_at", null);
  if (s.purchaseId) q = q.eq("purchase_id", s.purchaseId);
  const c = await q.limit(5000);
  if (c.error) {
    if (missing(c.error)) return [];
    throw c.error;
  }
  const ids = [...new Set(((c.data ?? []) as { purchase_id: string }[]).map((x) => x.purchase_id))];
  if (!ids.length) return [];
  const [d, p] = await Promise.all([
    // todas las entregas de esas órdenes: las anteriores ya ocuparon parte de lo repartido a Guatemala
    db().from("lab_deliveries").select("*").in("purchase_id", ids).order("number").limit(20000),
    db().from("lab_purchases").select("id, code, product, distribution, status").in("id", ids),
  ]);
  if (d.error) throw d.error;
  if (p.error) throw p.error;
  const deliveries = (d.data ?? []) as DeliveryRow[];
  const out: Found[] = [];
  for (const order of (p.data ?? []) as { id: string; code: string | null; product: string; distribution: Distribution | null; status: string }[]) {
    if (order.status === "cancelled") continue;
    const earlier = new Map<string, number[]>();
    const mine = deliveries.filter((x) => x.purchase_id === order.id);
    // la cortesía que llega a esta bodega se reparte sola (al destino con más unidades): la parte de Guatemala también entra aquí
    const hub = mine.filter((x) => !x.transfer_id).reduce((t, x) => t + Number((x.received_at && x.received_qty !== null && x.received_qty !== undefined ? x.courtesy_received : x.courtesy_qty) ?? 0), 0);
    const gift = hubGift(parseDistribution(order.distribution), hub, mine.reduce((t, x) => t + (x.transfer_id ? Number(x.courtesy_qty ?? 0) : 0), 0));
    for (const del of mine.sort((x, y) => Number(x.number) - Number(y.number))) {
      // las que van directo a otro país se reciben como traslado
      if (del.transfer_id || !del.received_at || del.received_qty === null || del.received_qty === undefined) continue;
      const point = ctx.points.get(del.dest_point_id);
      if (!point) continue;
      const account = dropAccountFor(point, ctx.accounts);
      const good = Math.max(0, Number(del.received_qty) - Number(del.through_qty ?? 0) - Number(del.damaged_qty ?? 0)) + Math.max(0, Number(del.courtesy_received ?? 0) - Number(del.through_courtesy ?? 0));
      const account_key = `miranova_${point.country.toLowerCase()}` as keyof Distribution;
      const allocated = Number((order.distribution ?? {})[account_key] ?? 0) + Number(gift[account_key] ?? 0);
      const before = earlier.get(point.id) ?? [];
      const units = account ? hubEntryUnits(allocated, before, good) : 0;
      earlier.set(point.id, [...before, units]);
      const logged = del.received_logged_at ?? `${del.received_at}T12:00:00Z`;
      if (Date.parse(logged) < Date.parse(s.since) || (s.pending && (del.stocked_at || del.drop_seen_at))) continue;
      const products = account && units > 0 && !s.light
        ? destProducts({ name: order.product, sku: null, account_id: null, product_external_id: null }, account, await ctx.catalog(account.id))
        : [];
      out.push({
        ref: { kind: "lab", delivery_id: del.id, purchase_id: order.id, number: Number(del.number) },
        reception: {
          key: `lab:${del.id}`, kind: "lab", code: `${order.code ?? "Orden"} · entrega ${Number(del.number)}`, href: `/imports/labs/${order.id}`, place: point.name, country: point.country,
          account_id: account?.id ?? null, account: account?.name ?? null,
          since: `${del.dispatched_at}T00:00:00Z`, received_at: logged,
          stocked_at: del.stocked_at ?? null, seen_at: del.drop_seen_at ?? null, seen_units: del.drop_units ?? null,
          lines: units > 0 ? [{ name: order.product, products, units, variants: [] }] : [],
        },
      });
    }
  }
  return out;
}

/**
 * Importaciones que la bodega ya contó ("Recibido") y todavía no pasan a "Ingresado en Drop". Su entrada la
 * detecta Importaciones (lib/imports-data.ts advanceImports); aquí solo se listan para avisar.
 */
async function importEntries(ctx: Ctx, since: string): Promise<LateEntry[]> {
  const { data, error } = await db().from("imports").select("id, code, dest_country, status, updated_at").eq("status", "received").limit(500);
  if (error) {
    if (missing(error)) return [];
    throw error;
  }
  const imports = (data ?? []) as { id: string; code: string; dest_country: string; updated_at: string }[];
  if (!imports.length) return [];
  const ids = imports.map((i) => i.id);
  const [ev, it] = await Promise.all([
    db().from("import_events").select("import_id, at").in("import_id", ids).eq("status", "received").limit(5000),
    db().from("import_items").select("import_id, qty, received_qty, damaged_qty").in("import_id", ids).limit(20000),
  ]);
  const receivedAt = new Map<string, string>();
  for (const e of (ev.data ?? []) as { import_id: string; at: string }[]) if (!receivedAt.has(e.import_id) || e.at > receivedAt.get(e.import_id)!) receivedAt.set(e.import_id, e.at);
  const units = new Map<string, number>();
  for (const i of (it.data ?? []) as { import_id: string; qty: number; received_qty: number | null; damaged_qty: number | null }[]) {
    units.set(i.import_id, (units.get(i.import_id) ?? 0) + importGood({ qty: Number(i.qty), received_qty: i.received_qty === null || i.received_qty === undefined ? null : Number(i.received_qty), damaged_qty: Number(i.damaged_qty ?? 0) }));
  }
  const points = [...ctx.points.values()].filter((p) => p.active && isReceivingPoint(p)).sort((a, b) => a.position - b.position);
  return imports
    .map((i): LateEntry => ({
      key: `imp:${i.id}`, kind: "import", code: i.code, href: `/imports/${i.id}`,
      // la bodega del país que recibe lo importado (la primera que abastece a Drop)
      place: points.find((p) => p.country === i.dest_country && !!dropAccountFor(p, ctx.accounts))?.name ?? `La bodega de ${countryByCode(i.dest_country)?.name ?? i.dest_country}`,
      country: i.dest_country, account: ctx.accounts.find((a) => a.country === i.dest_country)?.name ?? null,
      units: units.get(i.id) ?? 0, received_at: receivedAt.get(i.id) ?? i.updated_at,
    }))
    .filter((l) => Date.parse(l.received_at) >= Date.parse(since));
}

const toLate = (r: EntryReception): LateEntry => ({
  key: r.key, kind: r.kind, code: r.code, href: r.href, place: r.place, country: r.country, account: r.account, units: entryUnits(r), received_at: r.received_at,
});

/**
 * Las recepciones que llevan más de 2 horas sin entrar a Drop, de la que más lleva esperando a la que menos:
 * para Inicio y los correos. Primero mira, barato, si hay alguna sin marcar; solo entonces las empareja con las
 * entradas de Drop, para decir cuántas unidades faltan y no avisar de una que Drop ya registró completa.
 */
export async function listLateEntries(now = Date.now()): Promise<LateEntry[]> {
  const since = new Date(now - DROP_ENTRY_RECENT_DAYS * DAY).toISOString();
  const ctx = await context();
  const scope: Scope = { since, pending: true, light: true };
  const [tr, lab, imp] = await Promise.all([transferReceptions(ctx, scope), labReceptions(ctx, scope), importEntries(ctx, since)]);
  const late = lateEntries([...[...tr, ...lab].map((f) => f.reception).filter(awaitsEntry).map(toLate), ...imp], now);
  if (!late.some((l) => l.kind !== "import")) return late;
  const rows = new Map((await checked({})).rows.map((r) => [r.reception.key, r]));
  return late.flatMap((l) => {
    const row = rows.get(l.key);
    if (!row) return [l];
    // Drop ya registró todos sus productos: se marca sola en la próxima sincronización
    if (row.check.done) return [];
    return [{ ...l, units: row.check.pending_units }];
  });
}

/** Las entradas de mercadería de Drop de los productos de unas recepciones, desde la primera que salió. */
async function entriesFor(list: readonly EntryReception[]): Promise<Map<string, Restock[]>> {
  const products = list.flatMap((r) => r.lines.flatMap((l) => (r.account_id ? l.products.map((external_id) => ({ account_id: r.account_id!, external_id })) : [])));
  if (!products.length) return new Map();
  const oldest = list.map((r) => Date.parse(r.since)).filter(Number.isFinite).reduce((a, b) => Math.min(a, b), Date.now());
  return stockEntries(products, new Date(oldest).toISOString());
}

/** Una recepción con su comparación contra Drop. */
export type EntryRow = { reception: EntryReception; check: EntryCheck; ref: EntryRef };

async function checked(scope: Omit<Scope, "since" | "pending" | "light">): Promise<{ rows: EntryRow[]; found: Found[]; ctx: Ctx }> {
  const ctx = await context();
  // se emparejan todas las de los últimos 60 días (marcadas o no): cada entrada cierra una sola recepción
  const since = new Date(Date.now() - LOOKBACK_DAYS * DAY).toISOString();
  const [tr, lab] = await Promise.all([transferReceptions(ctx, { since }), labReceptions(ctx, { since })]);
  const found = [...tr, ...lab];
  const all = found.map((f) => f.reception);
  const checks = checkEntries(all, await entriesFor(all));
  const mine = (f: Found) => (!scope.transferId || (f.ref.kind === "transfer" && f.ref.transfer_id === scope.transferId)) && (!scope.purchaseId || (f.ref.kind === "lab" && f.ref.purchase_id === scope.purchaseId));
  return { rows: found.filter(mine).map((f) => ({ reception: f.reception, check: checks.get(f.reception.key)!, ref: f.ref })), found, ctx };
}

/**
 * La lista "Por ingresar en Drop": lo que las bodegas contaron en los últimos 60 días con lo que Drop registró
 * de cada producto, y las importaciones recibidas que todavía no pasan a "Ingresado en Drop".
 */
export async function entryBoard(): Promise<{ rows: EntryRow[]; imports: LateEntry[] }> {
  const { rows, ctx } = await checked({});
  const imports = await importEntries(ctx, new Date(Date.now() - LOOKBACK_DAYS * DAY).toISOString());
  return { rows, imports: imports.sort((a, b) => a.received_at.localeCompare(b.received_at)) };
}

/** Cuántas recepciones esperan su entrada a Drop: las mismas que muestra la lista, sin compararlas con Drop. */
export async function pendingEntryCount(): Promise<number> {
  const since = new Date(Date.now() - LOOKBACK_DAYS * DAY).toISOString();
  const ctx = await context();
  const scope: Scope = { since, pending: true, light: true };
  const [tr, lab, imp] = await Promise.all([transferReceptions(ctx, scope), labReceptions(ctx, scope), importEntries(ctx, since)]);
  return [...tr, ...lab].filter((f) => awaitsEntry(f.reception)).length + imp.length;
}

/** Lo que recibió cada bodega de un traslado frente a Drop (clave: la bodega). */
export async function transferEntries(transferId: string): Promise<Map<string, EntryRow>> {
  const { rows } = await checked({ transferId });
  const out = new Map<string, EntryRow>();
  for (const row of rows) if (row.ref.kind === "transfer") out.set(row.ref.dest_id, row);
  return out;
}

/** Las entregas de una orden recibidas en Guatemala frente a Drop (clave: la entrega). */
export async function orderEntries(purchaseId: string): Promise<Map<string, EntryRow>> {
  const { rows } = await checked({ purchaseId });
  const out = new Map<string, EntryRow>();
  for (const row of rows) if (row.ref.kind === "lab") out.set(row.ref.delivery_id, row);
  return out;
}

/** Anota que Drop registró la entrada de una recepción; si nadie la había marcado, queda como ingresada. */
async function markSeen(f: Pick<EntryRow, "reception" | "ref">, check: EntryCheck): Promise<boolean> {
  const now = new Date().toISOString();
  const seen = { drop_seen_at: check.at, drop_units: check.seen };
  // marcada a mano antes de que el panel viera la entrada: solo se anota lo que registró Drop
  const patch = f.reception.stocked_at ? seen : { ...seen, stocked_at: now, stocked_by: null };
  if (f.ref.kind === "transfer") {
    const { data, error } = await db().from("transfer_arrivals").update(patch).eq("transfer_id", f.ref.transfer_id).eq("dest_id", f.ref.dest_id).is("drop_seen_at", null).select("transfer_id");
    if (error || !data?.length) return false;
    await db().from("transfer_events").insert({ transfer_id: f.ref.transfer_id, note: entryNote(f.reception.place, check), by_user: null, at: now });
    return true;
  }
  const { data, error } = await db().from("lab_deliveries").update(patch).eq("id", f.ref.delivery_id).is("drop_seen_at", null).select("id");
  if (error || !data?.length) return false;
  await db().from("lab_events").insert({ purchase_id: f.ref.purchase_id, note: `Entrega ${f.ref.number}: ${entryNote(f.reception.place, check)}`, by_user: null, at: now });
  return true;
}

/**
 * Sincronización: las recepciones cuyos productos ya aparecen todos como entrada de mercadería en Drop quedan
 * marcadas como ingresadas (y la bodega ya no corrige su conteo). Devuelve cuántas marcó.
 */
export async function advanceDropEntries(): Promise<number> {
  // sin ninguna recepción reciente por comprobar, no hay nada que emparejar (lo normal entre un traslado y otro)
  const since = new Date(Date.now() - LOOKBACK_DAYS * DAY).toISOString();
  const [a, d] = await Promise.all([
    db().from("transfer_arrivals").select("transfer_id").gte("created_at", since).is("drop_seen_at", null).limit(1),
    db().from("lab_deliveries").select("id").gte("received_logged_at", since).is("drop_seen_at", null).limit(1),
  ]);
  // sin la migración (columna drop_seen_at): nada que marcar
  if (missing(a.error) || missing(d.error)) return 0;
  if (!a.error && !d.error && !a.data?.length && !d.data?.length) return 0;
  const { rows } = await checked({});
  let marked = 0;
  for (const row of rows) {
    if (row.reception.seen_at || !needsEntry(row.reception) || !row.check.done) continue;
    if (await markSeen(row, row.check).catch((e) => (console.error(`entrada a Drop: marcar ${row.reception.code}`, e), false))) marked++;
  }
  return marked;
}

/**
 * Productos de una cuenta cuya entrada se está esperando (de recepciones sin marcar): la sincronización revisa
 * primero sus movimientos, para ver la entrada a los pocos minutos de hecha.
 */
export async function entryProductsToWatch(accountId: string): Promise<string[]> {
  const ctx = await context();
  if (!ctx.accounts.some((a) => a.id === accountId)) return [];
  const scope: Scope = { since: new Date(Date.now() - DROP_ENTRY_RECENT_DAYS * DAY).toISOString(), pending: true };
  const [tr, lab] = await Promise.all([transferReceptions(ctx, scope), labReceptions(ctx, scope)]);
  const out = new Set<string>();
  for (const { reception: r } of [...tr, ...lab]) {
    if (r.account_id !== accountId || !awaitsEntry(r)) continue;
    for (const l of r.lines) for (const id of l.products) out.add(id);
  }
  return [...out];
}

/**
 * El correo de las 2 horas: una vez por recepción, a quienes reciben el resumen de la mañana. Sin correo
 * configurado o sin destinatarios no manda nada (y lo vuelve a intentar en la próxima sincronización).
 */
export async function notifyLateEntries(recipients: () => Promise<string[]>, now = Date.now(), send: typeof sendEmail = sendEmail): Promise<number> {
  const late = await listLateEntries(now);
  if (!late.length) return 0;
  const sent = await db().from("drop_entry_notices").select("key").in("key", late.map((l) => l.key));
  if (sent.error) {
    if (missing(sent.error)) return 0;
    throw sent.error;
  }
  const done = new Set(((sent.data ?? []) as { key: string }[]).map((x) => x.key));
  const fresh = late.filter((l) => !done.has(l.key));
  if (!fresh.length) return 0;
  const to = await recipients();
  if (!to.length) return 0;
  const res = await send({ to, ...lateEntryEmail(fresh, appUrl(), now) });
  if (!res.ok) {
    console.error("entrada a Drop: correo de las 2 horas", res.error);
    return 0;
  }
  const { error } = await db().from("drop_entry_notices").insert(fresh.map((l) => ({ key: l.key, sent_at: new Date(now).toISOString() })));
  if (error) console.error("entrada a Drop: anotar el aviso enviado", error);
  return fresh.length;
}
