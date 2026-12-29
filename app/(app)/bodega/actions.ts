"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { authorizeBodega, type SessionUser } from "@/lib/auth";
import { canCount, countRows, MAX_EVIDENCE_PHOTOS, MIN_EVIDENCE_PHOTOS, receptionNote, type BodegaEntry } from "@/lib/bodega";
import { evidencePhotos, getBodegaEntry } from "@/lib/bodega-data";
import { todayIn } from "@/lib/format";
import { IMPORT_FILE_TYPES, importFileProblem, importFileType, MAX_IMPORT_FILE_BYTES } from "@/lib/imports";
import { db } from "@/lib/supabase";
import { cleanArrival, dayLabel, isDay, statusAfterArrivals, totals, type TransferArrival } from "@/lib/transfers";
import { removeTransferFiles, signedTransferUpload, storedTransferFile } from "@/lib/transfers-data";
import { advanceRequestsQuietly } from "@/lib/request-flow-data";

// Sección de la bodega: la persona de una bodega registra lo que recibió de un traslado (conteo y fotos de
// evidencia). Cada acción vuelve a revisar que el traslado ya salió, que esa bodega es suya y que su inventario
// todavía no entró a Drop (después solo corrige Miranova).

export type BodegaFormState = { ok: boolean; msg: string } | null;
type Result<T> = ({ ok: true } & T) | { ok: false; msg: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const field = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const fail = (msg: string) => ({ ok: false as const, msg });
const LOCKED = "Ese inventario ya entró a Drop. Si hay un error en el conteo, avísale a Miranova para que lo corrija.";

/** El usuario y su traslado, si esa bodega es suya y todavía puede contar. */
async function gate(transferId: string, destId: string): Promise<{ ok: true; user: SessionUser; entry: BodegaEntry } | { ok: false; msg: string }> {
  if (!UUID.test(transferId) || !UUID.test(destId)) return fail("Ese traslado ya no existe.");
  const auth = await authorizeBodega(destId);
  if (!auth.ok) return auth;
  const entry = await getBodegaEntry(transferId, destId, auth.user.point_ids);
  if (!entry) return fail("Ese traslado ya no está disponible para tu bodega.");
  if (!canCount(entry.arrival)) return fail(LOCKED);
  return { ok: true, user: auth.user, entry };
}

function refresh(transferId: string) {
  revalidatePath("/bodega");
  revalidatePath(`/bodega/${transferId}`);
  revalidatePath("/imports/transfers");
  revalidatePath(`/imports/transfers/${transferId}`);
}

// ─── Fotos de evidencia ───

const isPhotoPath = (path: string, transferId: string) =>
  new RegExp(`^${transferId}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.(jpg|png|webp)$`).test(path);

/** Prepara la subida de una foto de evidencia (enlace firmado de Storage). */
export async function startEvidenceUpload(transferId: string, destId: string, filename: string, type: string, size: number): Promise<Result<{ path: string; url: string; type: string }>> {
  const g = await gate(String(transferId ?? ""), String(destId ?? ""));
  if (!g.ok) return g;
  const name = String(filename ?? "").slice(0, 200);
  const problem = importFileProblem(String(type ?? ""), name, Number(size), true);
  if (problem) return fail(problem);
  if ((await evidencePhotos(g.entry.transfer_id, g.entry.dest_id)).length >= MAX_EVIDENCE_PHOTOS) return fail(`Ya hay ${MAX_EVIDENCE_PHOTOS} fotos: quita alguna para subir otra.`);
  const ct = importFileType(String(type ?? ""), name)!;
  try {
    return { ok: true, type: ct, ...(await signedTransferUpload(g.entry.transfer_id, IMPORT_FILE_TYPES[ct].ext)) };
  } catch {
    return fail("No se pudo preparar la subida. Inténtalo de nuevo.");
  }
}

/** Registra una foto ya subida como evidencia de la llegada a esa bodega; toma tipo y tamaño de Storage. */
export async function registerEvidence(transferId: string, destId: string, path: string, filename: string): Promise<Result<{ id: string }>> {
  const g = await gate(String(transferId ?? ""), String(destId ?? ""));
  if (!g.ok) return g;
  const { entry, user } = g;
  if (!isPhotoPath(String(path ?? ""), entry.transfer_id)) return fail("Ruta de archivo no válida.");
  const info = await storedTransferFile(path);
  if (!info) return fail("La foto no llegó a guardarse; vuelve a subirla.");
  const drop = () => removeTransferFiles([path]).catch(() => {});
  if (!IMPORT_FILE_TYPES[info.contentType]?.photo || info.size > MAX_IMPORT_FILE_BYTES) {
    await drop();
    return fail("La foto debe ser JPG, PNG o WEBP de hasta 25 MB.");
  }
  if ((await evidencePhotos(entry.transfer_id, entry.dest_id)).length >= MAX_EVIDENCE_PHOTOS) {
    await drop();
    return fail(`Ya hay ${MAX_EVIDENCE_PHOTOS} fotos: quita alguna para subir otra.`);
  }
  const { data, error } = await db()
    .from("transfer_documents")
    .insert({
      transfer_id: entry.transfer_id, dest_id: entry.dest_id, kind: "photo", storage_path: path, filename: String(filename ?? "").slice(0, 200) || null,
      content_type: info.contentType, size_bytes: info.size, uploaded_by: user.id, created_at: new Date().toISOString(),
    })
    .select("id")
    .single();
  if (error || !data) {
    await drop();
    return fail(`No se pudo guardar la foto: ${error?.message ?? "sin respuesta"}`);
  }
  refresh(entry.transfer_id);
  return { ok: true, id: (data as { id: string }).id };
}

/** Quita una foto de evidencia de su bodega (mientras todavía puede contar). */
export async function removeEvidence(docId: string): Promise<Result<object>> {
  if (!UUID.test(String(docId ?? ""))) return fail("Esa foto ya no existe.");
  const { data } = await db().from("transfer_documents").select("transfer_id, dest_id, kind, storage_path").eq("id", docId).maybeSingle();
  const doc = data as { transfer_id: string; dest_id: string | null; kind: string; storage_path: string } | null;
  if (!doc || doc.kind !== "photo" || !doc.dest_id) return fail("Esa foto ya no existe.");
  const g = await gate(doc.transfer_id, doc.dest_id);
  if (!g.ok) return g;
  // con la llegada ya guardada no puede quedarse sin evidencia
  if (g.entry.arrival && (await evidencePhotos(doc.transfer_id, doc.dest_id)).length <= MIN_EVIDENCE_PHOTOS) return fail("La llegada necesita al menos una foto: sube otra antes de quitar esta.");
  const { error } = await db().from("transfer_documents").delete().eq("id", docId);
  if (error) return fail(`No se pudo quitar: ${error.message}`);
  await removeTransferFiles([doc.storage_path]).catch(() => {});
  refresh(doc.transfer_id);
  return { ok: true };
}

// ─── Recepción ───

/**
 * Guarda lo que la bodega contó al recibir: fecha, recibidas y dañadas por producto, con al menos una foto de
 * evidencia ya subida. Lo que cuenta la bodega es lo que vale; lo que falte se calcula solo. Al guardar va a
 * su comprobante. Sirve también para corregir, hasta que ese inventario entre a Drop.
 */
export async function saveReception(_prev: BodegaFormState, form: FormData): Promise<BodegaFormState> {
  const g = await gate(field(form, "id"), field(form, "dest_id"));
  if (!g.ok) return g;
  const { entry, user } = g;
  const arrived = field(form, "arrived_at");
  if (!isDay(arrived)) return fail("Escribe la fecha en que llegó.");
  if (arrived > todayIn()) return fail("La fecha de llegada no puede ser futura.");
  if (entry.from && arrived < entry.from) return fail(`La llegada no puede ser antes de que se armara el traslado (${dayLabel(entry.from)}).`);
  const c = cleanArrival(entry.lines, Object.fromEntries(entry.lines.map((l) => [l.id, { received: field(form, `recv_${l.id}`), damaged: field(form, `dmg_${l.id}`), note: field(form, `note_${l.id}`) }])));
  if (!c.ok) return fail(c.msg);
  const photos = await evidencePhotos(entry.transfer_id, entry.dest_id);
  if (photos.length < MIN_EVIDENCE_PHOTOS) return fail("Sube al menos una foto de lo que recibiste antes de guardar.");

  for (const r of entry.lines.flatMap((l) => countRows(l, c.rows.find((x) => x.id === l.id)!))) {
    const { error } = await db().from("transfer_items").update({ received_qty: r.received_qty, damaged_qty: r.damaged_qty, received_note: r.received_note }).eq("id", r.id).eq("dest_id", entry.dest_id);
    if (error) return fail(`No se pudo guardar: ${error.message}`);
  }
  const note = field(form, "note").slice(0, 500) || null;
  const correction = !!entry.arrival;
  const saved = correction
    ? await db().from("transfer_arrivals").update({ arrived_at: arrived, note, received_by: user.id }).eq("transfer_id", entry.transfer_id).eq("dest_id", entry.dest_id)
    : await db().from("transfer_arrivals").insert({ transfer_id: entry.transfer_id, dest_id: entry.dest_id, arrived_at: arrived, note, received_by: user.id, created_at: new Date().toISOString() });
  if (saved.error) return fail(`No se pudo guardar: ${saved.error.message}`);

  // el traslado llega cuando cada bodega de destino registró su llegada
  const [t, items, arrivals] = await Promise.all([
    db().from("transfers").select("status").eq("id", entry.transfer_id).maybeSingle(),
    db().from("transfer_items").select("dest_id").eq("transfer_id", entry.transfer_id),
    db().from("transfer_arrivals").select("*").eq("transfer_id", entry.transfer_id),
  ]);
  const current = (t.data as { status: "transit" | "arrived" } | null)?.status;
  if (current) {
    const status = statusAfterArrivals({ status: current, items: (items.data ?? []) as never[], arrivals: (arrivals.data ?? []) as TransferArrival[] });
    if (status !== current) await db().from("transfers").update({ status, updated_at: new Date().toISOString() }).eq("id", entry.transfer_id);
  }

  const counted = totals(entry.lines.map((l) => ({ qty: l.qty, ...c.rows.find((r) => r.id === l.id)! })));
  await db().from("transfer_events").insert({
    transfer_id: entry.transfer_id, by_user: user.id, at: new Date().toISOString(),
    note: receptionNote({ who: user.name, dest: entry.dest, day: dayLabel(arrived), totals: counted, photos: photos.length, correction }),
  });
  refresh(entry.transfer_id);
  // las solicitudes que venían en este traslado pasan solas a "Recibido y verificado en destino"
  await advanceRequestsQuietly();
  redirect(`/bodega/${entry.transfer_id}/comprobante?b=${entry.dest_id}`);
}
