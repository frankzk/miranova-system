import assert from "node:assert/strict";
import { test } from "node:test";
import {
  boxLabels, cleanDelivery, cleanLabReception, countryAllocation, deliveryDestinations, hubReception, nextOrderCode, orderProgress, progressText, raulitoCost, receptionText, statusAfter, visibleToLab,
  type DeliveryView,
} from "./production.ts";
import type { TransferPoint } from "./transfers.ts";

const P = (code: string, country: string, extra: Partial<TransferPoint> = {}): TransferPoint => ({
  id: code, code, name: code, country, city: null, goods: "both", is_origin: false, is_destination: true, accounts: [], active: true, position: 0, ...extra,
});
const POINTS: TransferPoint[] = [
  P("boxful_gt", "GT", { is_origin: true, accounts: ["miranova_gt"], position: 10 }),
  P("altamira", "GT", { is_origin: true, goods: "maquila", position: 20 }),
  P("tgu", "HN", { accounts: ["mireva_hn"], position: 30 }),
  P("sps", "HN", { accounts: ["miranova_hn"], position: 40 }),
  P("alex_sv", "SV", { accounts: ["miranova_sv"], position: 50 }),
];
const d = (qty: number, reception: DeliveryView["reception"] = null, courtesy_qty = 0) => ({ qty, courtesy_qty, reception });

test("avance de la orden: lo que falta o llega dañado queda por reponer en la siguiente entrega", () => {
  const order = { qty_requested: 1000, qty_courtesy: 50 };
  assert.equal(progressText(orderProgress(order, [])), "Faltan 1,000 por entregar");
  // primera entrega en camino: cuenta por lo que dijo el laboratorio
  const one = orderProgress(order, [d(600, null, 30)]);
  assert.deepEqual([one.dispatched, one.in_transit, one.good, one.pending, one.to_replace, one.complete], [600, 600, 0, 400, 0, false]);
  assert.equal(progressText(one), "Faltan 400 por entregar · 600 en camino");
  // la bodega contó 580 y 10 dañadas: 570 buenas; faltan 430, de las que 30 son reposición
  const counted = orderProgress(order, [d(600, { arrived_at: "2026-12-10", received: 580, damaged: 10, courtesy: 30 }, 30)]);
  assert.deepEqual([counted.good, counted.shortage, counted.damaged, counted.pending, counted.to_replace, counted.courtesy_received], [570, 20, 10, 430, 30, 30]);
  assert.equal(progressText(counted), "Faltan 430 por entregar (30 son reposición)");
  // segunda entrega con las 430 y recibida completa: orden completa
  const done = orderProgress(order, [
    d(600, { arrived_at: "2026-12-10", received: 580, damaged: 10, courtesy: 30 }, 30),
    d(430, { arrived_at: "2026-12-15", received: 430, damaged: 0, courtesy: 20 }, 20),
  ]);
  assert.deepEqual([done.pending, done.in_transit, done.complete, done.courtesy_received], [0, 0, true, 50]);
  assert.equal(progressText(done), "Completa");
  // estado que le toca
  assert.equal(statusAfter({ status: "requested", viability: "pending" }, orderProgress(order, [])), "requested");
  assert.equal(statusAfter({ status: "requested", viability: "yes" }, orderProgress(order, [])), "in_progress");
  assert.equal(statusAfter({ status: "in_progress", viability: "yes" }, one), "transit");
  assert.equal(statusAfter({ status: "transit", viability: "yes" }, counted), "in_progress");
  assert.equal(statusAfter({ status: "transit", viability: "yes" }, done), "arrived");
  assert.equal(statusAfter({ status: "cancelled", viability: "yes" }, done), "cancelled");
});

test("lo que ve el laboratorio: reparto por país y solo órdenes con ficha técnica", () => {
  assert.deepEqual(countryAllocation({ miranova_gt: 400, dropi_gt: 100, miranova_hn: 300, mireva_hn: 100, miranova_sv: 100 }), [
    { country: "GT", qty: 500 }, { country: "HN", qty: 400 }, { country: "SV", qty: 100 },
  ]);
  assert.equal(visibleToLab({ status: "requested", viability: "pending" }, true), true);
  assert.equal(visibleToLab({ status: "requested", viability: "pending" }, false), false);
  assert.equal(visibleToLab({ status: "cancelled", viability: "yes" }, true), false);
  assert.equal(visibleToLab({ status: "requested", viability: "no" }, true), false);
  assert.equal(nextOrderCode(2026, ["OP-2026-001", "OP-2026-007", null, "OP-2025-040"]), "OP-2026-008");
  assert.equal(nextOrderCode(2027, []), "OP-2027-001");
});

test("destinos de una entrega: la bodega de Guatemala y, directo con Raulito, las de Honduras a las que les falta", () => {
  const order = { id: "o1", lab_point_id: "altamira", distribution: { miranova_gt: 400, miranova_hn: 300, mireva_hn: 100, miranova_sv: 200 } };
  const dests = deliveryDestinations(order, POINTS, new Map([["lab:o1:miranova_hn", 100], ["lab:o1:mireva_hn", 100]]));
  // El Salvador no va directo (se junta en Guatemala); a Tegucigalpa ya se le mandó todo
  assert.deepEqual(dests.map((x) => [x.point_id, x.direct, x.account, x.left]), [["boxful_gt", false, null, null], ["sps", true, "miranova_hn", 200]]);

  const ok = cleanDelivery({ qty: "200", courtesy_qty: "10", lot: " L-2291 ", boxes: "8", dest_point_id: "sps", dispatched_at: "2026-12-18", eta: "2026-12-20", photos: 2 }, { pending: 600, dests, today: "2026-12-18" });
  assert.ok(ok.ok);
  assert.deepEqual(ok.ok && [ok.row.qty, ok.row.courtesy_qty, ok.row.lot, ok.row.boxes, ok.row.carrier, ok.row.eta, ok.dest.direct], [200, 10, "L-2291", 8, "Raulito", "2026-12-20", true]);
  // Raulito cobra Q5 por unidad que lleva, también las de cortesía
  assert.equal(ok.ok && raulitoCost(ok.row), 1050);

  const base = { qty: "200", lot: "L-1", boxes: "8", dest_point_id: "boxful_gt", dispatched_at: "2026-12-18", photos: 1 };
  const ctx = { pending: 600, dests, today: "2026-12-18" };
  const msg = (over: Record<string, unknown>, c = ctx) => { const r = cleanDelivery({ ...base, ...over } as never, c); return r.ok ? "ok" : r.msg; };
  assert.equal(msg({}), "ok");
  assert.equal(msg({ lot: " " }), "Escribe el número de lote.");
  assert.equal(msg({ boxes: "" }), "Escribe en cuántas cajas va.");
  assert.equal(msg({ photos: 0 }), "Sube al menos una foto de las cajas.");
  assert.equal(msg({ qty: "700" }), "Solo faltan 600 unidades por entregar de esta orden. Si van unidades de regalo, ponlas en cortesía.");
  assert.equal(msg({ dispatched_at: "2026-12-19" }), "La fecha de salida no puede ser futura.");
  assert.equal(msg({ expires_on: "2026-12-01" }), "La fecha de vencimiento ya pasó: revísala.");
  assert.equal(msg({ expires_on: "" }), "ok");
  assert.equal(msg({ dest_point_id: "alex_sv" }), "Elige a dónde va esta entrega.");
  // directo a Honduras: fecha estimada obligatoria y sin pasarse de lo repartido a esa bodega
  assert.equal(msg({ dest_point_id: "sps" }), "Escribe la fecha estimada de llegada a sps.");
  assert.equal(msg({ dest_point_id: "sps", eta: "2026-12-20", qty: "250" }), "A sps solo le faltan 200 unidades de lo que Miranova le repartió.");
});

test("recepción en la bodega de Guatemala: conteo, cortesía, dañadas y foto", () => {
  const ctx = { dispatched_at: "2026-12-16", today: "2026-12-18" };
  const ok = cleanLabReception({ received: "480", damaged: "5", courtesy: "10", arrived_at: "2026-12-17", note: " Una caja abierta ", photos: 1 }, ctx);
  assert.deepEqual(ok, { ok: true, row: { received_at: "2026-12-17", received_qty: 480, damaged_qty: 5, courtesy_received: 10, received_note: "Una caja abierta" } });
  const msg = (over: Record<string, unknown>) => { const r = cleanLabReception({ received: "480", arrived_at: "2026-12-17", photos: 1, ...over } as never, ctx); return r.ok ? "ok" : r.msg; };
  assert.equal(msg({ received: "" }), "Escribe cuántas unidades llegaron (0 si no llegó ninguna).");
  assert.equal(msg({ received: "0" }), "ok");
  assert.equal(msg({ damaged: "500" }), "No pueden ser más dañadas que recibidas.");
  assert.equal(msg({ photos: 0 }), "Sube al menos una foto de lo que recibiste.");
  assert.equal(msg({ arrived_at: "2026-12-15" }), "La llegada no puede ser antes de la salida del laboratorio.");
  assert.equal(msg({ arrived_at: "2026-12-19" }), "La fecha de llegada no puede ser futura.");

  const view = { qty: 500, reception: hubReception({ received_at: "2026-12-17", received_qty: 480, damaged_qty: 5, courtesy_received: 10 }) };
  assert.equal(receptionText(view), "480 de 500 u. · faltan 20 · 5 dañadas · 10 de cortesía");
  assert.equal(receptionText({ qty: 500, reception: { arrived_at: "2026-12-17", received: 500, damaged: 0, courtesy: 0 } }), "500 de 500 u. · completo");
  assert.equal(receptionText({ qty: 500, reception: null }), "Sin recibir");
  assert.equal(hubReception({ received_at: null, received_qty: null, damaged_qty: 0, courtesy_received: 0 }), null);
  assert.deepEqual(boxLabels({ boxes: 3 }), [{ n: 1, of: 3 }, { n: 2, of: 3 }, { n: 3, of: 3 }]);
});
