// Sección de envíos: lo que ve y hace quien despacha desde una bodega de origen (un externo: Elsa, en Bodega Drop
// Guatemala). Arma traslados con lo que Miranova ya repartió a cada país, les sube manifiesto, foto de la carga
// y costo con comprobante, y los marca como enviados. Solo lo que sale de su bodega: sin tiendas, sin precios
// y sin el historial interno. Sin base de datos ni Next: sirve en servidor, cliente y pruebas.

import {
  accepts, byDestination, joinCourtesy, pendingOrigin, plainName, destinationsFor, lateDays, publicPendingFrom, shipChecklist, totals,
  type ItemKind, type PendingRow, type ShipCheck, type TransferCost, type TransferFull, type TransferPoint, type TransferStatus,
} from "./transfers.ts";
import { norm } from "./store-requests.ts";

/** Una bodega de destino de un envío, con lo que recibió (si ya registró su llegada). */
export type DispatchDest = {
  id: string;
  name: string;
  units: number;
  lines: number;
  arrival: { arrived_at: string; received: number; damaged: number; shortage: number } | null;
};

/** Un traslado visto por quien lo despacha. */
export type DispatchEntry = {
  id: string;
  code: string;
  status: Exclude<TransferStatus, "cancelled">;
  origin: string;
  dest_country: string;
  carrier: string | null;
  reference: string | null;
  shipped_at: string | null;
  eta: string | null;
  units: number;
  /** Cada producto con su total: quien despacha no ve cuántas son de cortesía. */
  products: { id: string; name: string; variant: string | null; qty: number; image_url: string | null; dest: string }[];
  dests: DispatchDest[];
  /** Candado de envío (solo importa mientras se prepara). */
  checks: ShipCheck[];
  /** Días de demora mientras va en camino. */
  late: number;
  created_at: string;
};

/**
 * Los traslados que salen de las bodegas de origen de un usuario (sin los cancelados): primero los que se
 * preparan (el más nuevo arriba), después los que van en camino (el que debía llegar antes, arriba) y al final
 * los que llegaron (el más reciente arriba).
 */
export function dispatchEntries(
  transfers: readonly TransferFull[], points: readonly TransferPoint[], originIds: readonly string[],
  docs: ReadonlyMap<string, { id: string; kind: string }[]>, costs: readonly Pick<TransferCost, "transfer_id" | "amount" | "document_id">[], today: string,
): DispatchEntry[] {
  const mine = new Set(originIds);
  const pointOf = new Map(points.map((p) => [p.id, p]));
  const out: DispatchEntry[] = [];
  for (const t of transfers) {
    if (!mine.has(t.origin_id) || t.status === "cancelled") continue;
    const groups = byDestination(t, points);
    out.push({
      id: t.id, code: t.code, status: t.status, origin: pointOf.get(t.origin_id)?.name ?? "Tu bodega", dest_country: t.dest_country, carrier: t.carrier, reference: t.reference,
      shipped_at: t.shipped_at, eta: t.eta, units: totals(t.items).sent, created_at: t.created_at,
      products: joinCourtesy([...t.items].sort((a, b) => a.position - b.position)).map(({ main: i, gifts }) => ({
        id: i.id, name: plainName(i.name), variant: i.variant ?? null, qty: gifts.reduce((s, g) => s + g.qty, i.qty), image_url: i.image_url, dest: pointOf.get(i.dest_id)?.name ?? "Bodega",
      })),
      dests: groups.map((g) => ({
        id: g.point.id, name: g.point.name, units: g.totals.sent, lines: g.items.length,
        arrival: g.arrival ? { arrived_at: g.arrival.arrived_at, received: g.totals.received, damaged: g.totals.damaged, shortage: g.totals.shortage } : null,
      })),
      checks: shipChecklist({ items: t.items.length, documents: docs.get(t.id) ?? [], costs: costs.filter((c) => c.transfer_id === t.id), eta: t.eta }),
      late: lateDays(t, today),
    });
  }
  const rank = { preparing: 0, transit: 1, arrived: 2 } as const;
  const lastArrival = (e: DispatchEntry) => e.dests.map((d) => d.arrival?.arrived_at ?? "").sort().at(-1) ?? "";
  return out.sort((a, b) => {
    if (a.status !== b.status) return rank[a.status] - rank[b.status];
    if (a.status === "preparing") return b.created_at.localeCompare(a.created_at) || b.code.localeCompare(a.code);
    if (a.status === "transit") return (a.eta ?? a.shipped_at ?? "9999").localeCompare(b.eta ?? b.shipped_at ?? "9999") || a.code.localeCompare(b.code);
    return lastArrival(b).localeCompare(lastArrival(a)) || b.code.localeCompare(a.code);
  });
}

/** Un reparto por enviar, dicho para quien lo despacha: sin la tienda que lo pidió. */
export type DispatchPending = {
  source: string;
  /** Los repartos de cortesía del mismo producto: salen con él, sin decirlo. */
  gifts: string[];
  product: string;
  kind: ItemKind;
  /** El total de unidades. */
  pending: number;
  /** La orden o la importación de la que sale y desde qué día está lista. */
  code: string | null;
  ready_on: string | null;
  /** "Solicitud" o "Laboratorio Maya". */
  from: string;
  /** Bodega fija (repartos de Laboratorios) o null: se elige al armar. */
  dest_id: string | null;
};

/** Lo que falta mandar a un país desde una bodega de origen. */
export type DispatchGroup = {
  origin_id: string;
  origin: string;
  country: string;
  /** Lo que ya puede salir. */
  rows: DispatchPending[];
  units: number;
  /** Lo que todavía no puede salir porque se está juntando en la bodega, con lo que falta. */
  waiting: { source: string; product: string; pending: number; reason: string; code: string | null }[];
  /** Bodegas del país a donde puede ir (sin la de origen). */
  dests: { id: string; name: string; goods: TransferPoint["goods"] }[];
};

/** Por qué quien despacha todavía no puede mandar un reparto; null: ya puede salir. */
export const dispatchWait = (p: Pick<PendingRow, "waiting" | "undecided">): string | null => p.waiting?.public ?? (p.undecided ? "Miranova todavía no define de dónde sale" : null);

/** A El Salvador se manda solo a la bodega propia (la de Alex), si está activa; a los demás países, a cualquiera. */
export function dispatchPoints(points: readonly TransferPoint[], country: string, originId: string): TransferPoint[] {
  const all = destinationsFor(points, country).filter((d) => d.id !== originId), own = all.filter((d) => d.drop_warehouse === "vendor");
  return country === "SV" && own.length ? own : all;
}

/** Las bodegas a donde puede ir una línea por enviar. */
export const dispatchDests = (g: Pick<DispatchGroup, "dests">, r: Pick<DispatchPending, "dest_id" | "kind">) => (r.dest_id ? g.dests.filter((d) => d.id === r.dest_id) : g.dests.filter((d) => accepts(d, r.kind)));

/**
 * "Por enviar" de quien despacha: los repartos que salen de sus bodegas (según de dónde sale cada clase de
 * producto a cada país), agrupados por bodega de origen y país de destino. La cortesía va sumada a su producto. Lo que
 * todavía se está juntando en la bodega va aparte: se ve, pero no se puede armar.
 */
export function dispatchPending(pending: readonly PendingRow[], points: readonly TransferPoint[], originIds: readonly string[]): DispatchGroup[] {
  const groups = new Map<string, DispatchGroup>();
  const gift = (p: PendingRow) => (p.courtesy ?? 0) > 0 && p.courtesy === p.pending;
  // primero lo solicitado, para que la cortesía encuentre a su producto
  for (const p of [...pending.filter((x) => !gift(x)), ...pending.filter(gift)]) {
    const origin = pendingOrigin(p, points);
    if (!origin || !originIds.includes(origin.id)) continue;
    const key = `${origin.id}>${p.country}`;
    const g = groups.get(key) ?? {
      origin_id: origin.id, origin: origin.name, country: p.country, rows: [], units: 0, waiting: [],
      dests: dispatchPoints(points, p.country, origin.id).map((d) => ({ id: d.id, name: d.name, goods: d.goods })),
    };
    groups.set(key, g);
    const reason = dispatchWait(p), same = (x: { product: string }) => gift(p) && norm(x.product) === norm(p.product);
    if (reason) {
      const own = g.waiting.findLast(same);
      if (own) own.pending += p.pending;
      else g.waiting.push({ source: p.source, product: p.product, pending: p.pending, reason, code: p.code ?? null });
      continue;
    }
    g.units += p.pending;
    const own = g.rows.findLast(same);
    if (own) {
      own.gifts.push(p.source);
      own.pending += p.pending;
    } else g.rows.push({ source: p.source, gifts: [], product: p.product, kind: p.kind, pending: p.pending, code: p.code ?? null, ready_on: p.ready_on ?? null, from: publicPendingFrom(p), dest_id: g.dests.some((d) => d.id === p.dest_id) ? p.dest_id : null });
  }
  return [...groups.values()].sort((a, b) => a.origin.localeCompare(b.origin, "es") || a.country.localeCompare(b.country));
}
