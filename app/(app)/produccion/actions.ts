"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { authorizeAction, type SessionUser } from "@/lib/auth";
import { todayIn } from "@/lib/format";
import { IMPORT_FILE_TYPES, importFileProblem, importFileType, MAX_IMPORT_FILE_BYTES } from "@/lib/imports";
import { sameOrder } from "@/lib/lab-purchases";
import { can, permissionLabel, producesAt } from "@/lib/permissions";
import {
  arrivalFloor, canCountDelivery, cleanDelivery, cleanLabReception, cleanPromise, isBoxKind, isLabDocKind, MAX_LAB_PHOTOS, MIN_LAB_PHOTOS, orderCourtesy, RAULITO, RAULITO_GTQ_PER_UNIT,
  raulitoCost, receptionText, sailText, SPEC_REQUIRED, specMissing, statusAfter, visibleToLab, type LabDocKind,
} from "@/lib/production";
import { docsOf, getHubDelivery, getOrder, listOrders } from "@/lib/production-data";
import { advanceRequestsQuietly } from "@/lib/request-flow-data";
import { orderDestinations } from "@/lib/request-supply-data";
import { db } from "@/lib/supabase";
import { dayLabel } from "@/lib/transfers";
import { insertTransferRow, listPoints, removeTransferFiles, signedTransferUpload, storedTransferFile } from "@/lib/transfers-data";

// Órdenes de producción: lo que pasa después de crear la orden (Compras › Laboratorios). Tres papeles:
//   Compras: sube la ficha técnica y puede hacer todo lo demás.
//   El laboratorio (permiso de Laboratorio, con su bodega): registra cada entrega con lote, cajas y fotos, en
//     las órdenes de su laboratorio (con ficha técnica, si es obligatoria: SPEC_REQUIRED).
//   La bodega de Guatemala (permiso de Bodega, con su bodega): recibe y cuenta las entregas que van a ella.
// Cada acción revisa por su cuenta quién es y qué orden o entrega toca.

export type ProductionState = { ok: boolean; msg: string } | null;
type Result<T = object> = ({ ok: true } & T) | { ok: false; msg: string };

const field = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const no = (msg: string) => ({ ok: false as const, msg });
const GONE = "Esa orden ya no existe.";
const NO_COMPRAS = `No tienes permiso de ${permissionLabel("imports")} para hacer esto.`;
const n = (v: number) => v.toLocaleString("en-US");
type FullOrder = NonNullable<Awaited<ReturnType<typeof getOrder>>>;

async function logEvent(orderId: string, by: string | null, note: string) {
  await db().from("lab_events").insert({ purchase_id: orderId, note, by_user: by, at: new Date().toISOString() });
}

function refresh(orderId: string) {
  for (const path of ["/imports/labs", `/imports/labs/${orderId}`, "/produccion", `/produccion/${orderId}`, "/bodega", "/movimientos", "/imports/transfers", "/imports/ingresos", "/envios"]) revalidatePath(path);
}

/**
 * Quién puede tocar una orden: Compras, todo. Con `lab`, también el laboratorio de esa orden, si ya la puede ver
 * (tiene ficha técnica y no está cancelada). A los demás, el mismo "ya no existe".
 */
async function orderGate(orderId: string, opts: { lab?: boolean } = {}): Promise<{ ok: true; user: SessionUser; full: boolean; order: FullOrder } | { ok: false; msg: string }> {
  const auth = await authorizeAction();
  if (!auth.ok) return auth;
  const full = can(auth.user, "imports");
  if (!full && !(opts.lab && auth.user.permissions.includes("laboratorio"))) return no(NO_COMPRAS);
  const order = UUID.test(orderId) ? await getOrder(orderId) : null;
  if (!order) return no(GONE);
  if (!full && !(producesAt(auth.user, order.lab_point_id) && visibleToLab(order, order.has_spec))) return no(GONE);
  return { ok: true, user: auth.user, full, order };
}

/** Quién puede recibir una entrega: Compras, o la bodega a la que va (permiso de Bodega con esa bodega). */
async function deliveryGate(deliveryId: string) {
  const auth = await authorizeAction();
  if (!auth.ok) return auth;
  const full = can(auth.user, "imports");
  if (!full && !auth.user.permissions.includes("bodega")) return no(NO_COMPRAS);
  const hub = UUID.test(deliveryId) ? await getHubDelivery(deliveryId, full ? "any" : auth.user.point_ids) : null;
  if (!hub) return no("Esa entrega ya no está disponible para tu bodega.");
  return { ok: true as const, user: auth.user, full, ...hub };
}

/**
 * Pone la orden en el estado que le toca según sus entregas, con sus fechas de traslado y de llegada y con la
 * cortesía que lleva (la que registró el laboratorio; de lo ya recibido, la que contó la bodega).
 */
async function syncStatus(orderId: string) {
  const order = await getOrder(orderId);
  if (!order) return;
  const status = statusAfter(order, order.progress);
  const patch: Record<string, string | number | null> = {};
  if (status !== order.status) patch.status = status;
  const courtesy = orderCourtesy(order.deliveries);
  if (order.deliveries.length && courtesy !== order.qty_courtesy) patch.qty_courtesy = courtesy;
  const first = order.deliveries.map((d) => d.dispatched_at).sort()[0] ?? null;
  if (first !== order.shipped_at) patch.shipped_at = first;
  const last = order.progress.complete ? (order.deliveries.map((d) => d.reception?.arrived_at ?? "").sort().at(-1) || null) : null;
  if (last !== order.arrived_at && (status === "arrived" || order.status === "arrived")) patch.arrived_at = last;
  if (Object.keys(patch).length) await db().from("lab_purchases").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", orderId);
  // las solicitudes de ese producto avanzan solas con la entrega o la recepción
  await advanceRequestsQuietly();
}

// ─── Archivos ───

const isLabFilePath = (path: string, orderId: string) =>
  new RegExp(`^${orderId}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.(pdf|jpg|png|webp|xlsx)$`).test(path);
const isPhotoKind = (kind: LabDocKind) => kind !== "spec";

/** Revisa un archivo ya subido a Storage: que sea de esa orden, que exista, que no esté registrado y que sirva. */
async function checkFile(path: string, orderId: string, photo: boolean): Promise<Result<{ contentType: string; size: number }>> {
  if (!isLabFilePath(path, orderId)) return no("Ruta de archivo no válida.");
  const info = await storedTransferFile(path);
  if (!info) return no("El archivo no llegó a guardarse; vuelve a subirlo.");
  const { data: used } = await db().from("lab_documents").select("id").eq("storage_path", path).limit(1);
  if ((used ?? []).length) return no("Ese archivo ya está registrado: súbelo de nuevo.");
  const type = IMPORT_FILE_TYPES[info.contentType];
  if (!type || (photo && !type.photo) || info.size > MAX_IMPORT_FILE_BYTES) {
    await removeTransferFiles([path]).catch(() => {});
    return no(photo ? "La foto debe ser JPG, PNG o WEBP de hasta 25 MB." : "Solo PDF, fotos o Excel de hasta 25 MB.");
  }
  return { ok: true, ...info };
}

/** Las fotos que vienen en un campo del formulario (ya subidas a Storage): rutas y nombres en el mismo orden. */
function photosIn(form: FormData, name = "photo"): { path: string; name: string }[] {
  const names = form.getAll(`${name}_name`).map(String);
  return [...new Set(form.getAll(`${name}_path`).map(String).filter(Boolean))].slice(0, MAX_LAB_PHOTOS + 1).map((path, i) => ({ path, name: (names[i] ?? "").slice(0, 200) }));
}

async function saveDocs(orderId: string, deliveryId: string | null, kind: LabDocKind, files: { path: string; name: string; contentType: string; size: number }[], userId: string) {
  if (!files.length) return null;
  const now = new Date().toISOString();
  const { error } = await db().from("lab_documents").insert(files.map((f) => ({
    purchase_id: orderId, delivery_id: deliveryId, kind, storage_path: f.path, filename: f.name || null, content_type: f.contentType, size_bytes: f.size, uploaded_by: userId, created_at: now,
  })));
  return error;
}

/**
 * Prepara la subida de un archivo de una orden (enlace firmado de Storage). La ficha técnica la sube Compras;
 * las fotos de las cajas, el laboratorio o Compras; las de evidencia, la bodega que recibe esa entrega.
 */
export async function startLabUpload(orderId: string, kind: string, filename: string, type: string, size: number, deliveryId?: string): Promise<Result<{ path: string; url: string; type: string }>> {
  if (!isLabDocKind(kind)) return no("Tipo de archivo no válido.");
  let id: string;
  if (kind === "evidence") {
    const g = await deliveryGate(String(deliveryId ?? ""));
    if (!g.ok) return g;
    if (g.order.id !== orderId) return no(GONE);
    if (!g.full && !canCountDelivery(g.delivery)) return no("Ese inventario ya entró a Drop: ya no se le agregan fotos.");
    id = g.order.id;
  } else {
    const g = await orderGate(String(orderId ?? ""), { lab: isBoxKind(kind) });
    if (!g.ok) return g;
    id = g.order.id;
  }
  const name = String(filename ?? "").slice(0, 200);
  const problem = importFileProblem(String(type ?? ""), name, Number(size), isPhotoKind(kind));
  if (problem) return no(problem);
  const ct = importFileType(String(type ?? ""), name)!;
  try {
    return { ok: true, type: ct, ...(await signedTransferUpload(id, IMPORT_FILE_TYPES[ct].ext)) };
  } catch {
    return no("No se pudo preparar la subida. Inténtalo de nuevo.");
  }
}

// ─── Compras: ficha técnica ───

/** Registra la ficha técnica de la orden (un archivo ya subido). Sin ficha, el laboratorio no ve la orden. */
export async function saveSpec(_prev: ProductionState, form: FormData): Promise<ProductionState> {
  const g = await orderGate(field(form, "id"));
  if (!g.ok) return g;
  const { order, user } = g;
  const path = field(form, "doc_path");
  if (!path) return no("Elige el archivo de la ficha técnica.");
  const file = await checkFile(path, order.id, false);
  if (!file.ok) return file;
  const name = field(form, "doc_name").slice(0, 200);
  const error = await saveDocs(order.id, null, "spec", [{ path, name, ...file }], user.id);
  if (error) {
    await removeTransferFiles([path]).catch(() => {});
    return no(`No se pudo guardar: ${error.message}`);
  }
  await logEvent(order.id, user.id, `Ficha técnica: se subió ${name || "un archivo"}`);
  refresh(order.id);
  return { ok: true, msg: specMissing(order.has_spec) ? "Ficha técnica subida: el laboratorio ya puede ver la orden." : "Ficha técnica agregada." };
}

/** Quita una ficha técnica. Con el laboratorio ya trabajando la orden no puede quedarse sin ninguna. */
export async function removeSpec(_prev: ProductionState, form: FormData): Promise<ProductionState> {
  const g = await orderGate(field(form, "id"));
  if (!g.ok) return g;
  const { order, user } = g;
  const doc = docsOf(order, "spec").find((d) => d.id === field(form, "doc_id"));
  if (!doc) return no("Ese archivo ya no existe.");
  if (SPEC_REQUIRED && docsOf(order, "spec").length === 1 && order.deliveries.length > 0) return no("La orden necesita su ficha técnica: sube la nueva antes de quitar esta.");
  const { data } = await db().from("lab_documents").select("storage_path").eq("id", doc.id).maybeSingle();
  const { error } = await db().from("lab_documents").delete().eq("id", doc.id);
  if (error) return no(`No se pudo quitar: ${error.message}`);
  const file = (data as { storage_path: string } | null)?.storage_path;
  if (file) await removeTransferFiles([file]).catch(() => {});
  await logEvent(order.id, user.id, `Ficha técnica: se quitó ${doc.filename ?? "un archivo"}`);
  refresh(order.id);
  return { ok: true, msg: "Ficha técnica quitada." };
}

// ─── La orden la confirma el laboratorio ───

/** Deja confirmada la orden completa (todos sus productos). Lo que ya estaba confirmado no cambia. */
async function confirmLines(order: FullOrder, userId: string, note: string): Promise<{ ids: string[]; error?: string }> {
  const q = db().from("lab_purchases").update({ confirmed_at: new Date().toISOString(), confirmed_by: userId }).is("confirmed_at", null).neq("status", "cancelled");
  const { data, error } = await (order.group_id ? q.eq("group_id", order.group_id) : q.eq("id", order.id)).select("id");
  if (error) return { ids: [], error: error.message };
  const ids = ((data ?? []) as { id: string }[]).map((x) => x.id);
  if (ids.length) await db().from("lab_events").insert(ids.map((id) => ({ purchase_id: id, note, by_user: userId, at: new Date().toISOString() })));
  for (const id of ids) refresh(id);
  return { ids };
}

/**
 * El laboratorio confirma la orden: los productos, sus características, las unidades y el reparto quedan así. Desde
 * ahí, un cambio se pide como una orden nueva. Compras la puede confirmar por él (si avisó por otro lado).
 */
export async function confirmOrder(_prev: ProductionState, form: FormData): Promise<ProductionState> {
  const g = await orderGate(field(form, "id"), { lab: true });
  if (!g.ok) return g;
  const { order, user, full } = g;
  if (order.status === "cancelled") return no("La orden está cancelada.");
  const r = await confirmLines(order, user.id, full ? "Orden confirmada a nombre del laboratorio" : "El laboratorio confirmó la orden");
  if (r.error) return no(`No se pudo confirmar: ${r.error}`);
  return { ok: true, msg: "Orden confirmada." };
}

/**
 * Cambia la entrega prometida. La puede mover el laboratorio (diciendo por qué, si se atrasa) o Compras a su nombre; con
 * `all`, la de los demás productos de la misma orden que todavía no están completos.
 */
export async function movePromise(_prev: ProductionState, form: FormData): Promise<ProductionState> {
  const g = await orderGate(field(form, "id"), { lab: true });
  if (!g.ok) return g;
  const { order, user } = g;
  if (order.status === "cancelled" || order.progress.complete) return no("Esta orden ya está cerrada: su fecha no se cambia.");
  const input = { promised_at: field(form, "promised_at"), reason: field(form, "reason") };
  const c = cleanPromise(input, { today: todayIn(), order });
  if (!c.ok) return no(c.msg);
  const others = form.get("all") && order.group_id ? sameOrder(await listOrders(), order).filter((o) => o.id !== order.id && o.status !== "cancelled" && !o.progress.complete && o.promised_at !== c.row.promised_at) : [];
  const at = new Date().toISOString();
  for (const o of [order, ...others]) {
    const row = { ...c.row, promised_first: o.promised_first ?? o.promised_at ?? null };
    const { error } = await db().from("lab_purchases").update({ ...row, promised_moved_at: at, updated_at: at }).eq("id", o.id);
    if (error) return no(`No se pudo guardar: ${error.message}`);
    await logEvent(o.id, user.id, `Entrega prometida: ${o.promised_at ? `${dayLabel(o.promised_at)} → ` : ""}${dayLabel(c.row.promised_at)}${c.row.promised_reason ? ` (${c.row.promised_reason})` : ""}`);
    refresh(o.id);
  }
  revalidatePath("/requests", "layout");
  return { ok: true, msg: `Nueva entrega prometida: ${dayLabel(c.row.promised_at)}.` };
}

// ─── Entregas del laboratorio ───

/**
 * Una entrega del laboratorio (puede ser parcial): unidades, cortesía (las de regalo: solo el laboratorio sabe
 * si hubo, al terminar de producir), número de lote, número de cajas, fotos de las cajas y a dónde va. A la bodega de Guatemala, queda por recibir ahí. Directo a Honduras, crea el
 * traslado ya en camino con Raulito, con su costo de Q5 por unidad: es la única salida que no pasa por
 * "Marcar como enviado", y por eso aquí se exigen el lote, las cajas, las fotos y la fecha estimada.
 */
export async function registerDelivery(_prev: ProductionState, form: FormData): Promise<ProductionState> {
  const g = await orderGate(field(form, "id"), { lab: true });
  if (!g.ok) return g;
  const { order, user, full } = g;
  if (order.status === "cancelled") return no("La orden está cancelada.");
  if (specMissing(order.has_spec)) return no("Falta la ficha técnica de la orden: súbela antes de registrar entregas.");
  const points = await listPoints();
  const dests = await orderDestinations(order, points);
  const open = photosIn(form, "open").slice(0, 1), sealed = photosIn(form, "sealed").slice(0, 1), photos = photosIn(form);
  const c = cleanDelivery(
    {
      qty: field(form, "qty"), courtesy_qty: field(form, "courtesy_qty"), lot: field(form, "lot"), boxes: field(form, "boxes"), expires_on: field(form, "expires_on"),
      dest_point_id: field(form, "dest_point_id"), dispatched_at: field(form, "dispatched_at"), eta: field(form, "eta"), note: field(form, "note"), open: open.length, sealed: sealed.length, photos: photos.length,
    },
    { pending: order.progress.pending, dests, today: todayIn() },
  );
  if (!c.ok) return no(c.msg);
  if (c.row.dispatched_at < order.requested_at) return no("La fecha de salida no puede ser antes de la solicitud de la orden.");
  const files: { kind: LabDocKind; path: string; name: string; contentType: string; size: number }[] = [];
  for (const [kind, list] of [["box_open", open], ["box_sealed", sealed], ["boxes", photos]] as const) {
    for (const p of list) {
      const file = await checkFile(p.path, order.id, true);
      if (!file.ok) return file;
      files.push({ kind, ...p, contentType: file.contentType, size: file.size });
    }
  }

  const number = order.deliveries.reduce((m, d) => Math.max(m, d.number), 0) + 1;
  const { data, error } = await db().from("lab_deliveries").insert({ ...c.row, purchase_id: order.id, number, created_by: user.id, created_at: new Date().toISOString() }).select("id").single();
  if (error || !data) return no(/duplicate|unique/i.test(error?.message ?? "") ? "Alguien más registró una entrega al mismo tiempo. Recarga e inténtalo de nuevo." : `No se pudo guardar: ${error?.message ?? "sin respuesta"}`);
  const deliveryId = (data as { id: string }).id;
  const undo = async () => { await db().from("lab_deliveries").delete().eq("id", deliveryId); };
  const docError = (await Promise.all((["box_open", "box_sealed", "boxes"] as const).map((kind) => saveDocs(order.id, deliveryId, kind, files.filter((f) => f.kind === kind), user.id)))).find(Boolean);
  if (docError) {
    await undo();
    return no(`No se pudieron guardar las fotos: ${docError.message}`);
  }

  const label = `${order.code ?? order.product} · entrega ${number}`;
  if (c.dest.direct) {
    if (!order.lab_point_id) {
      await undo();
      return no("La orden no tiene laboratorio asignado: avísale a Miranova.");
    }
    const t = await insertTransferRow({
      origin_id: order.lab_point_id, dest_country: c.dest.country, carrier: RAULITO, reference: label, status: "transit", shipped_at: c.row.dispatched_at, eta: c.row.eta,
      notes: `Entrega directa del laboratorio · lote ${c.row.lot} · ${n(c.row.boxes)} ${c.row.boxes === 1 ? "caja" : "cajas"}`,
    }, user.id);
    if ("error" in t) {
      await undo();
      return no(`No se pudo crear el traslado a ${c.dest.name}: ${t.error.message}`);
    }
    const now = new Date().toISOString();
    const line = { transfer_id: t.id, dest_id: c.dest.point_id, kind: "maquila", sku: null, account_id: null, product_external_id: null, image_url: null, created_at: now };
    const lines = [{ ...line, name: order.product, qty: c.row.qty, courtesy_qty: 0, source: `lab:${order.id}:${c.dest.account}`, position: 0 }];
    // la cortesía va en su propia línea: la bodega la cuenta aparte y no se descuenta de lo repartido
    if (c.row.courtesy_qty) lines.push({ ...line, name: `${order.product} (cortesía)`, qty: c.row.courtesy_qty, courtesy_qty: c.row.courtesy_qty, source: null as never, position: 1 });
    const items = await db().from("transfer_items").insert(lines);
    if (items.error) {
      await db().from("transfers").delete().eq("id", t.id);
      await undo();
      return no(`No se pudo crear el traslado a ${c.dest.name}: ${items.error.message}`);
    }
    await db().from("transfer_costs").insert({
      transfer_id: t.id, label: `Flete ${RAULITO} (Q${RAULITO_GTQ_PER_UNIT} por unidad)`, amount: raulitoCost(c.row), currency: "GTQ", document_id: null, created_by: user.id, created_at: now,
    });
    await db().from("transfer_events").insert({ transfer_id: t.id, by_user: user.id, at: now, note: `Traslado directo del laboratorio (${label}): lote ${c.row.lot}, ${n(c.row.boxes)} cajas. ${sailText(c.row.dispatched_at, todayIn())}; llegada estimada ${dayLabel(c.row.eta)}` });
    await db().from("lab_deliveries").update({ transfer_id: t.id }).eq("id", deliveryId);
    revalidatePath(`/imports/transfers/${t.id}`);
    revalidatePath("/profit/costs");
  }

  await logEvent(order.id, user.id,
    `Entrega ${number}: ${n(c.row.qty)} u.${c.row.courtesy_qty ? ` + ${n(c.row.courtesy_qty)} de cortesía` : ""} · lote ${c.row.lot} · ${n(c.row.boxes)} ${c.row.boxes === 1 ? "caja" : "cajas"} → ${c.dest.name}${c.dest.direct ? ` (directo con ${RAULITO})` : ""}`);
  // si entrega sin haberla confirmado, con eso queda confirmada
  await confirmLines(order, user.id, "Orden confirmada con su primera entrega");
  await syncStatus(order.id);
  refresh(order.id);
  // el laboratorio va al rótulo de las cajas de esa entrega
  if (!full) redirect(`/produccion/${order.id}/rotulo?e=${deliveryId}`);
  return { ok: true, msg: `Entrega ${number} registrada.` };
}

/**
 * Quita una entrega que todavía no se recibe (se registró por error). El laboratorio, las que van a la bodega
 * de Guatemala; Compras, también las directas, y con ella se cancela su traslado.
 */
export async function removeDelivery(_prev: ProductionState, form: FormData): Promise<ProductionState> {
  const g = await orderGate(field(form, "id"), { lab: true });
  if (!g.ok) return g;
  const { order, user, full } = g;
  const d = order.deliveries.find((x) => x.id === field(form, "delivery_id"));
  if (!d) return no("Esa entrega ya no existe.");
  if (d.reception) return no("Esa entrega ya se recibió: ya no se puede quitar.");
  if (d.transfer_id) {
    if (!full) return no("Esa entrega ya va en camino con su traslado: pídele a Miranova que la quite.");
    const { data: arrivals } = await db().from("transfer_arrivals").select("dest_id").eq("transfer_id", d.transfer_id).limit(1);
    if ((arrivals ?? []).length) return no("Su traslado ya tiene una llegada registrada: no se puede quitar.");
    await db().from("transfers").update({ status: "cancelled", updated_at: new Date().toISOString() }).eq("id", d.transfer_id);
    await db().from("transfer_events").insert({ transfer_id: d.transfer_id, by_user: user.id, at: new Date().toISOString(), note: "Traslado cancelado: se quitó la entrega del laboratorio" });
    revalidatePath(`/imports/transfers/${d.transfer_id}`);
  }
  const { data: docs } = await db().from("lab_documents").select("storage_path").eq("delivery_id", d.id);
  const { error } = await db().from("lab_deliveries").delete().eq("id", d.id);
  if (error) return no(`No se pudo quitar: ${error.message}`);
  await db().from("lab_documents").delete().eq("delivery_id", d.id);
  await removeTransferFiles(((docs ?? []) as { storage_path: string }[]).map((x) => x.storage_path)).catch(() => {});
  await logEvent(order.id, user.id, `Se quitó la entrega ${d.number} (${n(d.qty)} u., lote ${d.lot})`);
  await syncStatus(order.id);
  refresh(order.id);
  return { ok: true, msg: `Entrega ${d.number} quitada.` };
}

// ─── Recepción en la bodega de Guatemala ───

/**
 * Lo que contó la bodega al recibir una o varias entregas a la vez: de cada una, cuántas llegaron, la cortesía y las
 * dañadas; la fecha, las fotos y el comentario son los mismos para todas. Lo que cuenta la bodega es lo que vale: lo que
 * falte o llegue dañado queda por reponer en la siguiente entrega del laboratorio. Sirve también para corregir una,
 * hasta que ese inventario entre a Drop. O se guardan todas o ninguna.
 */
export async function saveLabReceptions(_prev: ProductionState, form: FormData): Promise<ProductionState> {
  const ids = [...new Set(form.getAll("delivery_id").map(String))].slice(0, 40);
  if (!ids.length) return no("Marca lo que llegó.");
  const found: (Extract<Awaited<ReturnType<typeof deliveryGate>>, { ok: true }>)[] = [];
  for (const id of ids) {
    const g = await deliveryGate(id);
    if (!g.ok) return g;
    if (!g.full && !canCountDelivery(g.delivery)) return no("Ese inventario ya entró a Drop. Si hay un error en el conteo, avísale a Miranova para que lo corrija.");
    found.push(g);
  }
  // las fotos se subieron a la carpeta de la orden desde la que se abrió la página
  const anchor = field(form, "anchor");
  const folder = found.find((g) => g.delivery.id === anchor) ?? (await deliveryGate(anchor));
  if (!folder.ok) return folder;
  const photos = photosIn(form);
  const today = todayIn();
  const rows = [];
  for (const g of found) {
    const { order, delivery: d } = g;
    const existing = docsOf(order, "evidence", d.id).length;
    if (existing + photos.length > MAX_LAB_PHOTOS) return no(`Máximo ${MAX_LAB_PHOTOS} fotos por recepción.`);
    const c = cleanLabReception(
      { received: field(form, `received_${d.id}`), damaged: field(form, `damaged_${d.id}`), courtesy: field(form, `courtesy_${d.id}`), arrived_at: field(form, "arrived_at"), note: field(form, "note"), photos: existing + photos.length },
      { from: arrivalFloor(d), today },
    );
    if (!c.ok) return no(found.length > 1 ? `${order.product}: ${c.msg}` : c.msg);
    rows.push({ ...g, row: c.row });
  }
  const files = [];
  for (const p of photos) {
    const file = await checkFile(p.path, folder.order.id, true);
    if (!file.ok) return file;
    files.push({ ...p, ...file });
  }
  for (const { order, delivery: d, user, row } of rows) {
    const docError = await saveDocs(order.id, d.id, "evidence", files, user.id);
    if (docError) return no(`No se pudieron guardar las fotos: ${docError.message}`);
    const correction = !!d.reception;
    const { error } = await db().from("lab_deliveries").update({
      ...row, received_by: user.id, ...(correction && d.received_logged_at ? {} : { received_logged_at: new Date().toISOString() }),
      // salió antes de lo que el laboratorio tenía previsto
      ...(row.received_at! < d.dispatched_at ? { dispatched_at: row.received_at } : {}),
    }).eq("id", d.id);
    if (error) return no(`No se pudo guardar ${order.product}: ${error.message}`);
    const counted = receptionText({ qty: d.qty, reception: { arrived_at: row.received_at!, received: row.received_qty!, damaged: row.damaged_qty, courtesy: row.courtesy_received } });
    await logEvent(order.id, user.id, `${user.name} ${correction ? "corrigió el conteo de" : "recibió"} la entrega ${d.number} el ${dayLabel(row.received_at)}: ${counted}`);
  }
  for (const id of new Set(rows.map((r) => r.order.id))) {
    await syncStatus(id);
    refresh(id);
  }
  const [first, ...rest] = ids;
  redirect(`/bodega/entrega/${first}/comprobante${rest.length ? `?con=${rest.join(",")}` : ""}`);
}

/** Quita una foto de evidencia de una recepción (mientras la bodega todavía puede contar). */
export async function removeEvidencePhoto(docId: string): Promise<Result> {
  if (!UUID.test(String(docId ?? ""))) return no("Esa foto ya no existe.");
  const { data } = await db().from("lab_documents").select("delivery_id, kind, storage_path").eq("id", docId).maybeSingle();
  const doc = data as { delivery_id: string | null; kind: string; storage_path: string } | null;
  if (!doc || doc.kind !== "evidence" || !doc.delivery_id) return no("Esa foto ya no existe.");
  const g = await deliveryGate(doc.delivery_id);
  if (!g.ok) return g;
  if (!g.full && !canCountDelivery(g.delivery)) return no("Ese inventario ya entró a Drop: sus fotos ya no se cambian.");
  if (g.delivery.reception && docsOf(g.order, "evidence", g.delivery.id).length <= MIN_LAB_PHOTOS) return no("La recepción necesita al menos una foto: sube otra antes de quitar esta.");
  const { error } = await db().from("lab_documents").delete().eq("id", docId);
  if (error) return no(`No se pudo quitar: ${error.message}`);
  // la misma foto puede ser la evidencia de otra entrega contada a la vez
  const { data: same } = await db().from("lab_documents").select("id").eq("storage_path", doc.storage_path).limit(1);
  if (!same?.length) await removeTransferFiles([doc.storage_path]).catch(() => {});
  refresh(g.order.id);
  return { ok: true };
}

/**
 * Anota que Miranova ya ingresó en Drop lo que la bodega de Guatemala recibió de una entrega (o lo deshace).
 * Desde entonces la bodega ya no puede corregir su conteo: solo Miranova.
 */
export async function setDeliveryStocked(_prev: ProductionState, form: FormData): Promise<ProductionState> {
  const g = await orderGate(field(form, "id"));
  if (!g.ok) return g;
  const { order, user } = g;
  const d = order.deliveries.find((x) => x.id === field(form, "delivery_id"));
  if (!d || d.transfer_id) return no("Esa entrega ya no existe.");
  if (!d.reception) return no("Esa entrega todavía no se recibe.");
  const on = field(form, "stocked") !== "0";
  const { error } = await db().from("lab_deliveries").update({ stocked_at: on ? new Date().toISOString() : null, stocked_by: on ? user.id : null }).eq("id", d.id);
  if (error) return no(`No se pudo guardar: ${error.message}`);
  await logEvent(order.id, user.id, on ? `Entrega ${d.number}: inventario ingresado en Drop` : `Entrega ${d.number}: se quitó la marca de ingresado en Drop`);
  await advanceRequestsQuietly();
  refresh(order.id);
  return { ok: true, msg: on ? "Marcado como ingresado en Drop." : "Marca quitada: la bodega puede volver a corregir su conteo." };
}
