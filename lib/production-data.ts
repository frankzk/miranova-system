import "server-only";
import { listLabPurchases, type LabRow } from "./lab-purchases-data";
import {
  hubReception, isLabDocKind, orderProgress, visibleToLab,
  type DeliveryView, type LabDelivery, type LabDocument, type OrderProgress, type Reception,
} from "./production";
import { db } from "./supabase";

// Órdenes de producción: lectura de la base. Una orden trae sus entregas (con su recepción ya resuelta: la de
// la bodega de Guatemala o la del traslado directo), sus archivos y cómo va.

// tablas que todavía no existen (migración sin aplicar): la orden se ve sin entregas en vez de fallar
const missing = (e: { code?: string } | null) => !!e && (e.code === "42P01" || e.code === "PGRST205" || e.code === "42703");

export type Order = LabRow & { deliveries: DeliveryView[]; documents: LabDocument[]; progress: OrderProgress; has_spec: boolean };
export type LabEvent = { id: string; note: string; by_user: string | null; at: string };

const toDelivery = (d: LabDelivery): LabDelivery => ({
  ...d, number: Number(d.number), qty: Number(d.qty), courtesy_qty: Number(d.courtesy_qty ?? 0), boxes: Number(d.boxes),
  received_qty: d.received_qty === null || d.received_qty === undefined ? null : Number(d.received_qty),
  damaged_qty: Number(d.damaged_qty ?? 0), courtesy_received: Number(d.courtesy_received ?? 0),
  expires_on: d.expires_on ?? null, eta: d.eta ?? null, carrier: d.carrier ?? null, note: d.note ?? null, transfer_id: d.transfer_id ?? null,
  received_at: d.received_at ?? null, received_note: d.received_note ?? null, received_by: d.received_by ?? null,
  received_logged_at: d.received_logged_at ?? null, stocked_at: d.stocked_at ?? null, stocked_by: d.stocked_by ?? null,
});

/** Lo que se contó en destino de las entregas directas: sale de su traslado (línea del producto y línea de cortesía). */
async function directReceptions(transferIds: readonly string[]): Promise<Map<string, Reception>> {
  const out = new Map<string, Reception>();
  if (!transferIds.length) return out;
  const [items, arrivals] = await Promise.all([
    db().from("transfer_items").select("transfer_id, source, received_qty, damaged_qty").in("transfer_id", [...transferIds]),
    db().from("transfer_arrivals").select("transfer_id, arrived_at").in("transfer_id", [...transferIds]),
  ]);
  if (items.error || arrivals.error) return out;
  type Item = { transfer_id: string; source: string | null; received_qty: number | null; damaged_qty: number | null };
  for (const a of (arrivals.data ?? []) as { transfer_id: string; arrived_at: string }[]) {
    const lines = ((items.data ?? []) as Item[]).filter((i) => i.transfer_id === a.transfer_id);
    const product = lines.find((i) => i.source?.startsWith("lab:"));
    if (!product || product.received_qty === null || product.received_qty === undefined) continue;
    const courtesy = lines.filter((i) => !i.source?.startsWith("lab:")).reduce((s, i) => s + Number(i.received_qty ?? 0), 0);
    out.set(a.transfer_id, { arrived_at: a.arrived_at, received: Number(product.received_qty), damaged: Number(product.damaged_qty ?? 0), courtesy });
  }
  return out;
}

async function load(rows: LabRow[]): Promise<Order[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const [del, docs] = await Promise.all([
    db().from("lab_deliveries").select("*").in("purchase_id", ids).order("number").limit(20000),
    db().from("lab_documents").select("id, purchase_id, delivery_id, kind, filename, content_type, created_at").in("purchase_id", ids).order("created_at").limit(20000),
  ]);
  if (del.error && !missing(del.error)) throw del.error;
  if (docs.error && !missing(docs.error)) throw docs.error;
  const deliveries = ((del.error ? [] : del.data ?? []) as LabDelivery[]).map(toDelivery);
  const documents = ((docs.error ? [] : docs.data ?? []) as LabDocument[]).filter((d) => isLabDocKind(d.kind));
  const direct = await directReceptions(deliveries.flatMap((d) => (d.transfer_id ? [d.transfer_id] : [])));
  return rows.map((r) => {
    const mine: DeliveryView[] = deliveries.filter((d) => d.purchase_id === r.id).map((d) => ({ ...d, reception: d.transfer_id ? direct.get(d.transfer_id) ?? null : hubReception(d) }));
    const files = documents.filter((d) => d.purchase_id === r.id);
    return { ...r, deliveries: mine, documents: files, progress: orderProgress(r, mine), has_spec: files.some((d) => d.kind === "spec") };
  });
}

/** Todas las órdenes, de la más reciente a la más vieja, con sus entregas y archivos. */
export async function listOrders(): Promise<Order[]> {
  return load(await listLabPurchases());
}

/** Una orden con su historial y los nombres de quién hizo cada cosa; null si no existe. */
export async function getOrder(id: string): Promise<(Order & { events: LabEvent[]; people: Record<string, string> }) | null> {
  const row = (await listLabPurchases()).find((r) => r.id === id);
  if (!row) return null;
  const [[order], events, users] = await Promise.all([
    load([row]),
    db().from("lab_events").select("id, note, by_user, at").eq("purchase_id", id).order("at", { ascending: false }).limit(200),
    db().from("app_users").select("id, name"),
  ]);
  return {
    ...order,
    events: (events.error ? [] : events.data ?? []) as LabEvent[],
    people: Object.fromEntries(((users.data ?? []) as { id: string; name: string }[]).map((u) => [u.id, u.name])),
  };
}

/** Las órdenes que ve un laboratorio: las de sus bodegas, sin cancelar (y con ficha técnica si es obligatoria) ni marcadas "no viable". */
export async function listLabOrders(labPointIds: readonly string[]): Promise<Order[]> {
  if (!labPointIds.length) return [];
  return (await listOrders()).filter((o) => !!o.lab_point_id && labPointIds.includes(o.lab_point_id) && visibleToLab(o, o.has_spec));
}

/** La orden completa a la que pertenece una fila: todos los productos de una orden comparten esta clave. */
export const orderKey = (o: Pick<LabRow, "id" | "group_id">) => o.group_id ?? o.id;

/** La foto que tienen en Drop estos productos, por su nombre: para los que ya existen y no tienen una propia. */
export async function dropImages(names: readonly string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!names.length) return out;
  const { data, error } = await db().from("products").select("name, image_url").in("name", [...new Set(names)]).limit(500);
  // sin la foto se ve igual
  if (error) return out;
  for (const p of (data ?? []) as { name: string; image_url: string | null }[]) if (p.image_url) out.set(p.name, p.image_url);
  return out;
}

/** Una entrega que va a una bodega (de Guatemala), con su orden. */
export type HubDelivery = { order: Order; delivery: DeliveryView };

/** Las entregas del laboratorio que van a estas bodegas (las directas a otro país se reciben como traslado). */
export async function listHubDeliveries(pointIds: readonly string[]): Promise<HubDelivery[]> {
  if (!pointIds.length) return [];
  const out: HubDelivery[] = [];
  for (const order of await listOrders()) {
    if (order.status === "cancelled") continue;
    for (const delivery of order.deliveries) if (!delivery.transfer_id && pointIds.includes(delivery.dest_point_id)) out.push({ order, delivery });
  }
  // primero lo que falta recibir (lo que salió antes, arriba); después lo recibido, de lo más reciente a lo más viejo
  return out.sort((a, b) => {
    const ra = a.delivery.reception, rb = b.delivery.reception;
    if (!ra !== !rb) return ra ? 1 : -1;
    if (!ra) return a.delivery.dispatched_at.localeCompare(b.delivery.dispatched_at);
    return rb!.arrived_at.localeCompare(ra.arrived_at);
  });
}

/** Una entrega por su id, si va a una de esas bodegas (o, con `any`, a cualquiera). */
export async function getHubDelivery(deliveryId: string, pointIds: readonly string[] | "any"): Promise<HubDelivery | null> {
  const { data, error } = await db().from("lab_deliveries").select("purchase_id, dest_point_id, transfer_id").eq("id", deliveryId).maybeSingle();
  if (error || !data) return null;
  const d = data as { purchase_id: string; dest_point_id: string; transfer_id: string | null };
  if (d.transfer_id || (pointIds !== "any" && !pointIds.includes(d.dest_point_id))) return null;
  const order = await getOrder(d.purchase_id);
  const delivery = order?.deliveries.find((x) => x.id === deliveryId);
  return order && delivery && order.status !== "cancelled" ? { order, delivery } : null;
}

/** Unidades ya enviadas por clave de reparto, de las claves que empiezan así, sin los traslados cancelados. */
async function sentLike(prefix: string): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const { data, error } = await db().from("transfer_items").select("transfer_id, source, qty").ilike("source", `${prefix}%`);
  if (error || !data?.length) return out;
  const items = data as { transfer_id: string; source: string; qty: number }[];
  const { data: ts } = await db().from("transfers").select("id, status").in("id", [...new Set(items.map((i) => i.transfer_id))]);
  const cancelled = new Set(((ts ?? []) as { id: string; status: string }[]).filter((t) => t.status === "cancelled").map((t) => t.id));
  for (const i of items) if (!cancelled.has(i.transfer_id)) out.set(i.source, (out.get(i.source) ?? 0) + Number(i.qty));
  return out;
}
/** Lo que salió directo de una orden ("lab:<orden>:<cuenta>"). */
export const sentForOrder = (orderId: string) => sentLike(`lab:${orderId}:`);
/** Lo que salió para una solicitud ("req:<solicitud>:<producto>:<país>"). */
export const sentForRequest = (requestId: string) => sentLike(`req:${requestId}:`);

/** Los archivos de una clase de una orden (o de una entrega), del más viejo al más nuevo. */
export const docsOf = (order: Pick<Order, "documents">, kind: LabDocument["kind"], deliveryId?: string) =>
  order.documents.filter((d) => d.kind === kind && (deliveryId === undefined || d.delivery_id === deliveryId));
