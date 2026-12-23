"use server";

import { revalidatePath } from "next/cache";
import { authorizeAction } from "@/lib/auth";
import { countryByCode } from "@/lib/countries";
import { todayIn } from "@/lib/format";
import { defaultGtqRate, insertLabOrders } from "@/lib/lab-purchases-data";
import { cleanOrder, units, type DraftLine, type OrderDraft } from "@/lib/order-draft";
import { can } from "@/lib/permissions";
import { productProblem } from "@/lib/product-specs";
import { labPoints } from "@/lib/production";
import { advanceRequestsQuietly, contextSupply, flowContext } from "@/lib/request-flow-data";
import { productLookup } from "@/lib/request-page-data";
import { isDecided, supplyKey } from "@/lib/request-supply";
import { listRequests } from "@/lib/store-requests-data";
import { cleanProductName, norm, requestItems, requestLines, type RequestLine } from "@/lib/store-requests";
import { db } from "@/lib/supabase";

// Crear la orden de producción desde una solicitud: una sola orden para el laboratorio, con los productos de esta
// solicitud y, si se quiere, los de otras que también estén por decidir. Cada producto queda unido con la suya.

export type OrderResult = { ok: boolean; msg: string };
/** Un producto que no está en ninguna solicitud (`added`) se agrega a esta, para poder seguirlo hasta Drop. */
export type OrderInput = Omit<OrderDraft, "lines"> & { request_id: string; lines: (DraftLine & { added?: boolean })[] };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const no = (msg: string): OrderResult => ({ ok: false, msg });
const countryName = (c: string) => countryByCode(c)?.name ?? c;
const str = (v: unknown, max = 200) => (typeof v === "string" ? v.slice(0, max) : "");

/** Lo que llega del navegador, sin confiar en su forma. */
function readInput(v: OrderInput): OrderInput {
  const lines = Array.isArray(v?.lines) ? v.lines.slice(0, 50) : [];
  return {
    request_id: str(v?.request_id, 60), request_type: str(v?.request_type, 40), lab_point_id: str(v?.lab_point_id, 60), requested_by: str(v?.requested_by),
    requested_at: str(v?.requested_at, 10), promised_at: str(v?.promised_at, 10), confirm: v?.confirm === true,
    lines: lines.map((l) => ({
      request_id: str(l?.request_id, 60), product: str(l?.product, 400), hub: str(l?.hub, 20), store: str(l?.store), price: str(l?.price, 20), notes: str(l?.notes, 1200), added: l?.added === true,
      units: Object.fromEntries(Object.entries(l?.units && typeof l.units === "object" ? l.units : {}).filter(([c]) => /^[A-Z]{2}$/.test(c)).slice(0, 20).map(([c, n]) => [c, str(n, 20)])),
    })),
  };
}

export async function createOrder(raw: OrderInput): Promise<OrderResult> {
  const auth = await authorizeAction("requests");
  if (!auth.ok) return auth;
  if (!can(auth.user, "imports")) return no("No tienes permiso de Compras para crear órdenes: pídeselo a quien lleva Compras.");
  const input = readInput(raw);
  if (!UUID.test(input.request_id)) return no("Esa solicitud ya no existe.");
  const [requests, ctx] = await Promise.all([listRequests(), flowContext()]);
  const home = requests.find((r) => r.id === input.request_id);
  if (!home) return no("Esa solicitud ya no existe.");
  const supply = contextSupply(requests, ctx);
  const what = await productLookup(ctx);

  // lo que se agrega a mano se trata como un producto más de esta solicitud
  const added: RequestLine[] = [];
  for (const l of input.lines.filter((x) => x.added)) {
    const product = cleanProductName(l.product);
    if (!product) return no("Escribe el nombre del producto que agregaste.");
    const byCountry = Object.fromEntries(Object.entries(l.units).map(([c, v]) => [c, units(v) ?? 0] as const).filter(([, v]) => v > 0));
    const quantity = Object.values(byCountry).reduce((a, b) => a + b, 0);
    if (!quantity) return no(`Escribe cuántas unidades de «${product}» van a cada destino.`);
    if ([...requestLines(home), ...added].some((x) => norm(x.product) === norm(product))) return no(`«${product}» ya está en esta solicitud.`);
    const state = what(product);
    if (!state.ready) return no(`«${product}» no existe todavía. Agrégalo a la solicitud con «Editar» y defínelo en el paso Producto.`);
    added.push({ product, quantity, byCountry });
    l.product = product;
    l.request_id = home.id;
  }

  const lineOf = (requestId: string, product: string): RequestLine | null => {
    const extra = requestId === home.id ? added.find((a) => norm(a.product) === norm(product)) : undefined;
    if (extra) return extra;
    const r = requests.find((x) => x.id === requestId);
    if (!r || r.status === "dropped" || r.status === "on_hold" || r.status === "done") return null;
    if (isDecided(supply.get(supplyKey(r.id, product)))) return null;
    return requestLines(r).find((l) => norm(l.product) === norm(product)) ?? null;
  };
  const labs = labPoints(ctx.points);
  const c = cleanOrder(input, { today: todayIn(), money: can(auth.user, "money"), labs: labs.map((p) => p.id), countryName, line: lineOf, problem: (p) => productProblem(what(p), "lab") });
  if (!c.ok) return no(c.msg);

  // antes de crear nada: si falta una tabla, no queda una orden suelta
  const probe = await db().from("request_supply").select("id").limit(1);
  if (probe.error) return no("Falta preparar la base de datos para esta parte. Avísale al administrador.");
  const lab = labs.find((p) => p.id === c.order.lab_point_id)!;
  const states = c.lines.map((l) => what(l.product));
  const ids = states.flatMap((s) => (s.id ? [s.id] : []));
  const { data: photos } = ids.length ? await db().from("request_products").select("id, photo_path").in("id", ids) : { data: [] };
  const photoOf = new Map(((photos ?? []) as { id: string; photo_path: string | null }[]).map((p) => [p.id, p.photo_path]));
  const fx = c.lines.some((l) => l.unit_price_gtq !== null) ? await defaultGtqRate().catch(() => null) : null;

  const undoItems = added.length ? await addItems(home, added) : async () => {};
  if (typeof undoItems === "string") return no(undoItems);
  const created = await insertLabOrders(c.lines.map((l, i) => ({
    product: l.product, lab_name: lab.name, status: "requested", requested_at: c.order.requested_at, shipped_at: null, arrived_at: null, boxes: null, promised_at: c.order.promised_at,
    qty_requested: l.produce, distribution: l.distribution, unit_price_gtq: l.unit_price_gtq, fx_gtq_per_usd: l.unit_price_gtq === null ? null : fx, notes: l.notes,
    request_type: c.order.request_type, requested_by: c.order.requested_by, store_name: l.store_name,
    product_id: states[i].id, specs: states[i].specs, photo_path: states[i].id ? photoOf.get(states[i].id!) ?? null : null,
  })), lab.id, auth.user.id, `Orden creada desde una solicitud por ${c.order.requested_by}`);
  if (!created.ok) {
    await undoItems();
    return no(created.msg);
  }
  const at = new Date().toISOString();
  const { error } = await db().from("request_supply").upsert(c.lines.map((l, i) => ({
    request_id: l.request_id, product_key: norm(l.product), mode: "lab", lab_purchase_id: created.ids[i], import_id: null, hub_units: l.hub_units, units: l.units, decided_by: auth.user.id, decided_at: at,
  })), { onConflict: "request_id,product_key" });
  if (error) {
    // lo recién creado no se queda suelto
    await db().from("lab_purchases").delete().in("id", created.ids);
    await undoItems();
    return no(`No se pudo guardar: ${error.message}`);
  }
  const touched = [...new Set(c.lines.map((l) => l.request_id))];
  await db().from("store_requests").update({ status: "pending", updated_at: at }).in("id", touched).in("status", ["lab_requested", "gt_received"]);
  await advanceRequestsQuietly();
  for (const p of ["/requests", ...touched.map((id) => `/requests/${id}`), "/imports/labs", "/imports/transfers", "/envios", "/produccion", "/movimientos"]) revalidatePath(p);
  return { ok: true, msg: `Se creó ${created.code}${c.lines.length > 1 ? ` con ${c.lines.length} productos` : ""}.` };
}

/** Agrega productos a una solicitud. Devuelve cómo deshacerlo, o qué falló. */
async function addItems(r: Awaited<ReturnType<typeof listRequests>>[number], added: readonly RequestLine[]): Promise<(() => Promise<void>) | string> {
  const now = new Date().toISOString();
  const { data, error: readError } = await db().from("store_request_items").select("id, quantity, country_quantities").eq("request_id", r.id);
  if (readError) return `No se pudieron leer los productos: ${readError.message}`;
  const old = (data ?? []) as { id: string; quantity: number; country_quantities: Record<string, number> | null }[];
  // con un solo país, su reparto se sobreentiende; si la solicitud suma otro país, hay que dejarlo escrito
  if (r.countries.length === 1) {
    for (const it of old.filter((x) => !Object.keys(x.country_quantities ?? {}).length)) {
      const { error } = await db().from("store_request_items").update({ country_quantities: { [r.countries[0]]: Number(it.quantity) } }).eq("id", it.id);
      if (error) return `No se pudieron leer los productos: ${error.message}`;
    }
  }
  // las solicitudes de antes tenían su único producto en la fila de la solicitud
  const first = old.length ? [] : requestItems(r).map((it, position) => ({ request_id: r.id, position, product: it.product, quantity: it.quantity, country_quantities: it.country_quantities ?? (r.countries.length === 1 ? { [r.countries[0]]: it.quantity } : {}), created_at: now }));
  const base = old.length + first.length;
  const rows = [...first, ...added.map((l, i) => ({ request_id: r.id, position: base + i, product: l.product, quantity: l.quantity, country_quantities: l.byCountry, created_at: now }))];
  const ins = await db().from("store_request_items").insert(rows).select("id");
  if (ins.error) return `No se pudieron agregar los productos: ${ins.error.message}`;
  const countries = [...new Set([...r.countries, ...added.flatMap((l) => Object.keys(l.byCountry))])];
  await db().from("store_requests").update({ quantity: r.quantity + added.reduce((s, l) => s + l.quantity, 0), countries, updated_at: now }).eq("id", r.id);
  return async () => {
    await db().from("store_request_items").delete().in("id", ((ins.data ?? []) as { id: string }[]).map((x) => x.id));
    await db().from("store_requests").update({ quantity: r.quantity, countries: r.countries }).eq("id", r.id);
  };
}
