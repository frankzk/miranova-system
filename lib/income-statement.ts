// Estado de resultados mensual: lo entregado − lo que cobra Drop − el costo de lo vendido = utilidad
// bruta; − los gastos del negocio = utilidad neta. Y el registro de esos gastos (sueldos, publicidad,
// bodega…). Sin base de datos ni Next: sirve en servidor, cliente y pruebas. Todo en dólares.

import { addDays, monthEnd, monthStart, parseMoney, sumDays, type Acc } from "./profit.ts";

// ─── Gastos ───

/** En el orden en que salen en el estado de resultados. Los ids se guardan en la base (expenses.category). */
export const EXPENSE_CATEGORIES = [
  { id: "payroll", label: "Sueldos y honorarios", hint: "Planilla, comisiones del equipo, personas por servicios" },
  { id: "ads", label: "Publicidad", hint: "Anuncios, creativos, influencers" },
  { id: "rent", label: "Bodega y alquiler", hint: "Alquiler, almacenaje, luz, internet" },
  { id: "logistics", label: "Transporte y mensajería", hint: "Envíos y fletes que no están en el costo de un producto" },
  { id: "software", label: "Software y suscripciones", hint: "Herramientas, plataformas, dominios" },
  { id: "services", label: "Contabilidad y servicios", hint: "Contador, abogado, registros sanitarios" },
  { id: "taxes", label: "Impuestos y trámites", hint: "Impuestos del negocio, permisos, patentes" },
  { id: "bank", label: "Comisiones bancarias", hint: "Transferencias, cambio de moneda, tarjetas" },
  { id: "other", label: "Otros", hint: "Lo que no entra en las demás" },
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number]["id"];
export const isExpenseCategory = (v: unknown): v is ExpenseCategory => EXPENSE_CATEGORIES.some((c) => c.id === v);
export const expenseCategory = (id: string) => EXPENSE_CATEGORIES.find((c) => c.id === id) ?? EXPENSE_CATEGORIES[EXPENSE_CATEGORIES.length - 1];

export const EXPENSE_CURRENCIES = [
  { id: "USD", label: "Dólares", symbol: "$" },
  { id: "HNL", label: "Lempiras", symbol: "L" },
  { id: "GTQ", label: "Quetzales", symbol: "Q" },
  { id: "CRC", label: "Colones", symbol: "₡" },
] as const;
export type ExpenseCurrency = (typeof EXPENSE_CURRENCIES)[number]["id"];
export const isExpenseCurrency = (v: unknown): v is ExpenseCurrency => EXPENSE_CURRENCIES.some((c) => c.id === v);
export const expenseSymbol = (c: string) => EXPENSE_CURRENCIES.find((x) => x.id === c)?.symbol ?? "$";

export type Expense = {
  id: string;
  /** Día del gasto (YYYY-MM-DD); si se repite, el mes desde el que cuenta. */
  spent_on: string;
  category: ExpenseCategory;
  description: string;
  /** En su moneda. */
  amount: number;
  currency: ExpenseCurrency;
  /** País al que corresponde (HN, GT…); null = general, de todo el negocio. */
  country: string | null;
  /** Se repite cada mes (un sueldo, un alquiler) hasta el mes de `ends_on` (null = sigue). */
  recurring: boolean;
  ends_on: string | null;
  notes: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
};

export type ExpenseFields = Pick<Expense, "spent_on" | "category" | "description" | "amount" | "currency" | "country" | "recurring" | "ends_on" | "notes">;
export type ExpenseInput = {
  description?: string; category?: string; amount?: string; currency?: string; spent_on?: string; country?: string;
  recurring?: boolean; ends_on?: string; notes?: string;
};

const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && addDays(s, 0) === s;
const MAX_AMOUNT = 10_000_000;

/**
 * Valida el formulario de un gasto. `countries`: los países donde se opera (vacío = general). La
 * fecha, si viene vacía, es `today`; se admite hasta un año adelante (un gasto ya comprometido), pero
 * solo cuenta en el estado de resultados cuando llega su día.
 */
export function cleanExpense(input: ExpenseInput, countries: readonly string[], today: string): { ok: true; row: ExpenseFields } | { ok: false; msg: string } {
  const fail = (msg: string) => ({ ok: false as const, msg });
  const description = (input.description ?? "").replace(/\s+/g, " ").trim();
  if (!description) return fail("Escribe en qué se gastó.");
  if (description.length > 160) return fail("La descripción es demasiado larga (máximo 160 caracteres).");
  if (!isExpenseCategory(input.category)) return fail("Elige la categoría del gasto.");
  const n = parseMoney(input.amount);
  if (n === null) return fail("Escribe el monto.");
  if (!Number.isFinite(n)) return fail("El monto debe ser un número (por ejemplo 350.00).");
  const amount = Math.round(n * 100) / 100;
  if (amount <= 0) return fail("El monto debe ser mayor que cero.");
  if (amount > MAX_AMOUNT) return fail("El monto es demasiado alto.");
  const currency = (input.currency ?? "").trim() || "USD";
  if (!isExpenseCurrency(currency)) return fail("Elige una moneda válida.");
  const spent_on = (input.spent_on ?? "").trim() || today;
  if (!isDay(spent_on) || spent_on < "2020-01-01") return fail("La fecha no es válida.");
  if (spent_on > addDays(today, 366)) return fail("La fecha está demasiado lejos: máximo un año adelante.");
  const countryIn = (input.country ?? "").trim().toUpperCase();
  if (countryIn && !countries.includes(countryIn)) return fail(`País no válido: ${countryIn}.`);
  const recurring = !!input.recurring;
  const endsIn = recurring ? (input.ends_on ?? "").trim() : "";
  if (endsIn && !isDay(endsIn)) return fail("La fecha hasta la que se repite no es válida.");
  if (endsIn && endsIn < spent_on) return fail("No puede dejar de repetirse antes de empezar.");
  const notes = (input.notes ?? "").trim();
  if (notes.length > 1000) return fail("Las notas son demasiado largas (máximo 1000 caracteres).");
  return {
    ok: true,
    row: { spent_on, category: input.category, description, amount, currency, country: countryIn || null, recurring, ends_on: endsIn || null, notes: notes || null },
  };
}

/** Dólares por unidad de cada moneda (USD = 1); null o ausente = no se conoce. */
export type CurrencyRates = Partial<Record<string, number | null>>;

/** Un monto en su moneda → dólares (null si no se conoce el tipo de cambio). */
export function toUsd(amount: number, currency: string, rates: CurrencyRates): number | null {
  if (currency === "USD") return amount;
  const r = rates[currency];
  return r && Number.isFinite(r) && r > 0 ? amount * r : null;
}

// ─── Meses ───

export type MonthSpan = {
  /** "2026-11" */
  key: string;
  from: string;
  /** Último día que cuenta: el fin del mes, u hoy si es el mes en curso. */
  to: string;
  current: boolean;
  /** Parte del mes ya transcurrida (1 = mes completo). */
  share: number;
};

/** Los últimos `n` meses hasta el de `today`, del más viejo al más nuevo. */
export function statementMonths(today: string, n: number): MonthSpan[] {
  const out: MonthSpan[] = [];
  for (let k = Math.max(1, n) - 1; k >= 0; k--) {
    const from = monthStart(today, k);
    const end = monthEnd(from);
    const current = k === 0;
    out.push({ key: from.slice(0, 7), from, to: current ? today : end, current, share: current ? Number(today.slice(8)) / Number(end.slice(8)) : 1 });
  }
  return out;
}

/**
 * Cuánto de un gasto cae en el mes (en su moneda). El de una vez, en el mes de su fecha (y no antes
 * de que llegue ese día). El que se repite, cada mes desde el de su fecha hasta el de `ends_on`; en
 * el mes en curso cuenta en proporción a los días transcurridos, para compararlo con lo entregado
 * hasta hoy.
 */
export function expenseInMonth(e: Pick<Expense, "spent_on" | "recurring" | "ends_on" | "amount">, m: MonthSpan): number {
  if (e.spent_on > m.to) return 0;
  const start = e.spent_on.slice(0, 7);
  if (!e.recurring) return start === m.key ? e.amount : 0;
  if (e.ends_on && m.key > e.ends_on.slice(0, 7)) return 0;
  return e.amount * m.share;
}

/** ¿Sigue repitiéndose en el mes de `today`? */
export const isActiveRecurring = (e: Pick<Expense, "spent_on" | "recurring" | "ends_on">, today: string) =>
  e.recurring && e.spent_on <= today && (!e.ends_on || e.ends_on.slice(0, 7) >= today.slice(0, 7));

// ─── Estado de resultados ───

export type StatementColumn = {
  orders: number;
  units: number;
  /** Lo cobrado por lo entregado. */
  revenue: number;
  /** Lo que descontó Drop (fulfillment y comisión). */
  fees: number;
  /** Parte de lo cobrado que tiene costo cargado en su ficha. */
  covered_revenue: number;
  /** Costo de lo vendido que tiene ficha. */
  cost_known: number;
  /** Costo estimado de lo vendido sin ficha (en la misma proporción); null si no hay con qué estimarlo. */
  cost_estimated: number | null;
  /** revenue − fees − costo (con el estimado); null si falta el estimado. */
  gross: number | null;
  expenses: Partial<Record<ExpenseCategory, number>>;
  expenses_total: number;
  net: number | null;
};
export type StatementMonth = MonthSpan & StatementColumn;

export type Statement = {
  months: StatementMonth[];
  total: StatementColumn;
  /** Categorías con algún gasto en el período, en su orden. */
  categories: ExpenseCategory[];
  /** Gastos que no se pudieron pasar a dólares (moneda sin tipo de cambio). */
  unconverted: number;
  /** Gastos generales (sin país) que quedaron fuera al ver un solo país, en dólares. */
  general_excluded: number;
};

const share = (part: number, whole: number) => (whole > 0 ? part / whole : null);
/** Parte de lo cobrado con costo real cargado (0 a 1); null sin ventas. */
export const costCoverage = (c: Pick<StatementColumn, "revenue" | "covered_revenue">) => share(c.covered_revenue, c.revenue);
export const grossMargin = (c: Pick<StatementColumn, "revenue" | "gross">) => (c.gross === null ? null : share(c.gross, c.revenue));
export const netMargin = (c: Pick<StatementColumn, "revenue" | "net">) => (c.net === null ? null : share(c.net, c.revenue));

/**
 * El estado de resultados de cada mes y el total. `daily`: los totales por día de Rentabilidad
 * (lib/profit.ts dailyTotals). Lo vendido sin ficha de costos se estima con la proporción de costo de
 * lo que sí tiene (la del mes; si el mes no tiene nada con costo, la del período). `country`: ver solo
 * los gastos de ese país (los generales quedan fuera y se informan aparte).
 */
export function buildStatement(
  daily: Map<string, Acc>, expenses: readonly Expense[], rates: CurrencyRates, months: readonly MonthSpan[], opts: { country?: string | null } = {},
): Statement {
  const accs = months.map((m) => sumDays(daily, m.from, m.to));
  const known = accs.reduce((t, a) => t + a.cost, 0);
  const covered = accs.reduce((t, a) => t + a.covered_revenue, 0);
  const windowRatio = share(known, covered);

  let unconverted = 0;
  let general_excluded = 0;
  const usable: { e: Expense; rate: number }[] = [];
  for (const e of expenses) {
    const one = toUsd(1, e.currency, rates);
    if (one === null) {
      if (months.some((m) => expenseInMonth(e, m) > 0)) unconverted++;
      continue;
    }
    if (opts.country && e.country !== opts.country) {
      if (!e.country) for (const m of months) general_excluded += expenseInMonth(e, m) * one;
      continue;
    }
    usable.push({ e, rate: one });
  }

  const out: StatementMonth[] = months.map((m, i) => {
    const a = accs[i];
    const uncovered = Math.max(0, a.revenue - a.covered_revenue);
    const ratio = share(a.cost, a.covered_revenue) ?? windowRatio;
    const cost_estimated = uncovered < 0.005 ? 0 : ratio === null ? null : uncovered * ratio;
    const gross = cost_estimated === null ? null : a.revenue - a.fees - a.cost - cost_estimated;
    const byCategory: Partial<Record<ExpenseCategory, number>> = {};
    let expenses_total = 0;
    for (const { e, rate } of usable) {
      const usd = expenseInMonth(e, m) * rate;
      if (usd <= 0) continue;
      byCategory[e.category] = (byCategory[e.category] ?? 0) + usd;
      expenses_total += usd;
    }
    return {
      ...m, orders: a.orders, units: a.units, revenue: a.revenue, fees: a.fees, covered_revenue: a.covered_revenue, cost_known: a.cost,
      cost_estimated, gross, expenses: byCategory, expenses_total, net: gross === null ? null : gross - expenses_total,
    };
  });

  const total: StatementColumn = {
    orders: 0, units: 0, revenue: 0, fees: 0, covered_revenue: 0, cost_known: 0, cost_estimated: 0, gross: 0, expenses: {}, expenses_total: 0, net: 0,
  };
  for (const m of out) {
    total.orders += m.orders;
    total.units += m.units;
    total.revenue += m.revenue;
    total.fees += m.fees;
    total.covered_revenue += m.covered_revenue;
    total.cost_known += m.cost_known;
    total.cost_estimated = total.cost_estimated === null || m.cost_estimated === null ? null : total.cost_estimated + m.cost_estimated;
    total.gross = total.gross === null || m.gross === null ? null : total.gross + m.gross;
    total.expenses_total += m.expenses_total;
    total.net = total.net === null || m.net === null ? null : total.net + m.net;
    for (const [c, v] of Object.entries(m.expenses) as [ExpenseCategory, number][]) total.expenses[c] = (total.expenses[c] ?? 0) + v;
  }
  return {
    months: out,
    total,
    categories: EXPENSE_CATEGORIES.map((c) => c.id).filter((c) => (total.expenses[c] ?? 0) > 0),
    unconverted,
    general_excluded,
  };
}

/** Lo que suman al mes los gastos que se repiten y siguen activos, en dólares (los sin tipo de cambio no cuentan). */
export function recurringMonthly(expenses: readonly Expense[], rates: CurrencyRates, today: string): number {
  let t = 0;
  for (const e of expenses) if (isActiveRecurring(e, today)) t += toUsd(e.amount, e.currency, rates) ?? 0;
  return t;
}

/** Búsqueda libre en la lista de gastos: descripción, categoría o notas, sin importar mayúsculas ni tildes. */
export function matchesExpense(e: Pick<Expense, "description" | "category" | "notes">, q: string | undefined): boolean {
  const norm = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
  const needle = norm(q ?? "");
  return !needle || [e.description, expenseCategory(e.category).label, e.notes].some((v) => v && norm(v).includes(needle));
}
