import { test } from "node:test";
import assert from "node:assert/strict";
import { isWarehouse, warehouseLabel } from "./warehouses.ts";

const points = [
  { name: "Bodega Drop Guatemala", country: "GT", active: true, drop_warehouse: "boxful" },
  { name: "Altamira", country: "GT", active: true, drop_warehouse: null },
  { name: "Bodega de Alex", country: "SV", active: true, drop_warehouse: "vendor" },
  { name: "Bodega Drop El Salvador", country: "SV", active: true, drop_warehouse: "boxful" },
  { name: "Bodega vieja", country: "SV", active: false, drop_warehouse: "vendor" },
  { name: "Miranova · San Pedro Sula", country: "HN", active: true },
];

test("la bodega del país que despacha ese tipo de pedido", () => {
  assert.equal(warehouseLabel(points, "vendor", "SV"), "Bodega de Alex"); // la que ya no se usa no cuenta
  assert.equal(warehouseLabel(points, "boxful", "SV"), "Bodega Drop El Salvador");
  assert.equal(warehouseLabel(points, "boxful", "GT"), "Bodega Drop Guatemala");
});

test("sin bodega marcada en el país, el nombre genérico", () => {
  assert.equal(warehouseLabel(points, "boxful", "HN"), "Bodega Drop");
  assert.equal(warehouseLabel(points, "vendor", "GT"), "Bodega propia");
  assert.equal(warehouseLabel([], "vendor", "SV"), "Bodega propia");
});

test("todas las cuentas juntas: el nombre solo si hay una única bodega de ese tipo", () => {
  assert.equal(warehouseLabel(points, "vendor"), "Bodega de Alex");
  assert.equal(warehouseLabel(points, "boxful"), "Bodega Drop"); // Guatemala y El Salvador
});

test("pedidos sin el dato de Drop no tienen bodega", () => {
  assert.equal(warehouseLabel(points, null, "SV"), null);
  assert.equal(warehouseLabel(points, "otra", "SV"), null);
  assert.equal(isWarehouse("vendor"), true);
  assert.equal(isWarehouse("VENDOR_ADDRESS"), false);
});
