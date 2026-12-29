"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { authorizeAction, type SessionUser } from "@/lib/auth";
import { moneySymbol } from "@/lib/money";
import { can, dispatchesFrom, permissionLabel } from "@/lib/permissions";
import { IMPORT_FILE_TYPES, importFileProblem, importFileType, MAX_IMPORT_FILE_BYTES } from "@/lib/imports";
import { db } from "@/lib/supabase";
import { todayIn } from "@/lib/format";
import { dispatchPoints, dispatchWait } from "@/lib/envios";
import { sailText } from "@/lib/production";
import {
  arrivalFrom, cleanArrival, cleanHeader, cleanLine, cleanPoint, cleanTransferCost, dayLabel, isDay, isItemKind, isTransferDocKind, joinCourtesy, lineLabel, pendingFromOrigins, pointCode, productVariants,
  shipBlock, shipChecklist, statusAfterArrivals, transferDocLabel, variantGrid,
  type ProductVariant, type TransferArrival, type TransferDocKind, type TransferItem,
} from "@/lib/transfers";
import { advanceRequestsQuietly } from "@/lib/request-flow-data";
import { getTransfer, insertTransferRow, listPending, listPoints, listTransferCosts, listTransfers, removeTransferFiles, signedTransferUpload, storedTransferFile } from "@/lib/transfers-data";

// Compras › Traslados: crear y editar traslados, sus productos, la salida, la llegada a cada bodega, los
// documentos (manifiesto), las bodegas y "Por enviar".
//
// Casi todo es de Compras. Lo que hace quien despacha desde una bodega de origen (permiso de Envíos: armar con
// lo ya repartido, subir manifiesto, foto de la carga y costo, y marcar como enviado) pasa por `gate`, que lo
// deja solo en los traslados que salen de su bodega y mientras se preparan.

export type TransferFormState = { ok: boolean; msg: string } | null;
type Result<T = object> = ({ ok: true } & T) | { ok: false; msg: string };

const field = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail = (msg: string): TransferFormState => ({ ok: false, msg });
const GONE = "Ese traslado ya no existe.";
const missingTable = (e: { code?: string }) => e.code === "42P01" || e.code === "PGRST205";
const NO_TABLE = "Falta preparar la base de datos para los traslados. Avísale al administrador.";
const dbError = (prefix: string, e: { code?: string; message: string }) => fail(missingTable(e) ? NO_TABLE : `${prefix}: ${e.message}`);

async function logEvent(transferId: string, by: string | null, note: string) {
  await db().from("transfer_events").insert({ transfer_id: transferId, note, by_user: by, at: new Date().toISOString() });
}

function done(transferId: string, msg: string): TransferFormState {
  revalidatePath("/imports/transfers");
  revalidatePath(`/imports/transfers/${transferId}`);
  revalidatePath("/envios");
  revalidatePath(`/envios/${transferId}`);
  return { ok: true, msg };
}

/** El traslado (con productos y llegadas) si el id es válido. */
async function transferOf(id: string) {
  return UUID.test(id) ? getTransfer(id) : null;
}

const pointName = (points: { id: string; name: string }[], id: string) => points.find((p) => p.id === id)?.name ?? "bodega";

const no = (msg: string) => ({ ok: false as const, msg });
const NO_COMPRAS = `No tienes permiso de ${permissionLabel("imports")} para hacer esto.`;
const ALREADY_OUT = "Ese traslado ya salió: si hay que corregir algo, pídeselo a Miranova.";
type FullTransfer = NonNullable<Awaited<ReturnType<typeof getTransfer>>>;

/** El usuario, si es de Compras (`full`) o despacha desde alguna bodega de origen (permiso de Envíos). */
async function actor(): Promise<{ ok: true; user: SessionUser; full: boolean } | { ok: false; msg: string }> {
  const auth = await authorizeAction();
  if (!auth.ok) return auth;
  const full = can(auth.user, "imports");
  if (!full && !auth.user.permissions.includes("envios")) return no(NO_COMPRAS);
  return { ok: true, user: auth.user, full };
}

/**
 * Quién puede cambiar un traslado. Compras, todo. Quien envía desde una bodega de origen (permiso de Envíos),
 * solo los que salen de su bodega y mientras se preparan; de los demás recibe el mismo "ya no existe" (no delata
 * qué hay). `full` dice si es de Compras.
 */
async function gate(transferId: string): Promise<{ ok: true; user: SessionUser; t: FullTransfer; full: boolean } | { ok: false; msg: string }> {
  const auth = await actor();
  if (!auth.ok) return auth;
  const { full } = auth;
  const t = await transferOf(transferId);
  if (!t) return no(GONE);
  if (!full) {
    if (!dispatchesFrom(auth.user, t.origin_id)) return no(GONE);
    if (t.status !== "preparing") return no(ALREADY_OUT);
  }
  return { ok: true, user: auth.user, t, full };
}

// ─── Traslado ───

function headerInput(form: FormData) {
  return {
    origin_id: field(form, "origin_id"), dest_country: field(form, "dest_country"), carrier: field(form, "carrier"), reference: field(form, "reference"),
    shipped_at: field(form, "shipped_at"), eta: field(form, "eta"), notes: field(form, "notes"),
  };
}

/** Código nuevo del año; si dos se crean a la vez, se reintenta. */
async function insertTransfer(row: Record<string, unknown>, by: string): Promise<{ id: string } | { error: TransferFormState }> {
  const res = await insertTransferRow(row, by);
  return "error" in res ? { error: dbError("No se pudo crear", res.error) } : { id: res.id };
}

export async function createTransfer(_prev: TransferFormState, form: FormData): Promise<TransferFormState> {
  const auth = await authorizeAction("imports");
  if (!auth.ok) return auth;
  const points = await listPoints();
  const h = cleanHeader(headerInput(form), points);
  if (!h.ok) return fail(h.msg);
  // siempre nace "Preparando": la salida se registra solo con "Marcar como enviado", que exige manifiesto, foto
  // de la carga, costo con comprobante y fecha estimada (también para uno que ya salió y se carga después)
  const res = await insertTransfer({ ...h.row, shipped_at: null, status: "preparing" }, auth.user.id);
  if ("error" in res) return res.error;
  await logEvent(res.id, auth.user.id, "Traslado creado");
  revalidatePath("/imports/transfers");
  redirect(`/imports/transfers/${res.id}`);
}

export async function updateTransfer(_prev: TransferFormState, form: FormData): Promise<TransferFormState> {
  const auth = await authorizeAction("imports");
  if (!auth.ok) return auth;
  const t = await transferOf(field(form, "id"));
  if (!t) return fail(GONE);
  const points = await listPoints();
  const h = cleanHeader(headerInput(form), points);
  if (!h.ok) return fail(h.msg);
  if (t.items.length && h.row.dest_country !== t.dest_country) return fail("Ya tiene productos para otro país: quítalos antes de cambiar el país.");
  if (t.items.some((i) => i.dest_id === h.row.origin_id)) return fail("Un producto va a la misma bodega de origen: cámbialo antes.");
  const row = h.row;
  if ((t.status === "transit" || t.status === "arrived") && !row.shipped_at) return fail("Ya salió: escribe la fecha de salida.");
  // mientras se prepara (o cancelado sin haber salido) no tiene fecha de salida: ponerla aquí no lo saca; sale
  // solo con "Marcar como enviado", que revisa el candado
  if (t.status === "preparing" || (t.status === "cancelled" && !t.shipped_at)) row.shipped_at = null;
  const { error } = await db().from("transfers").update({ ...row, updated_at: new Date().toISOString() }).eq("id", t.id);
  if (error) return dbError("No se pudo guardar", error);
  await logEvent(t.id, auth.user.id, "Datos del traslado editados");
  return done(t.id, "Guardado.");
}

/**
 * Sale: fecha de salida y estimada de llegada. Es la única forma de que un traslado pase a "En camino", y tiene
 * candado para todos (también dueños y gerencia): productos, manifiesto, foto de la carga, lo que costó con su
 * comprobante y la fecha estimada de llegada.
 */
export async function shipTransfer(_prev: TransferFormState, form: FormData): Promise<TransferFormState> {
  const g = await gate(field(form, "id"));
  if (!g.ok) return g;
  const { t, user, full } = g;
  if (t.status !== "preparing") return fail("Ese traslado ya salió.");
  const shipped = field(form, "shipped_at");
  const eta = field(form, "eta") || null;
  if (!isDay(shipped)) return fail("Escribe la fecha de salida.");
  if (eta && !isDay(eta)) return fail("Revisa la fecha estimada de llegada.");
  if (eta && eta < shipped) return fail("La llegada estimada no puede ser antes de la salida.");
  const block = shipBlock(shipChecklist({ items: t.items.length, documents: t.documents, costs: await listTransferCosts(t.id), eta }));
  if (block) return fail(block);
  const carrier = field(form, "carrier").slice(0, 60) || t.carrier;
  const reference = field(form, "reference").slice(0, 80) || t.reference;
  // comentario de quien lo despacha (cuántas cajas, quién lo recibe…): se suma a las notas del traslado
  const comment = field(form, "note").slice(0, 500);
  const notes = comment ? [t.notes, comment].filter(Boolean).join("\n").slice(0, 2000) : t.notes;
  const { error } = await db().from("transfers").update({ status: "transit", shipped_at: shipped, eta, carrier, reference, notes, updated_at: new Date().toISOString() }).eq("id", t.id);
  if (error) return dbError("No se pudo guardar", error);
  await logEvent(t.id, user.id, `${sailText(shipped, todayIn())}; llegada estimada ${dayLabel(eta)}${carrier ? ` · lo lleva ${carrier}` : ""}`);
  revalidatePath("/bodega");
  // las solicitudes que iban en este traslado pasan solas a "En tránsito"
  await advanceRequestsQuietly();
  const ok = done(t.id, "Marcado como enviado.");
  // quien lo despacha va a su comprobante de envío (para la captura de WhatsApp)
  if (!full) redirect(`/envios/${t.id}/comprobante`);
  return ok;
}

/** Cancelar (no cuenta como enviado) o reabrir un cancelado. Quien despacha solo cancela uno suyo que se prepara. */
export async function setTransferCancelled(_prev: TransferFormState, form: FormData): Promise<TransferFormState> {
  const g = await gate(field(form, "id"));
  if (!g.ok) return g;
  const { t, user, full } = g;
  const cancel = field(form, "cancel") === "1";
  if (!full && !cancel) return fail(NO_COMPRAS);
  if (cancel && t.status === "arrived") return fail("Ya llegó: no se puede cancelar.");
  const status = cancel ? "cancelled" : t.shipped_at ? statusAfterArrivals({ ...t, status: "transit" }) : "preparing";
  const { error } = await db().from("transfers").update({ status, updated_at: new Date().toISOString() }).eq("id", t.id);
  if (error) return dbError("No se pudo guardar", error);
  await logEvent(t.id, user.id, cancel ? "Traslado cancelado" : "Traslado reabierto");
  const ok = done(t.id, cancel ? "Traslado cancelado." : "Traslado reabierto.");
  if (!full) redirect("/envios");
  return ok;
}

export async function deleteTransfer(_prev: TransferFormState, form: FormData): Promise<TransferFormState> {
  const auth = await authorizeAction("imports");
  if (!auth.ok) return auth;
  const t = await transferOf(field(form, "id"));
  if (!t) return fail(GONE);
  if (field(form, "confirm").toUpperCase() !== "ELIMINAR") return fail("Escribe ELIMINAR para confirmar.");
  if (t.arrivals.length) return fail("Ya tiene llegadas registradas: cancélalo en vez de borrarlo.");
  const { data: docs } = await db().from("transfer_documents").select("storage_path").eq("transfer_id", t.id);
  const { error } = await db().from("transfers").delete().eq("id", t.id);
  if (error) return dbError("No se pudo borrar", error);
  await removeTransferFiles(((docs ?? []) as { storage_path: string }[]).map((d) => d.storage_path)).catch(() => {});
  revalidatePath("/imports/transfers");
  redirect("/imports/transfers");
}

// ─── Productos ───

/** ¿Se pueden cambiar los productos de esta bodega? (no después de registrar su llegada, ni cancelado o llegado) */
function editable(t: { status: string; arrivals: TransferArrival[] }, destId: string): string | null {
  if (t.status === "cancelled") return "El traslado está cancelado.";
  if (t.status === "arrived") return "El traslado ya llegó.";
  if (t.arrivals.some((a) => a.dest_id === destId)) return "Esa bodega ya registró la llegada.";
  return null;
}

/** Variantes (color, talla…) de un producto del catálogo, para pedir la cantidad de cada una. */
export async function transferProductVariants(accountId: string, productId: string): Promise<ProductVariant[]> {
  const auth = await authorizeAction("imports");
  if (!auth.ok || !UUID.test(accountId) || !productId || productId.length > 120) return [];
  const { data } = await db().from("products").select("raw").eq("account_id", accountId).eq("external_id", productId).maybeSingle();
  return productVariants((data as { raw?: unknown } | null)?.raw);
}

const fmt = (n: number) => n.toLocaleString("en-US");

export async function addTransferLine(_prev: TransferFormState, form: FormData): Promise<TransferFormState> {
  const auth = await authorizeAction("imports");
  if (!auth.ok) return auth;
  const t = await transferOf(field(form, "id"));
  if (!t) return fail(GONE);
  const points = await listPoints();
  const accountId = field(form, "account_id");
  const externalId = field(form, "product_id").slice(0, 120);
  let product: { name: string; sku: string | null; image_url: string | null; raw?: unknown } | null = null;
  if (accountId || externalId) {
    if (!UUID.test(accountId) || !externalId) return fail("Ese producto ya no está en el catálogo.");
    const { data } = await db().from("products").select("name, sku, image_url, raw").eq("account_id", accountId).eq("external_id", externalId).maybeSingle();
    if (!data) return fail("Ese producto ya no está en el catálogo.");
    product = data as { name: string; sku: string | null; image_url: string | null; raw?: unknown };
  }
  const base = { dest_id: field(form, "dest_id"), kind: field(form, "kind"), name: product?.name ?? field(form, "name") };
  const ctx = { points, origin_id: t.origin_id, country: t.dest_country };
  // con variantes del catálogo: una línea por cada variante con cantidad (los datos de la variante salen de Drop, no del formulario)
  const variants = product ? productVariants(product.raw) : [];
  const grid = variantGrid(variants);
  const order = new Map(grid ? grid.rows.flatMap((r) => grid.cols.map((c) => grid.at(r, c)?.id)).filter(Boolean).map((id, i) => [id!, i]) : []);
  // en el orden de la cuadrícula (color y talla), o en el de Drop si van en lista
  const asked = variants.filter((v) => field(form, `vq_${v.id}`).replace(/[,\s]/g, "") !== "")
    .sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  const lines: ReturnType<typeof cleanLine>[] = asked.length
    ? asked.map((v) => cleanLine({ ...base, sku: v.sku ?? product?.sku ?? "", qty: field(form, `vq_${v.id}`), variant: v.name }, ctx))
    : variants.length && [...form.keys()].some((k) => k.startsWith("vq_"))
      ? [{ ok: false, msg: "Escribe cuántas salen de al menos una variante." }]
      : [cleanLine({ ...base, sku: product?.sku ?? field(form, "sku"), qty: field(form, "qty"), variant: product ? "" : field(form, "variant") }, ctx)];
  const bad = lines.find((l) => !l.ok);
  if (bad && !bad.ok) return fail(bad.msg);
  const rows = lines.flatMap((l) => (l.ok ? [l.row] : []));
  const blocked = editable(t, rows[0].dest_id);
  if (blocked) return fail(blocked);
  let position = t.items.reduce((m, i) => Math.max(m, i.position), -1);
  const now = new Date().toISOString();
  const { error } = await db().from("transfer_items").insert(rows.map((r, i) => ({
    transfer_id: t.id, ...r, variant_id: asked[i]?.id ?? null, account_id: product ? accountId : null, product_external_id: product ? externalId : null,
    image_url: product?.image_url ?? null, position: ++position, created_at: now,
  })));
  if (error) return dbError("No se pudo agregar", error);
  const total = rows.reduce((n, r) => n + r.qty, 0);
  const detail = rows.length > 1 || rows[0].variant ? `: ${rows.map((r) => `${r.variant ?? ""} ${fmt(r.qty)}`.trim()).join(", ")}` : "";
  await logEvent(t.id, auth.user.id, `Producto agregado: ${rows[0].name} (${fmt(total)} u. a ${pointName(points, rows[0].dest_id)}${detail})`);
  return done(t.id, `${rows[0].name} agregado${rows.length > 1 ? ` (${rows.length} variantes)` : ""}.`);
}

export async function updateTransferLine(_prev: TransferFormState, form: FormData): Promise<TransferFormState> {
  const g = await gate(field(form, "id"));
  if (!g.ok) return g;
  const { t, user, full } = g;
  // las unidades, la bodega y la clase de un producto solo las cambia Miranova: quien despacha manda lo repartido, completo
  if (!full) return fail("Las unidades de un traslado solo las cambia Miranova. Si no puedes enviar todo, avísale.");
  const line = t.items.find((i) => i.id === field(form, "item_id"));
  if (!line) return fail("Ese producto ya no está en el traslado.");
  const points = await listPoints();
  const c = cleanLine({ dest_id: field(form, "dest_id"), kind: field(form, "kind"), name: line.name, sku: line.sku ?? "", qty: field(form, "qty"), variant: line.variant ?? "" }, { points, origin_id: t.origin_id, country: t.dest_country });
  if (!c.ok) return fail(c.msg);
  const blocked = editable(t, line.dest_id) ?? editable(t, c.row.dest_id);
  if (blocked) return fail(blocked);
  const { error } = await db().from("transfer_items").update({ dest_id: c.row.dest_id, kind: c.row.kind, qty: c.row.qty, courtesy_qty: Math.min(line.courtesy_qty ?? 0, c.row.qty) }).eq("id", line.id);
  if (error) return dbError("No se pudo guardar", error);
  await logEvent(t.id, user.id, `Producto editado: ${lineLabel(line)} (${c.row.qty.toLocaleString("en-US")} u. a ${pointName(points, c.row.dest_id)})`);
  return done(t.id, "Guardado.");
}

export async function removeTransferLine(_prev: TransferFormState, form: FormData): Promise<TransferFormState> {
  const g = await gate(field(form, "id"));
  if (!g.ok) return g;
  const { t, user, full } = g;
  const line = t.items.find((i) => i.id === field(form, "item_id"));
  if (!line) return fail("Ese producto ya no está en el traslado.");
  const blocked = editable(t, line.dest_id);
  if (blocked) return fail(blocked);
  // quien despacha ve el producto con su cortesía como uno solo: se van juntos
  const gifts = full ? [] : joinCourtesy(t.items).find((x) => x.main.id === line.id)?.gifts ?? [];
  const { error } = await db().from("transfer_items").delete().in("id", [line.id, ...gifts.map((x) => x.id)]);
  if (error) return dbError("No se pudo quitar", error);
  await logEvent(t.id, user.id, `Producto quitado: ${lineLabel(line)}`);
  return done(t.id, "Quitado.");
}

// ─── Costo del traslado ───

/**
 * Una línea de lo que costó el traslado (flete, trámite de frontera…) con su moneda y su comprobante. La carga
 * Compras o quien lo despacha (el candado de envío la exige). El comprobante es un archivo ya subido a Storage
 * (`doc_path`) que se registra junto con el costo; quien despacha no puede cargar un costo sin él.
 */
export async function addTransferCost(_prev: TransferFormState, form: FormData): Promise<TransferFormState> {
  const g = await gate(field(form, "id"));
  if (!g.ok) return g;
  const { t, user, full } = g;
  const c = cleanTransferCost({ label: field(form, "label"), amount: field(form, "amount"), currency: field(form, "currency") });
  if (!c.ok) return fail(c.msg);
  const path = field(form, "doc_path");
  if (!path && !full) return fail("Sube el comprobante del costo (foto o PDF).");
  let documentId: string | null = null;
  if (path) {
    const doc = await saveDocument(t.id, path, "cost", field(form, "doc_name"), user.id);
    if (!doc.ok) return fail(doc.msg);
    documentId = doc.id;
  }
  const { error } = await db().from("transfer_costs").insert({ transfer_id: t.id, ...c.row, document_id: documentId, created_by: user.id, created_at: new Date().toISOString() });
  if (error) {
    if (documentId) {
      await db().from("transfer_documents").delete().eq("id", documentId);
      await removeTransferFiles([path]).catch(() => {});
    }
    return dbError("No se pudo guardar", error);
  }
  // el historial lo ve todo Compras (también "solo ver"): va el nombre, no el monto
  await logEvent(t.id, user.id, `Costo registrado: ${c.row.label}${documentId ? " (con comprobante)" : " (sin comprobante)"}`);
  revalidatePath("/profit/costs");
  return done(t.id, `Costo agregado: ${c.row.label} · ${moneySymbol(c.row.currency)}${c.row.amount.toLocaleString("en-US", { minimumFractionDigits: 2 })}.`);
}

/** Quita una línea de costo y, con ella, su comprobante. */
export async function removeTransferCost(_prev: TransferFormState, form: FormData): Promise<TransferFormState> {
  const auth = await actor();
  if (!auth.ok) return auth;
  const id = field(form, "cost_id");
  if (!UUID.test(id)) return fail("Ese costo ya no existe.");
  const { data, error: readErr } = await db().from("transfer_costs").select("transfer_id, label, document_id").eq("id", id).maybeSingle();
  if (readErr) return dbError("No se pudo quitar", readErr);
  const cost = data as { transfer_id: string; label: string; document_id: string | null } | null;
  if (!cost) return fail("Ese costo ya no existe.");
  const g = await gate(cost.transfer_id);
  if (!g.ok) return g;
  const { error } = await db().from("transfer_costs").delete().eq("id", id);
  if (error) return dbError("No se pudo quitar", error);
  if (cost.document_id) {
    const { data: doc } = await db().from("transfer_documents").select("storage_path").eq("id", cost.document_id).maybeSingle();
    await db().from("transfer_documents").delete().eq("id", cost.document_id);
    const file = (doc as { storage_path: string } | null)?.storage_path;
    if (file) await removeTransferFiles([file]).catch(() => {});
  }
  await logEvent(cost.transfer_id, g.user.id, `Costo quitado: ${cost.label}`);
  revalidatePath("/profit/costs");
  return done(cost.transfer_id, "Costo quitado.");
}

// ─── Llegada a una bodega ───

/** Lo que llegó a una bodega: fecha y, por producto, recibidas, dañadas y nota. Se puede corregir después. */
export async function registerArrival(_prev: TransferFormState, form: FormData): Promise<TransferFormState> {
  const auth = await authorizeAction("imports");
  if (!auth.ok) return auth;
  const t = await transferOf(field(form, "id"));
  if (!t) return fail(GONE);
  if (t.status === "preparing") return fail("Primero márcalo como enviado.");
  if (t.status === "cancelled") return fail("El traslado está cancelado.");
  const destId = field(form, "dest_id");
  const items = t.items.filter((i) => i.dest_id === destId);
  if (!items.length) return fail("Esa bodega no tiene productos en este traslado.");
  const arrived = field(form, "arrived_at");
  if (!isDay(arrived)) return fail("Escribe la fecha de llegada.");
  if (arrived > todayIn()) return fail("La fecha de llegada no puede ser futura.");
  if (arrived < (arrivalFrom(t) ?? arrived)) return fail("La llegada no puede ser antes de que se armara el traslado.");
  const c = cleanArrival(items, Object.fromEntries(items.map((i) => [i.id, { received: field(form, `recv_${i.id}`), damaged: field(form, `dmg_${i.id}`), note: field(form, `note_${i.id}`) }])));
  if (!c.ok) return fail(c.msg);
  for (const r of c.rows) {
    const { error } = await db().from("transfer_items").update({ received_qty: r.received_qty, damaged_qty: r.damaged_qty, received_note: r.received_note }).eq("id", r.id);
    if (error) return dbError("No se pudo guardar", error);
  }
  const arrival: TransferArrival = { transfer_id: t.id, dest_id: destId, arrived_at: arrived, note: field(form, "note").slice(0, 500) || null, received_by: auth.user.id };
  const { error } = await db().from("transfer_arrivals").upsert({ ...arrival, created_at: new Date().toISOString() }, { onConflict: "transfer_id,dest_id" });
  if (error) return dbError("No se pudo guardar", error);
  const arrivals = [...t.arrivals.filter((a) => a.dest_id !== destId), arrival];
  const status = statusAfterArrivals({ ...t, arrivals });
  if (status !== t.status) await db().from("transfers").update({ status, updated_at: new Date().toISOString() }).eq("id", t.id);
  const points = await listPoints();
  const sent = items.reduce((s, i) => s + i.qty, 0);
  const got = c.rows.reduce((s, r) => s + r.received_qty, 0);
  const dmg = c.rows.reduce((s, r) => s + r.damaged_qty, 0);
  const missing = items.reduce((s, i) => s + Math.max(0, i.qty - (c.rows.find((r) => r.id === i.id)?.received_qty ?? 0)), 0);
  await logEvent(t.id, auth.user.id, `Llegó a ${pointName(points, destId)} el ${dayLabel(arrived)}: ${got.toLocaleString("en-US")} de ${sent.toLocaleString("en-US")} u.${missing ? `, merma ${missing.toLocaleString("en-US")}` : ""}${dmg ? `, ${dmg.toLocaleString("en-US")} dañadas` : ""}`);
  await advanceRequestsQuietly();
  return done(t.id, status === "arrived" ? "Llegada guardada. El traslado llegó completo." : "Llegada guardada.");
}

/**
 * Anota que Miranova ya ingresó en Drop el inventario que recibió una bodega (o lo deshace). Desde entonces la
 * bodega ya no puede corregir su conteo: solo Miranova.
 */
export async function setArrivalStocked(_prev: TransferFormState, form: FormData): Promise<TransferFormState> {
  const auth = await authorizeAction("imports");
  if (!auth.ok) return auth;
  const t = await transferOf(field(form, "id"));
  if (!t) return fail(GONE);
  const destId = field(form, "dest_id");
  const arrival = t.arrivals.find((a) => a.dest_id === destId);
  if (!arrival) return fail("Esa bodega todavía no registra su llegada.");
  const on = field(form, "stocked") !== "0";
  if (on === !!arrival.stocked_at) return done(t.id, on ? "Ya estaba marcado como ingresado en Drop." : "Ya estaba sin marcar.");
  const { error } = await db()
    .from("transfer_arrivals")
    .update({ stocked_at: on ? new Date().toISOString() : null, stocked_by: on ? auth.user.id : null })
    .eq("transfer_id", t.id).eq("dest_id", destId);
  if (error) return dbError("No se pudo guardar", error);
  const points = await listPoints();
  await logEvent(t.id, auth.user.id, on ? `Inventario de ${pointName(points, destId)} ingresado en Drop` : `Se quitó la marca de ingresado en Drop de ${pointName(points, destId)}`);
  revalidatePath("/bodega");
  revalidatePath(`/bodega/${t.id}`);
  revalidatePath("/imports/ingresos");
  await advanceRequestsQuietly();
  return done(t.id, on ? "Marcado como ingresado en Drop." : "Marca quitada: la bodega puede volver a corregir su conteo.");
}

// ─── Documentos (manifiesto, foto de la carga, comprobantes) ───

/** Lo que se sube como documento suelto; el comprobante de un costo ("cost") se registra con su costo. */
const UPLOAD_KINDS: TransferDocKind[] = ["manifest", "cargo", "photo", "other"];
/** Clases que son una foto (no PDF ni Excel). */
const PHOTO_KINDS: TransferDocKind[] = ["cargo", "photo"];
const isTransferFilePath = (path: string, transferId: string) =>
  new RegExp(`^${transferId}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.(pdf|jpg|png|webp|xlsx)$`).test(path);
/** ¿Ese tipo de archivo sirve para esa clase de documento? Fotos: solo imagen; comprobante: foto o PDF. */
const fits = (kind: TransferDocKind, contentType: string) => {
  const type = IMPORT_FILE_TYPES[contentType];
  return !!type && (!PHOTO_KINDS.includes(kind) || type.photo) && (kind !== "cost" || type.photo || type.ext === "pdf");
};
const wrongFile = (kind: TransferDocKind) =>
  PHOTO_KINDS.includes(kind) ? "La foto debe ser JPG, PNG o WEBP de hasta 25 MB." : kind === "cost" ? "El comprobante debe ser una foto o un PDF de hasta 25 MB." : "Solo PDF, fotos o Excel de hasta 25 MB.";
/** La foto de la llegada es evidencia de la bodega que recibe: quien despacha no la sube ni la borra. */
const NOT_YOURS = "Esa clase de documento no la sube quien despacha.";

/** Prepara la subida de un documento (enlace firmado de Storage). `kind` "cost": el comprobante de un costo. */
export async function startTransferUpload(transferId: string, kind: string, filename: string, type: string, size: number): Promise<Result<{ path: string; url: string; type: string }>> {
  if (!isTransferDocKind(kind)) return { ok: false, msg: "Tipo de documento no válido." };
  const g = await gate(String(transferId ?? ""));
  if (!g.ok) return g;
  if (!g.full && kind === "photo") return { ok: false, msg: NOT_YOURS };
  const name = String(filename ?? "").slice(0, 200);
  const problem = importFileProblem(String(type ?? ""), name, Number(size), PHOTO_KINDS.includes(kind));
  if (problem) return { ok: false, msg: problem };
  const ct = importFileType(String(type ?? ""), name)!;
  if (!fits(kind, ct)) return { ok: false, msg: wrongFile(kind) };
  try {
    return { ok: true, type: ct, ...(await signedTransferUpload(g.t.id, IMPORT_FILE_TYPES[ct].ext)) };
  } catch {
    return { ok: false, msg: "No se pudo preparar la subida. Inténtalo de nuevo." };
  }
}

/** Registra un archivo ya subido a Storage como documento del traslado; toma tipo y tamaño de Storage. */
async function saveDocument(transferId: string, path: string, kind: TransferDocKind, filename: string, userId: string): Promise<Result<{ id: string }>> {
  if (!isTransferFilePath(path, transferId)) return { ok: false, msg: "Ruta de archivo no válida." };
  const info = await storedTransferFile(path);
  if (!info) return { ok: false, msg: "El archivo no llegó a guardarse; vuelve a subirlo." };
  // un archivo es un documento: no se registra dos veces (borrar uno dejaría al otro sin archivo)
  const { data: used } = await db().from("transfer_documents").select("id").eq("storage_path", path).limit(1);
  if ((used ?? []).length) return { ok: false, msg: "Ese archivo ya está registrado: súbelo de nuevo." };
  if (!fits(kind, info.contentType) || info.size > MAX_IMPORT_FILE_BYTES) {
    await removeTransferFiles([path]).catch(() => {});
    return { ok: false, msg: wrongFile(kind) };
  }
  const { data, error } = await db()
    .from("transfer_documents")
    .insert({ transfer_id: transferId, kind, storage_path: path, filename: String(filename ?? "").slice(0, 200) || null, content_type: info.contentType, size_bytes: info.size, uploaded_by: userId, created_at: new Date().toISOString() })
    .select("id")
    .single();
  if (error || !data) {
    await removeTransferFiles([path]).catch(() => {});
    return { ok: false, msg: missingTable(error ?? {}) ? NO_TABLE : `No se pudo guardar: ${error?.message ?? "sin respuesta"}` };
  }
  return { ok: true, id: (data as { id: string }).id };
}

/** Registra un documento ya subido (manifiesto, foto de la carga…). */
export async function registerTransferDocument(transferId: string, path: string, kind: string, filename: string): Promise<Result<{ id: string }>> {
  if (!isTransferDocKind(kind) || !UPLOAD_KINDS.includes(kind)) return { ok: false, msg: "Tipo de documento no válido." };
  const g = await gate(String(transferId ?? ""));
  if (!g.ok) return g;
  if (!g.full && kind === "photo") return { ok: false, msg: NOT_YOURS };
  const doc = await saveDocument(g.t.id, String(path ?? ""), kind, String(filename ?? ""), g.user.id);
  if (!doc.ok) return doc;
  await logEvent(g.t.id, g.user.id, `${transferDocLabel(kind)}: se subió ${String(filename ?? "").slice(0, 200) || "un archivo"}`);
  done(g.t.id, "");
  return doc;
}

export async function removeTransferDocument(_prev: TransferFormState, form: FormData): Promise<TransferFormState> {
  const auth = await actor();
  if (!auth.ok) return auth;
  const id = field(form, "doc_id");
  if (!UUID.test(id)) return fail("Ese documento ya no existe.");
  const { data } = await db().from("transfer_documents").select("transfer_id, kind, storage_path, filename").eq("id", id).maybeSingle();
  const doc = data as { transfer_id: string; kind: string; storage_path: string; filename: string | null } | null;
  if (!doc) return fail("Ese documento ya no existe.");
  const g = await gate(doc.transfer_id);
  if (!g.ok) return g;
  if (!g.full && doc.kind === "photo") return fail(NOT_YOURS);
  if (doc.kind === "cost") {
    // el comprobante se va con su costo; suelto solo se borra si ya no es de ninguno
    const { data: costs } = await db().from("transfer_costs").select("id").eq("document_id", id).limit(1);
    if ((costs ?? []).length) return fail("Ese comprobante es de un costo: quita el costo y se borra con él.");
  }
  const { error } = await db().from("transfer_documents").delete().eq("id", id);
  if (error) return dbError("No se pudo quitar", error);
  await removeTransferFiles([doc.storage_path]).catch(() => {});
  await logEvent(doc.transfer_id, g.user.id, `${transferDocLabel(doc.kind)}: se quitó ${doc.filename ?? "un archivo"}`);
  return done(doc.transfer_id, "Documento quitado.");
}

// ─── Por enviar ───

/**
 * Arma un traslado con lo elegido de "Por enviar" de un país: cada fila con su clave de reparto, bodega y
 * cantidad (no más de lo que falta; quien despacha manda siempre lo que falta, completo). Queda "Preparando"
 * con esos productos.
 */
export async function buildTransfer(_prev: TransferFormState, form: FormData): Promise<TransferFormState> {
  const auth = await actor();
  if (!auth.ok) return auth;
  const { full } = auth;
  const points = await listPoints();
  const h = cleanHeader({ origin_id: field(form, "origin_id"), dest_country: field(form, "dest_country"), carrier: field(form, "carrier"), notes: "" }, points);
  if (!h.ok) return fail(h.msg);
  // quien despacha arma solo desde su bodega y con lo que sale de ahí; no cambia la clase del producto
  if (!full && !dispatchesFrom(auth.user, h.row.origin_id)) return fail("Esa bodega de origen no está asignada a tu usuario.");
  const transfers = await listTransfers();
  const all = (await listPending(transfers, points)).filter((p) => p.country === h.row.dest_country);
  const pending = full ? all : pendingFromOrigins(all, points, [h.row.origin_id]);
  const chosen = form.getAll("source").map(String);
  if (!chosen.length) return fail("Marca al menos un producto.");
  const lines: Omit<TransferItem, "id" | "transfer_id" | "received_qty" | "damaged_qty" | "received_note">[] = [];
  for (const [n, source] of chosen.entries()) {
    const p = pending.find((x) => x.source === source);
    if (!p) return fail("Algo de lo marcado ya no está por enviar. Recarga la página.");
    // lo que se está juntando en Guatemala no sale por partes; solo Miranova puede decidir que salga antes
    const wait = full ? null : dispatchWait(p);
    if (wait) return fail(`${p.product} todavía no puede salir. ${wait}.`);
    const kind = (full && field(form, `kind_${source}`)) || p.kind;
    // quien despacha no elige unidades: sale completo lo que falta enviar de ese reparto
    const qty = full ? field(form, `qty_${source}`) : String(p.pending);
    const c = cleanLine({ dest_id: field(form, `dest_${source}`) || p.dest_id || "", kind: isItemKind(kind) ? kind : p.kind, name: p.product, qty }, {
      points, origin_id: h.row.origin_id, country: h.row.dest_country,
    });
    if (!c.ok) return fail(c.msg);
    if (!full && !dispatchPoints(points, h.row.dest_country, h.row.origin_id).some((d) => d.id === c.row.dest_id)) return fail("A esa bodega no se manda desde aquí: recarga la página.");
    if (c.row.qty > p.pending) return fail(`${p.product}: faltan enviar ${p.pending.toLocaleString("en-US")}; no puedes mandar ${c.row.qty.toLocaleString("en-US")}.`);
    lines.push({ ...c.row, account_id: null, product_external_id: null, image_url: null, source, position: n, courtesy_qty: Math.min(p.courtesy ?? 0, Math.max(0, c.row.qty - (p.pending - (p.courtesy ?? 0)))) });
  }
  const res = await insertTransfer({ ...h.row, status: "preparing" }, auth.user.id);
  if ("error" in res) return res.error;
  const { error } = await db().from("transfer_items").insert(lines.map((l) => ({ ...l, transfer_id: res.id, created_at: new Date().toISOString() })));
  if (error) {
    await db().from("transfers").delete().eq("id", res.id);
    return dbError("No se pudieron agregar los productos", error);
  }
  await logEvent(res.id, auth.user.id, `Traslado armado desde "Por enviar" con ${lines.length} ${lines.length === 1 ? "producto" : "productos"}`);
  revalidatePath("/imports/transfers");
  revalidatePath("/envios");
  redirect(full ? `/imports/transfers/${res.id}` : `/envios/${res.id}`);
}

/** Dar un reparto por enviado sin traslado (se mandó por fuera o ya no se manda): sale de "Por enviar". */
export async function settlePending(_prev: TransferFormState, form: FormData): Promise<TransferFormState> {
  const auth = await authorizeAction("imports");
  if (!auth.ok) return auth;
  const source = field(form, "source");
  if (!/^(req|lab):[^\s]{1,300}$/.test(source)) return fail("Ese reparto ya no existe.");
  const { error } = await db().from("transfer_settled").upsert({ source, note: field(form, "note").slice(0, 300) || null, by_user: auth.user.id, at: new Date().toISOString() }, { onConflict: "source" });
  if (error) return dbError("No se pudo guardar", error);
  revalidatePath("/imports/transfers");
  return { ok: true, msg: "Quitado de por enviar." };
}

// ─── Bodegas ───

export async function savePoint(_prev: TransferFormState, form: FormData): Promise<TransferFormState> {
  const auth = await authorizeAction("imports");
  if (!auth.ok) return auth;
  const id = field(form, "id");
  if (id && !UUID.test(id)) return fail("Esa bodega ya no existe.");
  const c = cleanPoint({
    name: field(form, "name"), country: field(form, "country"), city: field(form, "city"), goods: field(form, "goods"),
    is_origin: form.get("is_origin") === "1", is_destination: form.get("is_destination") === "1", accounts: form.getAll("accounts").map(String),
    active: form.get("active") !== "0", drop_warehouse: field(form, "drop_warehouse"),
  });
  if (!c.ok) return fail(c.msg);
  const points = await listPoints();
  const now = new Date().toISOString();
  if (id) {
    const current = points.find((p) => p.id === id);
    if (!current) return fail("Esa bodega ya no existe.");
    const { error } = await db().from("transfer_points").update({ ...c.row, updated_at: now }).eq("id", id);
    if (error) return dbError("No se pudo guardar", error);
  } else {
    const position = points.reduce((m, p) => Math.max(m, p.position), 0) + 10;
    const code = pointCode(c.row.name, c.row.country, points.map((p) => p.code));
    const { error } = await db().from("transfer_points").insert({ ...c.row, code, position, created_at: now, updated_at: now });
    if (error) return dbError("No se pudo guardar", error);
  }
  revalidatePath("/imports/transfers");
  return { ok: true, msg: id ? "Bodega guardada." : `${c.row.name} agregada.` };
}
