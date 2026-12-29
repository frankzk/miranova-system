import "server-only";
import { cache } from "react";
import { dropAccounts } from "./drop-entry-data";
import { dispatchPoints } from "./envios";
import { inventoryStatus } from "./inventory-data";
import { isActive } from "./imports";
import { defaultLabPoint, hubPoint } from "./production";
import type { Order } from "./production-data";
import { flowEvidence, sameProduct } from "./request-flow";
import { contextSupply, flowContext, type FlowContext, type ImportLine } from "./request-flow-data";
import type { BoardRow } from "./request-board";
import { journeyOf, stepInfo, stepLate, whoDoes, whoList, type Journey, type JourneyLine, type StepPerson, type StepPlaces } from "./request-steps";
import { productProblem, productStates, similarProducts, type ProductState } from "./product-specs";
import { claimsByOrder, fitDistribution, freeUnits, supplyKey, type SupplyState } from "./request-supply";
import { norm } from "./store-requests";
import { listRequestProducts, listRequests, type RequestRow } from "./store-requests-data";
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
  /** Productos de Drop que se parecen, para elegir si es alguno de esos. Solo mientras no se sabe qué es. */
  alike: DropMatch[];
};

/** Un producto de Drop: su nombre, el país de la cuenta y su foto. */
export type DropMatch = { account_id: string; external_id: string; name: string; image_url: string | null; account_name: string };

/** Un producto de otra solicitud que también está por decidir: se puede sumar a la misma orden. */
export type OtherLine = { request_id: string; store: string; product: string; quantity: number; byCountry: Record<string, number>; what: ProductState };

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
  /** Lo que está por decidir en otras solicitudes y se puede producir en la misma orden. */
  others: OtherLine[];
};

type UserRow = { id: string; name: string; permissions: StepPerson["permissions"] | null; point_ids?: string[] | null; is_owner: boolean; active: boolean };

/** Usuarios activos, para decir por su nombre a quién le toca cada paso. */
export const stepPeople = cache(async (): Promise<(StepPerson & { id: string })[]> => {
  const { data, error } = await db().from("app_users").select("id, name, permissions, point_ids, is_owner, active");
  if (error) return [];
  return ((data ?? []) as UserRow[]).map((u) => ({ id: u.id, name: u.name, permissions: u.permissions ?? [], point_ids: u.point_ids ?? [], is_owner: u.is_owner, active: u.active }));
});

/** Los productos de las cuentas de Drop (los que ya existen), con su foto. */
export const dropCatalog = cache(async (): Promise<DropMatch[]> => {
  const accounts = await dropAccounts();
  const name = new Map(accounts.map((a) => [a.id, a.name]));
  const out: DropMatch[] = [];
  // de a mil: la base no entrega más en una sola lectura
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db().from("products").select("account_id, external_id, name, image_url").in("account_id", [...name.keys()]).order("account_id").order("external_id").range(from, from + 999);
    if (error) throw error;
    const page = (data ?? []) as Omit<DropMatch, "account_name">[];
    out.push(...page.map((p) => ({ ...p, account_name: name.get(p.account_id) ?? "" })));
    if (page.length < 1000) return out.sort((a, b) => a.name.localeCompare(b.name, "es"));
  }
});

/** Dice de cada producto si ya existe (en Drop, en una orden o en una importación) o si falta definirlo. */
export async function productLookup(ctx: Pick<FlowContext, "orders" | "imports">): Promise<(name: string) => ProductState> {
  // sin el catálogo no se puede decir que un producto no existe: mejor que falle a pedir datos que no hacen falta
  const [created, drop] = await Promise.all([listRequestProducts(), dropCatalog()]);
  return productStates({ created, drop: drop.map((p) => p.name), made: [...ctx.orders.filter((o) => o.status !== "cancelled").map((o) => o.product), ...ctx.imports.map((i) => i.name)] });
}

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

/**
 * Órdenes e importaciones abiertas del mismo producto, con lo que les queda sin solicitud. Una orden que el laboratorio
 * ya confirmó solo sale si no hay que cambiarle el reparto: eso se pide como una orden nueva.
 */
export function joinable(product: string, key: string, byCountry: Record<string, number>, ctx: Pick<FlowContext, "orders" | "imports" | "transfers">, supply: ReadonlyMap<string, SupplyState>): { orders: Candidate[]; imports: Candidate[] } {
  const sent = sentBySource(ctx.transfers);
  const claims = claimsByOrder([...supply.values()].filter((s) => supplyKey(s.link.request_id, s.product) !== key));
  const fits = (o: Order) => {
    if (!o.confirmed_at) return true;
    const claimed = { ...claims.get(o.id) };
    for (const [c, units] of Object.entries(byCountry)) claimed[c] = (claimed[c] ?? 0) + units;
    return !fitDistribution(o, claimed).moved.length;
  };
  const orders = ctx.orders
    .filter((o) => o.status !== "cancelled" && o.status !== "arrived" && !o.progress.complete && sameProduct(o.product, product) && fits(o))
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
  const what = await productLookup(ctx);
  const journey = journeyOf(request, supply, evidence, what);
  const undefinedLines = journey.lines.some((l) => !l.what.ready && !l.decided && !l.inferred);
  const catalog = undefinedLines ? await dropCatalog() : [];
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
    const called = [l.product, l.what.dropName ?? l.product].map(norm);
    const same = stock.filter((s) => called.includes(norm(s.name))), alike = stock.filter((s) => sameProduct(s.name, l.product));
    const found = same.length ? same : alike.length === 1 ? alike : [];
    return {
      ...l, order, import: imp,
      ...(ref ? sharesOf(ref, total, supply, sent, requests, l.key) : { shares: [], free: 0 }),
      ...(l.decided || l.inferred ? { orders: [], imports: [] } : joinable(l.product, l.key, l.byCountry, ctx, supply)),
      in_hub: found.length ? found.reduce((s, x) => s + x.stock, 0) : null,
      suggested: journey.lines.length === 1 ? suggested : null,
      alike: l.what.ready || l.decided || l.inferred ? [] : similarProducts(l.product, catalog),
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
    places: { hub: hub && { id: hub.id, name: hub.name }, lab: lab && { id: lab.id, name: lab.name }, dests: waitingPlaces(journey, transfers, ctx.points), away: awayCountries(journey) },
    others: journey.current === "decide" ? openLines(requests.filter((r) => r.id !== id), ctx, supply, what) : [],
  };
}

/** Los productos por decidir de estas solicitudes que ya se pueden producir: repartidos por país y definidos. */
export function openLines(requests: readonly RequestRow[], ctx: Pick<FlowContext, "shipments">, supply: ReadonlyMap<string, SupplyState>, what: (name: string) => ProductState): OtherLine[] {
  const evidence = flowEvidence(requests, ctx.shipments, supply);
  return requests.flatMap((r) => {
    const j = journeyOf(r, supply, evidence.get(r.id), what);
    if (j.current !== "decide") return [];
    return j.lines.filter((l) => !l.decided && !l.inferred && !productProblem(l.what, "lab")).map((l) => ({ request_id: r.id, store: r.store_name, product: l.product, quantity: l.quantity, byCountry: l.byCountry, what: l.what }));
  });
}

/** Las bodegas a las que va un traslado, con el día en que llegó a cada una. */
const destsOf = (t: TransferFull, points: ReadonlyMap<string, TransferPoint>): TransferView["dests"] =>
  [...new Set(t.items.map((i) => i.dest_id))].map((d) => ({
    id: d, name: points.get(d)?.name ?? "Bodega borrada", country: points.get(d)?.country ?? t.dest_country, arrived_at: t.arrivals.find((a) => a.dest_id === d)?.arrived_at ?? null,
  }));

/** Los países a los que todavía falta enviar algo. */
const awayCountries = (journey: Pick<Journey, "lines">) => [...new Set(journey.lines.flatMap((l) => l.legs).filter((l) => l.country !== HUB_COUNTRY && l.shipped < l.allocated).map((l) => l.country))];

/** Las bodegas de destino que faltan: las de lo que va en camino o, si todavía no sale, las del país. Si ya llegó todo, las que recibieron. */
function waitingPlaces(journey: Pick<Journey, "lines">, transfers: readonly Pick<TransferView, "status" | "dests">[], points: readonly TransferPoint[]): StepPlaces["dests"] {
  const out: StepPlaces["dests"] = [];
  const legs = journey.lines.flatMap((l) => l.legs).filter((l) => l.country !== HUB_COUNTRY && l.arrived < l.allocated);
  for (const country of [...new Set(legs.map((l) => l.country))]) {
    const going = transfers.filter((t) => t.status === "transit").flatMap((t) => t.dests).filter((d) => d.country === country && !d.arrived_at);
    const all = dispatchPoints(points, country, "").filter((p) => isReceivingPoint(p));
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
  const what = await productLookup(ctx);
  return requests.map((request) => {
    const journey = journeyOf(request, supply, evidence.get(request.id), what);
    const { current, since } = journey;
    if (!current) return { request, journey, who: [], whoText: "", late: false };
    const mine = [...new Set(journey.lines.flatMap((l) => l.legs).flatMap((l) => l.codes))].flatMap((c) => byCode.get(c) ?? []);
    const linked = journey.lines.flatMap((l) => (l.decided && l.state ? [l.state.link] : []));
    const lab = pointOf.get(linked.map((l) => orders.get(l.lab_purchase_id ?? "")?.lab_point_id).find(Boolean) ?? "") ?? defaultLab;
    const places: StepPlaces = {
      hub: hub && { id: hub.id, name: hub.name }, lab: lab && { id: lab.id, name: lab.name },
      dests: waitingPlaces(journey, mine.map((t) => ({ status: t.status, dests: destsOf(t, pointOf) })), ctx.points), away: awayCountries(journey),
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
