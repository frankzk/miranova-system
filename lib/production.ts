// Órdenes de producción con el laboratorio (Altamira): la compra a laboratorio (lib/lab-purchases.ts) con su
// ficha técnica y sus entregas parciales, cada una con lote, cajas y fotos. Las entregas van a la bodega de
// Guatemala (Drop Guatemala), que las recibe y cuenta, o directo a Honduras con Raulito, donde se reciben como un
// traslado. De lo que falta o llega dañado, Miranova decide si se repone ya, en la siguiente orden o no se cobra. Lo
// que sigue a El Salvador no se cuenta en Guatemala: lo cuenta su bodega. La cortesía (unidades de
// regalo) no la pide Miranova: la registra el laboratorio al entregar y se reparte sola; solo la ven Miranova y el
// laboratorio (los demás ven el total). Si el laboratorio puede
// o no producir algo se conversa por WhatsApp, no aquí. Sin base de datos ni Next: sirve en servidor, cliente y
// pruebas.

import { LAB_DESTINATIONS, type Distribution, type LabDestination, type LabPurchase } from "./lab-purchases.ts";
import { dayLabel, defaultOrigin, HUB_COUNTRY, isDay, type TransferPoint } from "./transfers.ts";

/** Lo que cobra Raulito por unidad en la ruta directa del laboratorio a Honduras, en quetzales. */
export const RAULITO_GTQ_PER_UNIT = 5;
export const RAULITO = "Raulito";
/** Países a los que el laboratorio manda directo (sin pasar por la bodega de Guatemala). */
export const DIRECT_COUNTRIES: readonly string[] = ["HN"];
/**
 * Países cuyas unidades pasan por la bodega de Guatemala sin contarse ahí: las cuenta la bodega del país. Es un periodo
 * de prueba (dic 2026); con la lista vacía, la bodega de Guatemala vuelve a contar todo.
 */
export const UNCOUNTED_COUNTRIES: readonly string[] = ["SV"];

/** Qué se hace con lo que faltó o llegó dañado. Lo decide Miranova según la urgencia. */
export const REPLACE_MODES = [
  { id: "now", label: "Reponer ya", say: "se repone ya" },
  { id: "next", label: "En la siguiente orden", say: "va en la siguiente orden" },
  { id: "waived", label: "No se cobra ni se produce", say: "no se cobra" },
] as const;
export type ReplaceMode = (typeof REPLACE_MODES)[number]["id"];
export const isReplaceMode = (v: unknown): v is ReplaceMode => REPLACE_MODES.some((m) => m.id === v);
export const replaceMode = (id: ReplaceMode | null | undefined) => REPLACE_MODES.find((m) => m.id === id) ?? null;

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
  /** De `qty`, las que siguen a otro país sin contarse en la bodega de Guatemala. */
  through_qty?: number;
  /** De la cortesía, la que sigue a El Salvador sin contarse en Guatemala. */
  through_courtesy?: number;
  /** Por qué el laboratorio entregó menos de lo pedido. */
  partial_reason?: string | null;
  /** Cuándo avisó la bodega que ya le llegó, y si fue después de las 3 pm. */
  landed_at?: string | null;
  late_arrival?: boolean;
  /** El día en que se contó. */
  counted_on?: string | null;
  /** Qué se hace con lo que faltó o llegó dañado (null: sin decidir). */
  replace_mode?: ReplaceMode | null;
  replace_at?: string | null;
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

/** Lo que faltó o llegó dañado de una entrega. */
export const deliveryDiff = (d: Pick<DeliveryView, "qty" | "reception">) => { const c = deliveryCount(d); return c ? c.shortage + c.damaged : 0; };

/**
 * Lo mismo, como lo ve quien cuenta: el total de unidades (la cortesía va incluida, sin decirlo) y sin lo que sigue a
 * otro país, que no se cuenta aquí. `replace`: dañadas más faltantes.
 */
export type HandCount = { sent: number; through: number; received: number; damaged: number; missing: number; extra: number; good: number; replace: number };
type Sent = Pick<DeliveryView, "qty" | "courtesy_qty" | "through_qty" | "through_courtesy">;
/** Lo que pasa a otro país sin contarse aquí: lo pedido y su cortesía. */
export const passing = (d: Pick<Sent, "through_qty" | "through_courtesy">) => (d.through_qty ?? 0) + (d.through_courtesy ?? 0);
export const handSent = (d: Sent) => d.qty + d.courtesy_qty - passing(d);
export function handCount(d: Sent & Pick<DeliveryView, "reception">): HandCount | null {
  const r = d.reception;
  if (!r) return null;
  const sent = handSent(d), through = passing(d);
  const received = Math.max(0, r.received - (d.through_qty ?? 0)) + Math.max(0, r.courtesy - (d.through_courtesy ?? 0));
  const missing = Math.max(0, sent - received);
  return { sent, through, received, damaged: r.damaged, missing, extra: Math.max(0, received - sent), good: Math.max(0, received - r.damaged), replace: missing + r.damaged };
}

/**
 * El total que contó la bodega, separado en lo pedido y la cortesía: la cortesía se da por completa y lo que falte se
 * le descuenta a lo pedido, que es lo que el laboratorio repone.
 */
export function splitCount(received: number, damaged: number, d: Sent): { received_qty: number; courtesy_received: number } {
  const past = d.through_courtesy ?? 0;
  const ordered = Math.min(received, Math.max(received - (d.courtesy_qty - past), damaged));
  return { received_qty: ordered + (d.through_qty ?? 0), courtesy_received: received - ordered + past };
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
  /** Lo que el laboratorio todavía debe entregar: lo solicitado menos lo bueno recibido, lo que va en camino y lo que ya no se cobra. */
  pending: number;
  /** De lo pendiente, lo que es reposición de faltante o de dañadas. */
  to_replace: number;
  /** De esa reposición, la que puede ir en la siguiente orden y la que Miranova todavía no decide. */
  replace_next: number;
  replace_open: number;
  /** Lo que faltó o llegó dañado y ya no se produce ni se cobra. */
  waived: number;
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
export function orderProgress(order: Pick<LabPurchase, "qty_requested" | "qty_courtesy">, deliveries: readonly Pick<DeliveryView, "qty" | "courtesy_qty" | "reception" | "replace_mode">[]): OrderProgress {
  const p = { dispatched: 0, in_transit: 0, good: 0, shortage: 0, damaged: 0, courtesy_dispatched: 0, courtesy_received: 0 };
  let waived = 0, next = 0, now = 0;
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
    const diff = c.shortage + c.damaged;
    if (d.replace_mode === "waived") waived += diff;
    else if (d.replace_mode === "next") next += diff;
    else if (d.replace_mode === "now") now += diff;
  }
  const lost = Math.max(0, order.qty_requested - p.good - p.in_transit);
  const pending = Math.max(0, lost - waived);
  const to_replace = Math.min(pending, p.shortage + p.damaged - waived);
  // lo que ya se repuso se descuenta primero de lo más urgente
  const replace_next = Math.min(to_replace, next);
  return {
    requested: order.qty_requested, ...p, pending, to_replace, replace_next, replace_open: Math.max(0, to_replace - replace_next - now), waived: Math.min(waived, lost),
    courtesy_promised: order.qty_courtesy, complete: pending === 0 && p.in_transit === 0 && deliveries.length > 0,
  };
}

/** Lo que falta entregar de lo pedido, sin contar la reposición que va en la siguiente orden. */
export const owedNow = (p: Pick<OrderProgress, "pending" | "replace_next">) => p.pending - p.replace_next;

/**
 * Lo que le falta a la bodega de Guatemala de una orden: lo que el laboratorio todavía no manda (sin lo que va directo a
 * otro país) y lo que tiene que reponer de lo que ella contó.
 */
export function hubOwed(o: Pick<LabPurchase, "distribution"> & { progress: Pick<OrderProgress, "pending" | "to_replace">; deliveries: readonly Pick<DeliveryView, "qty" | "transfer_id" | "reception" | "replace_mode">[] }): { missing: number; replace: number } {
  const direct = countryAllocation(o.distribution).filter((a) => DIRECT_COUNTRIES.includes(a.country)).reduce((s, a) => s + a.qty, 0);
  const sent = o.deliveries.filter((d) => d.transfer_id).reduce((s, d) => s + d.qty, 0);
  const diff = o.deliveries.filter((d) => !d.transfer_id && d.replace_mode !== "waived").reduce((s, d) => s + deliveryDiff(d), 0);
  return { missing: Math.max(0, o.progress.pending - o.progress.to_replace - Math.max(0, direct - sent)), replace: Math.min(o.progress.to_replace, diff) };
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
 * A qué país le toca la cortesía: toda al que más unidades pidió; si varios empatan en el primer lugar, por partes
 * iguales entre ellos (la unidad que no se puede partir va al primero en el orden del reparto). Sin reparto todavía, no
 * se asigna.
 */
export function courtesyByCountry(countries: readonly { country: string; qty: number }[], courtesy: number): Record<string, number> {
  const out: Record<string, number> = {};
  if (!(courtesy > 0) || !countries.length) return out;
  const top = Math.max(...countries.map((x) => x.qty)), winners = countries.filter((x) => x.qty === top);
  const each = Math.floor(courtesy / winners.length), left = courtesy - each * winners.length;
  for (const [i, w] of winners.entries()) if (each + (i < left ? 1 : 0) > 0) out[w.country] = each + (i < left ? 1 : 0);
  return out;
}

/** Lo de cada país, a la cuenta de ese país que más unidades pidió. */
function toAccounts(distribution: Distribution, byCountry: Readonly<Record<string, number>>): Distribution {
  const out: Distribution = {};
  for (const [country, qty] of Object.entries(byCountry)) {
    const mine = LAB_DESTINATIONS.filter((d) => accountCountry(d.id) === country && (distribution[d.id] ?? 0) > 0).sort((a, b) => distribution[b.id]! - distribution[a.id]!);
    if (mine[0] && qty > 0) out[mine[0].id] = qty;
  }
  return out;
}

/** La cortesía repartida por cuenta (courtesyByCountry). */
export const courtesySplit = (distribution: Distribution, courtesy: number): Distribution => toAccounts(distribution, courtesyByCountry(countryAllocation(distribution), courtesy));

/**
 * La cortesía de una entrega, separada como viaja: `direct` va a Honduras con Raulito y `hub` llega a la bodega de
 * Guatemala; de esa, `through` sigue a El Salvador sin contarse. Si algo no va en esta entrega, su cortesía se queda en
 * Guatemala y sale después. Si todo va directo, la cortesía va con lo directo.
 */
export function deliveryGift(countries: readonly { country: string; qty: number }[], courtesy: number, going: { hub: number; through: number; direct: number }): { hub: number; through: number; direct: number } {
  if (!(courtesy > 0)) return { hub: 0, through: 0, direct: 0 };
  if (going.hub + going.through <= 0) return { hub: 0, through: 0, direct: courtesy };
  const share = courtesyByCountry(countries, courtesy), of = (list: readonly string[]) => list.reduce((s, c) => s + (share[c] ?? 0), 0);
  const direct = going.direct > 0 ? of(DIRECT_COUNTRIES) : 0;
  return { hub: courtesy - direct, through: going.through > 0 ? of(UNCOUNTED_COUNTRIES) : 0, direct };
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

/** La cortesía que viajó directo a otro país. */
export const directCourtesy = (deliveries: readonly Pick<DeliveryView, "courtesy_qty" | "transfer_id">[]) => deliveries.reduce((s, d) => s + (d.transfer_id ? d.courtesy_qty : 0), 0);

/**
 * A quién le toca la cortesía que está en la bodega de Guatemala: lo suyo de toda la cortesía de la orden, menos lo que
 * Honduras ya recibió directo.
 */
export function hubGift(distribution: Distribution, hub: number, direct: number): Distribution {
  const countries = countryAllocation(distribution), away = DIRECT_COUNTRIES[0];
  const all = courtesyByCountry(countries, hub + direct), left = (all[away] ?? 0) - direct;
  // si le llegó directo más de lo que le tocaba, lo de Guatemala es de los demás
  return toAccounts(distribution, left >= 0 ? { ...all, [away]: left } : courtesyByCountry(countries.filter((c) => c.country !== away), hub));
}

/** La cortesía de la orden por cuenta, venga por Guatemala o directo. */
export function orderGift(distribution: Distribution, deliveries: readonly Pick<DeliveryView, "courtesy_qty" | "reception" | "transfer_id">[]): Distribution {
  const direct = directCourtesy(deliveries);
  return withCourtesy(hubGift(distribution, hubCourtesy(deliveries), direct), toAccounts(distribution, { [DIRECT_COUNTRIES[0]]: direct }));
}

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

/** "Salió el 22 dic 2026", o "Sale el 24 dic 2026" si ese día todavía no llega. */
export const sailText = (day: string, today: string) => `${day > today ? "Sale" : "Salió"} el ${dayLabel(day)}`;

/**
 * Desde qué día se puede registrar que llegó una entrega: una semana antes de la fecha en que el laboratorio dijo que
 * salía (a veces la registra después de mandarla), sin pasar de cuando se pidió la orden.
 */
export function arrivalFloor(d: Pick<LabDelivery, "dispatched_at">, requested_at: string): string {
  const week = plusDays(d.dispatched_at, -7);
  return week > requested_at ? week : requested_at;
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

/** De lo que falta entregar de un producto, cuánto va a cada lado. */
export type DeliveryPlan = {
  pending: number;
  /** De eso, lo que se espera en esta entrega: sin la reposición que puede ir en la siguiente orden. */
  expected: number;
  /** Se queda en la bodega de Guatemala, que lo cuenta (null: no hay a dónde entregarlo). */
  hub: { dest: DeliveryDest; units: number } | null;
  /** Pasa por la bodega de Guatemala sin contarse y sigue a El Salvador. */
  through: number;
  /** Directo a Honduras con Raulito. */
  direct: { dest: DeliveryDest; units: number } | null;
  /** Lo pedido por país: con eso se reparte la cortesía. */
  countries: { country: string; qty: number }[];
};

export function deliveryPlan(order: Pick<LabPurchase, "distribution"> & { progress: Pick<OrderProgress, "pending" | "replace_next">; deliveries: readonly Pick<DeliveryView, "transfer_id" | "through_qty">[] }, dests: readonly DeliveryDest[]): DeliveryPlan {
  const pending = order.progress.pending;
  const hub = dests.find((d) => !d.direct) ?? null;
  // si faltan dos bodegas de Honduras, va primero a la que más le falta
  const direct = dests.filter((d) => d.direct).sort((a, b) => (b.left ?? 0) - (a.left ?? 0))[0] ?? null;
  const straight = Math.min(pending, direct?.left ?? 0);
  const rest = pending - straight;
  const toPass = LAB_DESTINATIONS.reduce((s, d) => s + (UNCOUNTED_COUNTRIES.includes(accountCountry(d.id)) ? order.distribution[d.id] ?? 0 : 0), 0);
  const passed = order.deliveries.reduce((s, d) => s + (d.transfer_id ? 0 : d.through_qty ?? 0), 0);
  const through = hub ? Math.max(0, Math.min(rest, toPass - passed)) : 0;
  return { pending, expected: owedNow(order.progress), hub: hub && { dest: hub, units: rest - through }, through, direct: direct && { dest: direct, units: straight }, countries: countryAllocation(order.distribution) };
}

export type DeliveryFields = Pick<LabDelivery, "qty" | "courtesy_qty" | "lot" | "boxes" | "expires_on" | "dest_point_id" | "dispatched_at" | "eta" | "carrier" | "note"> & { through_qty: number; through_courtesy: number; partial_reason: string | null };
/** Lo que escribe el laboratorio de cada producto: unidades por destino, cortesía, lote, cajas y vencimiento. */
export type DeliveryInput = { hub?: string; through?: string; direct?: string; courtesy?: string; lot?: string; boxes?: string; direct_boxes?: string; expires?: string };
export type DeliveryOrder = { id: string; product: string; requested_at: string; plan: DeliveryPlan; /** Lo que debe de otra orden: se puede mandar aquí, pero no hace falta para que esta quede completa. */ extra?: boolean };

/** Los productos que quedan por empacar si se manda solo esto: "300 u. de Digescan". */
export const missingToPack = (rows: readonly { product: string; expected: number; sent: number; extra?: boolean }[]) =>
  rows.filter((r) => !r.extra && r.sent < r.expected).map((r) => ({ product: r.product, units: r.expected - r.sent, none: r.sent === 0 }));

/**
 * Valida una entrega del laboratorio con uno o varios productos, que se registra una sola vez. De cada producto:
 * unidades por destino (la bodega de Guatemala, lo que sigue a El Salvador y lo directo a Honduras), lote y cajas; el
 * vencimiento es opcional. Para todo: la foto de la caja abierta y la de la caja sellada, la fecha de salida y, directo a
 * Honduras, la de llegada. Si va menos de lo pedido, hay que decir por qué. Cada destino queda como una entrega aparte.
 */
export function cleanDeliveries(
  input: { lines: Readonly<Record<string, DeliveryInput>>; dispatched_at?: string; direct_at?: string; eta?: string; note?: string; reason?: string; open: number; sealed: number; photos?: number },
  ctx: { orders: readonly DeliveryOrder[]; today: string },
): { ok: true; rows: { order: DeliveryOrder; dest: DeliveryDest; row: DeliveryFields }[]; incomplete: { product: string; units: number }[] } | { ok: false; msg: string } {
  const bad = (msg: string) => ({ ok: false as const, msg });
  const several = ctx.orders.length > 1;
  const note = (input.note ?? "").trim().slice(0, 500) || null, reason = text(input.reason, 300);
  const last = plusDays(ctx.today, MAX_DAYS_AHEAD);
  const day = (v: string | undefined, what: string): { ok: true; day: string } | { ok: false; msg: string } => {
    const d = (v ?? "").trim();
    if (!isDay(d)) return bad(`Escribe la fecha en que sale${what}.`);
    return d > last ? bad(`La fecha de salida puede ser hasta ${MAX_DAYS_AHEAD} días después de hoy.`) : { ok: true, day: d };
  };
  const rows: { order: DeliveryOrder; dest: DeliveryDest; row: DeliveryFields }[] = [];
  const sent: { product: string; expected: number; sent: number; extra?: boolean }[] = [];
  for (const o of ctx.orders) {
    const l = input.lines[o.id] ?? {}, of = several ? ` de ${o.product}` : "";
    const [hub, through, direct, courtesy] = [int(l.hub), int(l.through), int(l.direct), int(l.courtesy)];
    if (hub === "bad" || through === "bad" || direct === "bad") return bad(`Revisa las unidades${of}: números enteros.`);
    if (courtesy === "bad") return bad(`Revisa la cortesía${of}: un número entero (vacío si no hay).`);
    const here = (hub ?? 0) + (through ?? 0), away = direct ?? 0, units = here + away;
    sent.push({ product: o.product, expected: o.plan.expected, sent: units, extra: o.extra });
    if (!units) {
      if (courtesy) return bad(`Escribe cuántas unidades van${of}, además de la cortesía.`);
      continue;
    }
    if (units > o.plan.pending) {
      return bad(o.plan.pending > 0 ? `Solo faltan ${n(o.plan.pending)} unidades por entregar${of}. Si van unidades de regalo, ponlas en cortesía.` : `Ya no faltan unidades por entregar${of}.`);
    }
    if (here && !o.plan.hub) return bad("No hay una bodega en Guatemala a donde entregar: avísale a Miranova.");
    if (away && !o.plan.direct) return bad(`Nada${of} va directo a Honduras.`);
    if (away > (o.plan.direct?.dest.left ?? 0)) return bad(`A ${o.plan.direct!.dest.name} solo le faltan ${n(o.plan.direct!.dest.left ?? 0)} unidades${of}.`);
    const lot = text(l.lot, 60);
    if (!lot) return bad(`Escribe el número de lote${of}.`);
    const expires_on = (l.expires ?? "").trim() || null;
    if (expires_on && !isDay(expires_on)) return bad(`Revisa la fecha de vencimiento${of}.`);
    const gift = deliveryGift(o.plan.countries, courtesy ?? 0, { hub: hub ?? 0, through: through ?? 0, direct: away });
    const parts = [
      ...(here ? [{ dest: o.plan.hub!.dest, qty: here, through_qty: through ?? 0, courtesy_qty: gift.hub, through_courtesy: gift.through, boxes: int(l.boxes), out: day(input.dispatched_at, ""), eta: null as string | null }] : []),
      ...(away ? [{ dest: o.plan.direct!.dest, qty: away, through_qty: 0, courtesy_qty: gift.direct, through_courtesy: 0, boxes: int(l.direct_boxes), out: day(input.direct_at || input.dispatched_at, " a Honduras"), eta: (input.eta ?? "").trim() || null }] : []),
    ];
    for (const x of parts) {
      const to = parts.length > 1 ? ` para ${x.dest.direct ? "Honduras" : "la bodega de Guatemala"}` : "";
      if (x.boxes === "bad" || !x.boxes) return bad(`Escribe en cuántas cajas va lo${of || " que mandas"}${to}.`);
      if (x.boxes > 2000) return bad(`Revisa el número de cajas${of}.`);
      if (!x.out.ok) return x.out;
      if (x.out.day < o.requested_at) return bad("La fecha de salida no puede ser antes de la solicitud de la orden.");
      if (expires_on && expires_on <= x.out.day) return bad(`La fecha de vencimiento${of} ya pasó: revísala.`);
      if (x.dest.direct) {
        if (!x.eta || !isDay(x.eta)) return bad(`Escribe la fecha estimada de llegada a ${x.dest.name}.`);
        if (x.eta < x.out.day) return bad("La llegada estimada no puede ser antes de la salida.");
      }
      rows.push({ order: o, dest: x.dest, row: {
        qty: x.qty, through_qty: x.through_qty, courtesy_qty: x.courtesy_qty, through_courtesy: x.through_courtesy, lot, boxes: x.boxes, expires_on, dest_point_id: x.dest.point_id,
        dispatched_at: x.out.day, eta: x.eta, carrier: x.dest.direct ? RAULITO : null, note, partial_reason: null,
      } });
    }
  }
  if (!rows.length) return bad("Escribe cuántas unidades van en esta entrega.");
  const incomplete = missingToPack(sent);
  if (incomplete.length && reason.length < 3) return bad(`Falta empacar ${incomplete.map((x) => `${n(x.units)} u. de ${x.product}`).join(" y ")}. Si lo mandas así, escribe el motivo.`);
  if (!input.open) return bad("Falta la foto de la caja abierta, donde se vea cómo va empacado el producto.");
  if (!input.sealed) return bad("Falta la foto de la caja sellada, donde se lea el rótulo.");
  if (input.open + input.sealed + (input.photos ?? 0) > MAX_LAB_PHOTOS) return bad(`Máximo ${MAX_LAB_PHOTOS} fotos por entrega.`);
  return { ok: true, rows: rows.map((r) => ({ ...r, row: { ...r.row, partial_reason: incomplete.length ? reason : null } })), incomplete };
}

/** Lo que cuesta la ruta directa con Raulito: Q5 por cada unidad que lleva (también las de cortesía). */
export const raulitoCost = (d: Pick<LabDelivery, "qty" | "courtesy_qty">) => (d.qty + d.courtesy_qty) * RAULITO_GTQ_PER_UNIT;

export type ReceptionFields = Pick<LabDelivery, "received_at" | "received_qty" | "damaged_qty" | "courtesy_received" | "received_note"> & { counted_on: string; late_arrival: boolean };

/**
 * Valida lo que contó la bodega de Guatemala al recibir una entrega: cuántas llegaron en total (0 si no llegó ninguna) y
 * cuántas dañadas, con al menos una foto, el día en que llegó y el día en que se contó (el mismo o uno después). Lo que
 * cuenta la bodega es lo que vale. Lo que sigue a otro país no se cuenta.
 */
export function cleanLabReception(
  input: { received?: string; damaged?: string; arrived_at?: string; counted_on?: string; late?: boolean; note?: string; photos: number },
  ctx: { from: string; today: string; delivery: Sent },
): { ok: true; row: ReceptionFields } | { ok: false; msg: string } {
  const nothing = handSent(ctx.delivery) === 0;
  const received = int(input.received) ?? (nothing ? 0 : null);
  if (received === "bad" || received === null) return { ok: false, msg: "Escribe cuántas unidades llegaron (0 si no llegó ninguna)." };
  const damaged = int(input.damaged);
  if (damaged === "bad") return { ok: false, msg: "Revisa las dañadas: un número entero." };
  if ((damaged ?? 0) > received) return { ok: false, msg: "No pueden ser más dañadas que recibidas." };
  const arrived = (input.arrived_at ?? "").trim();
  if (!isDay(arrived)) return { ok: false, msg: "Escribe la fecha en que llegó." };
  if (arrived > ctx.today) return { ok: false, msg: "La fecha de llegada no puede ser futura." };
  if (arrived < ctx.from) return { ok: false, msg: `Revisa la fecha en que llegó: la orden se pidió después (${dayLabel(ctx.from)}).` };
  const counted_on = (input.counted_on ?? "").trim() || ctx.today;
  if (!isDay(counted_on)) return { ok: false, msg: "Escribe la fecha en que lo contaste." };
  if (counted_on > ctx.today) return { ok: false, msg: "La fecha del conteo no puede ser futura." };
  if (counted_on < arrived) return { ok: false, msg: "No se pudo contar antes de que llegara: revisa las fechas." };
  if (input.photos < MIN_LAB_PHOTOS) return { ok: false, msg: "Sube al menos una foto de lo que recibiste." };
  return { ok: true, row: {
    received_at: arrived, damaged_qty: damaged ?? 0, ...splitCount(received, damaged ?? 0, ctx.delivery), received_note: (input.note ?? "").trim().slice(0, 500) || null, counted_on, late_arrival: !!input.late,
  } };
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

/** Lo mismo para quien cuenta (sin decir de la cortesía): "520 de 550 u. · faltan 30 · 20 dañadas". */
export function countText(d: Sent & Pick<DeliveryView, "reception">): string {
  const c = handCount(d);
  if (!c) return "Sin contar";
  if (!c.sent) return `${n(c.through)} u. siguen a El Salvador, sin contar`;
  const parts = [`${n(c.received)} de ${n(c.sent)} u.`];
  if (c.missing) parts.push(`${c.missing === 1 ? "falta" : "faltan"} ${n(c.missing)}`);
  if (c.extra) parts.push(`sobran ${n(c.extra)}`);
  if (c.damaged) parts.push(`${n(c.damaged)} ${c.damaged === 1 ? "dañada" : "dañadas"}`);
  if (!c.missing && !c.damaged && !c.extra) parts.push("completo");
  return parts.join(" · ");
}

// ─── Aviso de reposición ───

/** Por cada entrega ya contada con diferencias que todavía se reponen: "entrega 2: faltaron 20 y 5 llegaron dañadas". */
export function replaceLines(deliveries: readonly Pick<DeliveryView, "number" | "qty" | "reception" | "replace_mode">[]): string[] {
  const out: string[] = [];
  for (const d of [...deliveries].sort((a, b) => a.number - b.number)) {
    const c = deliveryCount(d);
    if (!c || (!c.shortage && !c.damaged) || d.replace_mode === "waived") continue;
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
  order: Pick<LabPurchase, "code" | "product">, deliveries: readonly Pick<DeliveryView, "number" | "qty" | "lot" | "reception" | "replace_mode">[], p: Pick<OrderProgress, "to_replace" | "replace_next">,
): string | null {
  if (!(p.to_replace > 0)) return null;
  const lines = [`Aviso de Miranova · ${[order.code, order.product].filter(Boolean).join(" ")}`];
  for (const d of [...deliveries].sort((a, b) => a.number - b.number)) {
    const c = deliveryCount(d);
    if (!c || !d.reception || (!c.shortage && !c.damaged) || d.replace_mode === "waived") continue;
    const diff = [c.shortage ? `${c.shortage === 1 ? "faltó" : "faltaron"} ${n(c.shortage)}` : "", c.damaged ? `${n(c.damaged)} ${c.damaged === 1 ? "llegó dañada" : "llegaron dañadas"}` : ""].filter(Boolean).join(" y ");
    lines.push(`Entrega ${d.number} (lote ${d.lot}), contada por la bodega el ${dayLabel(d.reception.arrived_at)}: llegaron ${n(d.reception.received)} de ${n(d.qty)} u.; ${diff}.`);
  }
  const now = p.to_replace - p.replace_next;
  if (now) lines.push(`Por reponer cuanto antes: ${n(now)} u.`);
  if (p.replace_next) lines.push(`Por reponer en la siguiente orden: ${n(p.replace_next)} u.`);
  return lines.join("\n");
}

/** Un rótulo por caja de una entrega (hasta 200): "Caja 3 de 10". */
export function boxLabels(d: Pick<LabDelivery, "boxes">): { n: number; of: number }[] {
  const of = Math.max(1, Math.min(200, d.boxes));
  return Array.from({ length: of }, (_, i) => ({ n: i + 1, of: d.boxes }));
}
