// Sección de la bodega: lo que la persona de una bodega (un externo: Mario, Alex, Kris, Majo…) ve y registra de
// los traslados que van a su bodega. Solo lo suyo: sin costos, sin las otras bodegas y sin el historial interno.
// Sin base de datos ni Next: sirve en servidor, cliente y pruebas.

import { pointNeedsDropApproval } from "./drop-entry.ts";
import { arrivalFrom, joinCourtesy, lateDays, lineLabel, plainName, splitReceived, totals, type TransferArrival, type TransferFull, type TransferItem, type TransferPoint, type TransferTotals } from "./transfers.ts";

/** Fotos de evidencia por recepción: al menos una, y no más de estas. */
export const MIN_EVIDENCE_PHOTOS = 1;
export const MAX_EVIDENCE_PHOTOS = 12;

/** Un producto de la entrada, con su total: la bodega no ve cuántas son de cortesía. */
export type BodegaLine = Pick<TransferItem, "id" | "name" | "variant" | "sku" | "image_url" | "qty" | "received_qty" | "damaged_qty" | "received_note"> & {
  /** Las líneas de cortesía del mismo producto que viajan aparte: su conteo se guarda separado. */
  gifts: { id: string; qty: number }[];
};

/** Un traslado visto desde una bodega de destino: solo sus productos y su llegada. */
export type BodegaEntry = {
  transfer_id: string;
  code: string;
  origin: string;
  carrier: string | null;
  reference: string | null;
  shipped_at: string | null;
  /** Desde qué día pudo llegar. */
  from: string | null;
  eta: string | null;
  dest_id: string;
  dest: string;
  lines: BodegaLine[];
  totals: TransferTotals;
  arrival: TransferArrival | null;
  /** Días de demora mientras no registre su llegada (0: a tiempo o ya recibido). */
  late: number;
  /** La bodega es de Drop (Honduras, Guatemala): quien recibe aprueba en Drop el inventario que Miranova ingresa. */
  approve_in_drop: boolean;
};

/** En qué va para la bodega: por recibir, recibido (todavía puede corregir) o ya ingresado en Drop (cerrado). */
export type ReceptionState = "pending" | "received" | "stocked";
export const receptionState = (e: Pick<BodegaEntry, "arrival">): ReceptionState => (!e.arrival ? "pending" : e.arrival.stocked_at ? "stocked" : "received");

/** ¿La bodega puede registrar o corregir su conteo? Hasta que Miranova ingrese ese inventario en Drop. */
export const canCount = (arrival: Pick<TransferArrival, "stocked_at"> | null | undefined) => !arrival?.stocked_at;

const lines = (items: readonly TransferItem[]): BodegaLine[] => joinCourtesy(items).map(({ main: i, gifts }) => ({
  id: i.id, name: plainName(i.name), variant: i.variant ?? null, sku: i.sku, image_url: i.image_url, qty: gifts.reduce((s, g) => s + g.qty, i.qty),
  received_qty: i.received_qty === null ? null : gifts.reduce((s, g) => s + (g.received_qty ?? 0), i.received_qty),
  damaged_qty: gifts.reduce((s, g) => s + g.damaged_qty, i.damaged_qty), received_note: i.received_note, gifts: gifts.map((g) => ({ id: g.id, qty: g.qty })),
}));

/** Lo que falta de un producto ya contado (null: sin contar) y lo que hay que reponer: lo que falta más lo dañado. */
export const lineMissing = (l: Pick<BodegaLine, "qty" | "received_qty">) => (l.received_qty === null ? null : Math.max(0, l.qty - l.received_qty));
export const lineReplace = (l: Pick<BodegaLine, "qty" | "received_qty" | "damaged_qty">) => (l.received_qty === null ? null : Math.max(0, l.qty - l.received_qty) + l.damaged_qty);

/** El conteo de la bodega, listo para guardarse: un renglón por línea del traslado, con la cortesía aparte. */
export function countRows(line: Pick<BodegaLine, "id" | "gifts">, c: { received_qty: number; damaged_qty: number; received_note: string | null }) {
  const s = splitReceived(c.received_qty, c.damaged_qty, line.gifts.map((g) => g.qty));
  return [
    { id: line.id, received_qty: s.main, damaged_qty: c.damaged_qty, received_note: c.received_note },
    ...line.gifts.map((g, i) => ({ id: g.id, received_qty: s.gifts[i], damaged_qty: 0, received_note: null })),
  ];
}

/**
 * Los traslados de las bodegas de un usuario: los que ya salieron (en camino o llegados) con productos para
 * alguna de sus bodegas, una entrada por traslado y bodega. Primero lo que falta recibir (lo más atrasado
 * arriba) y después lo recibido, de lo más reciente a lo más viejo. Los que se preparan o se cancelaron no.
 */
export function bodegaEntries(transfers: readonly TransferFull[], points: readonly TransferPoint[], pointIds: readonly string[], today: string): BodegaEntry[] {
  const mine = new Set(pointIds);
  const pointOf = new Map(points.map((p) => [p.id, p]));
  const out: BodegaEntry[] = [];
  for (const t of transfers) {
    if (t.status !== "transit" && t.status !== "arrived") continue;
    const dests = [...new Set(t.items.map((i) => i.dest_id))].filter((d) => mine.has(d));
    for (const dest of dests) {
      const items = t.items.filter((i) => i.dest_id === dest).sort((a, b) => a.position - b.position);
      const arrival = t.arrivals.find((a) => a.dest_id === dest) ?? null;
      const mineLines = lines(items);
      out.push({
        transfer_id: t.id, code: t.code, origin: pointOf.get(t.origin_id)?.name ?? "Bodega de origen", carrier: t.carrier, reference: t.reference,
        shipped_at: t.shipped_at, from: arrivalFrom(t), eta: t.eta, dest_id: dest, dest: pointOf.get(dest)?.name ?? "Tu bodega",
        lines: mineLines, totals: totals(mineLines), arrival,
        late: arrival ? 0 : lateDays({ status: "transit", eta: t.eta, shipped_at: t.shipped_at, dest_country: t.dest_country }, today),
        approve_in_drop: !!pointOf.get(dest) && pointNeedsDropApproval(pointOf.get(dest)!),
      });
    }
  }
  const pendingKey = (e: BodegaEntry) => e.eta ?? e.shipped_at ?? "9999";
  return out.sort((a, b) => {
    if (!a.arrival !== !b.arrival) return a.arrival ? 1 : -1;
    if (!a.arrival) return pendingKey(a).localeCompare(pendingKey(b)) || a.code.localeCompare(b.code);
    return b.arrival!.arrived_at.localeCompare(a.arrival!.arrived_at) || b.code.localeCompare(a.code);
  });
}

/** "Completo, sin daños" o "faltan 4 · 2 dañadas": cómo quedó el conteo de la bodega. */
export function countSummary(t: Pick<TransferTotals, "shortage" | "damaged" | "received" | "sent">): string {
  const extra = t.received > t.sent ? t.received - t.sent : 0;
  const parts = [t.shortage && `${t.shortage === 1 ? "falta" : "faltan"} ${t.shortage.toLocaleString("en-US")}`, t.damaged && `${t.damaged.toLocaleString("en-US")} ${t.damaged === 1 ? "dañada" : "dañadas"}`, extra && `sobran ${extra.toLocaleString("en-US")}`];
  return parts.filter(Boolean).join(" · ") || "Completo, sin daños";
}

/**
 * La nota que queda en el historial del traslado cuando una bodega registra o corrige su conteo, con quién lo
 * hizo: "Mario registró la llegada a Miranova · San Pedro Sula el 16 dic 2026: 96 de 100 u., faltan 4".
 */
export function receptionNote(input: { who: string; dest: string; day: string; totals: Pick<TransferTotals, "sent" | "received" | "shortage" | "damaged">; photos: number; correction: boolean }): string {
  const { totals: t } = input;
  const n = (v: number) => v.toLocaleString("en-US");
  const counted = `${n(t.received)} de ${n(t.sent)} u.${t.shortage ? `, ${t.shortage === 1 ? "falta" : "faltan"} ${n(t.shortage)}` : ""}${t.damaged ? `, ${n(t.damaged)} dañadas` : ""}`;
  const photos = `${input.photos} ${input.photos === 1 ? "foto" : "fotos"} de evidencia`;
  return input.correction
    ? `${input.who} corrigió el conteo de ${input.dest} (llegó el ${input.day}): ${counted} · ${photos}`
    : `${input.who} registró la llegada a ${input.dest} el ${input.day}: ${counted} · ${photos}`;
}

/** Texto de una línea para lectores de pantalla y títulos: "Brasier · Negro / XL". */
export const bodegaLineLabel = (l: Pick<BodegaLine, "name" | "variant">) => lineLabel(l);
