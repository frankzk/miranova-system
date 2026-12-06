import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildStatement, cleanExpense, costCoverage, expenseInMonth, grossMargin, isActiveRecurring, matchesExpense, netMargin, recurringMonthly, statementMonths, toUsd,
  type Expense,
} from "./income-statement.ts";
import { emptyAcc, type Acc } from "./profit.ts";

const COUNTRIES = ["HN", "GT", "SV", "CR"];
const TODAY = "2026-12-06";
const RATES = { HNL: 0.04, GTQ: 0.13, USD: 1 };

const exp = (p: Partial<Expense>): Expense => ({
  id: "e", spent_on: "2026-11-10", category: "other", description: "Gasto", amount: 100, currency: "USD", country: null,
  recurring: false, ends_on: null, notes: null, created_at: "2026-11-10T10:00:00Z", updated_at: "2026-11-10T10:00:00Z", ...p,
});
const acc = (p: Partial<Acc>): Acc => ({ ...emptyAcc(), ...p });

test("gasto válido: limpia el texto, redondea el monto y deja el país general si no se elige", () => {
  const r = cleanExpense({ description: "  Sueldo   de Ana ", category: "payroll", amount: "L 12,500.555", currency: "HNL", spent_on: "2026-11-30", country: "hn", recurring: true }, COUNTRIES, TODAY);
  assert.deepEqual(r, {
    ok: true,
    row: { spent_on: "2026-11-30", category: "payroll", description: "Sueldo de Ana", amount: 12500.56, currency: "HNL", country: "HN", recurring: true, ends_on: null, notes: null },
  });
  const plain = cleanExpense({ description: "Canva", category: "software", amount: "15" }, COUNTRIES, TODAY);
  assert.ok(plain.ok);
  assert.deepEqual(plain.ok && [plain.row.spent_on, plain.row.currency, plain.row.country, plain.row.recurring], [TODAY, "USD", null, false]);
});

test("gasto: mensajes claros y la fecha final solo cuenta si se repite", () => {
  const base = { description: "Alquiler", category: "rent", amount: "500" };
  const msg = (patch: object) => {
    const r = cleanExpense({ ...base, ...patch }, COUNTRIES, TODAY);
    return r.ok ? null : r.msg;
  };
  assert.equal(msg({ description: " " }), "Escribe en qué se gastó.");
  assert.equal(msg({ category: "" }), "Elige la categoría del gasto.");
  assert.equal(msg({ amount: "" }), "Escribe el monto.");
  assert.equal(msg({ amount: "mucho" }), "El monto debe ser un número (por ejemplo 350.00).");
  assert.equal(msg({ amount: "0" }), "El monto debe ser mayor que cero.");
  assert.equal(msg({ currency: "EUR" }), "Elige una moneda válida.");
  assert.equal(msg({ spent_on: "2026-02-30" }), "La fecha no es válida.");
  assert.equal(msg({ spent_on: "2028-01-01" }), "La fecha está demasiado lejos: máximo un año adelante.");
  assert.equal(msg({ country: "MX" }), "País no válido: MX.");
  assert.equal(msg({ recurring: true, spent_on: "2026-11-01", ends_on: "2026-10-31" }), "No puede dejar de repetirse antes de empezar.");
  // sin repetirse, la fecha final se ignora
  const once = cleanExpense({ ...base, ends_on: "2027-01-31" }, COUNTRIES, TODAY);
  assert.equal(once.ok && once.row.ends_on, null);
  const rec = cleanExpense({ ...base, recurring: true, spent_on: "2026-11-01", ends_on: "2027-01-31" }, COUNTRIES, TODAY);
  assert.equal(rec.ok && rec.row.ends_on, "2027-01-31");
});

test("meses: del más viejo al más nuevo, y el mes en curso llega hasta hoy", () => {
  const m = statementMonths(TODAY, 3);
  assert.deepEqual(m.map((x) => [x.key, x.from, x.to, x.current]), [
    ["2026-10", "2026-10-01", "2026-10-31", false],
    ["2026-11", "2026-11-01", "2026-11-30", false],
    ["2026-12", "2026-12-01", "2026-12-06", true],
  ]);
  assert.equal(m[0].share, 1);
  assert.equal(m[2].share, 6 / 31);
  // enero: cruza el año
  assert.deepEqual(statementMonths("2027-01-15", 2).map((x) => x.key), ["2026-12", "2027-01"]);
});

test("un gasto de una vez cae en su mes; el que se repite, cada mes hasta que termina", () => {
  const [oct, nov, dec] = statementMonths(TODAY, 3);
  const once = exp({ spent_on: "2026-11-10", amount: 100 });
  assert.deepEqual([oct, nov, dec].map((m) => expenseInMonth(once, m)), [0, 100, 0]);
  // todavía no llega su día: no cuenta
  assert.equal(expenseInMonth(exp({ spent_on: "2026-12-20" }), dec), 0);
  assert.equal(expenseInMonth(exp({ spent_on: "2026-12-05" }), dec), 100);
  // se repite desde noviembre: completo en noviembre y en proporción en el mes en curso
  const rent = exp({ spent_on: "2026-11-15", amount: 310, recurring: true });
  assert.deepEqual([oct, nov, dec].map((m) => expenseInMonth(rent, m)), [0, 310, 60]);
  // terminó en octubre
  const ended = exp({ spent_on: "2026-08-01", amount: 50, recurring: true, ends_on: "2026-10-15" });
  assert.deepEqual([oct, nov, dec].map((m) => expenseInMonth(ended, m)), [50, 0, 0]);
  assert.equal(isActiveRecurring(rent, TODAY), true);
  assert.equal(isActiveRecurring(ended, TODAY), false);
  assert.equal(isActiveRecurring(once, TODAY), false);
  // empieza más adelante: todavía no está activo
  assert.equal(isActiveRecurring(exp({ spent_on: "2026-12-20", recurring: true }), TODAY), false);
});

test("a dólares con el tipo de cambio de la plataforma; sin tipo de cambio, no se inventa", () => {
  assert.equal(toUsd(250, "USD", {}), 250);
  assert.equal(toUsd(1000, "HNL", RATES), 40);
  assert.equal(toUsd(1000, "CRC", RATES), null);
  assert.equal(toUsd(1000, "GTQ", { GTQ: 0 }), null);
});

test("estado de resultados: utilidad bruta con el costo cargado y el estimado, menos los gastos", () => {
  const months = statementMonths(TODAY, 2);
  const daily = new Map<string, Acc>([
    // noviembre: todo con costo (costo = 50% de lo cobrado)
    ["2026-11-05", acc({ orders: 10, units: 12, revenue: 1000, fees: 100, covered_revenue: 1000, covered_fees: 100, cost: 500, profit: 400 })],
    // diciembre: 600 con costo (300) y 400 sin ficha → se estima al mismo 50%
    ["2026-12-02", acc({ orders: 8, units: 9, revenue: 1000, fees: 80, covered_revenue: 600, covered_fees: 50, cost: 300, profit: 250 })],
    // fuera del período: no cuenta
    ["2026-09-30", acc({ revenue: 9999, covered_revenue: 9999, cost: 1 })],
    // después de hoy (no debería existir): tampoco
    ["2026-12-20", acc({ revenue: 5000 })],
  ]);
  const expenses = [
    exp({ id: "a", category: "payroll", spent_on: "2026-11-01", amount: 5000, currency: "HNL", recurring: true }), // $200 al mes
    exp({ id: "b", category: "ads", spent_on: "2026-11-20", amount: 150 }),
    exp({ id: "c", category: "ads", spent_on: "2026-12-03", amount: 31, country: "HN" }),
    exp({ id: "d", category: "other", spent_on: "2026-11-02", amount: 9000, currency: "CRC" }), // sin tipo de cambio
  ];
  const s = buildStatement(daily, expenses, RATES, months);
  const [nov, dec] = s.months;
  assert.deepEqual([nov.revenue, nov.fees, nov.cost_known, nov.cost_estimated, nov.gross], [1000, 100, 500, 0, 400]);
  assert.deepEqual(nov.expenses, { payroll: 200, ads: 150 });
  assert.equal(nov.net, 50);
  assert.deepEqual([dec.cost_known, dec.cost_estimated, dec.gross], [300, 200, 420]);
  // el sueldo, en proporción a los 6 días de 31
  assert.ok(Math.abs(dec.expenses.payroll! - 200 * (6 / 31)) < 1e-9);
  assert.equal(dec.expenses.ads, 31);
  assert.ok(Math.abs(dec.net! - (420 - 31 - 200 * (6 / 31))) < 1e-9);
  assert.deepEqual(s.categories, ["payroll", "ads"]);
  assert.equal(s.unconverted, 1);
  assert.equal(s.total.revenue, 2000);
  assert.equal(s.total.gross, 820);
  assert.equal(costCoverage(dec), 0.6);
  assert.equal(grossMargin(nov), 0.4);
  assert.equal(netMargin(nov), 0.05);
});

test("un mes sin nada con costo usa la proporción del período; sin ninguna, no hay utilidad que mostrar", () => {
  const months = statementMonths(TODAY, 2);
  const daily = new Map<string, Acc>([
    ["2026-11-05", acc({ revenue: 1000, fees: 100, covered_revenue: 1000, cost: 400 })],
    ["2026-12-02", acc({ revenue: 500, fees: 50 })],
  ]);
  const s = buildStatement(daily, [], RATES, months);
  assert.equal(s.months[1].cost_estimated, 200);
  assert.equal(s.months[1].gross, 250);
  const none = buildStatement(new Map([["2026-12-02", acc({ revenue: 500, fees: 50 })]]), [exp({ spent_on: "2026-12-01", amount: 10 })], RATES, months);
  assert.equal(none.months[1].cost_estimated, null);
  assert.equal(none.months[1].gross, null);
  assert.equal(none.months[1].net, null);
  assert.equal(none.total.net, null);
  assert.equal(grossMargin(none.months[1]), null);
  // un mes sin ventas no tiene nada que estimar
  assert.equal(none.months[0].gross, 0);
  assert.equal(costCoverage(none.months[0]), null);
});

test("por país: solo sus gastos; los generales quedan fuera y se informan", () => {
  const months = statementMonths(TODAY, 1);
  const expenses = [
    exp({ id: "a", spent_on: "2026-12-01", amount: 100, country: "HN" }),
    exp({ id: "b", spent_on: "2026-12-02", amount: 40, country: "GT" }),
    exp({ id: "c", spent_on: "2026-12-03", amount: 300 }),
  ];
  const hn = buildStatement(new Map(), expenses, RATES, months, { country: "HN" });
  assert.equal(hn.total.expenses_total, 100);
  assert.equal(hn.general_excluded, 300);
  const all = buildStatement(new Map(), expenses, RATES, months);
  assert.equal(all.total.expenses_total, 440);
  assert.equal(all.general_excluded, 0);
});

test("gastos fijos al mes y búsqueda", () => {
  const list = [
    exp({ id: "a", spent_on: "2026-10-01", amount: 5000, currency: "HNL", recurring: true }),
    exp({ id: "b", spent_on: "2026-06-01", amount: 99, recurring: true, ends_on: "2026-09-30" }),
    exp({ id: "c", spent_on: "2026-11-01", amount: 30, recurring: true }),
    exp({ id: "d", spent_on: "2026-12-01", amount: 700 }),
  ];
  assert.equal(recurringMonthly(list, RATES, TODAY), 230);
  const e = exp({ description: "Meta Ads campaña Navidad", category: "ads", notes: "Factura 123" });
  assert.ok(matchesExpense(e, "navidad"));
  assert.ok(matchesExpense(e, "PUBLICIDAD"));
  assert.ok(matchesExpense(e, "factura"));
  assert.ok(matchesExpense(e, ""));
  assert.equal(matchesExpense(e, "alquiler"), false);
});
