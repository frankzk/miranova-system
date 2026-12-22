// La orden de producción que se arma desde las solicitudes: una sola para el laboratorio, con uno o varios productos,
// cada uno con sus unidades por destino y lo que ya hay en Guatemala. Cada producto es de una solicitud, así todo se
// sigue hasta Drop. Sin base de datos ni Next: sirve en servidor, cliente y pruebas.

import { isDay, type Distribution } from "./lab-purchases.ts";
import { distributionFor, missingUnits } from "./request-supply.ts";
import { isRequestType, type RequestLine, type RequestType } from "./store-requests.ts";

export const MAX_ORDER_LINES = 20;

/** Cómo se dice cada destino en la orden: a Honduras puede ir directo; a los demás, por la bodega de Guatemala. */
const DESTINATIONS: Record<string, string> = { HN: "Honduras SPS", SV: "Drop Guate / SV", GT: "Drop Guate" };
export const destinationLabel = (country: string, name: string = country) => DESTINATIONS[country] ?? `Drop Guate / ${name}`;
/** Los destinos que salen siempre, en este orden; los demás países, solo si la solicitud los pide. */
export const MAIN_DESTINATIONS = ["HN", "SV", "GT"] as const;

export type DraftLine = {
  request_id: string;
  product: string;
  /** Unidades por país: lo que pide la solicitud o más. */
  units: Record<string, string>;
  /** Lo que ya hay en Guatemala: solo se produce lo que falta. */
  hub: string;
  /** Tienda, si es exclusivo de una. */
  store?: string;
  price?: string;
  notes?: string;
};
export type OrderDraft = {
  request_type: string; lab_point_id: string; requested_by: string; requested_at: string; promised_at: string;
  /** «Confirmo productos, presentaciones, cantidades y destinos». */
  confirm: boolean;
  lines: DraftLine[];
};

export type OrderLine = {
  request_id: string;
  product: string;
  hub_units: number;
  /** De la solicitud, lo que cubre la orden. */
  units: number;
  /** Lo que se produce: lo que falta de la solicitud y lo que se pidió de más. */
  produce: number;
  distribution: Distribution;
  store_name: string | null;
  unit_price_gtq: number | null;
  notes: string | null;
};
export type OrderHeader = { request_type: RequestType; lab_point_id: string; requested_by: string; requested_at: string; promised_at: string };

/** Un número entero escrito a mano ("1,500" vale; vacío es 0); null si no es un número. */
export function units(v: string | undefined): number | null {
  const raw = (v ?? "").trim().replace(/[,\s]/g, "");
  if (!raw) return 0;
  return /^\d+$/.test(raw) && Number(raw) <= 10_000_000 ? Number(raw) : null;
}

/** Lo que se pide y lo que se produce de un producto, mientras se escribe. */
export function draftTotals(l: Pick<DraftLine, "units" | "hub">): { asked: number; produce: number } {
  const asked = Object.values(l.units).reduce((s, v) => s + (units(v) ?? 0), 0);
  return { asked, produce: Math.max(0, asked - (units(l.hub) ?? 0)) };
}

const n = (v: number) => v.toLocaleString("en-US");
const text = (v: string | undefined, max: number) => (v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/**
 * Revisa la orden completa antes de crearla. `line`: el producto tal como está en su solicitud (null: ya no está o ya
 * se decidió). `problem`: por qué ese producto todavía no se puede producir (falta definirlo), o null.
 */
export function cleanOrder(d: OrderDraft, ctx: {
  today: string; money: boolean; labs: readonly string[]; countryName: (c: string) => string;
  line: (requestId: string, product: string) => RequestLine | null;
  problem: (product: string) => string | null;
}): { ok: true; order: OrderHeader; lines: OrderLine[] } | { ok: false; msg: string } {
  const bad = (msg: string) => ({ ok: false as const, msg });
  if (!isRequestType(d.request_type)) return bad("Elige el tipo de solicitud.");
  if (!ctx.labs.includes(d.lab_point_id)) return bad("Elige el laboratorio.");
  const requested_by = text(d.requested_by, 120);
  if (!requested_by) return bad("Escribe quién la solicita.");
  if (!isDay(d.requested_at) || d.requested_at > ctx.today) return bad("La fecha de solicitud no es válida o es futura.");
  if (!d.promised_at) return bad("Pon la fecha de entrega prometida.");
  if (!isDay(d.promised_at) || d.promised_at < ctx.today) return bad("La entrega prometida no puede ser una fecha pasada.");
  if (!d.lines.length) return bad("La orden necesita al menos un producto.");
  if (d.lines.length > MAX_ORDER_LINES) return bad(`Una orden lleva hasta ${MAX_ORDER_LINES} productos.`);
  const seen = new Set<string>();
  const lines: OrderLine[] = [];
  for (const l of d.lines) {
    const r = ctx.line(l.request_id, l.product);
    if (!r) return bad(`«${text(l.product, 160)}» ya no está por decidir. Recarga la página.`);
    const key = `${l.request_id}|${r.product}`;
    if (seen.has(key)) return bad(`«${r.product}» está dos veces en la orden.`);
    seen.add(key);
    const problem = ctx.problem(r.product);
    if (problem) return bad(problem);
    const asked = Object.values(r.byCountry).reduce((a, b) => a + b, 0);
    if (asked < r.quantity) return bad(`Primero reparte por país las unidades de «${r.product}».`);
    const extra: Record<string, number> = {};
    for (const c of new Set([...Object.keys(r.byCountry), ...Object.keys(l.units)])) {
      const v = units(l.units[c]);
      if (v === null) return bad(`Revisa las unidades de «${r.product}» para ${ctx.countryName(c)}: tiene que ser un número entero.`);
      const min = r.byCountry[c] ?? 0;
      if (v < min) return bad(`«${r.product}»: la solicitud pide ${n(min)} u. para ${ctx.countryName(c)}. Si son menos, cámbialo primero en la solicitud.`);
      if (v > min) extra[c] = v - min;
    }
    const hub = units(l.hub);
    if (hub === null) return bad(`Escribe cuántas hay de «${r.product}» en Guatemala con un número entero (0 si no hay).`);
    if (hub >= r.quantity) return bad(`De «${r.product}» ya están las ${n(r.quantity)} pedidas en Guatemala: quítalo de la orden y elige «Ya está todo en Guatemala».`);
    const make = missingUnits(r.byCountry, hub);
    for (const [c, v] of Object.entries(extra)) make[c] = (make[c] ?? 0) + v;
    let price: number | null = null;
    const rawPrice = (l.price ?? "").trim().replace(/[\s,]/g, "").replace(/^Q/i, "");
    if (ctx.money && rawPrice) {
      if (!/^\d+(\.\d+)?$/.test(rawPrice)) return bad(`El costo por unidad de «${r.product}» debe ser un número, p. ej. 12.50.`);
      price = Number(rawPrice);
    }
    lines.push({
      request_id: l.request_id, product: r.product, hub_units: hub, units: r.quantity - hub, produce: Object.values(make).reduce((a, b) => a + b, 0),
      distribution: distributionFor(make), store_name: text(l.store, 120) || null, unit_price_gtq: price, notes: (l.notes ?? "").trim().slice(0, 1000) || null,
    });
  }
  if (!d.confirm) return bad("Marca la casilla para confirmar los productos, las cantidades y los destinos.");
  return { ok: true, order: { request_type: d.request_type, lab_point_id: d.lab_point_id, requested_by, requested_at: d.requested_at, promised_at: d.promised_at }, lines };
}

/** Lo que ya no se cambia de una orden que el laboratorio confirmó: el producto, las unidades y su reparto. */
export function lockedChange(before: { product: string; qty_requested: number; distribution: Distribution; confirmed_at?: string | null }, after: { product: string; qty_requested: number; distribution: Distribution }): boolean {
  if (!before.confirmed_at) return false;
  const same = (a: Distribution, b: Distribution) => [...new Set([...Object.keys(a), ...Object.keys(b)] as (keyof Distribution)[])].every((k) => (a[k] ?? 0) === (b[k] ?? 0));
  return before.product.trim() !== after.product.trim() || before.qty_requested !== after.qty_requested || !same(before.distribution, after.distribution);
}
