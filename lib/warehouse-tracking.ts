// Seguimiento de una bodega propia (hoy, la de Alex en El Salvador). La persona de la bodega trabaja en Drop;
// aquí solo se lee en qué paso va cada pedido y se avisa lo que falta: generar la guía, que la paquetera
// recolecte y marcar la devolución. Cuando el paso se hace en Drop, el pedido sale solo de la lista en la
// siguiente sincronización. Drop no informa si la guía se imprimió o si el paquete se empacó.
// Sin base de datos ni Next: sirve en servidor, cliente y pruebas.

import { cutLabel } from "./dispatch-report.ts";
import type { PendingReturn } from "./returns.ts";
import { LATE_DISPATCH_HOURS, UNDISPATCHED_CODES } from "./status.ts";
import type { WarehousePoint } from "./warehouses.ts";

const HOUR = 3_600_000;

export type StepId = "guide" | "pickup" | "return";
export const STEPS: { id: StepId; label: string; action: string; lateHours: number; limit: string; hint: string }[] = [
  {
    id: "guide", label: "Sin guía", action: "Generar la guía", lateHours: LATE_DISPATCH_HOURS, limit: `${LATE_DISPATCH_HOURS} horas`,
    hint: "Desde que se creó la orden hasta que se genera la guía en Drop",
  },
  {
    id: "pickup", label: "Guía lista, sin recolectar", action: "Entregar a la paquetera", lateHours: 48, limit: "48 horas",
    hint: "Desde que se generó la guía hasta que la paquetera la marca Recolectado",
  },
  {
    // más corto que el plazo de Devoluciones pendientes (lib/returns.ts), que mide cuándo reclamarle a la paquetera:
    // aquí se le pregunta a la bodega si ya volvió, y la mitad vuelve en unos 10 días
    id: "return", label: "No entregado, sin devolución", action: "Marcar la devolución", lateHours: 15 * 24, limit: "15 días",
    hint: "Desde No entregado hasta que Drop registra la devolución",
  },
];
export const stepById = (id: StepId) => STEPS.find((s) => s.id === id)!;
export const isStep = (v: unknown): v is StepId => STEPS.some((s) => s.id === v);

/** Con guía y sin recolectar: "Orden despachada" (guía creada) o "Registrado en courier". */
const PICKUP_CODES = ["fulfilled", "-1", "1"];
/** Estados de Drop que se leen para el seguimiento (lo no entregado sale de pending_returns). */
export const TRACKED_CODES = [...UNDISPATCHED_CODES, ...PICKUP_CODES];

export type TrackedOrder = {
  id: string;
  external_id: string;
  carrier: string | null;
  tracking_number: string | null;
  status_code: string | null;
  ordered_at: string | null;
  /** orderInfo.statusTimeline de Drop: [{ label, status, occurredAt }] */
  timeline: unknown;
};

/** Un pedido con un paso pendiente. Sin datos del cliente final ni montos: también lo ve la bodega. */
export type StepRow = {
  id: string;
  order: string;
  step: StepId;
  carrier: string | null;
  guide: string | null;
  /** Último paso que se ve en Drop. */
  last: string;
  hours: number;
  late: boolean;
};

type Event = { status: string; label: string; at: number };
function events(timeline: unknown): Event[] {
  if (!Array.isArray(timeline)) return [];
  return (timeline as { status?: unknown; label?: unknown; occurredAt?: unknown }[]).flatMap((e) => {
    const at = Date.parse(String(e?.occurredAt ?? ""));
    return Number.isFinite(at) ? [{ status: String(e.status ?? ""), label: String(e.label ?? ""), at }] : [];
  });
}

/** Desde cuándo tiene guía (la última vez que se generó); null si la línea de tiempo no lo dice. */
function guideAt(ev: readonly Event[]): number | null {
  const at = ev.filter((e) => e.status === "fulfilled" || /orden despachada/i.test(e.label)).map((e) => e.at);
  return at.length ? Math.max(...at) : null;
}

const row = (r: Omit<StepRow, "hours" | "late">, since: number, now: number): StepRow => {
  const hours = Math.max(0, Math.floor((now - since) / HOUR));
  return { ...r, hours, late: hours >= stepById(r.step).lateHours };
};

/** Los pedidos con un paso pendiente, en el orden de los pasos y con lo que más lleva esperando primero. */
export function pendingSteps(orders: readonly TrackedOrder[], returns: readonly PendingReturn[], now: number): StepRow[] {
  const out: StepRow[] = [];
  for (const o of orders) {
    const ordered = Date.parse(o.ordered_at ?? "");
    const base = { id: o.id, order: o.external_id, carrier: o.carrier, guide: o.tracking_number?.trim() || null };
    if (UNDISPATCHED_CODES.includes(o.status_code ?? "")) {
      if (Number.isFinite(ordered)) out.push(row({ ...base, step: "guide", last: "Orden registrada" }, ordered, now));
    } else if (PICKUP_CODES.includes(o.status_code ?? "")) {
      const ev = events(o.timeline);
      const since = guideAt(ev) ?? ordered;
      // ya la recolectaron, aunque el estado haya vuelto a "Registrado"
      if (!Number.isFinite(since) || ev.some((e) => e.status === "2" && e.at >= since)) continue;
      out.push(row({ ...base, step: "pickup", last: o.status_code === "1" ? "Registrado en courier" : "Guía generada" }, since, now));
    }
  }
  for (const r of returns) {
    const since = Date.parse(r.failed_at);
    if (!Number.isFinite(since)) continue;
    out.push(row({ id: r.id, order: r.external_id, step: "return", carrier: r.carrier, guide: r.tracking_number?.trim() || null, last: "No entregado" }, since, now));
  }
  const at = (s: StepId) => STEPS.findIndex((x) => x.id === s);
  return out.sort((a, b) => at(a.step) - at(b.step) || b.hours - a.hours || a.order.localeCompare(b.order));
}

export type StepCount = { total: number; late: number };
export function countSteps(rows: readonly StepRow[]): Record<StepId, StepCount> {
  const of = (id: StepId) => {
    const mine = rows.filter((r) => r.step === id);
    return { total: mine.length, late: mine.filter((r) => r.late).length };
  };
  return { guide: of("guide"), pickup: of("pickup"), return: of("return") };
}

export type CarrierDelay = { carrier: string; pickup: number; return: number };
/** Atrasos que dependen de la paquetera (sin recolectar y sin devolver), de la que más tiene a la que menos. */
export function delaysByCarrier(rows: readonly StepRow[]): CarrierDelay[] {
  const m = new Map<string, CarrierDelay>();
  for (const r of rows) {
    if (!r.late || r.step === "guide") continue;
    const carrier = r.carrier ?? "Sin paquetera";
    const c = m.get(carrier) ?? { carrier, pickup: 0, return: 0 };
    c[r.step]++;
    m.set(carrier, c);
  }
  return [...m.values()].sort((a, b) => b.pickup + b.return - (a.pickup + a.return) || a.carrier.localeCompare(b.carrier));
}

/** 40 → "40 h", 75 → "3 días" */
export const waitText = (hours: number) => (hours < 48 ? `${hours} h` : `${Math.floor(hours / 24)} días`);

/** Un traslado que ya debía haber llegado y la bodega no ha confirmado. */
export type LateArrival = { transfer_id: string; code: string; units: number; shipped_at: string | null; days: number };

/** "A", "A y B", "A, B y C" */
const listText = (xs: readonly string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} y ${xs[xs.length - 1]}`);

/** El aviso para el grupo de WhatsApp de la bodega: solo lo atrasado. Lo manda una persona. */
export function trackingMessage(name: string, count: Record<StepId, StepCount>, arrivals: readonly LateArrival[], opts: { now: number; tz: string; url: string }): string {
  const n = (v: number) => v.toLocaleString("en-US");
  const orders = (v: number) => (v === 1 ? "1 pedido lleva" : `${n(v)} pedidos llevan`);
  const parts: string[] = [];
  if (count.guide.late) parts.push(`*Sin guía:* ${orders(count.guide.late)} más de ${stepById("guide").limit}. Genera la guía en Drop.`);
  if (count.pickup.late) parts.push(`*Guía lista, sin recolectar:* ${orders(count.pickup.late)} más de ${stepById("pickup").limit}. ¿Ya se entregó a la paquetera?`);
  if (count.return.late) parts.push(`*No entregados, sin devolución en Drop:* ${orders(count.return.late)} más de ${stepById("return").limit}. Lo que ya volvió, márcalo en Drop; si no te aparece la opción, avísanos.`);
  if (arrivals.length) parts.push(`*Mercadería:* confirma en Miranova si ya llegó ${listText(arrivals.map((a) => a.code))}.`);
  const head = `*Pendientes — ${name}*\n${cutLabel(opts.now, opts.tz)}`;
  if (!parts.length) return `${head}\n\nTodo al día, no hay nada atrasado.`;
  return [head, ...parts, `Lista completa: ${opts.url}`].join("\n\n");
}

/**
 * Las bodegas propias que se pueden seguir: activas y la única de su país que despacha en Drop como bodega del
 * proveedor. Con dos en el mismo país Drop no dice de cuál sale cada pedido, y una vería los de la otra.
 */
export function trackablePoints<P extends WarehousePoint>(points: readonly P[]): P[] {
  const own = points.filter((p) => p.active && p.drop_warehouse === "vendor");
  return own.filter((p) => own.filter((x) => x.country === p.country).length === 1);
}
