import "server-only";
import { bodegaEntries, type BodegaEntry } from "./bodega";
import { todayIn } from "./format";
import { db } from "./supabase";
import { listPoints, toItem } from "./transfers-data";
import { isTransferStatus, type Transfer, type TransferArrival, type TransferFull, type TransferItem } from "./transfers";

// Sección de la bodega: lectura de la base solo de lo que le toca a las bodegas de un usuario (sus líneas, su
// llegada y sus fotos). Nunca devuelve costos, el historial interno ni lo de otras bodegas.

const missingTable = (e: { code?: string }) => e.code === "42P01" || e.code === "PGRST205";

/** Una foto de evidencia de una llegada (o un manifiesto del traslado). */
export type BodegaDoc = { id: string; filename: string | null; uploaded_by: string | null; created_at: string };

/** Traslados ya enviados con productos para esas bodegas, solo con esas líneas y esas llegadas. */
async function loadTransfers(pointIds: readonly string[], transferId?: string): Promise<TransferFull[]> {
  if (!pointIds.length) return [];
  // los filtros van antes de ordenar y limitar
  let q = db().from("transfer_items").select("*").in("dest_id", [...pointIds]);
  if (transferId) q = q.eq("transfer_id", transferId);
  const items = await q.order("position").limit(20000);
  if (items.error) {
    if (missingTable(items.error)) return [];
    throw items.error;
  }
  const mine = ((items.data ?? []) as TransferItem[]).map(toItem);
  const ids = [...new Set(mine.map((i) => i.transfer_id))];
  if (!ids.length) return [];
  const [t, arrivals] = await Promise.all([
    db().from("transfers").select("*").in("id", ids).in("status", ["transit", "arrived"]),
    db().from("transfer_arrivals").select("*").in("transfer_id", ids).in("dest_id", [...pointIds]),
  ]);
  if (t.error) throw t.error;
  if (arrivals.error) throw arrivals.error;
  return ((t.data ?? []) as Transfer[]).map((r) => ({
    ...r,
    status: isTransferStatus(r.status) ? r.status : "preparing",
    items: mine.filter((i) => i.transfer_id === r.id),
    arrivals: ((arrivals.data ?? []) as TransferArrival[]).filter((a) => a.transfer_id === r.id),
  }));
}

/** Lo que las bodegas del usuario tienen por recibir y lo que ya recibieron. */
export async function listBodegaEntries(pointIds: readonly string[]): Promise<BodegaEntry[]> {
  const [transfers, points] = await Promise.all([loadTransfers(pointIds), listPoints()]);
  return bodegaEntries(transfers, points, pointIds, todayIn());
}

/** Un traslado visto desde una de las bodegas del usuario; null si no existe, no salió o esa bodega no es suya. */
export async function getBodegaEntry(transferId: string, destId: string, pointIds: readonly string[]): Promise<BodegaEntry | null> {
  if (!pointIds.includes(destId)) return null;
  const [transfers, points] = await Promise.all([loadTransfers([destId], transferId), listPoints()]);
  return bodegaEntries(transfers, points, [destId], todayIn())[0] ?? null;
}

/** Fotos de evidencia de la llegada a una bodega, de la más vieja a la más nueva. */
export async function evidencePhotos(transferId: string, destId: string): Promise<BodegaDoc[]> {
  const { data, error } = await db()
    .from("transfer_documents").select("id, filename, uploaded_by, created_at")
    .eq("transfer_id", transferId).eq("dest_id", destId).eq("kind", "photo").order("created_at");
  if (error) {
    // sin la migración de bodegas (dest_id) todavía no hay evidencia que mostrar
    if (missingTable(error) || error.code === "42703") return [];
    throw error;
  }
  return (data ?? []) as BodegaDoc[];
}

/** Manifiestos del traslado: la bodega los ve para cotejar lo que recibe. */
export async function transferManifests(transferId: string): Promise<BodegaDoc[]> {
  const { data, error } = await db()
    .from("transfer_documents").select("id, filename, uploaded_by, created_at")
    .eq("transfer_id", transferId).eq("kind", "manifest").order("created_at");
  if (error) {
    if (missingTable(error)) return [];
    throw error;
  }
  return (data ?? []) as BodegaDoc[];
}

/** Nombre de quien registró (para el comprobante). */
export async function userName(id: string | null | undefined): Promise<string | null> {
  if (!id) return null;
  const { data } = await db().from("app_users").select("name").eq("id", id).maybeSingle();
  return (data as { name: string } | null)?.name ?? null;
}
