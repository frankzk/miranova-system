import "server-only";
import { dispatchEntries, dispatchPending, type DispatchEntry, type DispatchGroup } from "./envios";
import { todayIn } from "./format";
import { DIRECT_COUNTRIES } from "./production";
import type { TransferCost, TransferPoint } from "./transfers";
import { documentsOf, getTransfer, listPending, listPoints, listTransferCosts, listTransfers } from "./transfers-data";

// Sección de envíos: lectura de la base de lo que le toca a quien despacha desde sus bodegas de origen. Sale
// ya recortado (lib/envios.ts): sin la tienda que pidió cada cosa, sin precios y sin el historial interno.

/** Lo que va directo del laboratorio a su país con Raulito (Honduras) no lo despacha ella: no lo ve. */
const dispatched = (country: string) => !DIRECT_COUNTRIES.includes(country);

/** Todo lo de "Mis envíos": sus bodegas de origen, sus traslados y lo que le falta por enviar a cada país. */
export async function dispatchBoard(originIds: readonly string[]): Promise<{ points: TransferPoint[]; origins: TransferPoint[]; entries: DispatchEntry[]; pending: DispatchGroup[] }> {
  const points = await listPoints();
  const origins = points.filter((p) => originIds.includes(p.id));
  if (!origins.length) return { points, origins, entries: [], pending: [] };
  // lo que falta por enviar sale de todos los traslados (lo que ya salió de cada reparto), no solo de los suyos
  const transfers = await listTransfers();
  const preparing = transfers.filter((t) => originIds.includes(t.origin_id) && t.status === "preparing" && dispatched(t.dest_country)).map((t) => t.id);
  const [docs, costs, pending] = await Promise.all([documentsOf(preparing), preparing.length ? listTransferCosts() : ([] as TransferCost[]), listPending(transfers, points)]);
  return { points, origins, entries: dispatchEntries(transfers.filter((t) => dispatched(t.dest_country)), points, originIds, docs, costs, todayIn()), pending: dispatchPending(pending.filter((p) => dispatched(p.country)), points, originIds) };
}

/** Un traslado de una de sus bodegas de origen, con sus costos; null si no existe, no es suyo o se canceló. */
export async function getDispatch(id: string, originIds: readonly string[]) {
  const t = await getTransfer(id);
  if (!t || !originIds.includes(t.origin_id) || t.status === "cancelled" || !dispatched(t.dest_country)) return null;
  const [points, costs] = await Promise.all([listPoints(), listTransferCosts(id)]);
  return { t, points, costs };
}
