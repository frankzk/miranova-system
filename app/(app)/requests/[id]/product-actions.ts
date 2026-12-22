"use server";

import { revalidatePath } from "next/cache";
import { authorizeAction } from "@/lib/auth";
import { isProductKind, listText, missingSpecs, parseSpecs, type ProductSpecs } from "@/lib/product-specs";
import { cleanProductName, norm } from "@/lib/store-requests";
import { dropOldPhoto, photoProblem } from "@/lib/store-requests-data";
import { db } from "@/lib/supabase";

// El paso «Producto» de una solicitud: elegir cuál es de los que ya existen en Drop, o definir uno nuevo con todas sus
// características. Queda guardado en request_products, así la próxima vez que lo pidan ya está.

export type ProductResult = { ok: boolean; msg: string; missing?: string[] };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const no = (msg: string): ProductResult => ({ ok: false, msg });
const NO_TABLE = "Falta preparar la base de datos para esta parte. Avísale al administrador.";
const missingTable = (e: { code?: string }) => ["42P01", "PGRST205", "42703", "PGRST204"].includes(e.code ?? "");
const said = (e: { code?: string; message: string }) => (missingTable(e) ? NO_TABLE : `No se pudo guardar: ${e.message}`);

type Row = { id: string; photo_path: string | null };
/** El producto con ese nombre; si todavía no tiene ficha, se crea. */
async function rowFor(name: string, userId: string): Promise<Row | { error: string }> {
  const find = () => db().from("request_products").select("id, photo_path").eq("name_key", norm(name)).maybeSingle();
  const first = await find();
  if (first.error) return { error: said(first.error) };
  if (first.data) return first.data as Row;
  const now = new Date().toISOString();
  const ins = await db().from("request_products").insert({ name, name_key: norm(name), photo_path: null, created_by: userId, created_at: now, updated_at: now }).select("id, photo_path").single();
  if (!ins.error && ins.data) return ins.data as Row;
  // otra persona lo creó a la vez: se usa ese
  if (ins.error?.code === "23505") return ((await find()).data as Row | null) ?? { error: "No se pudo guardar el producto. Inténtalo de nuevo." };
  return { error: ins.error ? said(ins.error) : "No se pudo guardar el producto. Inténtalo de nuevo." };
}

function refresh() {
  revalidatePath("/requests", "layout");
  revalidatePath("/imports/labs", "layout");
  revalidatePath("/produccion", "layout");
}

/**
 * Guarda las características de un producto. Un producto nuevo (`kind`: se produce o se importa) queda definido solo
 * con todas las obligatorias; si falta algo se guarda igual y se dice qué falta. A uno que ya existe se le pueden
 * agregar sin que nada sea obligatorio (`kind` null). Las órdenes con ese producto que el laboratorio todavía no
 * confirma toman el cambio; las confirmadas quedan como se pidieron.
 */
export async function saveProductSpecs(input: { name?: string; kind?: string | null; specs?: ProductSpecs; photo_path?: string | null }): Promise<ProductResult> {
  const auth = await authorizeAction("requests");
  if (!auth.ok) return auth;
  const name = cleanProductName(String(input?.name ?? ""));
  if (!name) return no("Falta el nombre del producto.");
  const kind = input?.kind ?? null;
  if (kind !== null && !isProductKind(kind)) return no("Elige si se produce o se importa.");
  const specs = parseSpecs(input?.specs);
  const photo = input?.photo_path ? String(input.photo_path) : null;
  if (photo) {
    const problem = await photoProblem(photo);
    if (problem) return no(problem);
  }
  const row = await rowFor(name, auth.user.id);
  if ("error" in row) return no(row.error);
  const patch = { ...(kind ? { kind } : {}), specs, ...(photo ? { photo_path: photo } : {}), updated_at: new Date().toISOString() };
  const { error } = await db().from("request_products").update(patch).eq("id", row.id);
  if (error) return no(said(error));
  // las órdenes abiertas de ese producto que el laboratorio todavía no confirma
  const { data: open } = await db().from("lab_purchases").select("id, product, product_id").is("confirmed_at", null).in("status", ["requested", "in_progress"]);
  const ids = ((open ?? []) as { id: string; product: string; product_id: string | null }[]).filter((o) => o.product_id === row.id || (!o.product_id && norm(o.product) === norm(name))).map((o) => o.id);
  if (ids.length) await db().from("lab_purchases").update({ product_id: row.id, specs, photo_path: photo ?? row.photo_path }).in("id", ids);
  if (photo && row.photo_path !== photo) await dropOldPhoto(row.photo_path);
  refresh();
  const missing = kind ? missingSpecs(kind, specs, !!(photo ?? row.photo_path)) : [];
  return missing.length ? { ok: true, missing, msg: `Guardado. Todavía falta ${listText(missing)}.` } : { ok: true, missing, msg: "Producto guardado." };
}

/** Dice cuál es de los que ya existen en Drop (o lo suelta con `target` null, si se eligió mal). */
export async function chooseDropProduct(input: { name?: string; target?: { account_id?: string; external_id?: string } | null }): Promise<ProductResult> {
  const auth = await authorizeAction("requests");
  if (!auth.ok) return auth;
  const name = cleanProductName(String(input?.name ?? ""));
  if (!name) return no("Falta el nombre del producto.");
  const now = new Date().toISOString();
  let patch: Record<string, string | null> = { account_id: null, product_external_id: null, linked_at: null, updated_at: now };
  let msg = "Listo: elige de nuevo qué producto es.";
  if (input?.target) {
    const account_id = String(input.target.account_id ?? ""), external_id = String(input.target.external_id ?? "").trim().slice(0, 120);
    if (!UUID.test(account_id) || !external_id) return no("Producto de Drop no válido.");
    const { data, error } = await db().from("products").select("name").eq("account_id", account_id).eq("external_id", external_id).maybeSingle();
    if (error) return no(`No se pudo guardar: ${error.message}`);
    if (!data) return no("Ese producto ya no está en el catálogo de Drop.");
    patch = { account_id, product_external_id: external_id, linked_at: now, updated_at: now };
    msg = `Es «${(data as { name: string }).name}».`;
  }
  const row = await rowFor(name, auth.user.id);
  if ("error" in row) return no(row.error);
  const { error } = await db().from("request_products").update(patch).eq("id", row.id);
  if (error) return no(said(error));
  refresh();
  return { ok: true, msg };
}
