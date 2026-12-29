import assert from "node:assert/strict";
import { test } from "node:test";
import { dispatchEntries, dispatchPending } from "./envios.ts";
import type { PendingRow, TransferFull, TransferItem, TransferPoint } from "./transfers.ts";

const P = (code: string, country: string, extra: Partial<TransferPoint> = {}): TransferPoint => ({
  id: code, code, name: code, country, city: null, goods: "both", is_origin: false, is_destination: true, accounts: [], active: true, position: 0, ...extra,
});
const POINTS: TransferPoint[] = [
  P("boxful_gt", "GT", { is_origin: true, position: 10 }),
  P("altamira", "GT", { is_origin: true, goods: "maquila", position: 20 }),
  P("tgu", "HN", { position: 30 }),
  P("sps", "HN", { position: 40 }),
  P("alex_sv", "SV", { position: 50 }),
  P("boxful_sv", "SV", { goods: "import", position: 60 }),
];
const item = (over: Partial<TransferItem>): TransferItem => ({
  id: "i", transfer_id: "t", dest_id: "sps", kind: "import", name: "Producto", sku: null, account_id: null, product_external_id: null, image_url: null,
  qty: 10, source: null, received_qty: null, damaged_qty: 0, received_note: null, position: 0, ...over,
});
const transfer = (over: Partial<TransferFull>): TransferFull => ({
  id: "t", code: "TR-2026-001", origin_id: "boxful_gt", dest_country: "HN", carrier: null, reference: null, status: "transit", shipped_at: "2026-12-01",
  eta: "2026-12-05", notes: null, created_by: null, created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z", items: [], arrivals: [], ...over,
});

test("mis envíos: solo los que salen de mi bodega, sin cancelados, con su candado y sus llegadas", () => {
  const ts = [
    transfer({ id: "a", code: "TR-2026-010", status: "preparing", shipped_at: null, eta: null, created_at: "2026-12-17T00:00:00Z", items: [item({ id: "a1", qty: 120, dest_id: "sps" })] }),
    transfer({ id: "b", code: "TR-2026-011", status: "preparing", shipped_at: null, eta: null, created_at: "2026-12-18T00:00:00Z", items: [item({ id: "b1", qty: 50, dest_id: "tgu" })] }),
    transfer({ id: "c", code: "TR-2026-008", eta: "2026-12-10", shipped_at: "2026-12-06", items: [item({ id: "c1", qty: 300 }), item({ id: "c2", qty: 100, dest_id: "tgu", received_qty: 96, damaged_qty: 1 })],
      arrivals: [{ transfer_id: "c", dest_id: "tgu", arrived_at: "2026-12-09", note: null, received_by: null }] }),
    transfer({ id: "d", code: "TR-2026-005", status: "arrived", items: [item({ id: "d1", qty: 80, received_qty: 80 })], arrivals: [{ transfer_id: "d", dest_id: "sps", arrived_at: "2026-12-04", note: null, received_by: null }] }),
    transfer({ id: "e", code: "TR-2026-009", status: "cancelled" }),
    transfer({ id: "f", code: "TR-2026-012", origin_id: "altamira" }),
  ];
  const docs = new Map([["a", [{ id: "m", kind: "manifest" }, { id: "r", kind: "cost" }]]]);
  const costs = [{ transfer_id: "a", amount: 2600, document_id: "r" }, { transfer_id: "b", amount: 100, document_id: null }];
  const list = dispatchEntries(ts, POINTS, ["boxful_gt"], docs, costs, "2026-12-18");
  // preparando (el más nuevo arriba), en camino y llegados; ni el cancelado ni el de otra bodega
  assert.deepEqual(list.map((e) => [e.code, e.status]), [["TR-2026-011", "preparing"], ["TR-2026-010", "preparing"], ["TR-2026-008", "transit"], ["TR-2026-005", "arrived"]]);
  const a = list[1];
  assert.deepEqual(a.checks.map((c) => [c.id, c.ok]), [["items", true], ["manifest", true], ["cargo", false], ["cost", true], ["eta", false]]);
  // un costo sin comprobante no cumple el candado
  assert.equal(list[0].checks.find((c) => c.id === "cost")!.ok, false);
  const c = list[2];
  assert.equal(c.units, 400);
  assert.equal(c.late, 8);
  assert.deepEqual(c.dests, [
    { id: "tgu", name: "tgu", units: 100, lines: 1, arrival: { arrived_at: "2026-12-09", received: 96, damaged: 1, shortage: 4 } },
    { id: "sps", name: "sps", units: 300, lines: 1, arrival: null },
  ]);
  assert.deepEqual(dispatchEntries(ts, POINTS, [], docs, costs, "2026-12-18"), []);
});

test("por enviar de mi bodega: por país, sin el nombre de la tienda y con las bodegas a donde puede ir", () => {
  const row = (over: Partial<PendingRow>): PendingRow => ({
    source: "req:r1:cinturon:HN", kind: "import", product: "Cinturón", country: "HN", dest_id: null, allocated: 250, sent: 0, pending: 250, from: "Solicitud de ZONAHN",
    state: "Solicitado", date: "2026-12-01", ...over,
  });
  const pending = [
    row({}),
    row({ source: "req:r1:cinturon:SV", country: "SV", pending: 200 }),
    row({ source: "lab:l1:miranova_sv", kind: "maquila", product: "Crema", country: "SV", dest_id: "alex_sv", pending: 150, from: "Laboratorio Maya · para Miranova SV" }),
    // lo maquilado a Honduras sale de la bodega del laboratorio, no de Bodega Drop Guatemala
    row({ source: "lab:l1:miranova_hn", kind: "maquila", product: "Crema", country: "HN", dest_id: "sps", pending: 300, from: "Laboratorio Maya · para Miranova HN" }),
  ];
  const groups = dispatchPending(pending, POINTS, ["boxful_gt"]);
  assert.deepEqual(groups.map((g) => [g.origin_id, g.country, g.units, g.rows.map((r) => `${r.product}:${r.pending}:${r.from}`)]), [
    ["boxful_gt", "HN", 250, ["Cinturón:250:Solicitud"]],
    ["boxful_gt", "SV", 350, ["Cinturón:200:Solicitud", "Crema:150:Laboratorio Maya"]],
  ]);
  assert.deepEqual(groups[1].dests.map((d) => d.id), ["alex_sv", "boxful_sv"]);
  assert.equal(JSON.stringify(groups).includes("ZONAHN"), false);
  assert.deepEqual(dispatchPending(pending, POINTS, ["altamira"]).map((g) => [g.country, g.units]), [["HN", 300]]);
});

test("la cortesía va sumada a su producto, y lo que Miranova no ha decidido no se puede armar", () => {
  const row = (over: Partial<PendingRow>): PendingRow => ({
    source: "req:r1:hepatex:SV", kind: "maquila", product: "Hepatex", country: "SV", dest_id: null, allocated: 150, sent: 0, pending: 150, from: "Solicitud de ZONASV", state: "", date: "2026-12-01", from_hub: true, ...over,
  });
  const points = POINTS.map((p) => (p.id === "alex_sv" ? { ...p, drop_warehouse: "vendor" as const } : p));
  const [g] = dispatchPending([
    row({ source: "lab:o1:miranova_sv", pending: 20, courtesy: 20 }), row({ code: "OP-1", ready_on: "2026-12-20" }),
    row({ source: "req:r2:kora:SV", product: "Kora", from_hub: undefined, undecided: true, kind: "import", pending: 80 }),
  ], points, ["boxful_gt"]);
  assert.deepEqual(g.rows.map((r) => [r.product, r.pending, r.gifts, r.code, r.ready_on]), [["Hepatex", 170, ["lab:o1:miranova_sv"], "OP-1", "2026-12-20"]]);
  assert.deepEqual([g.units, g.waiting.map((w) => [w.product, w.reason])], [170, [["Kora", "Miranova todavía no define de dónde sale"]]]);
  // a el salvador, solo a la bodega de alex
  assert.deepEqual(g.dests.map((d) => d.id), ["alex_sv"]);
  assert.equal(JSON.stringify(g).includes("cortes"), false);
});
