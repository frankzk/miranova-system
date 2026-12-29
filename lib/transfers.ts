// Compras › Traslados: envíos entre bodegas de varios productos juntos (p. ej. de Bodega Drop Guatemala a Honduras),
// con su manifiesto, fechas y lo que llegó a cada bodega de destino. También "Por enviar": lo repartido en
// Solicitudes y Laboratorios a otros países menos lo que ya salió en traslados. Sin base de datos ni Next: sirve en
// servidor, cliente y pruebas.

import { LAB_DESTINATIONS, labStatus, type Distribution, type LabPurchase } from "./lab-purchases.ts";
import { isMoneyCurrency, toUsd, type CurrencyRates, type MoneyCurrency } from "./money.ts";
import { addDays, parseMoney } from "./profit.ts";
import { claimsByOrder, directByOrder, isDecided, publicWaitingText, sendable, supplyKey, unclaimedDistribution, waitingText, type SupplyState } from "./request-supply.ts";
import { norm, requestLines, requestStatus, TO_SEND_STATUSES, type StoreRequest } from "./store-requests.ts";
import { isWarehouse, type Warehouse } from "./warehouses.ts";

export const TRANSFER_STATUSES = [
  { id: "preparing", label: "Preparando", tone: "neutral" },
  { id: "transit", label: "En camino", tone: "info" },
  { id: "arrived", label: "Llegó", tone: "success" },
  { id: "cancelled", label: "Cancelado", tone: "danger" },
] as const;
export type TransferStatus = (typeof TRANSFER_STATUSES)[number]["id"];
export const isTransferStatus = (v: unknown): v is TransferStatus => TRANSFER_STATUSES.some((s) => s.id === v);
export const transferStatus = (id: string) => TRANSFER_STATUSES.find((s) => s.id === id) ?? TRANSFER_STATUSES[0];

/** Qué es cada producto: importado (llega a Bodega Drop Guatemala) o maquilado (lo fabrica Moi o un laboratorio). */
export const ITEM_KINDS = [
  { id: "import", label: "Importado" },
  { id: "maquila", label: "Maquilado" },
] as const;
export type ItemKind = (typeof ITEM_KINDS)[number]["id"];
export const isItemKind = (v: unknown): v is ItemKind => ITEM_KINDS.some((k) => k.id === v);

/** Qué recibe una bodega como destino. */
export const GOODS = [
  { id: "both", label: "Importados y maquilados" },
  { id: "import", label: "Solo importados" },
  { id: "maquila", label: "Solo maquilados" },
] as const;
export type Goods = (typeof GOODS)[number]["id"];
export const isGoods = (v: unknown): v is Goods => GOODS.some((g) => g.id === v);

/**
 * Quién suele llevar los traslados (se puede escribir otro): Transportadora Castañeda, de Guatemala a El
 * Salvador; Raulito, de Guatemala a Honduras; y Drop, en los que mueve su propia red.
 */
export const TRANSFER_CARRIERS = ["Transportadora Castañeda", "Raulito", "Drop"] as const;
/** A El Salvador lleva solo Castañeda y a Honduras solo Raulito; a los demás países, cualquiera. */
export const carriersFor = (country?: string | null): readonly string[] => (country === "SV" ? [TRANSFER_CARRIERS[0]] : country === "HN" ? [TRANSFER_CARRIERS[1]] : TRANSFER_CARRIERS);

/**
 * País donde llega lo importado y se fabrica lo maquilado: lo repartido a este país ya está ahí y no necesita
 * traslado (lo de Moi a Bodega Drop Guatemala es informal y no se registra).
 */
export const HUB_COUNTRY = "GT";

/** A estos países sale todo (también lo maquilado) desde Bodega Drop Guatemala, donde se junta. */
const CONSOLIDATED_COUNTRIES = ["SV"];

export type TransferPoint = {
  id: string;
  code: string;
  name: string;
  country: string;
  city: string | null;
  goods: Goods;
  is_origin: boolean;
  is_destination: boolean;
  /** Cuentas de los repartos de Laboratorios que abastece (miranova_hn…). */
  accounts: string[];
  /** Qué pedidos de Drop despacha: los de la bodega de Drop ("boxful") o los de dirección propia (lib/warehouses.ts); null = no se sabe. */
  drop_warehouse?: Warehouse | null;
  active: boolean;
  position: number;
};

export type Transfer = {
  id: string;
  code: string;
  origin_id: string;
  dest_country: string;
  carrier: string | null;
  /** N.º de manifiesto o guía. */
  reference: string | null;
  status: TransferStatus;
  shipped_at: string | null;
  eta: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type TransferItem = {
  id: string;
  transfer_id: string;
  dest_id: string;
  kind: ItemKind;
  name: string;
  sku: string | null;
  account_id: string | null;
  product_external_id: string | null;
  image_url: string | null;
  qty: number;
  /** De esas, las que son de cortesía (las de regalo del laboratorio). */
  courtesy_qty?: number;
  /** Variante del producto ("Negro / XL") o null; variant_id es su id en Drop si salió del catálogo. */
  variant?: string | null;
  variant_id?: string | null;
  /** De qué reparto sale (ver pendingToSend), o null si se agregó a mano. */
  source: string | null;
  received_qty: number | null;
  damaged_qty: number;
  received_note: string | null;
  position: number;
};

export type TransferArrival = {
  transfer_id: string; dest_id: string; arrived_at: string; note: string | null; received_by: string | null;
  /** Cuándo Miranova ingresó ese inventario en Drop (y quién): desde entonces la bodega ya no corrige su conteo. */
  stocked_at?: string | null;
  stocked_by?: string | null;
  /** Cuándo se registró la llegada por primera vez. */
  created_at?: string;
};

export type TransferFull = Transfer & { items: TransferItem[]; arrivals: TransferArrival[] };

/** Cómo le dicen a una bodega: "Bodega Drop Guatemala" es "Drop Guate". */
export const shortPlace = (name: string) => name.replace(/^Bodega\s+/i, "").replace(/^Drop Guatemala$/i, "Drop Guate");

/** TR-2026-001, TR-2026-002… (el siguiente del año). */
export function nextTransferCode(year: number, existing: string[]): string {
  const prefix = `TR-${year}-`;
  const max = existing.filter((c) => c.startsWith(prefix)).map((c) => Number(c.slice(prefix.length)) || 0).reduce((a, b) => Math.max(a, b), 0);
  return `${prefix}${String(max + 1).padStart(3, "0")}`;
}

/** "YYYY-MM-DD" que existe en el calendario. */
export function isDay(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).toISOString().slice(0, 10) === s;
}

/** Nombre de una línea con su variante: "Brasier Corrector · Negro / XL". */
export const lineLabel = (i: { name: string; variant?: string | null }) => (i.variant ? `${i.name} · ${i.variant}` : i.name);

/** Cuenta los días entre dos fechas "YYYY-MM-DD" (b − a). */
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/** "2026-11-12" → "12 nov 2026" (para pantalla e historial). */
export function dayLabel(d: string | null): string {
  if (!d || !isDay(d)) return d ?? "—";
  return new Date(`${d}T12:00:00Z`).toLocaleDateString("es-HN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).replace(/\./g, "");
}

// ─── Puntos y rutas ───

/** ¿Es la bodega de un laboratorio? De origen y solo de maquilados (Altamira): de ahí sale lo que se produce. */
export const isLabPoint = (p: Pick<TransferPoint, "is_origin" | "goods">) => p.is_origin && p.goods === "maquila";

/** ¿Es una bodega donde alguien registra llegadas? De destino y que no sea la de un laboratorio. */
export const isReceivingPoint = (p: Pick<TransferPoint, "is_destination" | "is_origin" | "goods">) => p.is_destination && !isLabPoint(p);

/** ¿La bodega recibe esta clase de producto? */
export const accepts = (p: Pick<TransferPoint, "goods">, kind: ItemKind) => p.goods === "both" || p.goods === kind;

/** Bodegas de destino del país para esta clase de producto, en su orden. */
export function destinationsFor(points: readonly TransferPoint[], country: string, kind?: ItemKind): TransferPoint[] {
  return points
    .filter((p) => p.active && p.is_destination && p.country === country && (!kind || accepts(p, kind)))
    .sort((a, b) => a.position - b.position || a.name.localeCompare(b.name, "es"));
}

/** Bodega de destino que se propone: la primera del país que recibe esa clase de producto. */
export const defaultDest = (points: readonly TransferPoint[], country: string, kind: ItemKind): TransferPoint | null =>
  destinationsFor(points, country, kind)[0] ?? null;

/**
 * Origen que se propone: lo importado sale de Bodega Drop Guatemala; lo maquilado, de la bodega de Moi, salvo a los
 * países donde todo se junta primero en Bodega Drop Guatemala (El Salvador).
 */
export function defaultOrigin(points: readonly TransferPoint[], kind: ItemKind, country: string): TransferPoint | null {
  const origins = points.filter((p) => p.active && p.is_origin && p.country === HUB_COUNTRY).sort((a, b) => a.position - b.position);
  const hub = origins.find((p) => p.goods !== "maquila") ?? origins[0] ?? null;
  if (kind === "import" || CONSOLIDATED_COUNTRIES.includes(country)) return hub;
  return origins.find((p) => p.goods === "maquila") ?? hub;
}

// ─── Lo que llegó ───

/** Merma: lo que no llegó (enviadas − recibidas). null mientras no se cuenta. */
export const shortage = (i: Pick<TransferItem, "qty" | "received_qty">) => (i.received_qty === null ? null : Math.max(0, i.qty - i.received_qty));

/** Unidades buenas: recibidas menos dañadas. */
export const goodUnits = (i: Pick<TransferItem, "received_qty" | "damaged_qty">) => (i.received_qty === null ? null : Math.max(0, i.received_qty - i.damaged_qty));

export type TransferTotals = { lines: number; sent: number; received: number; damaged: number; shortage: number; counted: number };

/** Totales del traslado (o de una bodega): enviadas, recibidas, dañadas y merma de lo ya contado. */
export function totals(items: readonly Pick<TransferItem, "qty" | "received_qty" | "damaged_qty">[]): TransferTotals {
  const t = { lines: items.length, sent: 0, received: 0, damaged: 0, shortage: 0, counted: 0 };
  for (const i of items) {
    t.sent += i.qty;
    if (i.received_qty === null) continue;
    t.counted++;
    t.received += i.received_qty;
    t.damaged += i.damaged_qty;
    t.shortage += shortage(i) ?? 0;
  }
  return t;
}

/** Las unidades de cortesía que van en unas líneas (ya están contadas en su total). */
export const courtesyOf = (items: readonly Pick<TransferItem, "courtesy_qty">[]) => items.reduce((s, i) => s + (i.courtesy_qty ?? 0), 0);

/** Lo que se dice de la cortesía de una línea: "Cortesía" si toda lo es, "incluye 50 de cortesía" si es una parte. */
export const courtesyNote = (qty: number, courtesy: number): string | null =>
  !(courtesy > 0) ? null : courtesy >= qty ? "Cortesía" : `incluye ${courtesy.toLocaleString("en-US")} de cortesía`;

/** El nombre de un producto sin la aclaración de cortesía que llevan las líneas de una entrega directa. */
export const plainName = (name: string) => name.replace(/\s*\(cortes[ií]a\)\s*$/i, "");

type Joinable = { name: string; variant?: string | null; dest_id?: string; qty: number; courtesy_qty?: number };
/**
 * Cada producto junto con sus líneas de cortesía: quien despacha y quien recibe ven un solo producto con su total, sin
 * decir cuántas son de regalo. Una línea de cortesía que viaja sola queda como un producto más.
 */
export function joinCourtesy<T extends Joinable>(items: readonly T[]): { main: T; gifts: T[] }[] {
  const gift = (i: T) => i.qty > 0 && ((i.courtesy_qty ?? 0) >= i.qty || plainName(i.name) !== i.name);
  const key = (i: T) => `${plainName(i.name).trim().toLowerCase()}|${i.variant ?? ""}|${i.dest_id ?? ""}`;
  const out = items.filter((i) => !gift(i)).map((main) => ({ main, gifts: [] as T[] }));
  for (const g of items.filter(gift)) {
    const own = out.find((x) => key(x.main) === key(g));
    if (own) own.gifts.push(g);
    else out.push({ main: g, gifts: [] });
  }
  return out;
}

/**
 * El total que contó una bodega de un producto, repartido entre su línea y las de cortesía: la cortesía se da por
 * completa y lo que falte (o lo dañado) queda en lo solicitado, que es lo que se repone.
 */
export function splitReceived(received: number, damaged: number, gifts: readonly number[]): { main: number; gifts: number[] } {
  const gift = gifts.reduce((s, q) => s + q, 0);
  const main = Math.min(received, Math.max(received - gift, damaged));
  let left = received - main;
  return { main, gifts: gifts.map((q) => { const got = Math.min(q, left); left -= got; return got; }) };
}

// ─── Costo del traslado ───

/** Una línea de lo que costó el traslado (flete, trámite de frontera…), en su moneda. */
export type TransferCost = {
  id: string; transfer_id: string; label: string; amount: number; currency: MoneyCurrency; created_at: string;
  /** Su comprobante (un documento "cost" del mismo traslado), o null si se cargó sin él. */
  document_id?: string | null;
};

/**
 * Unidades entre las que se reparte el costo: las buenas de lo ya contado en destino y, de lo que
 * falta contar, las enviadas. Lo que no llegó o llegó dañado lo pagan las que sí se pueden vender.
 */
export const costUnits = (items: readonly Pick<TransferItem, "qty" | "received_qty" | "damaged_qty">[]) =>
  items.reduce((t, i) => t + (goodUnits(i) ?? i.qty), 0);

export type TransferCostSummary = {
  /** Total en dólares de las líneas que se pudieron convertir. */
  total_usd: number;
  /** Líneas en una moneda sin tipo de cambio (no cuentan en el total). */
  unconverted: number;
  units: number;
  /** Costo por unidad en dólares; null sin costos o sin unidades. */
  per_unit: number | null;
};

/** Total del traslado en dólares y cuánto le toca a cada unidad (igual para todas: se reparte por unidades). */
export function transferCostSummary(
  costs: readonly Pick<TransferCost, "amount" | "currency">[], items: readonly Pick<TransferItem, "qty" | "received_qty" | "damaged_qty">[], rates: CurrencyRates,
): TransferCostSummary {
  let total_usd = 0;
  let unconverted = 0;
  for (const c of costs) {
    const usd = toUsd(c.amount, c.currency, rates);
    if (usd === null) unconverted++;
    else total_usd += usd;
  }
  const units = costUnits(items);
  return { total_usd, unconverted, units, per_unit: costs.length > unconverted && units > 0 ? total_usd / units : null };
}

/** Valida una línea de costo: nombre, monto mayor que cero y moneda. */
export function cleanTransferCost(input: { label?: string; amount?: string; currency?: string }): { ok: true; row: Pick<TransferCost, "label" | "amount" | "currency"> } | { ok: false; msg: string } {
  const label = (input.label ?? "").trim().replace(/\s+/g, " ").slice(0, 80);
  if (!label) return { ok: false, msg: "Ponle un nombre al costo (por ejemplo, Flete Raulito)." };
  const n = parseMoney(input.amount);
  if (n === null) return { ok: false, msg: "Escribe el monto." };
  if (!Number.isFinite(n)) return { ok: false, msg: "El monto debe ser un número (por ejemplo 350.00)." };
  const amount = Math.round(n * 100) / 100;
  if (amount <= 0) return { ok: false, msg: "El monto debe ser mayor que cero." };
  if (amount > 10_000_000) return { ok: false, msg: "El monto es demasiado alto." };
  const currency = (input.currency ?? "").trim() || "USD";
  if (!isMoneyCurrency(currency)) return { ok: false, msg: "Elige una moneda válida." };
  return { ok: true, row: { label, amount, currency } };
}

/** ¿Llegó con diferencias? (merma o dañadas) */
export const hasIssues = (t: Pick<TransferTotals, "damaged" | "shortage">) => t.damaged > 0 || t.shortage > 0;

export type DestGroup = { point: TransferPoint; items: TransferItem[]; arrival: TransferArrival | null; totals: TransferTotals };

/** El traslado por bodega de destino, en el orden de los puntos, con su llegada. */
export function byDestination(t: Pick<TransferFull, "items" | "arrivals">, points: readonly TransferPoint[]): DestGroup[] {
  const pointOf = new Map(points.map((p) => [p.id, p]));
  const groups = new Map<string, TransferItem[]>();
  for (const i of [...t.items].sort((a, b) => a.position - b.position)) groups.set(i.dest_id, [...(groups.get(i.dest_id) ?? []), i]);
  return [...groups.entries()]
    .map(([dest, items]) => ({
      point: pointOf.get(dest) ?? unknownPoint(dest),
      items,
      arrival: t.arrivals.find((a) => a.dest_id === dest) ?? null,
      totals: totals(items),
    }))
    .sort((a, b) => a.point.position - b.point.position || a.point.name.localeCompare(b.point.name, "es"));
}

const unknownPoint = (id: string): TransferPoint => ({
  id, code: "", name: "Bodega borrada", country: "", city: null, goods: "both", is_origin: false, is_destination: true, accounts: [], active: false, position: 9999,
});

/** Estado tras registrar llegadas: llegó cuando cada bodega de destino tiene su llegada. */
export function statusAfterArrivals(t: Pick<TransferFull, "items" | "arrivals" | "status">): TransferStatus {
  if (t.status === "cancelled" || t.status === "preparing") return t.status;
  const dests = new Set(t.items.map((i) => i.dest_id));
  return dests.size > 0 && [...dests].every((d) => t.arrivals.some((a) => a.dest_id === d)) ? "arrived" : "transit";
}

// ─── Documentos y candado de envío ───

/**
 * Clases de documento de un traslado. "cargo" es la foto de la carga al salir; "cost", el comprobante de un
 * costo (se sube junto con el costo); "photo", la evidencia que sube cada bodega al recibir.
 */
export const TRANSFER_DOC_KINDS = [
  { id: "manifest", label: "Manifiesto" },
  { id: "cargo", label: "Foto de la carga" },
  { id: "cost", label: "Comprobante de costo" },
  { id: "photo", label: "Foto de la llegada" },
  { id: "other", label: "Otro documento" },
] as const;
export type TransferDocKind = (typeof TRANSFER_DOC_KINDS)[number]["id"];
export const isTransferDocKind = (v: unknown): v is TransferDocKind => TRANSFER_DOC_KINDS.some((k) => k.id === v);
export const transferDocLabel = (kind: string) => TRANSFER_DOC_KINDS.find((k) => k.id === kind)?.label ?? "Documento";

export type ShipCheckId = "items" | "manifest" | "cargo" | "cost" | "eta";
export type ShipCheck = {
  id: ShipCheckId;
  label: string;
  ok: boolean;
  /** Cómo se dice lo que falta dentro de una frase: "el manifiesto". */
  missing: string;
};

/**
 * Candado de envío: lo que tiene que estar para marcar un traslado como enviado. Vale para todos (también
 * dueños y gerencia): productos, manifiesto, foto de la carga, lo que costó con su comprobante y la fecha
 * estimada de llegada. Un costo cuenta si tiene monto y su comprobante sigue entre los documentos.
 */
export function shipChecklist(t: {
  items: number;
  documents: readonly { id: string; kind: string }[];
  costs: readonly Pick<TransferCost, "amount" | "document_id">[];
  eta: string | null;
}): ShipCheck[] {
  const has = (kind: TransferDocKind) => t.documents.some((d) => d.kind === kind);
  const receipts = new Set(t.documents.filter((d) => d.kind === "cost").map((d) => d.id));
  const costed = t.costs.some((c) => c.amount > 0 && !!c.document_id && receipts.has(c.document_id));
  return [
    { id: "items", label: "Productos", ok: t.items > 0, missing: "agregar los productos" },
    { id: "manifest", label: "Manifiesto", ok: has("manifest"), missing: "el manifiesto" },
    { id: "cargo", label: "Foto de la carga", ok: has("cargo"), missing: "la foto de la carga" },
    { id: "cost", label: "Costo con comprobante", ok: costed, missing: t.costs.length ? "el comprobante del costo" : "el costo del traslado con su comprobante" },
    { id: "eta", label: "Fecha estimada de llegada", ok: !!t.eta && isDay(t.eta), missing: "la fecha estimada de llegada" },
  ];
}

export const shipReady = (checks: readonly ShipCheck[]) => checks.every((c) => c.ok);

/** "Para enviarlo falta el manifiesto, la foto de la carga y la fecha estimada de llegada." (null: está completo). */
export function shipBlock(checks: readonly ShipCheck[]): string | null {
  const missing = checks.filter((c) => !c.ok).map((c) => c.missing);
  if (!missing.length) return null;
  const list = missing.length === 1 ? missing[0] : `${missing.slice(0, -1).join(", ")} y ${missing.at(-1)}`;
  return `Para enviarlo falta ${list}.`;
}

// ─── Demoras ───

/**
 * Lo que suele tardar un traslado desde Guatemala, en días calendario: a El Salvador, 1 a 3; a Honduras (San
 * Pedro Sula), 3 a 7. Sirve para proponer la fecha estimada de llegada y para dar por demorado un traslado que
 * salió sin ella.
 */
export const TRANSIT_DAYS: Readonly<Record<string, { min: number; max: number }>> = { SV: { min: 1, max: 3 }, HN: { min: 3, max: 7 } };

/** A los demás países (o sin país): se da por demorado a los 7 días de salir. */
export const DEFAULT_TRANSIT_DAYS = 7;

/** Lo más que debería tardar un traslado a ese país. */
export const maxTransitDays = (country?: string | null) => (country ? TRANSIT_DAYS[country]?.max : undefined) ?? DEFAULT_TRANSIT_DAYS;

/** "1 a 3 días calendario" (null si de ese país no hay un tiempo acordado). */
export const transitText = (country?: string | null) => {
  const t = country ? TRANSIT_DAYS[country] : undefined;
  return t ? `${t.min} a ${t.max} días calendario` : null;
};

/** Desde qué día puede haber llegado: la salida es estimada y pudo salir antes, así que cuenta desde que se armó. */
export const arrivalFrom = (t: { shipped_at: string | null; created_at: string }): string | null => (t.shipped_at ? [t.shipped_at, t.created_at.slice(0, 10)].sort()[0] : null);

const dayDiff = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

type Timed = Pick<Transfer, "eta" | "shipped_at"> & { dest_country?: string | null };

/** Cuándo debía llegar: la fecha estimada o, sin ella, la salida más lo que suele tardar a ese país; null si no hay ninguna. */
export const dueDate = (t: Timed): string | null => t.eta ?? (t.shipped_at ? addDays(t.shipped_at, maxTransitDays(t.dest_country)) : null);

/** Días de demora de un traslado en camino (0: a tiempo, o sin fechas con qué medirlo). */
export function lateDays(t: Timed & Pick<Transfer, "status">, today: string): number {
  if (t.status !== "transit") return 0;
  const due = dueDate(t);
  return due && due < today ? dayDiff(due, today) : 0;
}

/** Va en camino y ya debía haber llegado (por su fecha estimada o, sin ella, por lo que suele tardar a ese país). */
export const isLate = (t: Timed & Pick<Transfer, "status">, today: string) => lateDays(t, today) > 0;

/** Un traslado demorado, listo para el aviso de Inicio, el correo de la mañana y su página. */
export type LateTransfer = {
  id: string;
  code: string;
  origin: string;
  dest_country: string;
  carrier: string | null;
  reference: string | null;
  units: number;
  eta: string | null;
  /** Días de demora. */
  days: number;
  /** Días desde que salió (null si no tiene fecha de salida). */
  traveling: number | null;
  /** Bodegas de destino que todavía no registran su llegada. */
  missing: string[];
};

/** Los traslados demorados, del más atrasado al menos. */
export function lateTransfers(transfers: readonly TransferFull[], points: readonly TransferPoint[], today: string): LateTransfer[] {
  const pointOf = new Map(points.map((p) => [p.id, p]));
  return transfers
    .flatMap((t) => {
      const days = lateDays(t, today);
      if (!days) return [];
      return [{
        id: t.id, code: t.code, origin: pointOf.get(t.origin_id)?.name ?? "Bodega borrada", dest_country: t.dest_country,
        carrier: t.carrier, reference: t.reference, units: totals(t.items).sent, eta: t.eta, days,
        traveling: t.shipped_at ? dayDiff(t.shipped_at, today) : null,
        missing: byDestination(t, points).filter((g) => !g.arrival).map((g) => g.point.name),
      }];
    })
    .sort((a, b) => b.days - a.days || a.code.localeCompare(b.code));
}

const días = (n: number) => `${n} ${n === 1 ? "día" : "días"}`;

/** "30 días tarde: debía llegar el 18 nov 2026" o, sin fecha estimada, "45 días en camino, sin fecha de llegada". */
export function delayText(l: Pick<LateTransfer, "eta" | "days" | "traveling">): string {
  if (l.eta) return `${días(l.days)} tarde: debía llegar el ${dayLabel(l.eta)}`;
  return l.traveling !== null ? `${días(l.traveling)} en camino, sin fecha de llegada` : `${días(l.days)} tarde`;
}

/** Qué hacer: registrar la llegada si ya llegó o preguntarle a quien lo lleva. */
export function delayAction(l: Pick<LateTransfer, "carrier" | "missing">): string {
  const who = l.carrier ? `a ${l.carrier}` : "a quien lo lleva";
  const where = l.missing.length ? ` en ${l.missing.join(" y ")}` : "";
  return `Si ya llegó, registra la llegada${where}; si no, pregúntale ${who} y anota lo que te diga en el historial`;
}

/**
 * Lo contado al llegar a una bodega: un número entero por producto (recibidas) y las dañadas, que no pueden
 * ser más que las recibidas. Vacío no vale: si no llegó nada, es 0.
 */
export function cleanArrival(
  items: readonly (Pick<TransferItem, "id" | "name"> & { variant?: string | null })[],
  input: Record<string, { received?: string; damaged?: string; note?: string }>,
): { ok: true; rows: { id: string; received_qty: number; damaged_qty: number; received_note: string | null }[] } | { ok: false; msg: string } {
  const rows = [];
  for (const i of items) {
    const v = input[i.id] ?? {};
    const rec = (v.received ?? "").replace(/[,\s]/g, "");
    const dmg = (v.damaged ?? "").replace(/[,\s]/g, "") || "0";
    if (!/^\d+$/.test(rec)) return { ok: false, msg: `Escribe cuántas llegaron de “${lineLabel(i)}” (0 si no llegó ninguna).` };
    if (!/^\d+$/.test(dmg)) return { ok: false, msg: `Revisa las dañadas de “${lineLabel(i)}”: un número entero.` };
    const received_qty = Number(rec);
    const damaged_qty = Number(dmg);
    if (received_qty > 1_000_000 || damaged_qty > 1_000_000) return { ok: false, msg: `Revisa las cantidades de “${lineLabel(i)}”.` };
    if (damaged_qty > received_qty) return { ok: false, msg: `${lineLabel(i)}: no pueden ser más dañadas que recibidas.` };
    rows.push({ id: i.id, received_qty, damaged_qty, received_note: (v.note ?? "").trim().slice(0, 300) || null });
  }
  return { ok: true, rows };
}

// ─── Cuadro: rutas de origen a destino ───

export type RouteRow = {
  origin_id: string;
  dest_id: string;
  preparing: { transfers: number; units: number };
  transit: { transfers: number; units: number; next_eta: string | null; late: number };
  /** Llegadas a esta bodega en los últimos `days` días. */
  arrived: { transfers: number; sent: number; received: number; damaged: number; shortage: number };
};

/** Por cada ruta (origen → bodega de destino): lo que se prepara, lo que va en camino y lo que llegó hace poco. */
export function routeSummary(transfers: readonly TransferFull[], today: string, days = 30): RouteRow[] {
  const rows = new Map<string, RouteRow>();
  const get = (origin_id: string, dest_id: string) => {
    const k = `${origin_id}>${dest_id}`;
    if (!rows.has(k)) {
      rows.set(k, {
        origin_id, dest_id, preparing: { transfers: 0, units: 0 }, transit: { transfers: 0, units: 0, next_eta: null, late: 0 },
        arrived: { transfers: 0, sent: 0, received: 0, damaged: 0, shortage: 0 },
      });
    }
    return rows.get(k)!;
  };
  for (const t of transfers) {
    if (t.status === "cancelled") continue;
    const dests = new Map<string, TransferItem[]>();
    for (const i of t.items) dests.set(i.dest_id, [...(dests.get(i.dest_id) ?? []), i]);
    for (const [dest, items] of dests) {
      const r = get(t.origin_id, dest);
      const sent = items.reduce((s, i) => s + i.qty, 0);
      const arrival = t.arrivals.find((a) => a.dest_id === dest);
      if (t.status === "preparing") {
        r.preparing.transfers++;
        r.preparing.units += sent;
      } else if (!arrival) {
        r.transit.transfers++;
        r.transit.units += sent;
        if (t.eta && (!r.transit.next_eta || t.eta < r.transit.next_eta)) r.transit.next_eta = t.eta;
        if (isLate(t, today)) r.transit.late++;
      } else if (daysBetween(arrival.arrived_at, today) <= days) {
        const tt = totals(items);
        r.arrived.transfers++;
        r.arrived.sent += tt.sent;
        r.arrived.received += tt.received;
        r.arrived.damaged += tt.damaged;
        r.arrived.shortage += tt.shortage;
      }
    }
  }
  return [...rows.values()];
}

// ─── Por enviar ───

export type PendingRow = {
  /** Clave del reparto: "req:<solicitud>:<producto>:<país>" o "lab:<compra>:<cuenta>". */
  source: string;
  kind: ItemKind;
  product: string;
  country: string;
  /** Bodega fija (los repartos de Laboratorios son por cuenta) o null (se elige al armar el traslado). */
  dest_id: string | null;
  allocated: number;
  sent: number;
  pending: number;
  /** De dónde sale: "Solicitud de ZONAHN" o "Laboratorio Maya". */
  from: string;
  /** Estado de la solicitud o de la compra ("Solicitado", "En tránsito"…). */
  state: string;
  date: string;
  /** Se junta en la bodega de Guatemala y sale de ahí, sea importado o maquilado. */
  from_hub?: boolean;
  /** De lo que falta, lo que es de cortesía: primero sale lo solicitado. */
  courtesy?: number;
  /** De una solicitud a la que Miranova todavía no le decide de dónde sale. */
  undecided?: boolean;
  /** La orden o la importación que lo cubre ("OP-2026-003-1") y desde qué día está listo para salir. */
  code?: string | null;
  ready_on?: string | null;
  /**
   * Por qué todavía no puede salir: falta juntar todo en Guatemala. `public` es para quien lo despacha (un externo).
   * Sin esto, ya se puede enviar.
   */
  waiting?: { text: string; public: string } | null;
};

/** La solicitud de la que sale un reparto ("req:<solicitud>:…"); null si es de una orden del laboratorio. */
export const sourceRequest = (source: string | null | undefined) => (source?.startsWith("req:") ? source.split(":")[1] : null);

export const requestSource = (requestId: string, product: string, country: string) => `req:${requestId}:${norm(product)}:${country}`;

/**
 * De dónde sale un reparto, dicho para quien lo despacha (un externo): sin el nombre de la tienda que lo pidió
 * ni la cuenta a la que va. "Solicitud" o "Laboratorio Maya".
 */
export const publicPendingFrom = (r: Pick<PendingRow, "source" | "from">) => (r.source.startsWith("req:") ? "Solicitud" : r.from.split(" · ")[0]);

/** De qué bodega sale un reparto: lo que se junta en Guatemala, de esa bodega; lo demás, según su clase y su país. */
export const pendingOrigin = (p: Pick<PendingRow, "kind" | "country" | "from_hub">, points: readonly TransferPoint[]) => defaultOrigin(points, p.from_hub ? "import" : p.kind, p.country);

/** Los repartos que salen de estas bodegas de origen. */
export function pendingFromOrigins(pending: readonly PendingRow[], points: readonly TransferPoint[], originIds: readonly string[]): PendingRow[] {
  return pending.filter((p) => {
    const origin = pendingOrigin(p, points);
    return !!origin && originIds.includes(origin.id);
  });
}
export const labSource = (labId: string, account: string) => `lab:${labId}:${account}`;

/** "Maya" → "Laboratorio Maya"; "Laboratorios Maya" queda igual. */
export const labName = (name: string | null | undefined) => {
  const n = (name ?? "").trim();
  return !n ? "Laboratorio" : /^laboratorio/i.test(n) ? n : `Laboratorio ${n}`;
};

/**
 * Lo que falta mandar a cada país: lo repartido en las solicitudes abiertas (por país) y en las compras de
 * Laboratorios (por cuenta, que tiene su bodega), menos lo que ya salió en traslados no cancelados con esa misma
 * clave, sin lo que se dio por enviado. Lo repartido a Guatemala ya está ahí: no cuenta. `courtesy`: por orden,
 * la cortesía que le toca a cada cuenta (lib/production.ts courtesySplit); se suma a lo repartido.
 *
 * `supply`: los productos con «Cómo se atiende» decidido (lib/request-supply.ts). Lo que su orden produce para una
 * solicitud se envía por la solicitud y no otra vez por la orden, y no sale hasta que todo esté junto en Guatemala.
 */
export function pendingToSend(input: {
  requests: readonly StoreRequest[];
  labs: readonly LabPurchase[];
  points: readonly TransferPoint[];
  /** Unidades ya enviadas por clave (traslados no cancelados). */
  sent: ReadonlyMap<string, number>;
  settled: ReadonlySet<string>;
  courtesy?: ReadonlyMap<string, Distribution>;
  /** Órdenes con cortesía que la bodega de Guatemala todavía no cuenta. */
  courtesyComing?: ReadonlySet<string>;
  supply?: ReadonlyMap<string, SupplyState>;
  /** Órdenes del laboratorio de las que todavía falta contar algo en la bodega de Guatemala. */
  coming?: ReadonlySet<string>;
}): PendingRow[] {
  const out: PendingRow[] = [];
  /** `most`: lo más que puede salir por ahora (lo que faltó o llegó dañado sale cuando se reponga). */
  const add = (row: Omit<PendingRow, "sent" | "pending" | "courtesy">, already = 0, gift = 0, most = row.allocated) => {
    if (input.settled.has(row.source)) return;
    const sent = (input.sent.get(row.source) ?? 0) + already;
    const pending = Math.min(row.allocated, most) - sent;
    if (pending > 0) out.push({ ...row, sent, pending, ...(gift > 0 ? { courtesy: Math.min(gift, pending) } : {}) });
  };
  for (const r of input.requests) {
    // ya salió hacia el destino (o terminó, o se descartó): no queda nada por enviar
    if (!(TO_SEND_STATUSES as readonly string[]).includes(r.status)) continue;
    // el mismo producto escrito dos veces en una solicitud se suma (como en Lo más pedido)
    for (const m of requestLines(r)) {
      for (const [country, qty] of Object.entries(m.byCountry)) {
        if (country === HUB_COUNTRY || !(qty > 0)) continue;
        const st = input.supply?.get(supplyKey(r.id, m.product));
        const wait = st ? waitingText(st) : null;
        add({
          source: requestSource(r.id, m.product, country), kind: st?.mode === "lab" ? "maquila" : "import", product: m.product, country, dest_id: null, allocated: qty,
          from: `Solicitud de ${r.store_name}`, state: requestStatus(r.status).label, date: r.requested_at,
          ...(st ? { from_hub: true, code: st.code, ready_on: st.received_on ?? st.link.decided_at.slice(0, 10), waiting: wait ? { text: wait, public: publicWaitingText(st) ?? wait } : null } : { undecided: true }),
        }, isDecided(st) ? st.direct[country] ?? 0 : 0, 0, st?.ready ? sendable(st)[country] ?? qty : qty);
      }
    }
  }
  const validAccount = new Set<string>(LAB_DESTINATIONS.map((d) => d.id));
  // lo que ya es de una solicitud se envía por ella: no se cuenta otra vez en el reparto de su orden
  const claims = claimsByOrder(input.supply?.values() ?? []);
  const direct = directByOrder(input.supply?.values() ?? []);
  for (const l of input.labs) {
    // una orden cancelada no deja nada por enviar
    if (l.status === "cancelled") continue;
    const gift = input.courtesy?.get(l.id) ?? {};
    const own = unclaimedDistribution(l.distribution ?? {}, claims.get(l.id));
    // de lo que el laboratorio mandó directo, lo de una solicitud ya se le contó a ella
    const directLeft = { ...direct.get(l.id) };
    for (const [account, qty] of Object.entries(own)) {
      const extra = Number(gift[account as keyof Distribution] ?? 0);
      if (!validAccount.has(account) || !(Number(qty) + extra > 0)) continue;
      const point = input.points.find((p) => p.active && p.is_destination && p.accounts.includes(account));
      if (!point || point.country === HUB_COUNTRY) continue;
      const theirs = Math.min(directLeft[point.country] ?? 0, input.sent.get(labSource(l.id, account)) ?? 0);
      if (theirs) directLeft[point.country] -= theirs;
      // cuando solo queda la cortesía (lo demás es de una solicitud): está en la bodega de Guatemala, sale de ahí y va
      // junto con lo solicitado, así que espera lo mismo
      const only = !(Number(qty) > 0);
      const held = only ? [...(input.supply?.values() ?? [])].find((s) => s.link.lab_purchase_id === l.id && (s.made[point.country] ?? 0) > 0 && !s.cancelled && waitingText(s)) : undefined;
      const wait = held ? { text: waitingText(held)!, public: publicWaitingText(held) ?? waitingText(held)! }
        : only && input.courtesyComing?.has(l.id) ? { text: "La cortesía todavía no llega a la bodega de Guatemala", public: "Todavía no llega a la bodega" }
        : !only && input.coming?.has(l.id) && CONSOLIDATED_COUNTRIES.includes(point.country) ? { text: `${labName(l.lab_name)} todavía no lo entrega en la bodega de Guatemala`, public: "Todavía no llega a la bodega" } : null;
      add({
        source: labSource(l.id, account), kind: "maquila", product: l.product, country: point.country,
        // sola, va a la bodega que se elija para lo solicitado
        dest_id: only ? null : point.id,
        allocated: Number(qty) + extra,
        from: `${labName(l.lab_name)} · para ${LAB_DESTINATIONS.find((d) => d.id === account)?.label ?? account}`,
        state: labStatus(l.status).label, date: l.requested_at, code: l.code ?? null, ...(only ? { from_hub: true } : {}), ...(only || wait ? { waiting: wait } : {}),
      }, -theirs, extra);
    }
  }
  return out.sort((a, b) => a.country.localeCompare(b.country) || a.date.localeCompare(b.date) || a.product.localeCompare(b.product, "es"));
}

/** Unidades enviadas por clave de reparto, sin los traslados cancelados. */
export function sentBySource(transfers: readonly Pick<TransferFull, "status" | "items">[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const t of transfers) {
    if (t.status === "cancelled") continue;
    for (const i of t.items) if (i.source) out.set(i.source, (out.get(i.source) ?? 0) + i.qty);
  }
  return out;
}

// ─── Formularios ───

const text = (v: string | undefined, max: number) => (v ?? "").trim().replace(/\s+/g, " ").slice(0, max);

/** Datos generales del traslado. Las fechas, si vienen, válidas; la estimada no antes de la salida. */
export function cleanHeader(
  input: { origin_id?: string; dest_country?: string; carrier?: string; reference?: string; shipped_at?: string; eta?: string; notes?: string },
  points: readonly TransferPoint[],
): { ok: true; row: Pick<Transfer, "origin_id" | "dest_country" | "carrier" | "reference" | "shipped_at" | "eta" | "notes"> } | { ok: false; msg: string } {
  const origin = points.find((p) => p.id === input.origin_id && p.is_origin);
  if (!origin) return { ok: false, msg: "Elige de dónde sale." };
  const dest_country = (input.dest_country ?? "").trim().toUpperCase();
  if (!destinationsFor(points, dest_country).some((p) => p.id !== origin.id)) return { ok: false, msg: "Elige a qué país va." };
  const shipped_at = (input.shipped_at ?? "").trim() || null;
  const eta = (input.eta ?? "").trim() || null;
  if (shipped_at && !isDay(shipped_at)) return { ok: false, msg: "Revisa la fecha de salida." };
  if (eta && !isDay(eta)) return { ok: false, msg: "Revisa la fecha estimada de llegada." };
  if (shipped_at && eta && eta < shipped_at) return { ok: false, msg: "La llegada estimada no puede ser antes de la salida." };
  return {
    ok: true,
    row: {
      origin_id: origin.id, dest_country, carrier: text(input.carrier, 60) || null, reference: text(input.reference, 80) || null,
      shipped_at, eta, notes: (input.notes ?? "").trim().slice(0, 2000) || null,
    },
  };
}

/** Una variante de un producto de Drop (talla, color…). */
export type ProductVariant = { id: string; name: string; sku: string | null; attrs: { name: string; value: string }[] };

/** Variantes vigentes de un producto según lo que manda Drop (`raw.variants`). */
export function productVariants(raw: unknown): ProductVariant[] {
  const list = raw && typeof raw === "object" && Array.isArray((raw as { variants?: unknown }).variants) ? (raw as { variants: unknown[] }).variants : [];
  const out: ProductVariant[] = [];
  for (const v of list as Record<string, unknown>[]) {
    if (!v || typeof v !== "object" || v.deleted === true || v.active === false) continue;
    const id = String(v.id ?? v._id ?? "").trim();
    const attrs = (Array.isArray(v.attributes) ? v.attributes : [])
      .map((a: { name?: unknown; value?: unknown }) => ({ name: String(a?.name ?? "").trim(), value: String(a?.value ?? "").trim() }))
      .filter((a) => a.name && a.value);
    const name = String(v.name ?? "").trim() || attrs.map((a) => a.value).join(" / ");
    if (!id || !name || out.some((x) => x.id === id)) continue;
    out.push({ id: id.slice(0, 80), name: name.slice(0, 80), sku: String(v.sku ?? "").trim().slice(0, 80) || null, attrs });
  }
  return out;
}

const SIZES = ["XXS", "XS", "S", "M", "L", "XL", "XXL", "2XL", "XXXL", "3XL", "4XL", "5XL"];
/** Orden natural de tallas (S, M, L, XL…; números de menor a mayor); lo demás, alfabético. */
export function compareSize(a: string, b: string): number {
  const ia = SIZES.indexOf(a.toUpperCase()), ib = SIZES.indexOf(b.toUpperCase());
  if (ia >= 0 && ib >= 0) return ia - ib;
  const na = Number(a.replace(",", ".")), nb = Number(b.replace(",", "."));
  if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
  if (ia >= 0 !== ib >= 0) return ia >= 0 ? -1 : 1;
  return a.localeCompare(b, "es", { numeric: true });
}

/**
 * Cuadrícula para pedir cantidades: si todas las variantes tienen los mismos dos atributos (Color y
 * Talla), filas del primero y columnas del segundo (tallas en su orden). Si no, null (va en lista).
 */
export function variantGrid(variants: readonly ProductVariant[]): { rowLabel: string; colLabel: string; rows: string[]; cols: string[]; at: (r: string, c: string) => ProductVariant | null } | null {
  if (variants.length < 2) return null;
  const names = variants[0].attrs.map((a) => a.name);
  if (names.length !== 2 || !variants.every((v) => v.attrs.length === 2 && v.attrs[0].name === names[0] && v.attrs[1].name === names[1])) return null;
  // la talla va en columnas
  const sizeFirst = /talla|size/i.test(names[0]) && !/talla|size/i.test(names[1]);
  const [ri, ci] = sizeFirst ? [1, 0] : [0, 1];
  const uniq = (i: number) => [...new Set(variants.map((v) => v.attrs[i].value))];
  const isSize = (i: number) => /talla|size/i.test(names[i]) || uniq(i).every((x) => SIZES.includes(x.toUpperCase()) || /^\d+([.,]\d+)?$/.test(x));
  const rows = uniq(ri).sort((a, b) => (isSize(ri) ? compareSize(a, b) : a.localeCompare(b, "es")));
  const cols = uniq(ci).sort((a, b) => (isSize(ci) ? compareSize(a, b) : a.localeCompare(b, "es")));
  const map = new Map(variants.map((v) => [`${v.attrs[ri].value}\u0000${v.attrs[ci].value}`, v]));
  return { rowLabel: names[ri], colLabel: names[ci], rows, cols, at: (r, c) => map.get(`${r}\u0000${c}`) ?? null };
}

/** Un producto del traslado: bodega del país (no la de origen), clase, nombre y cantidad entera. */
export function cleanLine(
  input: { dest_id?: string; kind?: string; name?: string; sku?: string; qty?: string; variant?: string },
  ctx: { points: readonly TransferPoint[]; origin_id: string; country: string },
): { ok: true; row: Pick<TransferItem, "dest_id" | "kind" | "name" | "sku" | "qty" | "variant"> } | { ok: false; msg: string } {
  const kind = input.kind ?? "import";
  if (!isItemKind(kind)) return { ok: false, msg: "Elige si es importado o maquilado." };
  const name = text(input.name, 200);
  if (!name) return { ok: false, msg: "Escribe o elige el producto." };
  const dest = destinationsFor(ctx.points, ctx.country).find((p) => p.id === input.dest_id);
  if (!dest) return { ok: false, msg: `Elige a qué bodega va “${name}”.` };
  if (dest.id === ctx.origin_id) return { ok: false, msg: "La bodega de destino no puede ser la misma de origen." };
  const raw = (input.qty ?? "").replace(/[,\s]/g, "");
  const label = input.variant?.trim() ? `${name} (${text(input.variant, 80)})` : name;
  if (!/^\d+$/.test(raw) || Number(raw) < 1 || Number(raw) > 1_000_000) return { ok: false, msg: `La cantidad de “${label}” debe ser un número entero mayor que cero.` };
  return { ok: true, row: { dest_id: dest.id, kind, name, sku: text(input.sku, 80) || null, qty: Number(raw), variant: text(input.variant, 80) || null } };
}

/** Datos de una bodega (punto). */
export function cleanPoint(input: {
  name?: string; country?: string; city?: string; goods?: string; is_origin?: boolean; is_destination?: boolean; accounts?: string[]; active?: boolean;
  drop_warehouse?: string;
}): { ok: true; row: Pick<TransferPoint, "name" | "country" | "city" | "goods" | "is_origin" | "is_destination" | "accounts" | "active"> & { drop_warehouse: Warehouse | null } } | { ok: false; msg: string } {
  const name = text(input.name, 80);
  if (!name) return { ok: false, msg: "Escribe el nombre de la bodega." };
  const country = (input.country ?? "").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(country)) return { ok: false, msg: "Elige el país." };
  const goods = input.goods ?? "both";
  if (!isGoods(goods)) return { ok: false, msg: "Elige qué recibe." };
  if (!input.is_origin && !input.is_destination) return { ok: false, msg: "Marca si es origen, destino o los dos." };
  const valid = new Set<string>(LAB_DESTINATIONS.map((d) => d.id));
  return {
    ok: true,
    row: {
      name, country, city: text(input.city, 60) || null, goods, is_origin: !!input.is_origin, is_destination: !!input.is_destination,
      accounts: [...new Set((input.accounts ?? []).filter((a) => valid.has(a)))], active: input.active !== false,
      drop_warehouse: isWarehouse(input.drop_warehouse) ? input.drop_warehouse : null,
    },
  };
}

/** Código de una bodega nueva a partir de su nombre y país ("bodega_central_hn"), sin repetir. */
export function pointCode(name: string, country: string, existing: readonly string[]): string {
  const base = `${norm(name).replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 30) || "bodega"}_${country.toLowerCase()}`;
  let code = base;
  for (let n = 2; existing.includes(code); n++) code = `${base}_${n}`;
  return code;
}
