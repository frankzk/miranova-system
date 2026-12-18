import "server-only";
import { IN_MOTION, receptionSummary, statusInfo, type ImportStatus } from "./imports";
import { db } from "./supabase";

// Importaciones vistas desde la bodega que las recibe (la de Guatemala): solo qué viene y cuánto, para contarlo.
// Sin proveedor, sin costos ni precios, sin documentos de aduana.

export type HubImportLine = { id: string; name: string; qty: number; received_qty: number | null; damaged_qty: number; received_note: string | null };
export type HubImport = {
  id: string;
  code: string;
  status: ImportStatus;
  status_label: string;
  eta: string | null;
  arrived_at: string | null;
  carrier: string | null;
  lines: HubImportLine[];
  /** Fotos de la importación (las de evidencia de la recepción). */
  photos: { id: string; created_at: string }[];
  /** Quién contó y cuándo (lo último que se guardó). */
  received_by: string | null;
  received_at: string | null;
};

/** Las que le tocan a la bodega: las que vienen en camino y las ya recibidas; no las que ya entraron a Drop hace rato. */
const VISIBLE: ImportStatus[] = [...IN_MOTION, "received", "in_drop"];

/** ¿Ya se contó? Cuando alguna línea tiene sus recibidas. */
export const importCounted = (i: Pick<HubImport, "lines">) => i.lines.some((l) => l.received_qty !== null);
/** ¿La bodega puede contarla o corregir su conteo? Mientras viene en camino o está recibida: hasta que entre a Drop. */
export const importCountable = (i: Pick<HubImport, "status">) => IN_MOTION.includes(i.status) || i.status === "received";
export const importTotals = (i: Pick<HubImport, "lines">) => receptionSummary(i.lines);

async function load(country: string, id?: string): Promise<HubImport[]> {
  let q = db().from("imports").select("id, code, dest_country, status, eta, arrived_at, carrier").eq("dest_country", country).in("status", VISIBLE);
  if (id) q = q.eq("id", id);
  const { data, error } = await q.order("created_at", { ascending: false }).limit(200);
  if (error || !data?.length) return [];
  const imports = data as { id: string; code: string; status: ImportStatus; eta: string | null; arrived_at: string | null; carrier: string | null }[];
  const ids = imports.map((i) => i.id);
  const [items, docs] = await Promise.all([
    db().from("import_items").select("*").in("import_id", ids).order("position").limit(20000),
    db().from("import_documents").select("id, import_id, kind, created_at").in("import_id", ids).eq("kind", "photo").order("created_at").limit(5000),
  ]);
  type Item = { id: string; import_id: string; name: string; qty: number; received_qty: number | null; damaged_qty: number | null; received_note: string | null; received_at: string | null; received_by: string | null };
  const lines = (items.data ?? []) as Item[];
  return imports.map((i) => {
    const mine = lines.filter((l) => l.import_id === i.id);
    const last = mine.filter((l) => l.received_at).sort((a, b) => String(b.received_at).localeCompare(String(a.received_at)))[0];
    return {
      id: i.id, code: i.code, status: i.status, status_label: statusInfo(i.status).label, eta: i.eta, arrived_at: i.arrived_at, carrier: i.carrier,
      lines: mine.map((l) => ({ id: l.id, name: l.name, qty: Number(l.qty), received_qty: l.received_qty === null || l.received_qty === undefined ? null : Number(l.received_qty), damaged_qty: Number(l.damaged_qty ?? 0), received_note: l.received_note ?? null })),
      photos: ((docs.data ?? []) as { id: string; import_id: string; created_at: string }[]).filter((d) => d.import_id === i.id).map((d) => ({ id: d.id, created_at: d.created_at })),
      received_by: last?.received_by ?? null, received_at: last?.received_at ?? null,
    };
  }).filter((i) => i.lines.length > 0);
}

/** Las importaciones que llegan a un país: primero las que vienen en camino, después las recibidas. */
export async function listHubImports(country: string): Promise<HubImport[]> {
  const all = await load(country);
  return [...all.filter((i) => !importCounted(i) && i.status !== "in_drop"), ...all.filter((i) => importCounted(i)).slice(0, 20)];
}

export async function getHubImport(id: string, country: string): Promise<HubImport | null> {
  return (await load(country, id))[0] ?? null;
}
