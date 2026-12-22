import "server-only";
import { deliveryDestinations, type DeliveryDest } from "./production";
import { listOrders, sentForOrder, sentForRequest, type Order } from "./production-data";
import { heldForHub, isSupplyMode, supplyStates, type SupplyImport, type SupplyLink, type SupplyState } from "./request-supply";
import type { StoreRequest } from "./store-requests";
import { listRequests } from "./store-requests-data";
import { db } from "./supabase";
import type { TransferPoint } from "./transfers";

// Solicitudes: cómo se atiende cada producto (tabla request_supply), leído de la base.

// tabla que todavía no existe (migración sin aplicar): todas las solicitudes se ven sin decidir en vez de fallar
const missing = (e: { code?: string } | null) => !!e && (e.code === "42P01" || e.code === "PGRST205");

/** Las decisiones guardadas. */
export async function listSupplyLinks(): Promise<SupplyLink[]> {
  const { data, error } = await db().from("request_supply").select("*").limit(20000);
  if (error) {
    if (missing(error)) return [];
    throw error;
  }
  return ((data ?? []) as SupplyLink[]).filter((l) => isSupplyMode(l.mode))
    .map((l) => ({ ...l, lab_purchase_id: l.lab_purchase_id ?? null, import_id: l.import_id ?? null, hub_units: Number(l.hub_units), units: Number(l.units) }));
}

/** En qué va lo que cubre a cada producto decidido. Sin ninguno decidido no lee nada más. */
export async function loadSupply(requests: readonly StoreRequest[], points: readonly TransferPoint[], sent: ReadonlyMap<string, number>): Promise<Map<string, SupplyState>> {
  const links = await listSupplyLinks();
  if (!links.length) return new Map();
  const [orders, imports] = await Promise.all([links.some((l) => l.lab_purchase_id) ? listOrders() : [], importsOf(links)]);
  return supplyStates({ requests, links, orders, imports, points, sent });
}

async function importsOf(links: readonly SupplyLink[]): Promise<SupplyImport[]> {
  const ids = [...new Set(links.flatMap((l) => (l.import_id ? [l.import_id] : [])))];
  if (!ids.length) return [];
  const { data, error } = await db().from("imports").select("id, code, status, eta, arrived_at").in("id", ids);
  if (error) throw error;
  return (data ?? []) as SupplyImport[];
}

/**
 * A dónde puede ir la siguiente entrega de una orden. Lo de una solicitud que se completa con lo que ya hay en
 * Guatemala no puede salir directo del laboratorio a su país: se junta en la bodega y sale en un solo traslado.
 */
export async function orderDestinations(order: Order, points: readonly TransferPoint[]): Promise<DeliveryDest[]> {
  const [direct, links] = await Promise.all([sentForOrder(order.id), listSupplyLinks()]);
  const mine = links.filter((l) => l.lab_purchase_id === order.id);
  if (!mine.length) return deliveryDestinations(order, points, direct);
  const [requests, ...sent] = await Promise.all([listRequests(), ...[...new Set(mine.map((l) => l.request_id))].map(sentForRequest)]);
  const all = new Map([direct, ...sent].flatMap((m) => [...m]));
  const states = supplyStates({ requests, links: mine, orders: [order], imports: [], points, sent: all });
  return deliveryDestinations(order, points, direct, heldForHub(order.id, states.values(), all));
}
