import "server-only";
import { revalidatePath } from "next/cache";
import { listOrders } from "./production-data";
import { hubPoint } from "./production";
import { suppliesDrop } from "./product-surge";
import { autoStatus, flowEvidence, type FlowShipment, type RequestEvidence } from "./request-flow";
import { supplyStates, type SupplyLink, type SupplyState } from "./request-supply";
import { listSupplyLinks } from "./request-supply-data";
import { listRequests } from "./store-requests-data";
import type { StoreRequest } from "./store-requests";
import { db } from "./supabase";
import { goodUnits, sentBySource, type TransferPoint } from "./transfers";
import { listPoints, listTransfers } from "./transfers-data";

// Solicitudes: de dónde sale la prueba de cada estado (lib/request-flow.ts): los traslados con sus llegadas y su
// entrada a Drop, las órdenes de producción con sus entregas a la bodega de Guatemala y las importaciones.

// tablas que todavía no existen (migración sin aplicar): esa parte de la prueba queda vacía en vez de fallar
const missing = (e: { code?: string } | null) => !!e && (e.code === "42P01" || e.code === "PGRST205" || e.code === "42703");
const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : null);

/** En qué va una importación para una solicitud, según su estado (lib/imports.ts IMPORT_STATUSES). */
const IMPORT_STAGE: Record<string, FlowShipment["stage"]> = {
  quote: "ordered", paid: "ordered", production: "ordered", ready: "ordered",
  transit: "transit", customs: "transit", released: "transit", to_warehouse: "transit",
  received: "arrived", in_drop: "entered", closed: "entered",
};

type Transfers = Awaited<ReturnType<typeof listTransfers>>;
type Orders = Awaited<ReturnType<typeof listOrders>>;

/** Todo lo que hace falta para saber en qué va cada solicitud, leído una sola vez. */
export type FlowContext = {
  points: TransferPoint[];
  transfers: Transfers;
  orders: Orders;
  imports: ImportLine[];
  links: SupplyLink[];
  shipments: FlowShipment[];
};

/** Lee lo que se mueve y puede probar el estado de una solicitud. Si una parte no se puede leer, sigue sin ella. */
export async function flowContext(): Promise<FlowContext> {
  const [points, transfers, orders, imports, links] = await Promise.all([
    listPoints(),
    listTransfers().catch((e) => (console.error("solicitudes: traslados", e), [])),
    listOrders().catch((e) => (console.error("solicitudes: órdenes de producción", e), [])),
    importLines().catch((e) => (console.error("solicitudes: importaciones", e), [])),
    listSupplyLinks().catch((e) => (console.error("solicitudes: cómo se atienden", e), [])),
  ]);
  return { points, transfers, orders, imports, links, shipments: shipmentsOf(points, transfers, orders, imports) };
}

function shipmentsOf(points: TransferPoint[], transfers: Transfers, orders: Orders, imports: ImportLine[]): FlowShipment[] {
  const pointOf = new Map(points.map((p) => [p.id, p]));
  const hub = hubPoint(points);
  const out: FlowShipment[] = [];

  // los traslados que salieron directo del laboratorio, con su orden
  const direct = new Set(orders.flatMap((o) => o.deliveries.flatMap((d) => (d.transfer_id ? [`${d.transfer_id}:${o.id}`] : []))));
  const labOrder = (transfer: string, source: string | null) => { const id = source?.startsWith("lab:") ? source.split(":")[1] : null; return id && direct.has(`${transfer}:${id}`) ? id : null; };
  for (const t of transfers) {
    if (t.status === "cancelled") continue;
    for (const i of t.items) {
      const point = pointOf.get(i.dest_id);
      const arrival = t.arrivals.find((a) => a.dest_id === i.dest_id) as ((typeof t.arrivals)[number] & { drop_seen_at?: string | null }) | undefined;
      // lo que recibe una bodega que no abastece a Drop termina con su conteo
      const entered = !!arrival && (!!arrival.stocked_at || !!arrival.drop_seen_at || !(point && suppliesDrop(point.accounts, point.country)));
      out.push({
        code: t.code, kind: "transfer", product: i.name, country: point?.country ?? t.dest_country, place: point?.name ?? "la bodega de destino", units: i.qty, source: i.source,
        stage: t.status === "preparing" ? "preparing" : entered ? "entered" : arrival ? "arrived" : "transit",
        date: arrival?.arrived_at ?? t.shipped_at ?? day(t.created_at), good: goodUnits(i), ref: labOrder(t.id, i.source),
      });
    }
  }

  for (const o of orders) {
    if (o.status === "cancelled") continue;
    const code = o.code ?? "Orden de producción";
    const place = hub?.name ?? "la bodega de Guatemala";
    const country = hub?.country ?? "GT";
    for (const d of o.deliveries) {
      // las directas a otro país ya van como traslado
      if (d.transfer_id) continue;
      const seen = (d as typeof d & { drop_seen_at?: string | null }).drop_seen_at;
      out.push({
        code: `${code} · entrega ${d.number}`, kind: "lab", product: o.product, country, place, units: d.qty + d.courtesy_qty, source: null,
        stage: !d.reception ? "transit" : d.stocked_at || seen ? "entered" : "arrived",
        date: d.reception?.arrived_at ?? d.dispatched_at, ref: o.id,
      });
    }
    // lo que el laboratorio todavía no entrega: pedido
    if (o.progress.pending > 0 || !o.deliveries.length) {
      out.push({ code, kind: "lab", product: o.product, country, place, units: Math.max(o.progress.pending, 0) || o.qty_requested, source: null, stage: "ordered", date: o.requested_at, ref: o.id });
    }
  }

  for (const i of imports) {
    const stage = IMPORT_STAGE[i.status];
    if (!stage) continue;
    const point = points.find((p) => p.active && p.is_destination && p.country === i.dest_country && suppliesDrop(p.accounts, p.country));
    out.push({
      code: i.code, kind: "import", product: i.name, country: i.dest_country, place: point?.name ?? `la bodega de ${i.dest_country}`, units: i.qty, source: null,
      stage, date: i.arrived_at ?? i.eta ?? i.ordered_at ?? day(i.created_at), ref: i.id,
    });
  }
  return out;
}

export type ImportLine = { id: string; code: string; dest_country: string; status: string; ordered_at: string | null; eta: string | null; arrived_at: string | null; created_at: string | null; name: string; qty: number };

/** Los productos de las importaciones no canceladas, con el estado y las fechas de su importación. */
async function importLines(): Promise<ImportLine[]> {
  const imp = await db().from("imports").select("id, code, dest_country, status, ordered_at, eta, arrived_at, created_at").neq("status", "cancelled").limit(2000);
  if (imp.error) {
    if (missing(imp.error)) return [];
    throw imp.error;
  }
  const rows = (imp.data ?? []) as Omit<ImportLine, "name" | "qty">[];
  if (!rows.length) return [];
  const items = await db().from("import_items").select("import_id, name, qty").in("import_id", rows.map((r) => r.id)).limit(20000);
  if (items.error) {
    if (missing(items.error)) return [];
    throw items.error;
  }
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ((items.data ?? []) as { import_id: string; name: string; qty: number }[]).flatMap((it) => {
    const r = byId.get(it.import_id);
    return r ? [{ ...r, name: it.name, qty: Number(it.qty) }] : [];
  });
}

/** En qué va lo que cubre a cada producto con «Cómo se atiende» decidido. */
export const contextSupply = (requests: readonly StoreRequest[], ctx: Pick<FlowContext, "links" | "orders" | "imports" | "transfers" | "points">): Map<string, SupplyState> =>
  ctx.links.length ? supplyStates({ requests, links: ctx.links, orders: ctx.orders, imports: ctx.imports, points: ctx.points, sent: sentBySource(ctx.transfers) }) : new Map();

/** La prueba de cada solicitud (las descartadas y en espera no llevan). */
export async function requestsEvidence(requests: readonly StoreRequest[]): Promise<Map<string, RequestEvidence>> {
  const ctx = await flowContext();
  return flowEvidence(requests, ctx.shipments, contextSupply(requests, ctx));
}

/**
 * Avanza solas las solicitudes a las que ya les pasó lo que pide el siguiente estado (nunca hacia atrás, ni las
 * que están en espera, descartadas o ya ingresadas). Devuelve cuántas cambió.
 */
export async function advanceRequests(): Promise<number> {
  const requests = await listRequests();
  if (!requests.some((r) => r.status !== "done" && r.status !== "dropped" && r.status !== "on_hold")) return 0;
  const evidence = await requestsEvidence(requests);
  let changed = 0;
  for (const r of requests) {
    const e = evidence.get(r.id);
    const next = e ? autoStatus(r, e) : null;
    if (!next) continue;
    // solo si sigue como se leyó: si alguien la cambió mientras tanto, se respeta
    const { data, error } = await db().from("store_requests").update({ status: next, updated_at: new Date().toISOString() }).eq("id", r.id).eq("status", r.status).select("id");
    if (error) console.error("solicitudes: avance", r.id, error.message);
    else if (data?.length) changed++;
  }
  return changed;
}

/** Lo mismo desde una acción del panel (un envío, una llegada, una entrada a Drop): si falla, la acción sigue. */
export async function advanceRequestsQuietly(): Promise<void> {
  try {
    if (await advanceRequests()) revalidatePath("/requests");
  } catch (e) {
    console.error("solicitudes: avance", e);
  }
}
