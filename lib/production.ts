// Órdenes de producción con el laboratorio (Altamira): la compra a laboratorio (lib/lab-purchases.ts) con su
// ficha técnica y sus entregas parciales, cada una con lote, cajas y fotos. Las entregas van a la bodega de
// Guatemala (Drop Guatemala), que las recibe y cuenta, o directo a Honduras con Raulito, donde se reciben como un
// traslado. Lo que falta o llega dañado queda por reponer en la siguiente entrega. La cortesía (unidades de
// regalo) no la pide Miranova: la registra el laboratorio al entregar y se reparte sola. Si el laboratorio puede
// o no producir algo se conversa por WhatsApp, no aquí. Sin base de datos ni Next: sirve en servidor, cliente y
// pruebas.

import { LAB_DESTINATIONS, type Distribution, type LabDestination, type LabPurchase } from "./lab-purchases.ts";
import { dayLabel, defaultOrigin, HUB_COUNTRY, isDay, type TransferPoint } from "./transfers.ts";

/** Lo que cobra Raulito por unidad en la ruta directa del laboratorio a Honduras, en quetzales. */
export const RAULITO_GTQ_PER_UNIT = 5;
export const RAULITO = "Raulito";
/** Países a los que el laboratorio manda directo (sin pasar por la bodega de Guatemala). */
export const DIRECT_COUNTRIES: readonly string[] = ["HN"];

/** Clases de archivo de una orden. */
export const LAB_DOC_KINDS = [
  { id: "spec", label: "Ficha técnica" },
  { id: "box_open", label: "Caja abierta" },
  { id: "box_sealed", label: "Caja sellada con su rótulo" },
  { id: "boxes", label: "Foto de las cajas" },
  { id: "evidence", label: "Foto de la recepción" },
] as const;
export type LabDocKind = (typeof LAB_DOC_KINDS)[number]["id"];
export const isLabDocKind = (v: unknown): v is LabDocKind => LAB_DOC_KINDS.some((k) => k.id === v);
/** Fotos de una entrega al salir del laboratorio: la caja abierta, la caja sellada y las demás (o las de antes). */
const BOX_KINDS: readonly LabDocKind[] = ["box_open", "box_sealed", "boxes"];
export const isBoxKind = (kind: LabDocKind) => BOX_KINDS.includes(kind);
export const labDocLabel = (kind: LabDocKind) => LAB_DOC_KINDS.find((k) => k.id === kind)!.label;
export type LabDocument = { id: string; purchase_id: string; delivery_id: string | null; kind: LabDocKind; filename: string | null; content_type: string; created_at: string };

/** Fotos por entrega y por recepción: al menos una, y no más de estas. */
export const MIN_LAB_PHOTOS = 1;
export const MAX_LAB_PHOTOS = 12;

/** Una entrega del laboratorio. */
export type LabDelivery = {
  id: string;
  purchase_id: string;
  /** Entrega 1, 2, 3… de la orden. */
  number: number;
  /** Unidades de la orden que van en esta entrega (la cortesía va aparte). */
  qty: number;
  courtesy_qty: number;
  lot: string;
  boxes: number;
  expires_on: string | null;
  dest_point_id: string;
  dispatched_at: string;
  eta: string | null;
  carrier: string | null;
  note: string | null;
  /** El traslado que se creó si va directo a otro país. */
  transfer_id: string | null;
  created_by: string | null;
  created_at: string;
  // recepción en la bodega de Guatemala
  received_at: string | null;
  received_qty: number | null;
  damaged_qty: number;
  courtesy_received: number;
  received_note: string | null;
  received_by: string | null;
  received_logged_at: string | null;
  stocked_at: string | null;
  stocked_by: string | null;
};

/** Lo que se contó al recibir una entrega: en la bodega de Guatemala o, en la ruta directa, en su traslado. */
export type Reception = { arrived_at: string; received: number; damaged: number; courtesy: number };

/** Una entrega con su recepción ya resuelta (de dónde venga). */
export type DeliveryView = LabDelivery & { reception: Reception | null };

/** La recepción de una entrega que va a la bodega de Guatemala. */
export const hubReception = (d: Pick<LabDelivery, "received_at" | "received_qty" | "damaged_qty" | "courtesy_received">): Reception | null =>
  d.received_at && d.received_qty !== null ? { arrived_at: d.received_at, received: d.received_qty, damaged: d.damaged_qty, courtesy: d.courtesy_received } : null;

/** Unidades buenas, faltante y dañadas de una entrega ya recibida (null: todavía no llega). */
export function deliveryCount(d: Pick<DeliveryView, "qty" | "reception">): { good: number; shortage: number; damaged: number; extra: number } | null {
  const r = d.reception;
  if (!r) return null;
  return { good: Math.max(0, r.received - r.damaged), shortage: Math.max(0, d.qty - r.received), damaged: r.damaged, extra: Math.max(0, r.received - d.qty) };
}

export type OrderProgress = {
  requested: number;
  /** Unidades despachadas en todas las entregas (lo que dijo el laboratorio). */
  dispatched: number;
  /** De esas, las que todavía no se reciben. */
  in_transit: number;
  /** Unidades buenas ya recibidas. */
  good: number;
  shortage: number;
  damaged: number;
  /** Lo que el laboratorio todavía debe entregar: lo solicitado menos lo bueno recibido y lo que va en camino. */
  pending: number;
  /** De lo pendiente, lo que es reposición de faltante o de dañadas. */
  to_replace: number;
  courtesy_promised: number;
  courtesy_dispatched: number;
  courtesy_received: number;
  /** Ya no falta nada y todo lo despachado se recibió. */
  complete: boolean;
};

/**
 * Cómo va una orden. Una entrega recibida cuenta por sus unidades buenas (lo que faltó o llegó dañado sigue
 * pendiente: el laboratorio lo repone en la siguiente entrega); una que va en camino cuenta por lo que dijo el
 * laboratorio, hasta que la bodega la cuente.
 */
export function orderProgress(order: Pick<LabPurchase, "qty_requested" | "qty_courtesy">, deliveries: readonly Pick<DeliveryView, "qty" | "courtesy_qty" | "reception">[]): OrderProgress {
  const p = { dispatched: 0, in_transit: 0, good: 0, shortage: 0, damaged: 0, courtesy_dispatched: 0, courtesy_received: 0 };
  for (const d of deliveries) {
    p.dispatched += d.qty;
    p.courtesy_dispatched += d.courtesy_qty;
    const c = deliveryCount(d);
    if (!c) {
      p.in_transit += d.qty;
      continue;
    }
    p.good += c.good;
    p.shortage += c.shortage;
    p.damaged += c.damaged;
    p.courtesy_received += d.reception!.courtesy;
  }
  const pending = Math.max(0, order.qty_requested - p.good - p.in_transit);
  return {
    requested: order.qty_requested, ...p, pending, to_replace: Math.min(pending, p.shortage + p.damaged),
    courtesy_promised: order.qty_courtesy, complete: pending === 0 && p.in_transit === 0 && deliveries.length > 0,
  };
}

/** "Faltan 430 por entregar (30 son reposición)" o "Completa". */
export function progressText(p: Pick<OrderProgress, "pending" | "to_replace" | "in_transit" | "complete">): string {
  const n = (v: number) => v.toLocaleString("en-US");
  if (p.complete) return "Completa";
  const parts = [];
  if (p.pending) parts.push(`faltan ${n(p.pending)} por entregar${p.to_replace ? ` (${n(p.to_replace)} ${p.to_replace === 1 ? "es" : "son"} reposición)` : ""}`);
  if (p.in_transit) parts.push(`${n(p.in_transit)} en camino`);
  const s = parts.join(" · ");
  return s ? s[0].toUpperCase() + s.slice(1) : "Sin entregas";
}

/**
 * Estado de la orden según lo que ha pasado; una cancelada se queda cancelada. Sin entregas todavía, se queda
 * como la dejó Miranova ("Solicitado" o "En proceso").
 */
export function statusAfter(order: Pick<LabPurchase, "status">, p: Pick<OrderProgress, "complete" | "in_transit" | "dispatched">): LabPurchase["status"] {
  if (order.status === "cancelled") return "cancelled";
  if (p.complete) return "arrived";
  if (p.in_transit > 0) return "transit";
  if (p.dispatched > 0) return "in_progress";
  return order.status === "requested" ? "requested" : "in_progress";
}

/** OP-2026-001, OP-2026-002… (el siguiente del año). Los productos de una orden llevan su número detrás: OP-2026-003-1, OP-2026-003-2. */
export function nextOrderCode(year: number, existing: readonly (string | null | undefined)[]): string {
  const prefix = `OP-${year}-`;
  const max = existing.filter((c): c is string => !!c && c.startsWith(prefix)).map((c) => Number.parseInt(c.slice(prefix.length), 10) || 0).reduce((a, b) => Math.max(a, b), 0);
  return `${prefix}${String(max + 1).padStart(3, "0")}`;
}

/** País de una cuenta del reparto ("miranova_hn" → "HN"). */
export const accountCountry = (account: string) => account.split("_").pop()!.toUpperCase();

/**
 * El reparto dicho por país, que es lo que ve el laboratorio: sin cuentas ni tiendas. En el orden del reparto.
 */
export function countryAllocation(distribution: Distribution): { country: string; qty: number }[] {
  const out = new Map<string, number>();
  for (const d of LAB_DESTINATIONS) {
    const n = distribution[d.id] ?? 0;
    if (n > 0) out.set(accountCountry(d.id), (out.get(accountCountry(d.id)) ?? 0) + n);
  }
  return [...out.entries()].map(([country, qty]) => ({ country, qty }));
}

// ─── Cortesía ───

/**
 * A quién le toca la cortesía: toda al destino con más unidades solicitadas; si varios empatan en el primer
 * lugar, por partes iguales entre ellos (la unidad que no se puede partir va al primero en el orden del
 * reparto). Sin reparto todavía, no se asigna.
 */
export function courtesySplit(distribution: Distribution, courtesy: number): Distribution {
  const out: Distribution = {};
  if (!(courtesy > 0)) return out;
  const parts = LAB_DESTINATIONS.map((d) => ({ id: d.id, qty: distribution[d.id] ?? 0 })).filter((x) => x.qty > 0);
  if (!parts.length) return out;
  const top = Math.max(...parts.map((x) => x.qty));
  const winners = parts.filter((x) => x.qty === top);
  const each = Math.floor(courtesy / winners.length);
  let left = courtesy - each * winners.length;
  for (const w of winners) {
    const n = each + (left > 0 ? 1 : 0);
    if (left > 0) left--;
    if (n > 0) out[w.id] = n;
  }
  return out;
}

/** La cortesía de una entrega: lo que contó la bodega si ya la recibió; si no, lo que dijo el laboratorio. */
export const deliveryCourtesy = (d: Pick<DeliveryView, "courtesy_qty" | "reception">) => (d.reception ? d.reception.courtesy : d.courtesy_qty);

/** Toda la cortesía de una orden (la de todas sus entregas). */
export const orderCourtesy = (deliveries: readonly Pick<DeliveryView, "courtesy_qty" | "reception">[]) => deliveries.reduce((s, d) => s + deliveryCourtesy(d), 0);

/**
 * La cortesía que llega a la bodega de Guatemala, que es la que se reparte: la de una entrega directa a otro
 * país se queda en la bodega a la que llegó.
 */
export const hubCourtesy = (deliveries: readonly Pick<DeliveryView, "courtesy_qty" | "reception" | "transfer_id">[]) =>
  deliveries.filter((d) => !d.transfer_id).reduce((s, d) => s + deliveryCourtesy(d), 0);

/** El reparto con la cortesía ya sumada a quien le toca. */
export function withCourtesy(distribution: Distribution, split: Distribution): Distribution {
  const out: Distribution = { ...distribution };
  for (const d of LAB_DESTINATIONS) if (split[d.id]) out[d.id] = (out[d.id] ?? 0) + split[d.id]!;
  return out;
}

/**
 * ¿La orden tiene que llevar ficha técnica? Por ahora no (pedido de Miranova, dic 2026): se puede subir, pero sin
 * ella el laboratorio igual ve la orden y registra sus entregas. Con `true` vuelve a ser obligatoria en todo el panel.
 */
export const SPEC_REQUIRED: boolean = false;

/** ¿Le falta la ficha técnica a la orden? Siempre no mientras sea opcional. */
export const specMissing = (hasSpec: boolean, required = SPEC_REQUIRED) => required && !hasSpec;

/** ¿El laboratorio ya la puede ver? Sin cancelar y, si la ficha técnica es obligatoria, con ella. */
export const visibleToLab = (order: Pick<LabPurchase, "status">, hasSpec: boolean, required = SPEC_REQUIRED) => !specMissing(hasSpec, required) && order.status !== "cancelled";

/** Los laboratorios a los que se les puede pedir una orden: los orígenes de lo maquilado en Guatemala. */
export const labPoints = (points: readonly TransferPoint[]): TransferPoint[] =>
  points.filter((p) => p.active && p.is_origin && p.country === HUB_COUNTRY && p.goods === "maquila").sort((a, b) => a.position - b.position);
/** El que se propone para una orden nueva. */
export const defaultLabPoint = (points: readonly TransferPoint[]): TransferPoint | null => labPoints(points)[0] ?? null;

/** La bodega de Guatemala a donde el laboratorio entrega (de ahí salen los traslados a los demás países). */
export const hubPoint = (points: readonly TransferPoint[]): TransferPoint | null => defaultOrigin(points, "import", HUB_COUNTRY);

/** A dónde puede ir una entrega. */
export type DeliveryDest = {
  point_id: string;
  name: string;
  country: string;
  /** Directo a otro país con Raulito (crea un traslado) o a la bodega de Guatemala. */
  direct: boolean;
  /** En la ruta directa: la cuenta del reparto a la que va y cuánto le falta recibir. */
  account: LabDestination | null;
  left: number | null;
};

/**
 * Destinos de una entrega: siempre la bodega de Guatemala y, si el reparto tiene unidades para una bodega de
 * Honduras a la que todavía le faltan, esa bodega directo con Raulito. `sent`: unidades ya enviadas por clave de
 * reparto (lib/transfers.ts sentBySource), para no mandar de más. `held`: por cuenta, lo que tiene que pasar por la
 * bodega de Guatemala (se junta allá con lo que ya había para una solicitud) o ya salió de allá: no va directo.
 */
export function deliveryDestinations(order: Pick<LabPurchase, "id" | "distribution" | "lab_point_id">, points: readonly TransferPoint[], sent: ReadonlyMap<string, number>, held: Distribution = {}): DeliveryDest[] {
  const out: DeliveryDest[] = [];
  const hub = hubPoint(points);
  if (hub && hub.id !== order.lab_point_id) out.push({ point_id: hub.id, name: hub.name, country: hub.country, direct: false, account: null, left: null });
  for (const d of LAB_DESTINATIONS) {
    const allocated = order.distribution[d.id] ?? 0;
    if (!allocated || !DIRECT_COUNTRIES.includes(accountCountry(d.id))) continue;
    const point = points.find((p) => p.active && p.is_destination && p.accounts.includes(d.id));
    if (!point || point.id === order.lab_point_id) continue;
    const left = allocated - (sent.get(`lab:${order.id}:${d.id}`) ?? 0) - (held[d.id] ?? 0);
    if (left > 0) out.push({ point_id: point.id, name: point.name, country: point.country, direct: true, account: d.id, left });
  }
  return out;
}

const int = (v: string | undefined): number | null | "bad" => {
  const raw = (v ?? "").trim().replace(/[,\s]/g, "");
  if (!raw) return null;
  if (!/^\d+$/.test(raw) || Number(raw) > 10_000_000) return "bad";
  return Number(raw);
};
const text = (v: string | undefined, max: number) => (v ?? "").trim().replace(/\s+/g, " ").slice(0, max);
const n = (v: number) => v.toLocaleString("en-US");

/** Hasta cuántos días después puede salir una entrega que ya está lista. */
export const MAX_DAYS_AHEAD = 30;
const plusDays = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
/** El día (en Guatemala) de un momento guardado. */
const localDay = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/Guatemala" });

/** "Salió el 22 dic 2026", o "Sale el 24 dic 2026" si ese día todavía no llega. */
export const sailText = (day: string, today: string) => `${day > today ? "Sale" : "Salió"} el ${dayLabel(day)}`;

/**
 * Desde qué día se puede registrar que llegó una entrega: el día en que salió. Si el laboratorio la registró lista
 * antes de la fecha en que pensaba mandarla, desde el día en que la registró (pudo salir antes de lo previsto).
 */
export function arrivalFloor(d: Pick<LabDelivery, "dispatched_at" | "created_at">): string {
  const logged = d.created_at ? localDay(d.created_at) : d.dispatched_at;
  return logged < d.dispatched_at ? logged : d.dispatched_at;
}

/**
 * Cambiar la entrega prometida: la puede mover el laboratorio. Para atrasarla hay que decir por qué; queda la primera
 * fecha, la que puso Miranova.
 */
export function cleanPromise(
  input: { promised_at?: string; reason?: string }, ctx: { today: string; order: Pick<LabPurchase, "promised_at" | "promised_first"> },
): { ok: true; row: { promised_at: string; promised_first: string | null; promised_reason: string | null } } | { ok: false; msg: string } {
  const day = (input.promised_at ?? "").trim();
  if (!isDay(day)) return { ok: false, msg: "Elige la nueva fecha de entrega." };
  if (day < ctx.today) return { ok: false, msg: "La entrega prometida no puede ser una fecha pasada." };
  if (day > plusDays(ctx.today, 365)) return { ok: false, msg: "Revisa la fecha: es de más de un año." };
  const now = ctx.order.promised_at ?? null;
  if (day === now) return { ok: false, msg: "Es la misma fecha que ya tiene." };
  const reason = text(input.reason, 200);
  if (now && day > now && reason.length < 3) return { ok: false, msg: "Escribe por qué se atrasa: Miranova lo ve." };
  return { ok: true, row: { promised_at: day, promised_first: ctx.order.promised_first ?? now, promised_reason: reason || null } };
}

/** "antes 22 dic 2026: falta envase", si el laboratorio cambió la fecha que puso Miranova; null si es la misma. */
export function movedPromise(o: Pick<LabPurchase, "promised_at" | "promised_first" | "promised_reason">): string | null {
  if (!o.promised_first || !o.promised_at || o.promised_first === o.promised_at) return null;
  return `antes ${dayLabel(o.promised_first)}${o.promised_reason ? `: ${o.promised_reason}` : ""}`;
}

export type DeliveryFields = Pick<LabDelivery, "qty" | "courtesy_qty" | "lot" | "boxes" | "expires_on" | "dest_point_id" | "dispatched_at" | "eta" | "carrier" | "note">;

/**
 * Valida una entrega del laboratorio. Obligatorio: unidades, número de lote, número de cajas, la
 * foto de la caja abierta y la de la caja sellada con su rótulo, fecha de salida (hoy, antes o hasta 30 días después si
 * ya está lista) y a dónde va. El vencimiento es opcional. No puede llevar más de lo que
 * falta por entregar (lo de regalo va en cortesía). Directo a Honduras: hace falta la fecha estimada de llegada
 * y no puede pasar de lo repartido a esa bodega.
 */
export function cleanDelivery(
  input: { qty?: string; courtesy_qty?: string; lot?: string; boxes?: string; expires_on?: string; dest_point_id?: string; dispatched_at?: string; eta?: string; note?: string; open: number; sealed: number; photos?: number },
  ctx: { pending: number; dests: readonly DeliveryDest[]; today: string },
): { ok: true; row: DeliveryFields; dest: DeliveryDest } | { ok: false; msg: string } {
  const qty = int(input.qty);
  if (qty === "bad" || !qty) return { ok: false, msg: "Escribe cuántas unidades van en esta entrega." };
  const courtesy = int(input.courtesy_qty);
  if (courtesy === "bad") return { ok: false, msg: "La cortesía debe ser un número entero (vacío si no hay)." };
  if (qty > ctx.pending) {
    return { ok: false, msg: ctx.pending > 0 ? `Solo faltan ${n(ctx.pending)} unidades por entregar de esta orden. Si van unidades de regalo, ponlas en cortesía.` : "Esta orden ya no tiene unidades por entregar. Si van unidades de regalo, avísale a Miranova." };
  }
  const lot = text(input.lot, 60);
  if (!lot) return { ok: false, msg: "Escribe el número de lote." };
  const boxes = int(input.boxes);
  if (boxes === "bad" || !boxes) return { ok: false, msg: "Escribe en cuántas cajas va." };
  if (boxes > 2000) return { ok: false, msg: "Revisa el número de cajas." };
  const dispatched_at = (input.dispatched_at ?? "").trim();
  if (!isDay(dispatched_at)) return { ok: false, msg: "Escribe la fecha en que sale." };
  if (dispatched_at > plusDays(ctx.today, MAX_DAYS_AHEAD)) return { ok: false, msg: `La fecha de salida puede ser hasta ${MAX_DAYS_AHEAD} días después de hoy.` };
  const expires_on = (input.expires_on ?? "").trim() || null;
  if (expires_on && !isDay(expires_on)) return { ok: false, msg: "Revisa la fecha de vencimiento." };
  if (expires_on && expires_on <= dispatched_at) return { ok: false, msg: "La fecha de vencimiento ya pasó: revísala." };
  const dest = ctx.dests.find((d) => d.point_id === input.dest_point_id);
  if (!dest) return { ok: false, msg: "Elige a dónde va esta entrega." };
  let eta = (input.eta ?? "").trim() || null;
  if (dest.direct) {
    if (!eta || !isDay(eta)) return { ok: false, msg: `Escribe la fecha estimada de llegada a ${dest.name}.` };
    if (eta < dispatched_at) return { ok: false, msg: "La llegada estimada no puede ser antes de la salida." };
    if (dest.left !== null && qty > dest.left) return { ok: false, msg: `A ${dest.name} solo le faltan ${n(dest.left)} unidades de lo que Miranova le repartió.` };
  } else {
    if (eta && !isDay(eta)) return { ok: false, msg: "Revisa la fecha estimada de llegada." };
    if (eta && eta < dispatched_at) eta = null;
  }
  if (!input.open) return { ok: false, msg: "Falta la foto de la caja abierta, donde se vea cómo va empacado el producto." };
  if (!input.sealed) return { ok: false, msg: "Falta la foto de la caja sellada, donde se lea el rótulo." };
  if (input.open + input.sealed + (input.photos ?? 0) > MAX_LAB_PHOTOS) return { ok: false, msg: `Máximo ${MAX_LAB_PHOTOS} fotos por entrega.` };
  return {
    ok: true, dest,
    row: {
      qty, courtesy_qty: courtesy ?? 0, lot, boxes, expires_on, dest_point_id: dest.point_id, dispatched_at, eta,
      carrier: dest.direct ? RAULITO : null, note: (input.note ?? "").trim().slice(0, 500) || null,
    },
  };
}

/** Lo que cuesta la ruta directa con Raulito: Q5 por cada unidad que lleva (también las de cortesía). */
export const raulitoCost = (d: Pick<LabDelivery, "qty" | "courtesy_qty">) => (d.qty + d.courtesy_qty) * RAULITO_GTQ_PER_UNIT;

export type ReceptionFields = Pick<LabDelivery, "received_at" | "received_qty" | "damaged_qty" | "courtesy_received" | "received_note">;

/**
 * Valida lo que contó la bodega de Guatemala al recibir una entrega: cuántas llegaron (0 si no llegó ninguna),
 * cuántas de cortesía y cuántas dañadas, con al menos una foto. Lo que cuenta la bodega es lo que vale.
 */
export function cleanLabReception(
  input: { received?: string; damaged?: string; courtesy?: string; arrived_at?: string; note?: string; photos: number },
  ctx: { from: string; today: string },
): { ok: true; row: ReceptionFields } | { ok: false; msg: string } {
  const received = int(input.received);
  if (received === "bad" || received === null) return { ok: false, msg: "Escribe cuántas unidades llegaron (0 si no llegó ninguna)." };
  const damaged = int(input.damaged);
  if (damaged === "bad") return { ok: false, msg: "Revisa las dañadas: un número entero." };
  if ((damaged ?? 0) > received) return { ok: false, msg: "No pueden ser más dañadas que recibidas." };
  const courtesy = int(input.courtesy);
  if (courtesy === "bad") return { ok: false, msg: "Revisa la cortesía: un número entero." };
  const arrived = (input.arrived_at ?? "").trim();
  if (!isDay(arrived)) return { ok: false, msg: "Escribe la fecha en que llegó." };
  if (arrived > ctx.today) return { ok: false, msg: "La fecha de llegada no puede ser futura." };
  if (arrived < ctx.from) return { ok: false, msg: `La llegada no puede ser antes de que saliera del laboratorio (${dayLabel(ctx.from)}).` };
  if (input.photos < MIN_LAB_PHOTOS) return { ok: false, msg: "Sube al menos una foto de lo que recibiste." };
  return { ok: true, row: { received_at: arrived, received_qty: received, damaged_qty: damaged ?? 0, courtesy_received: courtesy ?? 0, received_note: (input.note ?? "").trim().slice(0, 500) || null } };
}

/** ¿La bodega puede registrar o corregir su conteo? Hasta que Miranova ingrese ese inventario en Drop. */
export const canCountDelivery = (d: Pick<LabDelivery, "stocked_at" | "transfer_id">) => !d.stocked_at && !d.transfer_id;

/** "480 de 500 u. · faltan 20 · 5 dañadas · 10 de cortesía": cómo quedó el conteo de una entrega. */
export function receptionText(d: Pick<DeliveryView, "qty" | "reception">): string {
  const c = deliveryCount(d);
  if (!c || !d.reception) return "Sin recibir";
  const parts = [`${n(d.reception.received)} de ${n(d.qty)} u.`];
  if (c.shortage) parts.push(`faltan ${n(c.shortage)}`);
  if (c.extra) parts.push(`sobran ${n(c.extra)}`);
  if (c.damaged) parts.push(`${n(c.damaged)} ${c.damaged === 1 ? "dañada" : "dañadas"}`);
  if (d.reception.courtesy) parts.push(`${n(d.reception.courtesy)} de cortesía`);
  if (!c.shortage && !c.damaged && !c.extra) parts.push("completo");
  return parts.join(" · ");
}

// ─── Aviso de reposición ───

/** Por cada entrega ya contada con diferencias: "entrega 2: faltaron 20 y 5 llegaron dañadas". */
export function replaceLines(deliveries: readonly Pick<DeliveryView, "number" | "qty" | "reception">[]): string[] {
  const out: string[] = [];
  for (const d of [...deliveries].sort((a, b) => a.number - b.number)) {
    const c = deliveryCount(d);
    if (!c || (!c.shortage && !c.damaged)) continue;
    const parts = [c.shortage ? `${c.shortage === 1 ? "faltó" : "faltaron"} ${n(c.shortage)}` : "", c.damaged ? `${n(c.damaged)} ${c.damaged === 1 ? "llegó dañada" : "llegaron dañadas"}` : ""].filter(Boolean);
    out.push(`entrega ${d.number}: ${parts.join(" y ")}`);
  }
  return out;
}

/**
 * El aviso al laboratorio de lo que faltó o llegó dañado, para pegarlo en WhatsApp (el laboratorio también lo ve
 * en su orden). null si no hay nada por reponer.
 */
export function replaceNotice(
  order: Pick<LabPurchase, "code" | "product">, deliveries: readonly Pick<DeliveryView, "number" | "qty" | "lot" | "reception">[], p: Pick<OrderProgress, "to_replace">,
): string | null {
  if (!(p.to_replace > 0)) return null;
  const lines = [`Aviso de Miranova · ${[order.code, order.product].filter(Boolean).join(" ")}`];
  for (const d of [...deliveries].sort((a, b) => a.number - b.number)) {
    const c = deliveryCount(d);
    if (!c || !d.reception || (!c.shortage && !c.damaged)) continue;
    const diff = [c.shortage ? `${c.shortage === 1 ? "faltó" : "faltaron"} ${n(c.shortage)}` : "", c.damaged ? `${n(c.damaged)} ${c.damaged === 1 ? "llegó dañada" : "llegaron dañadas"}` : ""].filter(Boolean).join(" y ");
    lines.push(`Entrega ${d.number} (lote ${d.lot}), contada por la bodega el ${dayLabel(d.reception.arrived_at)}: llegaron ${n(d.reception.received)} de ${n(d.qty)} u.; ${diff}.`);
  }
  lines.push(`Por reponer en la siguiente entrega: ${n(p.to_replace)} u.`);
  return lines.join("\n");
}

/** Un rótulo por caja de una entrega (hasta 200): "Caja 3 de 10". */
export function boxLabels(d: Pick<LabDelivery, "boxes">): { n: number; of: number }[] {
  const of = Math.max(1, Math.min(200, d.boxes));
  return Array.from({ length: of }, (_, i) => ({ n: i + 1, of: d.boxes }));
}
