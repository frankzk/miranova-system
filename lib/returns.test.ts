import { test } from "node:test";
import assert from "node:assert/strict";
import { carrierNote, classifyReturns, countByState, DEFAULT_LIMIT_DAYS, LOSS_DAYS, returnExportRows, returnLimit, type PendingReturn, type ReturnTrack, type ReturnTypical } from "./returns.ts";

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
  assert.deepEqual(countByState(rows), { on_time: 2, late: 2, loss: 1, unregistered: 0 });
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

const track = (extra: Partial<ReturnTrack>): ReturnTrack => ({
  status: "IN_WAREHOUSE", status_at: ago(1), return_requested_at: null, returned_at: null, return_place: null, checked_at: ago(0), ...extra,
});
const alex = (n: number, days: number, t: ReturnTrack | null) => row(n, days, { account_id: "sv", warehouse: "vendor", carrier: "Xpress", track: t });

test("Xpress ya la devolvió: falta registrarla en Drop, por vieja que sea", () => {
  const back = track({ status: "RETURNED", return_requested_at: ago(60), returned_at: ago(50), return_place: "Santa Tecla" });
  const [r] = classifyReturns({ typical, rows: [alex(1, 60, back)] }, NOW);
  assert.equal(r.state, "unregistered");
  assert.deepEqual(carrierNote(r), { text: "Xpress la devolvió en Santa Tecla", at: ago(50) });
});

test("devuelta sin constancia del regreso (marcas viejas de Xpress): se sigue reclamando", () => {
  const [r] = classifyReturns({ typical, rows: [alex(1, 40, track({ status: "RETURNED", returned_at: ago(41) }))] }, NOW);
  assert.equal(r.state, "late");
  assert.match(carrierNote(r)!.text, /sin constancia/);
});

test("de regreso: el plazo es el de Xpress desde que salió de vuelta", () => {
  const coming = (n: number, days: number, since: number) => alex(n, days, track({ status: "RETURN_REQUESTED", return_requested_at: ago(since) }));
  const rows = classifyReturns({ typical, rows: [coming(1, 12, 12), coming(2, 30, 5), coming(3, 50, 48), coming(4, 50, 3)] }, NOW);
  assert.deepEqual(Object.fromEntries(rows.map((r) => [r.id, r.state])), { o1: "late", o2: "on_time", o3: "loss", o4: "on_time" });
  assert.ok(rows.every((r) => r.limit === 11 && r.limit_from === "carrier"));
});

test("sin rastreo útil manda el plazo de la bodega", () => {
  const rows = classifyReturns({ typical, rows: [alex(1, 22, null), alex(2, 20, track({})), alex(3, 22, track({ status: null, status_at: null }))] }, NOW);
  assert.deepEqual(Object.fromEntries(rows.map((r) => [r.id, r.state])), { o1: "late", o2: "on_time", o3: "late" });
  assert.equal(carrierNote(rows.find((r) => r.id === "o1")!)!.text, "Rastreo de Xpress sin revisar");
  assert.equal(carrierNote(rows.find((r) => r.id === "o2")!)!.text, "Xpress: en su bodega");
  assert.equal(carrierNote(row(5, 3)), null); // Forza no informa la devolución
  assert.equal(carrierNote(row(6, 3, { carrier: "c807 Xpress" })), null);
});
