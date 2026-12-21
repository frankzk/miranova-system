import assert from "node:assert/strict";
import { test } from "node:test";
import { autoStatus, cleanHold, flowEvidence, holdText, nextStep, reachable, sameProduct, statusBlock, type FlowShipment } from "./request-flow.ts";
import type { StoreRequest } from "./store-requests.ts";

const req = (over: Partial<StoreRequest>): StoreRequest => ({
  id: "r1", store_name: "ZONAHN", owner_name: null, countries: ["HN", "SV"], product: "Cinturón sin hebilla", quantity: 500,
  items: [{ product: "Cinturón sin hebilla", quantity: 500, country_quantities: { HN: 250, SV: 250 } }],
  notes: null, requested_at: "2026-12-01", arrival_at: null, origin_country: null, status: "pending", created_by: null, created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-01T10:00:00Z", ...over,
});
const ship = (over: Partial<FlowShipment>): FlowShipment => ({
  code: "TR-2026-021", kind: "transfer", product: "Cinturón sin hebilla", country: "SV", place: "Bodega Alex El Salvador", units: 250, source: null, stage: "transit", date: "2026-12-10", ...over,
});
const name = (c: string) => ({ HN: "Honduras", SV: "El Salvador", GT: "Guatemala" })[c] ?? c;
const of = (r: StoreRequest, shipments: FlowShipment[]) => flowEvidence([r], shipments).get(r.id)!;

test("mismo producto: mismo nombre, uno dentro del otro o casi las mismas palabras", () => {
  assert.ok(sameProduct("Cinturón sin Hebilla", "cinturon sin hebilla"));
  assert.ok(sameProduct("Ethiopian Black Seed Oil", "SUPER HUMAN Ethiopian Black Seed Oil"));
  assert.ok(!sameProduct("Oil of Oregano", "Ethiopian Black Seed Oil"));
  assert.ok(!sameProduct("", "Hepatex"));
});

test("sin nada registrado, la solicitud no puede saltar de estado", () => {
  const e = of(req({}), []);
  assert.equal(reachable(e), "pending");
  assert.match(statusBlock("lab_requested", e)!, /orden de producción ni una importación/);
  assert.match(statusBlock("gt_received", e)!, /bodega de Guatemala todavía no registra/);
  assert.equal(statusBlock("in_progress", e, name), "Falta enviar 250 u. de Cinturón sin hebilla a Honduras y 250 u. de Cinturón sin hebilla a El Salvador. El traslado lo arma quien despacha y solo sale con su manifiesto, la foto de la carga y el costo con comprobante.");
  // el salto que se podía hacer antes: directo a "Ingresado a inventario Drop"
  assert.match(statusBlock("done", e, name)!, /^Falta enviar/);
  // lo que no pide nada
  for (const s of ["pending", "on_hold", "dropped"] as const) assert.equal(statusBlock(s, e), null);
});

test("avanza con lo que pasa: orden, recepción en Guatemala, traslado enviado, llegada y entrada a Drop", () => {
  const r = req({});
  // orden de producción creada, todavía sin entregar
  const order = ship({ code: "OP-2026-004", kind: "lab", country: "GT", place: "Drop Guatemala", units: 500, stage: "ordered", date: "2026-11-25" });
  assert.equal(reachable(of(r, [order])), "lab_requested");
  // la bodega de Guatemala ya recibió una entrega
  const received = ship({ code: "OP-2026-004 · entrega 1", kind: "lab", country: "GT", place: "Drop Guatemala", units: 500, stage: "arrived", date: "2026-12-05" });
  let e = of(r, [received]);
  assert.deepEqual([reachable(e), e.ordered, e.hub_received], ["gt_received", ["OP-2026-004"], true]);
  // armado desde "Por enviar" pero sin salir: sigue sin poder pasar a "En tránsito"
  const hn = { code: "TR-2026-020", country: "HN", place: "Miranova · San Pedro Sula", source: "req:r1:cinturon sin hebilla:HN" };
  const sv = { source: "req:r1:cinturon sin hebilla:SV" };
  e = of(r, [received, ship({ ...hn, stage: "preparing" }), ship({ ...sv, stage: "preparing" })]);
  assert.equal(reachable(e), "gt_received");
  assert.match(statusBlock("in_progress", e, name)!, /a Honduras \(TR-2026-020 está armado pero no ha salido\)/);
  // sin orden registrada pero con el traslado armado: lo que se dice es lo del traslado
  assert.equal(nextStep(r, of(r, [ship({ ...hn, stage: "preparing" })]), name), "Falta enviar 250 u. a Honduras y 250 u. a El Salvador. TR-2026-020 ya está armado, sin salir.");
  // salió solo el de El Salvador: no basta
  e = of(r, [received, ship({ ...hn, stage: "preparing" }), ship(sv)]);
  assert.equal(reachable(e), "gt_received");
  assert.equal(nextStep(r, e, name), "Falta enviar 250 u. a Honduras. TR-2026-020 ya está armado, sin salir.");
  // salieron los dos
  e = of(r, [received, ship(hn), ship(sv)]);
  assert.equal(reachable(e), "in_progress");
  assert.equal(autoStatus(r, e), "in_progress");
  assert.equal(nextStep(req({ status: "in_progress" }), e, name), "En camino: falta la llegada de TR-2026-020 y TR-2026-021.");
  assert.equal(statusBlock("dest_verified", e, name), "Falta que la bodega registre su llegada (su conteo con foto): TR-2026-020 → Miranova · San Pedro Sula y TR-2026-021 → Bodega Alex El Salvador.");
  // llegó uno; el otro sigue en camino
  e = of(r, [received, ship({ ...hn, stage: "arrived" }), ship(sv)]);
  assert.equal(reachable(e), "in_progress");
  // llegaron los dos: falta ingresarlos en Drop
  e = of(r, [received, ship({ ...hn, stage: "arrived" }), ship({ ...sv, stage: "arrived" })]);
  assert.equal(reachable(e), "dest_verified");
  assert.match(statusBlock("done", e, name)!, /^Falta ingresar en Drop lo que ya contó la bodega: TR-2026-020 → Miranova · San Pedro Sula y TR-2026-021/);
  e = of(r, [received, ship({ ...hn, stage: "entered" }), ship({ ...sv, stage: "entered" })]);
  assert.equal(reachable(e), "done");
  assert.equal(nextStep(req({ status: "dest_verified" }), e), null);
});

test("solo hacia adelante y sin tocar las que están en espera, descartadas o ya ingresadas", () => {
  const done = of(req({}), [ship({ country: "HN", stage: "entered" }), ship({ stage: "entered" })]);
  assert.equal(autoStatus(req({ status: "lab_requested" }), done), "done");
  for (const status of ["done", "on_hold", "dropped"] as const) assert.equal(autoStatus(req({ status }), done), null);
  // una solicitud que alguien adelantó a mano no retrocede
  assert.equal(autoStatus(req({ status: "dest_verified" }), of(req({}), [])), null);
});

test("lo que no es de la solicitud se reparte por nombre y país: sin contar dos veces ni usar lo anterior", () => {
  // un traslado de 250 a El Salvador hecho desde la fila del laboratorio (sin clave de solicitud)
  const lab = ship({ source: "lab:op4:miranova_sv", product: "Cinturon sin hebilla (pack x5)" });
  const a = req({ id: "a", countries: ["SV"], items: [{ product: "Cinturón sin hebilla", quantity: 250 }], quantity: 250 });
  const b = req({ id: "b", countries: ["SV"], items: [{ product: "Cinturón sin hebilla", quantity: 250 }], quantity: 250, requested_at: "2026-12-03", created_at: "2026-12-03T10:00:00Z" });
  const ev = flowEvidence([b, a], [lab]);
  // se lo lleva la más vieja; a la otra no le alcanza
  assert.deepEqual([reachable(ev.get("a")!), reachable(ev.get("b")!)], ["in_progress", "pending"]);
  // lo que salió antes de que existiera la solicitud no es de ella
  assert.equal(reachable(of(a, [ship({ date: "2026-11-20" })])), "pending");
  // lo armado para otra solicitud tampoco
  assert.equal(reachable(of(a, [ship({ source: "req:otra:cinturon sin hebilla:SV" })])), "pending");
  // las descartadas y en espera no gastan lo que se movió
  const held = flowEvidence([req({ id: "a", status: "on_hold", countries: ["SV"], items: [{ product: "Cinturón sin hebilla", quantity: 250 }] }), b], [lab]);
  assert.equal(reachable(held.get("b")!), "in_progress");
  assert.equal(held.get("a"), undefined);
});

test("solo para Guatemala: no pasa por traslado; sin reparto: primero hay que repartir", () => {
  const gt = req({ countries: ["GT"], items: [{ product: "Hepatex", quantity: 50 }], quantity: 50, product: "Hepatex" });
  const hub = (stage: FlowShipment["stage"]) => ship({ code: "OP-2026-002 · entrega 1", kind: "lab", product: "Hepatex", country: "GT", place: "Drop Guatemala", units: 50, stage });
  assert.match(statusBlock("in_progress", of(gt, [hub("arrived")]))!, /solo para Guatemala/);
  assert.equal(reachable(of(gt, [hub("transit")])), "lab_requested");
  assert.equal(reachable(of(gt, [hub("arrived")])), "dest_verified");
  assert.equal(reachable(of(gt, [hub("entered")])), "done");
  assert.equal(nextStep(gt, of(gt, [hub("arrived")]), name), "Falta ingresar en Drop lo de OP-2026-002 · entrega 1.");
  assert.equal(statusBlock("done", of(gt, [hub("arrived")]), name), "Falta ingresar en Drop lo que ya contó la bodega: OP-2026-002 · entrega 1 → Drop Guatemala. Se marca solo cuando Drop registra la entrada.");
  assert.equal(nextStep(gt, of(gt, []), name), "Falta la orden de producción o la importación.");
  // varios países y sin repartir
  const loose = req({ items: [{ product: "Hepatex", quantity: 50 }] });
  assert.equal(statusBlock("done", of(loose, [])), "Primero reparte las unidades por país («Editar reparto»).");
  assert.equal(nextStep(loose, of(loose, [])), "Falta repartir las unidades por país («Editar reparto»).");
});

test("en espera: con su motivo", () => {
  assert.deepEqual(cleanHold({ reason: "packaging", note: "  el proveedor   responde el lunes " }), { ok: true, reason: "packaging", note: "el proveedor responde el lunes" });
  assert.deepEqual(cleanHold({ reason: "" }), { ok: false, msg: "Elige por qué queda en espera." });
  assert.deepEqual(cleanHold({ reason: "other" }), { ok: false, msg: "Escribe el motivo." });
  assert.equal(holdText({ status: "on_hold", hold_reason: "testing", hold_note: "3 tiendas lo prueban" }), "Producto en testeo · 3 tiendas lo prueban");
  assert.equal(holdText({ status: "pending", hold_reason: "testing", hold_note: null }), null);
});
