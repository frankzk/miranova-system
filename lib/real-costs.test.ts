import assert from "node:assert/strict";
import { test } from "node:test";
import type { RCost, RImport, RItem } from "./import-reports.ts";
import type { ProfitProduct } from "./profit.ts";
import { comparable, differs, incompleteImports, pendingRealCosts, purchaseWrites, realCosts, transferWrites, type RealCostInput } from "./real-costs.ts";
import { cleanTransferCost, costUnits, transferCostSummary, type TransferCost, type TransferFull, type TransferItem } from "./transfers.ts";

const HN = "acc-hn";
const GT = "acc-gt";
const SV = "acc-sv";
const ACCOUNTS = [{ id: HN, country: "HN" }, { id: GT, country: "GT" }, { id: SV, country: "SV" }];
const RATES = { USD: 1, GTQ: 0.125, HNL: 0.04 };

const sheet = (p: Partial<ProfitProduct>): ProfitProduct => ({
  id: "f1", name: "Faja", cost_currency: "USD", fx_gtq_per_usd: 8, fx_hnl_per_usd: 25, unit_cost: 2, import_cost: 1, pickup_cost: null, notes: null,
  markets: [], links: [{ account_id: HN, product_key: "p1" }], ...p,
});
const imp = (p: Partial<RImport>): RImport => ({
  id: "i1", code: "IMP-2026-001", supplier_id: null, supplier: "Zoe", dest_country: "GT", status: "in_drop", ordered_at: "2026-10-01", created_at: "2026-10-01T00:00:00Z",
  eta: null, arrived_at: "2026-11-01", ...p,
});
const item = (p: Partial<RItem>): RItem => ({
  id: "it1", import_id: "i1", account_id: HN, product_external_id: "p1", name: "Faja", sku: null, qty: 100, unit_cost: 2, received_qty: null, damaged_qty: 0, ...p,
});
const tItem = (p: Partial<TransferItem>): TransferItem => ({
  id: "ti1", transfer_id: "t1", dest_id: "d1", kind: "import", name: "Faja", sku: null, account_id: HN, product_external_id: "p1", image_url: null, qty: 100,
  source: null, received_qty: null, damaged_qty: 0, received_note: null, position: 0, ...p,
});
const transfer = (p: Partial<TransferFull>): TransferFull => ({
  id: "t1", code: "TR-2026-001", origin_id: "o1", dest_country: "HN", carrier: null, reference: null, status: "arrived", shipped_at: "2026-11-10", eta: null, notes: null,
  created_by: null, created_at: "2026-11-09T00:00:00Z", updated_at: "2026-11-09T00:00:00Z", items: [tItem({})], arrivals: [], ...p,
});
const tCost = (p: Partial<TransferCost>): TransferCost => ({ id: "c1", transfer_id: "t1", label: "Flete", amount: 50, currency: "USD", created_at: "2026-11-10T00:00:00Z", ...p });
const input = (p: Partial<RealCostInput>): RealCostInput => ({
  products: [sheet({})], accounts: ACCOUNTS, imports: [], items: [], costs: [], transfers: [], transferCosts: [], rates: RATES, ...p,
});

test("costo del traslado: total en dólares, por unidad buena y lo que no se puede convertir", () => {
  const items = [tItem({ qty: 100, received_qty: 96, damaged_qty: 1 }), tItem({ id: "ti2", qty: 50 })];
  assert.equal(costUnits(items), 145); // 95 buenas de lo contado + 50 enviadas sin contar
  const s = transferCostSummary([tCost({ amount: 800, currency: "GTQ" }), tCost({ id: "c2", amount: 45 }), tCost({ id: "c3", amount: 9000, currency: "CRC" })], items, RATES);
  assert.equal(s.total_usd, 145);
  assert.equal(s.unconverted, 1);
  assert.equal(s.per_unit, 1);
  // sin costos, o con todos sin tipo de cambio, no hay costo por unidad
  assert.equal(transferCostSummary([], items, RATES).per_unit, null);
  assert.equal(transferCostSummary([tCost({ currency: "CRC" })], items, RATES).per_unit, null);
  assert.equal(transferCostSummary([tCost({})], [], RATES).per_unit, null);
});

test("línea de costo del traslado: valida nombre, monto y moneda", () => {
  assert.deepEqual(cleanTransferCost({ label: "  Flete   Raulito ", amount: "Q 1,200.50", currency: "GTQ" }), { ok: true, row: { label: "Flete Raulito", amount: 1200.5, currency: "GTQ" } });
  assert.equal(cleanTransferCost({ label: "", amount: "5" }).ok, false);
  assert.equal(cleanTransferCost({ label: "Flete", amount: "" }).ok, false);
  assert.equal(cleanTransferCost({ label: "Flete", amount: "0" }).ok, false);
  assert.equal(cleanTransferCost({ label: "Flete", amount: "abc" }).ok, false);
  assert.equal(cleanTransferCost({ label: "Flete", amount: "5", currency: "EUR" }).ok, false);
  const def = cleanTransferCost({ label: "Flete", amount: "5" });
  assert.equal(def.ok && def.row.currency, "USD");
});

test("diferencias que vale la pena revisar: más de 2 centavos y más del 2%", () => {
  assert.equal(differs(2.5, null), true);
  assert.equal(differs(2.01, 2), false);
  assert.equal(differs(2.03, 2), false); // 3 centavos pero solo 1.5%
  assert.equal(differs(2.05, 2), true);
  assert.equal(differs(0.11, 0.1), false); // 10% pero un centavo
  assert.equal(differs(0, 0), false);
});

test("la compra sale de la última importación que llegó, con flete e impuestos por unidad buena", () => {
  const costs: RCost[] = [
    { import_id: "i1", kind: "shipping", amount: 150, allocation: "units" },
    { import_id: "i1", kind: "import", amount: 40, allocation: "value" },
  ];
  const r = realCosts(input({
    imports: [imp({}), imp({ id: "i2", code: "IMP-2026-002", status: "transit", ordered_at: "2026-11-20", arrived_at: null }), imp({ id: "i0", code: "IMP-2025-009", arrived_at: "2026-08-01" }), imp({ id: "ix", code: "IMP-X", status: "cancelled", arrived_at: "2026-12-01" })],
    items: [
      item({ received_qty: 98, damaged_qty: 3 }), // 95 buenas
      item({ id: "it2", import_id: "i2", unit_cost: 9 }),
      item({ id: "it0", import_id: "i0", unit_cost: 1 }),
      item({ id: "itx", import_id: "ix", unit_cost: 99 }),
      item({ id: "other", product_external_id: "sin-ficha", unit_cost: 5 }),
    ],
    costs,
  }));
  assert.equal(r.length, 1);
  const p = r[0].purchase!;
  assert.equal(p.code, "IMP-2026-001"); // la que llegó más reciente, no la que va en camino ni la cancelada
  assert.equal(p.arrived, true);
  assert.equal(p.units, 95);
  // el flete se reparte por unidades entre las dos líneas (100 y 100): 75 a esta; los impuestos, por valor (200 de 700)
  assert.ok(Math.abs(p.unit_cost - 200 / 95) < 1e-9);
  assert.ok(Math.abs(p.import_cost! - (75 + (40 * 200) / 700) / 95) < 1e-9);
  assert.deepEqual(p.has, { shipping: true, import: true, other: false });
  assert.deepEqual([p.sheet_unit, p.sheet_import], [2, 1]);
  // en total, $3.02 real contra $3.00 de la ficha: coincide (menos de 2 centavos)
  assert.equal(p.differs, false);
  // con una ficha que dice otra cosa, sí hay que revisarla
  const off = realCosts(input({ products: [sheet({ unit_cost: 2.6, import_cost: 1 })], imports: [imp({})], items: [item({ received_qty: 98, damaged_qty: 3 })], costs }));
  assert.equal(off[0].purchase!.differs, true);
});

test("si ninguna llegó se usa la última pedida; sin flete ni impuestos cargados, la importación no se propone", () => {
  const r = realCosts(input({
    imports: [imp({ status: "transit", arrived_at: null, ordered_at: "2026-10-01" }), imp({ id: "i2", code: "IMP-2026-002", status: "paid", arrived_at: null, ordered_at: "2026-11-01" })],
    items: [item({ unit_cost: 2 }), item({ id: "it2", import_id: "i2", unit_cost: 0.5 })],
  }));
  const p = r[0].purchase!;
  assert.equal(p.code, "IMP-2026-002");
  assert.equal(p.arrived, false);
  assert.equal(p.import_cost, null);
  // la compra sola ($0.50) contra una ficha que lleva todo junto ($3) no es comparable: nada que revisar
  assert.equal(p.differs, false);
  assert.deepEqual(pendingRealCosts(r), []);
  assert.deepEqual(incompleteImports(r), [{ import_id: "i2", code: "IMP-2026-002" }]);
  assert.deepEqual(comparable(r), []);
});

test("con flete pero sin impuestos de importación, el costo sigue incompleto y no se propone", () => {
  const r = realCosts(input({
    products: [sheet({ unit_cost: 9, import_cost: null })],
    imports: [imp({})],
    items: [item({ unit_cost: 2 })],
    costs: [{ import_id: "i1", kind: "shipping", amount: 150, allocation: "units" }, { import_id: "i1", kind: "other", amount: 20, allocation: "units" }],
  }));
  const p = r[0].purchase!;
  assert.equal(p.import_cost, null);
  assert.deepEqual(p.has, { shipping: true, import: false, other: true });
  assert.equal(p.differs, false);
  assert.deepEqual(pendingRealCosts(r), []);
  assert.deepEqual(incompleteImports(r), [{ import_id: "i1", code: "IMP-2026-001" }]);
});

test("se prefiere la importación con sus impuestos cargados, y se compara el total con la ficha", () => {
  // la más reciente (i2) llegó pero solo tiene flete; la anterior (i1) tiene flete e impuestos: se usa i1
  const r = realCosts(input({
    products: [sheet({ unit_cost: 3.5, import_cost: null })], // la ficha lleva todo junto en el costo
    imports: [imp({}), imp({ id: "i2", code: "IMP-2026-002", arrived_at: "2026-11-20" })],
    items: [item({ unit_cost: 2 }), item({ id: "it2", import_id: "i2", unit_cost: 9 })],
    costs: [
      { import_id: "i1", kind: "shipping", amount: 100, allocation: "units" }, { import_id: "i1", kind: "import", amount: 50, allocation: "value" },
      { import_id: "i2", kind: "shipping", amount: 300, allocation: "units" },
    ],
  }));
  const p = r[0].purchase!;
  assert.equal(p.code, "IMP-2026-001");
  assert.deepEqual([p.unit_cost, p.import_cost], [2, 1.5]);
  // $2 + $1.50 = $3.50, lo mismo que la ficha aunque lo tenga todo en el costo: coincide
  assert.equal(p.differs, false);
  assert.deepEqual(incompleteImports(r), []);
  assert.equal(comparable(r).length, 1);
});

test("variantes del mismo producto en una importación: promedio por unidades", () => {
  const r = realCosts(input({
    products: [sheet({ links: [{ account_id: HN, product_key: "p1" }, { account_id: HN, product_key: "p1b" }] })],
    imports: [imp({})],
    items: [item({ qty: 100, unit_cost: 2 }), item({ id: "it2", product_external_id: "p1b", qty: 300, unit_cost: 4 })],
  }));
  assert.equal(r[0].purchase!.units, 400);
  assert.equal(r[0].purchase!.unit_cost, 3.5);
});

test("traslado: el último con costo hacia el país de cada cuenta de la ficha", () => {
  const p = sheet({
    cost_currency: "GTQ",
    links: [{ account_id: HN, product_key: "p1" }, { account_id: SV, product_key: "p9" }],
    markets: [{ account_id: HN, carrier: null, transfer_cost: 4, transfer_currency: null, price_community: null, price_users: null, qty_in: null }],
  });
  const r = realCosts(input({
    products: [p],
    transfers: [
      transfer({}), // HN, 10 nov, $50 / 100 u.
      transfer({ id: "t2", code: "TR-2026-002", shipped_at: "2026-11-20", items: [tItem({ id: "ti2", transfer_id: "t2", qty: 200 })] }), // HN, 20 nov
      transfer({ id: "t3", code: "TR-2026-003", shipped_at: "2026-11-25", items: [tItem({ id: "ti3", transfer_id: "t3" })] }), // sin costo: no cuenta
      transfer({ id: "t4", code: "TR-2026-004", dest_country: "SV", items: [tItem({ id: "ti4", transfer_id: "t4", account_id: SV, product_external_id: "p9", qty: 50 })] }),
      transfer({ id: "t5", code: "TR-2026-005", status: "cancelled", shipped_at: "2026-11-30", items: [tItem({ id: "ti5", transfer_id: "t5" })] }),
      transfer({ id: "t6", code: "TR-2026-006", dest_country: "CR", shipped_at: "2026-11-30", items: [tItem({ id: "ti6", transfer_id: "t6" })] }), // la ficha no está en Costa Rica
    ],
    transferCosts: [tCost({}), tCost({ id: "c2", transfer_id: "t2", amount: 800, currency: "GTQ" }), tCost({ id: "c4", transfer_id: "t4", amount: 30 }), tCost({ id: "c5", transfer_id: "t5", amount: 999 }), tCost({ id: "c6", transfer_id: "t6", amount: 10 })],
  }));
  assert.equal(r[0].purchase, null);
  const byAccount = Object.fromEntries(r[0].transfers.map((t) => [t.account_id, t]));
  assert.deepEqual(Object.keys(byAccount).sort(), [HN, SV]);
  assert.equal(byAccount[HN].code, "TR-2026-002");
  assert.equal(byAccount[HN].per_unit, 0.5); // Q800 = $100 entre 200 u.
  assert.equal(byAccount[HN].sheet, 0.5); // Q4 a 8 por dólar
  assert.equal(byAccount[HN].differs, false);
  assert.equal(byAccount[SV].per_unit, 0.6);
  assert.equal(byAccount[SV].sheet, null);
  assert.equal(byAccount[SV].differs, true);
  // por revisar: solo El Salvador
  const pending = pendingRealCosts(r);
  assert.deepEqual(pending[0].transfers.map((t) => t.account_id), [SV]);
});

test("una ficha sin importaciones ni traslados vinculados no aparece", () => {
  assert.deepEqual(realCosts(input({ imports: [imp({})], items: [item({ account_id: null, product_external_id: null })] })), []);
});

test("usar el costo de la importación: pasa la ficha a dólares sin mover los demás costos", () => {
  const p = sheet({
    cost_currency: "GTQ", unit_cost: 16, import_cost: 4, pickup_cost: 2, pickup_currency: null,
    markets: [
      { account_id: HN, carrier: null, transfer_cost: 4, transfer_currency: null, collection_cost: 1, collection_currency: null, price_community: 300, price_users: 320, qty_in: null },
      { account_id: SV, carrier: null, transfer_cost: null, price_community: 9, price_users: 10, qty_in: null },
    ],
  });
  const w = purchaseWrites(p, { unit_cost: 2.123456, import_cost: 0.98765 });
  assert.deepEqual(w.product, { cost_currency: "USD", unit_cost: 2.123, import_cost: 0.988, import_currency: "USD", pickup_currency: "GTQ" });
  // la cuenta con traslado y recolecta conserva sus quetzales; la que solo tiene precios no se toca
  assert.deepEqual(w.markets, [{ account_id: HN, transfer_currency: "GTQ", collection_currency: "GTQ" }]);
  // una ficha que ya estaba en dólares no necesita tocar sus cuentas
  assert.deepEqual(purchaseWrites(sheet({}), { unit_cost: 3, import_cost: 1 }).markets, []);
});

test("usar el costo del traslado: en dólares, y la recolecta conserva su moneda", () => {
  const p = sheet({
    cost_currency: "GTQ",
    markets: [{ account_id: HN, carrier: "raulito", transfer_cost: 4, transfer_currency: null, collection_cost: 1, collection_currency: null, price_community: null, price_users: null, qty_in: 10 }],
  });
  assert.deepEqual(transferWrites(p, HN, 0.456789), { account_id: HN, transfer_cost: 0.457, transfer_currency: "USD", collection_currency: "GTQ" });
  // una cuenta que la ficha todavía no tenía
  assert.deepEqual(transferWrites(p, SV, 0.6), { account_id: SV, transfer_cost: 0.6, transfer_currency: "USD" });
});
