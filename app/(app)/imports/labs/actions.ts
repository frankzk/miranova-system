"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { authorizeAction } from "@/lib/auth";
import { todayIn } from "@/lib/format";
import { cleanLabPurchase, isLabStatus, LAB_DESTINATIONS, labStatus, type LabFields } from "@/lib/lab-purchases";
import { can } from "@/lib/permissions";
import { insertLabOrder } from "@/lib/lab-purchases-data";
import { lockedChange } from "@/lib/order-draft";
import { defaultLabPoint } from "@/lib/production";
import { getOrder } from "@/lib/production-data";
import { advanceRequestsQuietly, flowContext } from "@/lib/request-flow-data";
import { productLookup } from "@/lib/request-page-data";
import { requestProductRow } from "@/lib/store-requests-data";
import { db } from "@/lib/supabase";
import { listPoints, removeTransferFiles } from "@/lib/transfers-data";

// Compras › Laboratorios: crear, editar, cambiar de estado y borrar la orden de producción. Lo que pasa después
// (ficha técnica, entregas y su recepción) está en app/(app)/produccion/actions.ts.

export type LabFormState = { ok: boolean; msg: string } | null;

const field = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail = (msg: string): LabFormState => ({ ok: false, msg });
const GONE = "Esa compra ya no existe.";

/** Sin permiso de Dinero, el precio y el tipo de cambio guardados no se tocan. */
const withoutMoney = ({ unit_price_gtq: _p, fx_gtq_per_usd: _fx, ...rest }: LabFields) => rest;

/** Nueva o editada. */
export async function saveLabPurchase(_prev: LabFormState, form: FormData): Promise<LabFormState> {
  const auth = await authorizeAction("imports");
  if (!auth.ok) return auth;
  const money = can(auth.user, "money");
  const id = field(form, "id");
  if (id && !UUID.test(id)) return fail(GONE);
  const c = cleanLabPurchase(
    {
      product: field(form, "product"),
      lab_name: field(form, "lab_name"),
      status: field(form, "status"),
      requested_at: field(form, "requested_at"),
      shipped_at: field(form, "shipped_at"),
      arrived_at: field(form, "arrived_at"),
      boxes: field(form, "boxes"),
      qty_requested: field(form, "qty_requested"),
      qty_courtesy: field(form, "qty_courtesy"),
      distribution: Object.fromEntries(LAB_DESTINATIONS.map((d) => [d.id, field(form, `d_${d.id}`)])),
      unit_price_gtq: field(form, "unit_price_gtq"),
      fx_gtq_per_usd: field(form, "fx_gtq_per_usd"),
      notes: field(form, "notes"),
      promised_at: field(form, "promised_at"),
    },
    todayIn(),
    money,
  );
  if (!c.ok) return fail(c.msg);
  const row = money ? c.row : withoutMoney(c.row);
  const now = new Date().toISOString();
  if (id) {
    const before = await getOrder(id);
    if (!before) return fail(GONE);
    if (lockedChange(before, c.row)) return fail("El laboratorio ya confirmó esta orden: el producto, las unidades y el reparto ya no se cambian aquí. Pide el cambio como una orden nueva.");
    // la cortesía no se edita aquí: la lleva la orden según lo que registra el laboratorio en sus entregas
    const { qty_courtesy: _courtesy, ...edited } = row;
    const { data, error } = await db().from("lab_purchases").update({ ...edited, ...(edited.promised_at !== (before.promised_at ?? null) ? { promised_first: null, promised_reason: null, promised_moved_at: null } : {}), updated_at: now }).eq("id", id).select("id");
    if (error) return fail(`No se pudo guardar: ${error.message}`);
    if (!data?.length) return fail(GONE);
  } else {
    // un producto que no existe se define primero en su solicitud, con todas sus características
    const what = (await productLookup(await flowContext()))(c.row.product);
    if (!what.ready) return fail(`«${c.row.product}» todavía no existe. Crea una solicitud y defínelo en el paso Producto; la orden sale de ahí.`);
    const photo_path = what.id ? (await requestProductRow(what.id))?.photo_path ?? null : null;
    const lab = defaultLabPoint(await listPoints().catch(() => []));
    const created = await insertLabOrder({ ...row, product_id: what.id, specs: what.specs, photo_path }, lab?.id ?? null, auth.user.id);
    if (!created.ok) return fail(created.msg);
    // las solicitudes de ese producto pasan solas a "Solicitado al laboratorio"
    await advanceRequestsQuietly();
    revalidatePath("/imports/labs");
    // a su página: ahí se sube la ficha técnica, que es lo que hace falta para que el laboratorio la vea
    redirect(`/imports/labs/${created.id}`);
  }
  revalidatePath("/imports/labs");
  revalidatePath(`/imports/labs/${id}`);
  revalidatePath("/produccion");
  return { ok: true, msg: "Guardado." };
}

/** Cambio rápido de estado desde la lista; al pasar a "Llegó a bodega" sin fecha, se anota hoy. */
export async function setLabStatus(_prev: LabFormState, form: FormData): Promise<LabFormState> {
  const auth = await authorizeAction("imports");
  if (!auth.ok) return auth;
  const id = field(form, "id");
  const status = field(form, "status");
  if (!UUID.test(id)) return fail(GONE);
  if (!isLabStatus(status)) return fail("Estado no válido.");
  const { data: cur, error: readErr } = await db().from("lab_purchases").select("arrived_at, requested_at").eq("id", id).maybeSingle();
  if (readErr) return fail(`No se pudo cambiar: ${readErr.message}`);
  if (!cur) return fail(GONE);
  const today = todayIn();
  const patch: Record<string, string> = { status, updated_at: new Date().toISOString() };
  if (status === "arrived" && !cur.arrived_at) patch.arrived_at = today < cur.requested_at ? cur.requested_at : today;
  const { error } = await db().from("lab_purchases").update(patch).eq("id", id);
  if (error) return fail(`No se pudo cambiar: ${error.message}`);
  revalidatePath("/imports/labs");
  return { ok: true, msg: labStatus(status).label };
}

export async function deleteLabPurchase(_prev: LabFormState, form: FormData): Promise<LabFormState> {
  const auth = await authorizeAction("imports");
  if (!auth.ok) return auth;
  const id = field(form, "id");
  if (!UUID.test(id)) return fail(GONE);
  // con entregas ya registradas no se borra (se perderían lotes, fotos y conteos): se cancela
  const { data: deliveries } = await db().from("lab_deliveries").select("id").eq("purchase_id", id).limit(1);
  if ((deliveries ?? []).length) return fail("Ya tiene entregas registradas: cámbiala a Cancelada en vez de borrarla.");
  if ((await getOrder(id))?.confirmed_at) return fail("El laboratorio ya la confirmó: cámbiala a Cancelada en vez de borrarla.");
  const { data: docs } = await db().from("lab_documents").select("storage_path").eq("purchase_id", id);
  const { error } = await db().from("lab_purchases").delete().eq("id", id);
  if (error) return fail(`No se pudo borrar: ${error.message}`);
  await db().from("lab_documents").delete().eq("purchase_id", id);
  await db().from("lab_events").delete().eq("purchase_id", id);
  await removeTransferFiles(((docs ?? []) as { storage_path: string }[]).map((d) => d.storage_path)).catch(() => {});
  revalidatePath("/imports/labs");
  revalidatePath("/produccion");
  return { ok: true, msg: "Orden borrada." };
}
