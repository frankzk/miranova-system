import assert from "node:assert/strict";
import { test } from "node:test";
import { autoStatus, flowEvidence, reachable, type FlowShipment } from "./request-flow.ts";
import { agoText, journeyOf, reminderText, whoDoes, type StepPerson } from "./request-steps.ts";
import {
  claimsByOrder, cleanDecision, distributionFor, fitDistribution, freeUnits, heldForHub, isDecided, missingUnits, publicWaitingText, splitHub, supplyKey, supplyStates, unclaimedDistribution, waitingText,
  type SupplyLink, type SupplyOrder, hubLeg,
} from "./request-supply.ts";
import type { StoreRequest } from "./store-requests.ts";
import { deliveryDestinations } from "./production.ts";
import { labSource, pendingFromOrigins, pendingToSend, requestSource, type TransferPoint } from "./transfers.ts";
import type { LabPurchase } from "./lab-purchases.ts";

const CREAM = "Crema facial";
const req = (over: Partial<StoreRequest> = {}): StoreRequest => ({
  id: "r1", store_name: "Tienda Aurora", owner_name: null, countries: ["HN", "SV"], product: CREAM, quantity: 400,
  items: [{ product: CREAM, quantity: 400, country_quantities: { HN: 250, SV: 150 } }],
  notes: null, requested_at: "2026-12-01", arrival_at: null, origin_country: null, status: "pending", created_by: null,
  created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-01T10:00:00Z", ...over,
});
const link = (over: Partial<SupplyLink> = {}): SupplyLink => ({
  id: "k1", request_id: "r1", product_key: "crema facial", mode: "lab", lab_purchase_id: "o1", import_id: null, hub_units: 150, units: 250, decided_by: null, decided_at: "2026-12-02T10:00:00Z", ...over,
});
type Delivery = SupplyOrder["deliveries"][number];
const delivery = (over: Partial<Delivery> = {}): Delivery => ({ qty: 250, transfer_id: null, dest_point_id: "hub", dispatched_at: "2026-12-08", reception: null, stocked_at: null, ...over });
const order = (over: Partial<SupplyOrder> = {}): SupplyOrder => ({
  id: "o1", code: "OP-2026-002", product: CREAM, status: "requested", qty_requested: 250, distribution: { miranova_hn: 250 }, progress: { complete: false }, deliveries: [], ...over,
});
const states = (o: { requests?: StoreRequest[]; links?: SupplyLink[]; orders?: SupplyOrder[]; imports?: { id: string; code: string; status: string }[]; sent?: Map<string, number> } = {}) =>
  supplyStates({ requests: o.requests ?? [req()], links: o.links ?? [link()], orders: o.orders ?? [order()], imports: o.imports ?? [], points: POINTS, sent: o.sent ?? new Map() });
const one = (o: Parameters<typeof states>[0] = {}) => states(o).get(supplyKey("r1", CREAM))!;
const P = (id: string, country: string, extra: Partial<TransferPoint> = {}): TransferPoint => ({
  id, code: id, name: id, country, city: null, goods: "both", is_origin: false, is_destination: true, accounts: [], active: true, position: 0, ...extra,
});
const POINTS = [
  P("hub", "GT", { is_origin: true, accounts: ["miranova_gt"], position: 10 }), P("altamira", "GT", { is_origin: true, goods: "maquila", accounts: ["dropi_gt"], position: 20 }),
  P("sps", "HN", { accounts: ["miranova_hn"], position: 40 }), P("alex", "SV", { accounts: ["miranova_sv"], position: 50 }),
];
const purchase = (o: SupplyOrder): LabPurchase => ({
  lab_name: "Altamira", requested_at: "2026-12-02", shipped_at: null, arrived_at: null, boxes: null, qty_courtesy: 0, unit_price_gtq: null, fx_gtq_per_usd: null, notes: null,
  created_by: null, created_at: "2026-12-02", updated_at: "2026-12-02", ...o,
});
const pending = (s: ReturnType<typeof states>, o: { requests?: StoreRequest[]; orders?: SupplyOrder[]; sent?: Map<string, number>; courtesy?: Map<string, Record<string, number>> } = {}) =>
  pendingToSend({ requests: o.requests ?? [req()], labs: (o.orders ?? [order()]).map(purchase), points: POINTS, sent: o.sent ?? new Map(), settled: new Set(), courtesy: o.courtesy, supply: s });

test("lo que ya hay en Guatemala se reparte primero a Guatemala y a los países que piden menos", () => {
  assert.deepEqual(splitHub({ HN: 250, SV: 150 }, 150), { SV: 150 });
  assert.deepEqual(splitHub({ HN: 250, GT: 300, SV: 150 }, 350), { GT: 300, SV: 50 });
  assert.deepEqual(missingUnits({ HN: 250, SV: 150 }, 150), { HN: 250 });
  assert.deepEqual(missingUnits({ HN: 250, SV: 150 }, 0), { HN: 250, SV: 150 });
});

test("se produce solo lo que falta, se junta en Guatemala y recién con todo junto puede salir", () => {
  // 150 ya están en Guatemala y se producen 250: mientras no lleguen, no sale nada (tampoco lo de El Salvador, que ya está)
  let s = one();
  assert.deepEqual([s.needed, s.received, s.ready, s.short], [250, 0, false, 0]);
  assert.equal(waitingText(s), "Faltan 250 de 250 u. de OP-2026-002 en Guatemala; se juntan con las 150 que ya hay");
  // a quien despacha no se le dice la orden ni la solicitud
  assert.equal(publicWaitingText(s), "Faltan 250 u. por llegar a la bodega");
  // llegó una parte, con 5 dañadas: sigue esperando
  s = one({ orders: [order({ deliveries: [delivery({ qty: 200, reception: { received: 200, damaged: 5, arrived_at: "2026-12-10" } }), delivery({ qty: 50 })] })] });
  assert.deepEqual([s.dispatched, s.counted, s.received, s.ready], [250, 200, 195, false]);
  // completo: ya puede salir
  s = one({ orders: [order({ progress: { complete: true }, deliveries: [delivery({ reception: { received: 250, damaged: 0, arrived_at: "2026-12-10" } })] })] });
  assert.deepEqual([s.ready, waitingText(s), s.received_on], [true, null, "2026-12-10"]);
});

test("lo que solo pasa por Guatemala hacia El Salvador no cuenta como recibido en Guatemala", () => {
  const r = req({ countries: ["GT", "SV"], items: [{ product: CREAM, quantity: 300, country_quantities: { GT: 200, SV: 100 } }] });
  const o = order({ qty_requested: 300, distribution: { miranova_gt: 200, miranova_sv: 100 }, deliveries: [delivery({ qty: 220, through_qty: 100, reception: { received: 220, damaged: 0, arrived_at: "2026-12-10" } })] });
  const s = supplyStates({ requests: [r], links: [link({ hub_units: 0, units: 300 })], orders: [o], imports: [], points: POINTS, sent: new Map() }).get(supplyKey("r1", CREAM))!;
  assert.deepEqual([s.through, s.ready, hubLeg(s).good, hubLeg(s).arrived], [100, false, 120, 120]);
});

test("por enviar: lo de una solicitud no se cuenta otra vez en el reparto de su orden", () => {
  // la orden pide 1,000 y 250 son de la solicitud: a Honduras quedan 50 de la orden, y las 250 van por la solicitud
  const big = order({ qty_requested: 1000, distribution: { miranova_gt: 300, miranova_hn: 300, miranova_sv: 400 } });
  const s = states({ orders: [big] });
  const rows = pending(s, { orders: [big] });
  assert.deepEqual(rows.map((r) => [r.source, r.pending, !!r.waiting]), [
    ["req:r1:crema facial:HN", 250, true], [labSource("o1", "miranova_hn"), 50, false],
    ["req:r1:crema facial:SV", 150, true], [labSource("o1", "miranova_sv"), 400, false],
  ]);
  // sin decidir, sigue como antes: por la solicitud y por la orden
  assert.deepEqual(pending(new Map(), { orders: [big] }).map((r) => [r.country, r.pending]), [["HN", 250], ["HN", 300], ["SV", 150], ["SV", 400]]);
  // la cortesía de la orden se sigue mandando aunque todo lo demás sea de la solicitud
  assert.deepEqual(pending(states(), { courtesy: new Map([["o1", { miranova_hn: 30 }]]) }).filter((r) => r.source.startsWith("lab:")).map((r) => r.pending), [30]);
  // y sale de la bodega de Guatemala junto con lo solicitado: espera lo mismo que la solicitud
  const courtesy = new Map([["o1", { miranova_hn: 30 }]]);
  const gift = (s: ReturnType<typeof states>, orders?: SupplyOrder[]) => pendingFromOrigins(pending(s, { orders, courtesy }), POINTS, ["hub"]).filter((r) => r.country === "HN").map((r) => [r.pending, r.courtesy ?? 0, !!r.waiting]);
  assert.deepEqual(gift(states()), [[250, 0, true], [30, 30, true]]);
  const arrived = [order({ deliveries: [delivery({ reception: { arrived_at: "2026-12-10", received: 250, damaged: 0 } })] })];
  assert.deepEqual(gift(states({ orders: arrived }), arrived), [[250, 0, false], [30, 30, false]]);
});

test("lo que se junta en Guatemala sale de esa bodega, aunque sea maquilado para Honduras", () => {
  const rows = pending(states());
  assert.deepEqual(rows.map((r) => r.kind), ["maquila", "maquila"]);
  assert.equal(pendingFromOrigins(rows, POINTS, ["hub"]).length, 2);
  assert.equal(pendingFromOrigins(rows, POINTS, ["altamira"]).length, 0);
});

test("una orden para varias solicitudes: lo que llega se asigna primero a la que se decidió antes", () => {
  const r2 = req({ id: "r2", store_name: "Tienda Brisa", countries: ["GT"], quantity: 200, items: [{ product: CREAM, quantity: 200 }] });
  const big = order({ qty_requested: 600, distribution: { miranova_hn: 250, miranova_gt: 350 }, deliveries: [delivery({ qty: 300, reception: { received: 300, damaged: 0, arrived_at: "2026-12-10" } })] });
  const all = states({ requests: [req(), r2], links: [link({ id: "k2", request_id: "r2", hub_units: 0, units: 200, decided_at: "2026-12-05T10:00:00Z" }), link()], orders: [big] });
  const a = all.get(supplyKey("r1", CREAM))!, b = all.get(supplyKey("r2", CREAM))!;
  assert.deepEqual([a.received, a.ready, b.received, b.ready], [250, true, 50, false]);
  assert.deepEqual(claimsByOrder(all.values()).get("o1"), { HN: 250, GT: 200 });
  assert.equal(freeUnits("o1", 600, all.values(), new Map()), 150);
  assert.equal(freeUnits("o1", 600, all.values(), new Map(), supplyKey("r2", CREAM)), 350);
  // si la primera se descarta, suelta sus unidades
  const freed = states({ requests: [req({ status: "dropped" }), r2], links: [link(), link({ id: "k2", request_id: "r2", hub_units: 0, units: 200 })], orders: [big] });
  assert.deepEqual([freed.has(supplyKey("r1", CREAM)), freed.get(supplyKey("r2", CREAM))!.ready], [false, true]);
});

test("orden cancelada o solicitud que creció: hay que decidir de nuevo", () => {
  const cancelled = one({ orders: [order({ status: "cancelled" })] });
  assert.equal(isDecided(cancelled), false);
  assert.match(waitingText(cancelled)!, /Se canceló OP-2026-002/);
  const grown = one({ requests: [req({ quantity: 500, items: [{ product: CREAM, quantity: 500, country_quantities: { HN: 350, SV: 150 } }] })] });
  assert.deepEqual([grown.short, isDecided(grown), grown.ready], [100, false, false]);
  // si se achica, sobra: sigue decidida
  const smaller = one({ requests: [req({ quantity: 300, items: [{ product: CREAM, quantity: 300, country_quantities: { HN: 200, SV: 100 } }] })] });
  assert.deepEqual([smaller.short, smaller.needed, isDecided(smaller)], [0, 150, true]);
});

test("importación: cuenta cuando la bodega de Guatemala la recibe", () => {
  const imp = (status: string) => one({ links: [link({ mode: "import", lab_purchase_id: null, import_id: "i1" })], imports: [{ id: "i1", code: "IMP-2026-012", status }] });
  assert.deepEqual([imp("customs").dispatched, imp("customs").ready], [0, false]);
  assert.deepEqual([imp("to_warehouse").dispatched, imp("to_warehouse").ready], [250, false]);
  assert.deepEqual([imp("received").ready, imp("received").entered, imp("in_drop").entered], [true, 0, 250]);
});

test("reparto de una orden al sumarle una solicitud: primero lo que está sin repartir, después lo que más sobra", () => {
  // caso real: 1,000 u. con Guatemala 250, Honduras 250 y El Salvador 500; las solicitudes piden 300 para Guatemala
  const o = { qty_requested: 1000, distribution: { miranova_gt: 250, miranova_hn: 250, miranova_sv: 500 } };
  const fit = fitDistribution(o, { GT: 300, HN: 100, SV: 100 });
  assert.deepEqual(fit.distribution, { miranova_gt: 300, miranova_hn: 250, miranova_sv: 450 });
  assert.deepEqual(fit.moved, [{ country: "GT", from: 250, to: 300 }, { country: "SV", from: 500, to: 450 }]);
  assert.deepEqual(fitDistribution({ qty_requested: 600, distribution: { miranova_gt: 300 } }, { HN: 200 }).distribution, { miranova_gt: 300, miranova_hn: 200 });
  assert.deepEqual(fitDistribution(o, { GT: 200 }).moved, []);
  assert.deepEqual(distributionFor({ HN: 250, GT: 10 }), { miranova_hn: 250, miranova_gt: 10 });
  assert.deepEqual(unclaimedDistribution({ miranova_hn: 300, mireva_hn: 100 }, { HN: 350 }), { miranova_hn: 0, mireva_hn: 50 });
});

test("directo del laboratorio a Honduras: no, si se junta con lo que ya hay en Guatemala; sí, si se produce todo", () => {
  const o = { id: "o1", lab_point_id: "altamira", distribution: { miranova_hn: 250 } };
  // 300 a Honduras: 50 ya están en Guatemala, así que las 250 tienen que juntarse allá
  const joint = req({ countries: ["HN"], quantity: 300, items: [{ product: CREAM, quantity: 300 }] });
  const s = states({ requests: [joint], links: [link({ hub_units: 50 })] });
  assert.deepEqual(heldForHub("o1", s.values(), new Map()), { miranova_hn: 250 });
  assert.deepEqual(deliveryDestinations(o, POINTS, new Map(), heldForHub("o1", s.values(), new Map())).map((d) => d.point_id), ["hub"]);
  // tampoco si lo que ya hay es para otro país: la solicitud se completa entera en Guatemala
  assert.deepEqual(heldForHub("o1", states().values(), new Map()), { miranova_hn: 250 });
  // todo producido: puede ir directo, y lo que fue directo no se espera en Guatemala ni se vuelve a enviar
  const whole = req({ countries: ["HN"], quantity: 250, items: [{ product: CREAM, quantity: 250 }] });
  const sent = new Map([[labSource("o1", "miranova_hn"), 100]]);
  const raulito = order({ deliveries: [delivery({ qty: 100, transfer_id: "t1", dest_point_id: "sps" })] });
  const part = states({ requests: [whole], links: [link({ hub_units: 0 })], sent, orders: [raulito] });
  assert.deepEqual([part.get(supplyKey("r1", CREAM))!.direct, part.get(supplyKey("r1", CREAM))!.needed], [{ HN: 100 }, 150]);
  const e = flowEvidence([whole], [{ code: "TR-1", kind: "transfer", product: "Otro nombre", country: "HN", place: "sps", units: 100, source: labSource("o1", "miranova_hn"), stage: "transit", date: "2026-12-08", ref: "o1" }], part).get("r1")!;
  assert.deepEqual([e.legs[0].shipped, e.legs[0].codes], [100, ["TR-1"]]);
  assert.deepEqual(pending(part, { requests: [whole], sent }).map((r) => [r.source, r.sent, r.pending]), [[requestSource("r1", CREAM, "HN"), 100, 150]]);
  assert.deepEqual(deliveryDestinations(o, POINTS, sent, heldForHub("o1", part.values(), sent)).map((d) => [d.point_id, d.left]), [["hub", null], ["sps", 150]]);
});

test("lo que la orden ya había mandado antes de unirla no es de la solicitud ni está libre", () => {
  // 600 en Guatemala, 200 ya salieron por el reparto de la orden: quedan 400 de esas 600 para las solicitudes
  const r = req({ quantity: 500, items: [{ product: CREAM, quantity: 500, country_quantities: { HN: 350, SV: 150 } }] });
  const sent = new Map([[labSource("o1", "miranova_hn"), 100], [labSource("o1", "miranova_sv"), 100]]);
  const big = order({ qty_requested: 1000, distribution: { miranova_hn: 500, miranova_sv: 500 }, deliveries: [delivery({ qty: 600, reception: { received: 600, damaged: 0, arrived_at: "2026-12-10" } })] });
  const s = states({ requests: [r], links: [link({ hub_units: 0, units: 500 })], orders: [big], sent });
  const x = s.get(supplyKey("r1", CREAM))!;
  assert.deepEqual([x.direct, x.needed, x.received, x.ready], [{}, 500, 400, false]);
  assert.equal(freeUnits("o1", 1000, s.values(), sent), 300);
  // y un traslado de la orden a ese país no se le cuenta a la solicitud, aunque el nombre sea el mismo
  const e = flowEvidence([r], [{ code: "TR-9", kind: "transfer", product: CREAM, country: "HN", place: "sps", units: 100, source: labSource("o1", "miranova_hn"), stage: "transit", date: "2026-12-11" }], s).get("r1")!;
  assert.deepEqual(e.legs.map((l) => l.shipped), [0, 0]);
});

test("la prueba de una solicitud sale de su orden, no del parecido del nombre", () => {
  const other: FlowShipment = { code: "OP-2026-009 · entrega 1", kind: "lab", product: CREAM, country: "GT", place: "hub", units: 900, source: null, stage: "arrived", date: "2026-12-09", ref: "o9" };
  // sin decidir, la recepción de otra orden con ese nombre la hacía avanzar
  assert.equal(reachable(flowEvidence([req()], [other]).get("r1")!), "gt_received");
  const e = flowEvidence([req()], [other], states()).get("r1")!;
  assert.deepEqual([reachable(e), e.ordered, e.hub_received], ["lab_requested", ["OP-2026-002"], false]);
  // y lo suyo no lo puede tomar otra solicitud por el nombre
  const mine: FlowShipment = { ...other, code: "OP-2026-002 · entrega 1", units: 250, ref: "o1" };
  const gt = req({ id: "r2", countries: ["GT"], quantity: 100, items: [{ product: CREAM, quantity: 100 }] });
  const both = flowEvidence([req(), gt], [mine], states({ requests: [req(), gt] }));
  assert.equal(both.get("r2")!.legs[0].arrived, 0);
});

test("solo para Guatemala y ya está todo: termina al decidirlo", () => {
  const r = req({ countries: ["GT"], quantity: 100, items: [{ product: CREAM, quantity: 100 }] });
  const s = states({ requests: [r], links: [link({ mode: "stock", lab_purchase_id: null, hub_units: 100, units: 0 })], orders: [] });
  const e = flowEvidence([r], [], s).get("r1")!;
  assert.equal(autoStatus(r, e), "done");
  assert.deepEqual(journeyOf(r, s, e).steps.map((x) => [x.id, x.state]), [["request", "done"], ["product", "done"], ["decide", "done"], ["entry", "done"]]);
});

test("el recorrido: solo los pasos que la solicitud necesita, y a quién le toca", () => {
  const walk = (r: StoreRequest, s: ReturnType<typeof states>, ships: FlowShipment[] = []) => journeyOf(r, s, flowEvidence([r], ships, s).get(r.id));
  // sin decidir
  let j = walk(req(), new Map());
  assert.deepEqual([j.current, j.since, j.open_ended, j.steps.map((x) => x.id)], ["decide", "2026-12-01", true, ["request", "product", "decide"]]);
  // varios países sin reparto: primero repartir
  assert.equal(walk(req({ items: [{ product: CREAM, quantity: 400 }] }), new Map()).current, "request");
  // en producción
  j = walk(req({ status: "lab_requested" }), states());
  assert.deepEqual([j.current, j.since], ["production", "2026-12-02"]);
  assert.deepEqual(j.steps.map((x) => x.id), ["request", "product", "decide", "production", "hub", "transfer", "arrival", "entry"]);
  // salió del laboratorio: le toca a la bodega de Guatemala
  j = walk(req({ status: "lab_requested" }), states({ orders: [order({ deliveries: [delivery()] })] }));
  assert.deepEqual([j.current, j.since], ["hub", "2026-12-08"]);
  // todo junto: le toca a quien despacha
  const ready = states({ orders: [order({ progress: { complete: true }, deliveries: [delivery({ reception: { received: 250, damaged: 0, arrived_at: "2026-12-10" } })] })] });
  j = walk(req({ status: "gt_received" }), ready);
  assert.deepEqual([j.current, j.since], ["transfer", "2026-12-10"]);
  // en camino: a la bodega de cada país, desde el traslado que salió primero
  const ship = (country: string, units: number, stage: FlowShipment["stage"], date: string): FlowShipment =>
    ({ code: `TR-${country}`, kind: "transfer", product: CREAM, country, place: country, units, source: requestSource("r1", CREAM, country), stage, date });
  j = walk(req({ status: "in_progress" }), ready, [ship("HN", 250, "transit", "2026-12-12"), ship("SV", 150, "transit", "2026-12-11")]);
  assert.deepEqual([j.current, j.since], ["arrival", "2026-12-11"]);
  // contado: falta ingresarlo en Drop
  j = walk(req({ status: "dest_verified" }), ready, [ship("HN", 250, "arrived", "2026-12-15"), ship("SV", 150, "entered", "2026-12-13")]);
  assert.deepEqual([j.current, j.since], ["entry", "2026-12-15"]);
  assert.equal(walk(req({ status: "done" }), ready).current, null);
  // salió una parte, pero el laboratorio todavía debe: le sigue tocando a él
  const partial = states({ orders: [order({ deliveries: [delivery({ qty: 200, reception: { received: 200, damaged: 0, arrived_at: "2026-12-10" } })] })] });
  assert.equal(walk(req({ status: "in_progress" }), partial, [ship("HN", 250, "transit", "2026-12-12"), ship("SV", 150, "transit", "2026-12-11")]).current, "production");
  // en espera: no le toca a nadie
  assert.equal(journeyOf(req({ status: "on_hold" }), new Map(), undefined).current, null);
});

test("una solicitud de antes que ya se envió no pide decidir", () => {
  const r = req({ status: "in_progress" });
  const s: FlowShipment = { code: "TR-2026-005", kind: "transfer", product: CREAM, country: "HN", place: "SPS", units: 250, source: null, stage: "transit", date: "2026-12-05" };
  const j = journeyOf(r, new Map(), flowEvidence([r], [s, { ...s, country: "SV", units: 150 }]).get("r1"));
  assert.deepEqual([j.lines[0].inferred, j.current, j.steps.map((x) => x.id)], [true, "arrival", ["request", "product", "decide", "transfer", "arrival", "entry"]]);
});

test("a quién le toca, por su nombre; si no tiene usuario, por su bodega", () => {
  const u = (name: string, permission: StepPerson["permissions"][number], point: string): StepPerson => ({ name, permissions: [permission], point_ids: [point], is_owner: false, active: true });
  const users = [u("Dannis Bodega GT", "bodega", "hub"), u("Elsa Envíos", "envios", "hub"), u("Mario Bodega SPS", "bodega", "sps"), u("Tarek Aduana", "imports_customs", "x")];
  const places = { hub: { id: "hub", name: "Bodega Drop Guatemala" }, lab: { id: "altamira", name: "Altamira" }, dests: [{ id: "sps", name: "San Pedro Sula" }, { id: "alex", name: "Bodega Alex El Salvador" }] };
  const who = (role: Parameters<typeof whoDoes>[0]) => whoDoes(role, users, places);
  assert.deepEqual((["miranova", "lab", "customs", "hub", "dispatch", "bodega"] as const).map(who), ["Miranova", "Altamira", "Tarek", "Dannis", "Elsa", "Mario y Bodega Alex El Salvador"]);
  assert.equal(whoDoes("hub", [], places), "Bodega Drop Guatemala");
  assert.deepEqual([agoText("2026-12-22", "2026-12-22"), agoText("2026-12-21", "2026-12-22"), agoText("2026-12-10", "2026-12-22")], ["hoy", "hace 1 día", "hace 12 días"]);
});

test("recordatorios: a los de afuera no se les dice la tienda", () => {
  const ctx = { product: CREAM, code: "OP-2026-002", units: 250, promised: "2027-01-08", countries: [{ name: "Honduras", units: 250 }, { name: "El Salvador", units: 150 }] };
  assert.equal(reminderText("production", "Altamira", ctx), "Hola, Altamira. ¿Cómo va la orden OP-2026-002? Crema facial, 250 u., prometida para el 8 de enero. Cuando salga, regístrala en el panel con el lote y la foto de las cajas.");
  assert.match(reminderText("transfer", "Elsa", ctx)!, /250 u\. a Honduras y 150 u\. a El Salvador/);
  assert.equal(reminderText("decide", "Miranova", ctx), null);
  assert.equal(reminderText("entry", "Miranova", ctx), null);
});

test("decidir: lo que se pide en cada opción", () => {
  const line = { product: CREAM, quantity: 400, byCountry: { HN: 250, SV: 150 } };
  const ctx = { free: (id: string) => (id === "o1" ? 250 : id === "o2" ? 100 : null) };
  const msg = (input: Parameters<typeof cleanDecision>[0], l = line) => {
    const r = cleanDecision(input, l, ctx);
    return r.ok ? r.row : r.msg;
  };
  assert.deepEqual(msg({ mode: "lab", hub_units: "150", join: "o1" }), { mode: "lab", hub_units: 150, units: 250, join: "o1" });
  assert.match(msg({ mode: "lab", hub_units: "150", join: "o2" }) as string, /le quedan 100 u\. sin solicitud y aquí faltan 250/);
  assert.match(msg({ mode: "lab", hub_units: "150", join: "o9" }) as string, /^Esa orden ya no está abierta/);
  assert.match(msg({ mode: "lab", hub_units: "150" }) as string, /^Elige la orden a la que se suma/);
  assert.match(msg({ mode: "lab", hub_units: "400", join: "o1" }) as string, /elige «Ya está todo en Guatemala»/);
  assert.deepEqual(msg({ mode: "import", hub_units: "", eta: "" }), { mode: "import", hub_units: 0, units: 400, join: null, eta: null });
  assert.deepEqual(msg({ mode: "stock" }), { mode: "stock", hub_units: 400, units: 0 });
  assert.match(msg({ mode: "stock" }, { ...line, byCountry: { HN: 0, SV: 0 } }) as string, /^Primero reparte/);
  assert.equal(msg({ mode: "" }), "Elige cómo se atiende.");
});
