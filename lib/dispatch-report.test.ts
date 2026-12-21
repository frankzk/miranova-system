import assert from "node:assert/strict";
import { test } from "node:test";
import { bodegaName, buildDispatchReport, cutLabel, dispatchFileName, dispatchMessage, dispatchSheet, localDay, type DispatchOrder } from "./dispatch-report.ts";
import type { WarehousePoint } from "./warehouses.ts";

// mié 9 dic 2026, 8:05 a. m. en Centroamérica (UTC−6)
const NOW = Date.parse("2026-12-09T14:05:00Z");
const POINTS: WarehousePoint[] = [
  { name: "Bodega de Alex", country: "SV", active: true, drop_warehouse: "vendor" },
  { name: "Bodega Drop El Salvador", country: "SV", active: true, drop_warehouse: "boxful" },
  { name: "Bodega Drop Guatemala", country: "GT", active: true, drop_warehouse: "boxful" },
  { name: "Miranova · San Pedro Sula", country: "HN", active: true, drop_warehouse: null },
];
const order = (o: Partial<DispatchOrder>): DispatchOrder => ({
  external_id: "1796796702408", ordered_at: "2026-12-09T13:00:00Z", tracking_number: null, status_code: "registered",
  warehouse: "vendor", country: "SV", timezone: "America/El_Salvador", ...o,
});

test("nombre de la bodega", () => {
  assert.equal(bodegaName(POINTS, "vendor", "SV"), "Bodega de Alex");
  assert.equal(bodegaName(POINTS, "boxful", "GT"), "Bodega Drop Guatemala");
  // sin bodega marcada en ese país: el genérico con el país
  assert.equal(bodegaName(POINTS, "boxful", "HN"), "Bodega Drop Honduras");
  assert.equal(bodegaName(POINTS, "vendor", "HN"), "Bodega propia Honduras");
  // inactiva no cuenta
  assert.equal(bodegaName([{ ...POINTS[0], active: false }], "vendor", "SV"), "Bodega propia El Salvador");
  assert.equal(bodegaName(POINTS, null, "CR"), "Bodega sin identificar Costa Rica");
});

test("fecha y hora del corte", () => {
  // 1:30 a. m. UTC del 10 es todavía el 9 en El Salvador
  assert.equal(localDay("2026-12-10T01:30:00Z", "America/El_Salvador"), "2026-12-09");
  assert.equal(localDay(null, "America/El_Salvador"), null);
  assert.equal(cutLabel(NOW), "mié 9 dic, 8:05 a. m.");
  assert.equal(cutLabel(Date.parse("2026-12-09T20:00:00Z")), "mié 9 dic, 2:00 p. m.");
  assert.equal(cutLabel(Date.parse("2026-12-13T18:00:00Z")), "dom 13 dic, 12:00 p. m.");
});

test("un reporte por bodega, con las conocidas aunque no tengan órdenes", () => {
  const orders = [
    order({ external_id: "1796236644417", ordered_at: "2026-12-02T15:00:00Z", tracking_number: "BFT-99M6J9AI", status_code: "fulfilled" }),
    order({ external_id: "1796796702408", ordered_at: "2026-12-09T13:00:00Z" }),
    order({ external_id: "1796490823895", ordered_at: "2026-12-05T15:00:00Z", tracking_number: " FD47580409 ", status_code: "fulfilled" }),
    order({ external_id: "1795000000001", ordered_at: "2026-12-06T15:00:00Z", status_code: "registered" }),
    order({ external_id: "1797000000002", warehouse: "boxful", country: "HN", timezone: "America/Tegucigalpa", tracking_number: "FD1" }),
  ];
  const r = buildDispatchReport(orders, { countries: ["HN", "GT", "SV", "CR"], points: POINTS, now: NOW });
  assert.deepEqual(r.map((g) => [g.name, g.lines.length]), [
    ["Bodega de Alex", 4], ["Bodega Drop Costa Rica", 0], ["Bodega Drop El Salvador", 0], ["Bodega Drop Guatemala", 0], ["Bodega Drop Honduras", 1],
  ]);
  const alex = r[0];
  assert.equal(alex.key, "SV-vendor");
  // de la más nueva a la más vieja, guía sin espacios
  assert.deepEqual(alex.lines.map((l) => [l.orden, l.fecha, l.guia]), [
    ["1796796702408", "2026-12-09", null],
    ["1795000000001", "2026-12-06", null],
    ["1796490823895", "2026-12-05", "FD47580409"],
    ["1796236644417", "2026-12-02", "BFT-99M6J9AI"],
  ]);
  assert.equal(alex.without_guide, 2);
  // con retraso: sin despachar y más de 36 h (la del 6 de diciembre)
  assert.equal(alex.late, 1);
  assert.deepEqual(dispatchSheet(alex).rows[0], ["1796796702408", "2026-12-09", null]);
});

test("bodega que no está en la lista pero tiene órdenes", () => {
  const r = buildDispatchReport([order({ warehouse: null, country: "CR", timezone: "America/Costa_Rica" })], { countries: [], points: [], now: NOW });
  assert.deepEqual(r.map((g) => [g.key, g.name, g.lines.length]), [["CR-none", "Bodega sin identificar Costa Rica", 1]]);
});

test("mensaje para el grupo", () => {
  const lines = [
    { orden: "1796796702408", fecha: "2026-12-09", guia: null, late: false },
    { orden: "1796490823895", fecha: "2026-12-05", guia: "FD47580409", late: false },
  ];
  assert.equal(
    dispatchMessage("Bodega de Alex", lines, "mié 9 dic, 8:05 a. m."),
    "*Órdenes por despachar — Bodega de Alex*\nmié 9 dic, 8:05 a. m. · 2 órdenes (1 sin guía)\n\nOrden | Fecha | Guía\n" +
      "1796796702408 | 2026-12-09 | sin guía\n1796490823895 | 2026-12-05 | FD47580409",
  );
  assert.equal(
    dispatchMessage("Bodega Drop Costa Rica", [], "mié 9 dic, 8:05 a. m."),
    "*Órdenes por despachar — Bodega Drop Costa Rica*\nmié 9 dic, 8:05 a. m.\nNo hay órdenes por despachar.",
  );
  assert.match(dispatchMessage("X", [lines[1]], "c"), /c · 1 orden\n/);
});

test("nombre del archivo", () => {
  assert.equal(dispatchFileName("Bodega de Alex", NOW), "por-despachar-bodega-de-alex-2026-12-09-0805.xlsx");
  assert.equal(dispatchFileName("Boxful · Perú", NOW), "por-despachar-boxful-peru-2026-12-09-0805.xlsx");
});
