"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { authorizeAction, type SessionUser } from "@/lib/auth";
import { getHubImport, importCountable, type HubImport } from "@/lib/bodega-imports";
import { todayIn } from "@/lib/format";
import { IMPORT_FILE_TYPES, importFileProblem, importFileType, IN_MOTION, isImportFilePath, MAX_IMPORT_FILE_BYTES, receptionSummary } from "@/lib/imports";
import { removeFiles, signedUpload, storedFile } from "@/lib/imports-data";
import { hubPoint } from "@/lib/production";
import { db } from "@/lib/supabase";
import { cleanArrival, dayLabel, isDay } from "@/lib/transfers";
import { listPoints } from "@/lib/transfers-data";

// La bodega de Guatemala recibe las importaciones que llegan a su país: cuenta lo que llegó de cada producto,
// con fotos de evidencia. Solo ve productos y cantidades (sin proveedor, costos ni precios) y puede corregir su
// conteo hasta que la importación entre a Drop.

export type ImportReceptionState = { ok: boolean; msg: string } | null;
type Result<T = object> = ({ ok: true } & T) | { ok: false; msg: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const field = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const no = (msg: string) => ({ ok: false as const, msg });
const MAX_PHOTOS = 12;

/** El usuario y la importación, si es de la bodega de Guatemala y esa importación llega a su país. */
async function gate(importId: string): Promise<{ ok: true; user: SessionUser; imp: HubImport } | { ok: false; msg: string }> {
  const auth = await authorizeAction();
  if (!auth.ok) return auth;
  if (!auth.user.permissions.includes("bodega")) return no("No tienes permiso de Bodega para hacer esto.");
  const hub = hubPoint(await listPoints());
  const imp = hub && auth.user.point_ids.includes(hub.id) && UUID.test(importId) ? await getHubImport(importId, hub.country) : null;
  if (!imp) return no("Esa importación ya no está disponible para tu bodega.");
  if (!importCountable(imp)) return no("Esa importación ya entró a Drop. Si hay un error en el conteo, avísale a Miranova para que lo corrija.");
  return { ok: true, user: auth.user, imp };
}

/** Prepara la subida de una foto de evidencia de la recepción de una importación. */
export async function startImportEvidence(importId: string, filename: string, type: string, size: number): Promise<Result<{ path: string; url: string; type: string }>> {
  const g = await gate(String(importId ?? ""));
  if (!g.ok) return g;
  const name = String(filename ?? "").slice(0, 200);
  const problem = importFileProblem(String(type ?? ""), name, Number(size), true);
  if (problem) return no(problem);
  const ct = importFileType(String(type ?? ""), name)!;
  try {
    return { ok: true, type: ct, ...(await signedUpload(g.imp.id, "docs", ct)) };
  } catch {
    return no("No se pudo preparar la subida. Inténtalo de nuevo.");
  }
}

/**
 * Guarda lo que la bodega contó de una importación: recibidas y dañadas de cada producto, la fecha en que llegó
 * y al menos una foto. Si seguía en camino, pasa a "Recibido". Al guardar va a su comprobante.
 */
export async function saveImportReception(_prev: ImportReceptionState, form: FormData): Promise<ImportReceptionState> {
  const g = await gate(field(form, "id"));
  if (!g.ok) return g;
  const { imp, user } = g;
  const arrived = field(form, "arrived_at");
  if (!isDay(arrived)) return no("Escribe la fecha en que llegó.");
  if (arrived > todayIn()) return no("La fecha de llegada no puede ser futura.");
  const c = cleanArrival(imp.lines, Object.fromEntries(imp.lines.map((l) => [l.id, { received: field(form, `recv_${l.id}`), damaged: field(form, `dmg_${l.id}`), note: field(form, `note_${l.id}`) }])));
  if (!c.ok) return no(c.msg);
  const names = form.getAll("photo_name").map(String);
  const photos = [...new Set(form.getAll("photo_path").map(String).filter(Boolean))].map((path, i) => ({ path, name: (names[i] ?? "").slice(0, 200) }));
  if (imp.photos.length + photos.length < 1) return no("Sube al menos una foto de lo que recibiste.");
  if (imp.photos.length + photos.length > MAX_PHOTOS) return no(`Máximo ${MAX_PHOTOS} fotos por recepción.`);
  const files = [];
  for (const p of photos) {
    if (!isImportFilePath(p.path, imp.id, "docs")) return no("Ruta de archivo no válida.");
    const info = await storedFile(p.path);
    if (!info) return no("Una foto no llegó a guardarse; vuelve a subirla.");
    if (!IMPORT_FILE_TYPES[info.contentType]?.photo || info.size > MAX_IMPORT_FILE_BYTES) {
      await removeFiles([p.path]).catch(() => {});
      return no("La foto debe ser JPG, PNG o WEBP de hasta 25 MB.");
    }
    files.push({ ...p, ...info });
  }
  const now = new Date().toISOString();
  if (files.length) {
    const { error } = await db().from("import_documents").insert(files.map((f) => ({
      import_id: imp.id, kind: "photo", storage_path: f.path, filename: f.name || null, content_type: f.contentType, size_bytes: f.size, uploaded_by: user.id, created_at: now,
    })));
    if (error) return no(`No se pudieron guardar las fotos: ${error.message}`);
  }
  for (const r of c.rows) {
    const { error } = await db().from("import_items").update({ received_qty: r.received_qty, damaged_qty: r.damaged_qty, received_note: r.received_note, received_at: now, received_by: user.id }).eq("id", r.id).eq("import_id", imp.id);
    if (error) return no(`No se pudo guardar: ${error.message}`);
  }
  const arrive = IN_MOTION.includes(imp.status);
  await db().from("imports").update({ ...(arrive ? { status: "received" } : {}), arrived_at: arrived, updated_at: now }).eq("id", imp.id);
  const sum = receptionSummary(imp.lines.map((l) => ({ qty: l.qty, ...c.rows.find((r) => r.id === l.id)! })));
  const parts = [`${sum.received.toLocaleString("en-US")} de ${sum.ordered.toLocaleString("en-US")} u.`, sum.missing ? `faltan ${sum.missing}` : "", sum.extra ? `sobran ${sum.extra}` : "", sum.damaged ? `${sum.damaged} dañadas` : ""].filter(Boolean);
  await db().from("import_events").insert({
    import_id: imp.id, status: arrive ? "received" : null, by_user: user.id, at: now, kind: "status",
    note: `${user.name} ${arrive ? "recibió en bodega" : "corrigió su conteo"} (llegó el ${dayLabel(arrived)}): ${parts.join(" · ")} · ${imp.photos.length + files.length} ${imp.photos.length + files.length === 1 ? "foto" : "fotos"}`,
  });
  for (const path of ["/bodega", "/imports", `/imports/${imp.id}`]) revalidatePath(path);
  redirect(`/bodega/importacion/${imp.id}/comprobante`);
}
