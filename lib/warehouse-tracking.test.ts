import assert from "node:assert/strict";
import { test } from "node:test";
import type { PendingReturn } from "./returns.ts";
import { countSteps, delaysByCarrier, pendingSteps, trackablePoints, trackingMessage, waitText, type TrackedOrder } from "./warehouse-tracking.ts";

const NOW = Date.parse("2026-12-23T02:07:00Z");
const ago = (hours: number) => new Date(NOW - hours * 3_600_000).toISOString();
const ev = (status: string, hours: number, label = "") => ({ status, label, occurredAt: ago(hours) });
const order = (o: Partial<TrackedOrder>): TrackedOrder => ({
  id: o.external_id ?? "x", external_id: "x", carrier: "Xpress", tracking_number: null, status_code: "registered", ordered_at: ago(10), timeline: null, ...o,
});
const ret = (external_id: string, hours: number, carrier: string | null = "Forza"): PendingReturn => ({
  id: external_id, account_id: "a", external_id, dropshipper: null, carrier, tracking_number: `G${external_id}`, tracking_url: null, warehouse: "vendor",
  ordered_at: ago(hours + 100), failed_at: ago(hours), items: [],
});

test("sin guía: atrasado a las 36 horas de creada la orden", () => {
  const rows = pendingSteps([order({ external_id: "a", ordered_at: ago(35) }), order({ external_id: "b", ordered_at: ago(36) })], [], NOW);
  assert.deepEqual(rows.map((r) => [r.order, r.step, r.hours, r.late]), [["b", "guide", 36, true], ["a", "guide", 35, false]]);
});

test("sin recolectar: cuenta desde la guía, no desde la orden", () => {
  const rows = pendingSteps([
    order({ external_id: "a", status_code: "fulfilled", tracking_number: " 555 ", ordered_at: ago(200), timeline: [ev("registered", 200), ev("fulfilled", 20)] }),
    order({ external_id: "b", status_code: "1", ordered_at: ago(60), timeline: [ev("fulfilled", 50), ev("1", 49)] }),
    // se volvió a generar la guía: cuenta la última
    order({ external_id: "c", status_code: "fulfilled", ordered_at: ago(300), timeline: [ev("fulfilled", 290), ev("fulfilled", 5)] }),
    // sin línea de tiempo: desde la orden
    order({ external_id: "d", status_code: "fulfilled", ordered_at: ago(70), timeline: null }),
  ], [], NOW);
  assert.deepEqual(rows.map((r) => [r.order, r.hours, r.late, r.last]), [
    ["d", 70, true, "Guía generada"], ["b", 50, true, "Registrado en courier"], ["a", 20, false, "Guía generada"], ["c", 5, false, "Guía generada"],
  ]);
  assert.equal(rows.find((r) => r.order === "a")!.guide, "555");
});

test("lo ya recolectado y los demás estados no salen", () => {
  const rows = pendingSteps([
    order({ external_id: "a", status_code: "1", timeline: [ev("fulfilled", 90), ev("2", 80), ev("1", 70)] }),
    order({ external_id: "b", status_code: "3" }), order({ external_id: "c", status_code: "pending_correction" }), order({ external_id: "d", status_code: null }),
    order({ external_id: "e", ordered_at: null }),
  ], [], NOW);
  assert.deepEqual(rows, []);
});

test("sin devolución: atrasada a los 15 días de No entregado", () => {
  const rows = pendingSteps([], [ret("a", 15 * 24 - 1), ret("b", 15 * 24), ret("c", 700)], NOW);
  assert.deepEqual(rows.map((r) => [r.order, r.late]), [["c", true], ["b", true], ["a", false]]);
});

test("orden por paso, conteos y paqueteras", () => {
  const rows = pendingSteps(
    [order({ external_id: "p", status_code: "fulfilled", timeline: [ev("fulfilled", 100)] }), order({ external_id: "g", ordered_at: ago(40) })],
    [ret("r1", 500), ret("r2", 20), ret("r3", 500, null)], NOW,
  );
  assert.deepEqual(rows.map((r) => r.order), ["g", "p", "r1", "r3", "r2"]);
  assert.deepEqual(countSteps(rows), { guide: { total: 1, late: 1 }, pickup: { total: 1, late: 1 }, return: { total: 3, late: 2 } });
  // la guía no depende de la paquetera
  assert.deepEqual(delaysByCarrier(rows), [
    { carrier: "Forza", pickup: 0, return: 1 }, { carrier: "Sin paquetera", pickup: 0, return: 1 }, { carrier: "Xpress", pickup: 1, return: 0 },
  ]);
});

test("aviso: solo lo atrasado, y todo al día", () => {
  const opts = { now: NOW, tz: "America/El_Salvador", url: "https://panel.example.com/pendientes" };
  const none = { total: 5, late: 0 };
  const m = trackingMessage("Bodega de Alex", { guide: { total: 114, late: 1 }, pickup: none, return: { total: 1628, late: 1345 } }, [
    { transfer_id: "1", code: "TR-1", units: 1, shipped_at: null, days: 3 }, { transfer_id: "2", code: "TR-2", units: 1, shipped_at: null, days: 2 },
  ], opts);
  assert.match(m, /^\*Pendientes — Bodega de Alex\*\nmar 22 dic, 8:07 p\. m\./);
  assert.match(m, /\*Sin guía:\* 1 pedido lleva más de 36 horas/);
  assert.match(m, /1,345 pedidos llevan más de 15 días/);
  assert.match(m, /TR-1 y TR-2\./);
  assert.doesNotMatch(m, /sin recolectar/);
  assert.match(m, /https:\/\/panel\.example\.com\/pendientes$/);
  assert.match(trackingMessage("X", { guide: none, pickup: none, return: none }, [], opts), /Todo al día/);
});

test("bodegas que se pueden seguir: la única propia de su país", () => {
  const p = (name: string, country: string, drop_warehouse: string | null, active = true) => ({ name, country, drop_warehouse, active });
  assert.deepEqual(trackablePoints([p("Alex", "SV", "vendor"), p("Drop", "SV", "boxful"), p("Vieja", "SV", "vendor", false), p("A", "GT", "vendor"), p("B", "GT", "vendor"), p("Lab", "HN", null)]).map((x) => x.name), ["Alex"]);
});

test("espera", () => assert.deepEqual([40, 48, 75].map(waitText), ["40 h", "2 días", "3 días"]));
