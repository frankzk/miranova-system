import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildCashFlow, cashOutlook, cashPosition, deliveryRate, expensePayDays, importsDue, labShare, type CashInput, type DropOpen,
} from "./cash-flow.ts";
import type { Expense } from "./income-statement.ts";

const TODAY = "2026-12-06";
const HN = "hn";
const SV = "sv";
const CR = "cr";
const ACCOUNTS = [{ id: HN, name: "Drop Honduras", usd_rate: 0.04 }, { id: SV, name: "Drop El Salvador", usd_rate: 1 }, { id: CR, name: "Drop Costa Rica", usd_rate: null }];
const RATES = { USD: 1, HNL: 0.04, GTQ: 0.13 };

const exp = (p: Partial<Expense>): Expense => ({
  id: "e", spent_on: "2026-11-10", category: "other", description: "Gasto", amount: 100, currency: "USD", country: null,
  recurring: false, ends_on: null, notes: null, created_at: "2026-11-10T10:00:00Z", updated_at: "2026-11-10T10:00:00Z", ...p,
});
const input = (p: Partial<CashInput>): CashInput => ({ accounts: ACCOUNTS, paid: [], imports: [], customs: [], transfers: [], labs: [], expenses: [], rates: RATES, ...p });
const open = (p: Partial<DropOpen>): DropOpen => ({ a: HN, unpaid: 0, unpaid_n: 0, flight: 0, flight_n: 0, stale: 0, stale_n: 0, delivered: 0, failed: 0, ...p });
const close = (a: number | null | undefined, b: number) => assert.ok(a !== null && a !== undefined && Math.abs(a - b) < 1e-6, `${a} ≈ ${b}`);

test("días de pago de un gasto: el de una vez en su fecha; el fijo, cada mes el mismo día", () => {
  assert.deepEqual(expensePayDays(exp({ spent_on: "2026-11-10" }), "2026-10-01", "2026-12-06"), ["2026-11-10"]);
  assert.deepEqual(expensePayDays(exp({ spent_on: "2026-12-20" }), "2026-10-01", "2026-12-06"), []);
  // fijo desde el 31 de agosto: el último día de los meses más cortos; diciembre todavía no llega
  assert.deepEqual(expensePayDays(exp({ spent_on: "2026-08-31", recurring: true }), "2026-09-01", "2026-12-06"), ["2026-09-30", "2026-10-31", "2026-11-30"]);
  // el día 5 de diciembre ya pasó; hasta octubre
  assert.deepEqual(expensePayDays(exp({ spent_on: "2026-09-05", recurring: true }), "2026-09-01", "2026-12-06"), ["2026-09-05", "2026-10-05", "2026-11-05", "2026-12-05"]);
  assert.deepEqual(expensePayDays(exp({ spent_on: "2026-09-05", recurring: true, ends_on: "2026-10-20" }), "2026-09-01", "2026-12-06"), ["2026-09-05", "2026-10-05"]);
  // empieza antes de la ventana: solo los de la ventana; cruza el año
  assert.deepEqual(expensePayDays(exp({ spent_on: "2026-01-15", recurring: true }), "2026-12-07", "2027-01-05"), ["2026-12-15"]);
  assert.deepEqual(expensePayDays(exp({ spent_on: "2026-01-03", recurring: true }), "2026-12-07", "2027-01-05"), ["2027-01-03"]);
});

test("mes a mes: entra lo que pagó Drop y sale lo pagado, con el neto y el acumulado", () => {
  const f = buildCashFlow(input({
    paid: [
      { d: "2026-10-03", a: HN, n: 10, v: 25000 }, // $1,000
      { d: "2026-11-15", a: HN, n: 5, v: 12500 }, // $500
      { d: "2026-11-16", a: SV, n: 8, v: 300 },
      { d: "2026-12-02", a: SV, n: 2, v: 80 },
      { d: "2026-12-03", a: CR, n: 4, v: 9000 }, // sin tipo de cambio
      { d: "2026-09-30", a: HN, n: 1, v: 99999 }, // antes de la tabla
    ],
    imports: [{ day: "2026-10-12", usd: 700, ref: "IMP-1" }, { day: "2026-11-02", usd: 900, ref: "IMP-2" }, { day: "2026-08-01", usd: 50, ref: "IMP-0" }],
    customs: [{ day: "2026-11-20", usd: 120, ref: "IMP-2" }],
    transfers: [{ day: "2026-12-04", usd: 30, ref: "TR-1" }],
    expenses: [
      exp({ id: "a", category: "payroll", spent_on: "2026-10-30", amount: 5000, currency: "HNL", recurring: true }), // $200 el 30 de cada mes
      exp({ id: "b", category: "ads", spent_on: "2026-12-01", amount: 45 }),
      exp({ id: "c", category: "ads", spent_on: "2026-12-01", amount: 9000, currency: "CRC" }), // sin tipo de cambio
    ],
  }), TODAY, 3);
  const [oct, nov, dec] = f.months;
  assert.deepEqual([oct.key, nov.key, dec.key], ["2026-10", "2026-11", "2026-12"]);
  close(oct.in_total, 1000);
  close(oct.out.imports, 700);
  close(oct.expenses.payroll, 200);
  close(oct.net, 100);
  close(nov.in_total, 800);
  close(nov.in_by[SV], 300);
  close(nov.out_total, 900 + 120 + 200);
  close(nov.net, -420);
  close(nov.running, -320);
  // diciembre al día 6: el sueldo del 30 todavía no se paga
  close(dec.in_total, 80);
  assert.equal(dec.expenses.payroll, undefined);
  close(dec.out_total, 30 + 45);
  close(dec.running, -320 + 5);
  close(f.total.net, -315);
  assert.equal(f.total.orders, 25);
  assert.deepEqual(f.accounts.map((a) => a.id), [HN, SV]);
  assert.deepEqual(f.categories, ["payroll", "ads"]);
  assert.deepEqual(f.outs, ["imports", "customs", "transfers"]);
  assert.equal(f.unconverted, 2); // el cobro de Costa Rica y el gasto en colones
  assert.deepEqual(f.first, { imports: "2026-08-01", customs: "2026-11-20", transfers: "2026-12-04", expenses: "2026-10-30" });
});

test("dónde está el dinero: billeteras, retiros en camino y lo entregado sin pagar", () => {
  const p = cashPosition(
    ACCOUNTS,
    [{ account_id: HN, usd: 956, at: "2026-12-06T10:00:00Z" }, { account_id: SV, usd: 7042, at: null }],
    [{ account_id: SV, usd: 500 }, { account_id: SV, usd: 250 }, { account_id: null, usd: 99 }],
    [open({ unpaid: 10000 }), open({ a: SV, unpaid: 1199 }), open({ a: CR, unpaid: 5000 })],
  );
  assert.deepEqual(p.rows.map((r) => [r.account_id, r.wallet, r.withdrawing, r.receivable]), [[HN, 956, 0, 400], [SV, 7042, 750, 1199]]);
  close(p.total, 956 + 7042 + 750 + 400 + 1199);
});

test("lo que viene: por cobrar, en camino por la tasa de entrega, importaciones por pagar y gastos", () => {
  assert.equal(deliveryRate({ delivered: 8, failed: 2 }), null); // muy pocos pedidos
  assert.equal(deliveryRate({ delivered: 69, failed: 31 }), 0.69);
  const o = cashOutlook(
    ACCOUNTS,
    [
      open({ unpaid: 10000, flight: 250000, stale: 200000, stale_n: 300, delivered: 69, failed: 31 }), // $400 + $10,000 × 69%
      open({ a: SV, unpaid: 1000, flight: 2000, delivered: 5, failed: 5 }), // sin tasa confiable: la mitad
    ],
    importsDue([
      { import_id: "i1", code: "IMP-1", status: "transit", total: 3000, paid: 1000 },
      { import_id: "i2", code: "IMP-2", status: "quote", total: 2000, paid: 0 }, // cotización: no es compromiso
      { import_id: "i3", code: "IMP-3", status: "in_drop", total: 2000, paid: 2100 }, // pagó de más: nada
      { import_id: "i4", code: "IMP-4", status: "ready", total: 2008, paid: 0 },
    ]),
    [
      exp({ id: "a", spent_on: "2026-10-30", amount: 5000, currency: "HNL", recurring: true, description: "Sueldo" }),
      exp({ id: "b", spent_on: "2026-12-20", amount: 300, description: "Campaña" }),
      exp({ id: "c", spent_on: "2027-02-01", amount: 999 }), // fuera de los 30 días
    ],
    RATES, TODAY,
  );
  assert.deepEqual([o.from, o.to], ["2026-12-07", "2027-01-05"]);
  close(o.ins[0].expected_flight, 6900);
  close(o.ins[1].expected_flight, 1000);
  close(o.in_total, 400 + 6900 + 1000 + 1000);
  close(o.stale, 8000);
  assert.deepEqual(o.imports.map((i) => [i.code, i.due]), [["IMP-1", 2000], ["IMP-4", 2008]].sort((a, b) => (b[1] as number) - (a[1] as number)));
  close(o.imports_total, 4008);
  assert.deepEqual(o.expenses.map((e) => [e.day, e.description, e.usd]), [["2026-12-20", "Campaña", 300], ["2026-12-30", "Sueldo", 200]]);
  close(o.net, 9300 - 4008 - 500);
});

test("compras a laboratorios: solo la parte de Miranova", () => {
  assert.equal(labShare({}), 1);
  assert.equal(labShare({ miranova_hn: 300, mireva_hn: 100 }), 0.75);
  assert.equal(labShare({ mireva_cr: 50 }), 0);
});
