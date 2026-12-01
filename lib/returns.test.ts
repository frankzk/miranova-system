import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyReturns, countByState, DEFAULT_LIMIT_DAYS, LOSS_DAYS, returnExportRows, returnLimit, type PendingReturn, type ReturnTypical } from "./returns.ts";

const NOW = Date.parse("2026-12-01T18:00:00Z");
const ago = (days: number) => new Date(NOW - days * 86_400_000).toISOString();
const row = (n: number, days: number, extra: Partial<PendingReturn> = {}): PendingReturn => ({
  id: `o${n}`, account_id: "hn", external_id: `17900000${n}`, dropshipper: "Velora", carrier: "Forza", tracking_number: `FD${n}`, tracking_url: null,
  warehouse: "boxful", ordered_at: ago(days + 4), failed_at: ago(days), items: [{ name: "Cayenne", qty: 2 }, { name: "Regalo", qty: 1 }], ...extra,
});
const typical: ReturnTypical[] = [
  { account_id: "hn", warehouse: "boxful", n: 2100, p50: 0.9, p90: 5.1 }, // vuelve rápido: el mínimo es una semana
  { account_id: "sv", warehouse: "vendor", n: 173, p50: 10, p90: 20.6 },
  { account_id: "sv", warehouse: "boxful", n: 8, p50: 3, p90: 4 }, // muy pocas: no cuenta como historial
];

test("plazo normal: percentil 90 del historial, con mínimo de una semana", () => {
  assert.deepEqual(returnLimit(typical, "hn", "boxful"), { days: 7, from: "history", p50: 0.9 });
  assert.deepEqual(returnLimit(typical, "sv", "vendor"), { days: 21, from: "history", p50: 10 });
});

test("sin historial suficiente, el plazo por defecto", () => {
  assert.equal(returnLimit(typical, "sv", "boxful").from, "default");
  assert.equal(returnLimit(typical, "cr", null).days, DEFAULT_LIMIT_DAYS);
});

test("cada pendiente se mide contra el plazo de su cuenta y bodega", () => {
  const rows = classifyReturns({
    typical,
    rows: [row(1, 3), row(2, 8), row(3, LOSS_DAYS + 1), row(4, 8, { account_id: "sv", warehouse: "vendor" }), row(5, 22, { account_id: "sv", warehouse: "vendor" })],
  }, NOW);
  const state = Object.fromEntries(rows.map((r) => [r.id, r.state]));
  assert.deepEqual(state, { o1: "on_time", o2: "late", o3: "loss", o4: "on_time", o5: "late" });
  assert.deepEqual(rows.map((r) => r.id), ["o3", "o5", "o2", "o4", "o1"]); // las más antiguas primero
  assert.equal(rows[0].units, 3);
  assert.deepEqual(countByState(rows), { on_time: 2, late: 2, loss: 1 });
});

test("el Excel del reclamo va por guía y sin datos del cliente", () => {
  const rows = classifyReturns({ typical, rows: [row(2, 8, { tracking_url: "https://t/FD2" })] }, NOW);
  const { columns, rows: out } = returnExportRows(rows, { account: () => ({ name: "Drop Honduras", timezone: "America/Tegucigalpa" }), bodega: () => "Boxful" });
  const col = (h: string) => out[0][columns.findIndex((c) => c.header === h)];
  assert.equal(out[0].length, columns.length);
  assert.deepEqual([col("Cuenta"), col("Bodega"), col("Guía"), col("Días sin volver"), col("Plazo normal (días)"), col("Estado"), col("Unidades")], ["Drop Honduras", "Boxful", "FD2", 8, 7, "Atrasadas", 3]);
  assert.equal(col("Productos"), "2 × Cayenne · 1 × Regalo");
  assert.equal(col("No entregado"), "2026-11-23 12:00");
  assert.equal(columns.some((c) => /cliente|tel|direcci/i.test(c.header)), false);
});
