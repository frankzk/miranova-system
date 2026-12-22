import "server-only";
import { cache } from "react";
import { dropAccounts } from "./drop-entry-data";
import { inventoryStatus } from "./inventory-data";
import { isActive } from "./imports";
import { defaultLabPoint, hubPoint } from "./production";
import type { Order } from "./production-data";
import { flowEvidence, sameProduct } from "./request-flow";
import { contextSupply, flowContext, type FlowContext, type ImportLine } from "./request-flow-data";
import type { BoardRow } from "./request-board";
import { journeyOf, stepInfo, stepLate, whoDoes, whoList, type Journey, type JourneyLine, type StepPerson, type StepPlaces } from "./request-steps";
import { freeUnits, type SupplyState } from "./request-supply";
import { norm } from "./store-requests";
import { listRequests, type RequestRow } from "./store-requests-data";
import { db } from "./supabase";
import { HUB_COUNTRY, isReceivingPoint, sentBySource, type TransferFull, type TransferPoint } from "./transfers";
import { documentsOf, listTransferCosts } from "./transfers-data";

// Solicitudes: todo lo de la página de una solicitud, de inicio a fin. Es solo para Miranova: aquí se ve quién la
// pidió y a qué solicitudes cubre cada orden; los de afuera siguen con sus pantallas.

export type Candidate = { id: string; code: string; product: string; total: number; free: number; date: string | null };
export type Share = { key: string; who: string; units: number; mine: boolean; request_id: string };

export type LineView = JourneyLine & {
  order: Order | null;
  import: ImportLine | null;
  /** A quién más cubre su orden o su importación, y lo que queda sin solicitud. */
  shares: Share[];
  free: number;
  /** Lo abierto de ese mismo producto a lo que se puede sumar. */
  orders: Candidate[];
  imports: Candidate[];
  /** Lo que aparece disponible en Drop Guatemala con ese nombre (null: no aparece o no se pudo leer). */
  in_hub: number | null;
  /** Lo que el aviso de inventario dijo que podía salir de Guatemala, si la solicitud salió de un aviso. */
  suggested: number | null;
};

export type TransferView = Pick<TransferFull, "id" | "code" | "status" | "shipped_at" | "eta" | "carrier" | "dest_country"> & {
  docs: { id: string; kind: string }[];
  costed: boolean;
  dests: { id: string; name: string; country: string; arrived_at: string | null }[];
};

export type RequestPage = {
  request: RequestRow;
  requests: RequestRow[];
  journey: Omit<Journey, "lines"> & { lines: LineView[] };
  transfers: TransferView[];
  points: TransferPoint[];
  people: StepPerson[];
  places: StepPlaces;
  /** Quién decidió cada cosa, por usuario. */
  names: Record<string, string>;
};

type UserRow = { id: string; name: string; permissions: StepPerson["permissions"] | null; point_ids?: string[] | null; is_owner: boolean; active: boolean };

/** Usuarios activos, para decir por su nombre a quién le toca cada paso. */
export const stepPeople = cache(async (): Promise<(StepPerson & { id: string })[]> => {
  const { data, error } = await db().from("app_users").select("id, name, permissions, point_ids, is_owner, active");
  if (error) return [];
  return ((data ?? []) as UserRow[]).map((u) => ({ id: u.id, name: u.name, permissions: u.permissions ?? [], point_ids: u.point_ids ?? [], is_owner: u.is_owner, active: u.active }));
});

/** Lo que hay disponible en Drop Guatemala, por nombre de producto. Si no se puede leer, la página sigue sin eso. */
async function hubStock(): Promise<{ name: string; stock: number }[]> {
  const [accounts, rows] = await Promise.all([dropAccounts(), inventoryStatus()]);
  const hub = new Set(accounts.filter((a) => a.country === HUB_COUNTRY).map((a) => a.id));
  return rows.filter((r) => hub.has(r.account_id)).map((r) => ({ name: r.name, stock: Math.max(0, r.public_stock) }));
}

/** Las unidades que el aviso de inventario propuso mandar desde Guatemala, si la solicitud salió de uno. */
async function alertTransfer(requestId: string): Promise<number | null> {
  const { data, error } = await db().from("stock_alerts").select("data").eq("request_id", requestId).limit(1);
  if (error || !data?.length) return null;
  const units = Number((data[0] as { data: { transfer?: number } | null }).data?.transfer ?? 0);
  return units > 0 ? units : null;
}

/** De una orden o una importación: a qué solicitudes cubre y cuánto le queda libre. */
function sharesOf(ref: string, total: number, supply: ReadonlyMap<string, SupplyState>, sent: ReadonlyMap<string, number>, requests: readonly RequestRow[], mine: string): { shares: Share[]; free: number } {
  const shares: Share[] = [];
  for (const [key, s] of supply) {
    if (s.cancelled || (s.link.lab_purchase_id ?? s.link.import_id) !== ref) continue;
    const units = Object.values(s.made).reduce((a, b) => a + b, 0);
    shares.push({ key, who: requests.find((r) => r.id === s.link.request_id)?.store_name ?? "Otra solicitud", units, mine: key === mine, request_id: s.link.request_id });
  }
  return { shares: shares.sort((a, b) => Number(b.mine) - Number(a.mine)), free: freeUnits(ref, total, supply.values(), sent) };
}

/** Órdenes e importaciones abiertas del mismo producto, con lo que les queda sin solicitud. */
export function joinable(product: string, key: string, ctx: Pick<FlowContext, "orders" | "imports" | "transfers">, supply: ReadonlyMap<string, SupplyState>): { orders: Candidate[]; imports: Candidate[] } {
  const sent = sentBySource(ctx.transfers);
  const orders = ctx.orders
    .filter((o) => o.status !== "cancelled" && o.status !== "arrived" && !o.progress.complete && sameProduct(o.product, product))
    .map((o) => ({ id: o.id, code: o.code ?? "Orden sin código", product: o.product, total: o.qty_requested, free: freeUnits(o.id, o.qty_requested, supply.values(), sent, key), date: o.promised_at ?? null }));
  const byImport = new Map<string, Candidate>();
  for (const i of ctx.imports) {
    if (i.dest_country !== HUB_COUNTRY || !isActive(i.status) || !sameProduct(i.name, product)) continue;
    const c = byImport.get(i.id) ?? { id: i.id, code: i.code, product: i.name, total: 0, free: 0, date: i.eta };
    c.total += i.qty;
    byImport.set(i.id, c);
  }
  const imports = [...byImport.values()].map((c) => ({ ...c, free: freeUnits(c.id, c.total, supply.values(), sent, key) }));
  const open = (list: Candidate[]) => list.filter((c) => c.free > 0).sort((a, b) => b.free - a.free);
  return { orders: open(orders), imports: open(imports) };
}

/** La página de una solicitud; null si no existe. */
export async function requestPage(id: string): Promise<RequestPage | null> {
  const requests = await listRequests();
  const request = requests.find((r) => r.id === id);
  if (!request) return null;
  const [ctx, people] = await Promise.all([flowContext(), stepPeople()]);
  const supply = contextSupply(requests, ctx);
  // en espera o descartada no lleva prueba; aquí se calcula igual para mostrar lo que ya había pasado
  const evidence = flowEvidence(requests.map((r) => (r.id === id && (r.status === "on_hold" || r.status === "dropped") ? { ...r, status: "pending" as const } : r)), ctx.shipments, supply).get(id);
  const journey = journeyOf(request, supply, evidence);
  const deciding = journey.lines.some((l) => !l.decided && !l.inferred);
  const [stock, suggested] = deciding
    ? await Promise.all([hubStock().catch((e) => (console.error("solicitud: existencias en Guatemala", e), [])), alertTransfer(id).catch(() => null)])
    : [[], null];

  const sent = sentBySource(ctx.transfers);
  const lines: LineView[] = journey.lines.map((l) => {
    const order = ctx.orders.find((o) => o.id === l.state?.link.lab_purchase_id) ?? null;
    const items = ctx.imports.filter((i) => i.id === l.state?.link.import_id);
    const imp = items[0] ?? null;
    const ref = order?.id ?? imp?.id;
    const total = order ? order.qty_requested : items.filter((i) => sameProduct(i.name, l.product)).reduce((s, i) => s + i.qty, 0);
    // el mismo nombre; si no, uno parecido, pero solo si no hay duda de cuál es
    const same = stock.filter((s) => norm(s.name) === norm(l.product)), alike = stock.filter((s) => sameProduct(s.name, l.product));
    const found = same.length ? same : alike.length === 1 ? alike : [];
    return {
      ...l, order, import: imp,
      ...(ref ? sharesOf(ref, total, supply, sent, requests, l.key) : { shares: [], free: 0 }),
      ...(l.decided || l.inferred ? { orders: [], imports: [] } : joinable(l.product, l.key, ctx, supply)),
      in_hub: found.length ? found.reduce((s, x) => s + x.stock, 0) : null,
      suggested: journey.lines.length === 1 ? suggested : null,
    };
  });

  // los traslados que llevan o van a llevar lo suyo
  const codes = new Set((evidence?.legs ?? []).flatMap((l) => [...l.codes, ...l.preparing]));
  const mine = ctx.transfers.filter((t) => codes.has(t.code)).sort((a, b) => a.code.localeCompare(b.code));
  const [docs, costs] = await Promise.all([documentsOf(mine.map((t) => t.id)), mine.length ? listTransferCosts() : []]);
  const pointOf = new Map(ctx.points.map((p) => [p.id, p]));
  const transfers: TransferView[] = mine.map((t) => ({
    id: t.id, code: t.code, status: t.status, shipped_at: t.shipped_at, eta: t.eta, carrier: t.carrier, dest_country: t.dest_country,
    docs: docs.get(t.id) ?? [], costed: costs.some((c) => c.transfer_id === t.id && c.amount > 0 && !!c.document_id),
    dests: destsOf(t, pointOf),
  }));

  const hub = hubPoint(ctx.points);
  const labId = lines.map((l) => l.order?.lab_point_id).find(Boolean);
  const lab = ctx.points.find((p) => p.id === labId) ?? defaultLabPoint(ctx.points);
  return {
    request, requests, journey: { ...journey, lines }, transfers, points: ctx.points, people, names: Object.fromEntries(people.map((u) => [u.id, u.name])),
    places: { hub: hub && { id: hub.id, name: hub.name }, lab: lab && { id: lab.id, name: lab.name }, dests: waitingPlaces(journey, transfers, ctx.points) },
  };
}

/** Las bodegas a las que va un traslado, con el día en que llegó a cada una. */
const destsOf = (t: TransferFull, points: ReadonlyMap<string, TransferPoint>): TransferView["dests"] =>
  [...new Set(t.items.map((i) => i.dest_id))].map((d) => ({
    id: d, name: points.get(d)?.name ?? "Bodega borrada", country: points.get(d)?.country ?? t.dest_country, arrived_at: t.arrivals.find((a) => a.dest_id === d)?.arrived_at ?? null,
  }));

/** Las bodegas de destino que faltan: las de lo que va en camino o, si todavía no sale, las del país. Si ya llegó todo, las que recibieron. */
function waitingPlaces(journey: Pick<Journey, "lines">, transfers: readonly Pick<TransferView, "status" | "dests">[], points: readonly TransferPoint[]): StepPlaces["dests"] {
  const out: StepPlaces["dests"] = [];
  const legs = journey.lines.flatMap((l) => l.legs).filter((l) => l.country !== HUB_COUNTRY && l.arrived < l.allocated);
  for (const country of [...new Set(legs.map((l) => l.country))]) {
    const going = transfers.filter((t) => t.status === "transit").flatMap((t) => t.dests).filter((d) => d.country === country && !d.arrived_at);
    const all = points.filter((p) => p.active && p.country === country && isReceivingPoint(p));
    for (const p of going.length ? going : all) if (!out.some((x) => x.id === p.id)) out.push({ id: p.id, name: p.name });
  }
  if (!legs.length) for (const d of transfers.flatMap((t) => t.dests)) if (d.country !== HUB_COUNTRY && !out.some((x) => x.id === d.id)) out.push({ id: d.id, name: d.name });
  return out;
}

/** Todas las solicitudes con el paso en el que va cada una, a quién le toca y si va atrasada. */
export async function requestBoard(requests: readonly RequestRow[], today: string): Promise<BoardRow<RequestRow>[]> {
  const [ctx, people] = await Promise.all([flowContext(), stepPeople()]);
  const supply = contextSupply(requests, ctx);
  const evidence = flowEvidence(requests, ctx.shipments, supply);
  const pointOf = new Map(ctx.points.map((p) => [p.id, p]));
  const hub = hubPoint(ctx.points), defaultLab = defaultLabPoint(ctx.points);
  const orders = new Map(ctx.orders.map((o) => [o.id, o]));
  const byCode = new Map(ctx.transfers.map((t) => [t.code, t]));
  return requests.map((request) => {
    const journey = journeyOf(request, supply, evidence.get(request.id));
    const { current, since } = journey;
    if (!current) return { request, journey, who: [], whoText: "", late: false };
    const mine = [...new Set(journey.lines.flatMap((l) => l.legs).flatMap((l) => l.codes))].flatMap((c) => byCode.get(c) ?? []);
    const linked = journey.lines.flatMap((l) => (l.decided && l.state ? [l.state.link] : []));
    const lab = pointOf.get(linked.map((l) => orders.get(l.lab_purchase_id ?? "")?.lab_point_id).find(Boolean) ?? "") ?? defaultLab;
    const places: StepPlaces = {
      hub: hub && { id: hub.id, name: hub.name }, lab: lab && { id: lab.id, name: lab.name },
      dests: waitingPlaces(journey, mine.map((t) => ({ status: t.status, dests: destsOf(t, pointOf) })), ctx.points),
    };
    // la fecha prometida de lo que se espera: de la orden, de la importación o del traslado que va en camino
    const dates = current === "production" ? linked.map((l) => orders.get(l.lab_purchase_id ?? "")?.promised_at)
      : current === "import" ? linked.map((l) => ctx.imports.find((i) => i.id === l.import_id)?.eta)
      : current === "arrival" ? mine.filter((t) => t.status === "transit").map((t) => t.eta) : [];
    const due = dates.filter((d): d is string => !!d).sort()[0] ?? null;
    const role = stepInfo(current).role;
    return { request, journey, who: whoList(role, people, places), whoText: whoDoes(role, people, places), late: stepLate(current, since, due, today) };
  });
}

/** Qué solicitudes cubre cada orden o importación, por su id. Vacío si todavía no hay ninguna unida. */
export async function coveredRequests(): Promise<Map<string, Share[]>> {
  const [requests, ctx] = await Promise.all([listRequests(), flowContext()]);
  const out = new Map<string, Share[]>();
  for (const [key, s] of contextSupply(requests, ctx)) {
    const ref = s.link.lab_purchase_id ?? s.link.import_id;
    if (s.cancelled || !ref) continue;
    out.set(ref, [...(out.get(ref) ?? []), {
      key, who: requests.find((r) => r.id === s.link.request_id)?.store_name ?? "Otra solicitud", units: Object.values(s.made).reduce((a, b) => a + b, 0), mine: false, request_id: s.link.request_id,
    }]);
  }
  return out;
}
