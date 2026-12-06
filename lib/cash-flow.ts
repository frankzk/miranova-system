// Flujo de caja de Miranova (sin Mireva): el dinero que de verdad entró y salió cada mes, dónde está
// hoy y lo que viene en los próximos 30 días. Distinto del estado de resultados: aquí una importación
// cuenta cuando se paga, no cuando se vende lo importado. Sin base de datos ni Next. Todo en dólares.

import { expenseCategory, statementMonths, type Expense, type ExpenseCategory, type MonthSpan } from "./income-statement.ts";
import { toUsd, type CurrencyRates } from "./money.ts";
import { addDays, monthEnd } from "./profit.ts";

// ─── Entradas: lo que paga Drop ───

/** Lo que Drop pagó un día en una cuenta (en la moneda de la cuenta). */
export type DropPaid = { d: string; a: string; n: number; v: number };

/** Lo que todavía no se cobra en una cuenta (en su moneda), para lo que viene. */
export type DropOpen = {
  a: string;
  /** Entregado y todavía sin pagar. */
  unpaid: number;
  unpaid_n: number;
  /** Por despachar, en ruta o con novedad, de pedidos de los últimos 30 días. */
  flight: number;
  flight_n: number;
  /** Lo mismo, pero de pedidos de hace más de 30 días: probablemente detenido. */
  stale: number;
  stale_n: number;
  /** Entregados y no entregados de pedidos de hace 7 a 60 días (para la tasa de entrega). */
  delivered: number;
  failed: number;
};

export type CashAccount = { id: string; name: string; usd_rate: number | null };

// ─── Salidas ───

/** Un pago con su día (YYYY-MM-DD) y su monto en dólares. */
export type CashPayment = { day: string; usd: number; ref: string };

export type CashOutKind = "imports" | "customs" | "transfers" | "labs";
export const CASH_OUT = [
  { id: "imports", label: "Pagos de importaciones", hint: "Producto y flete pagados al proveedor o a la agencia" },
  { id: "customs", label: "Impuestos y aduana", hint: "Los comprobantes de aduana con su monto" },
  { id: "transfers", label: "Traslados", hint: "Lo que costó llevar la mercadería a cada país" },
  { id: "labs", label: "Compras a laboratorios", hint: "Lo solicitado a laboratorios, el día en que se pidió" },
] as const satisfies readonly { id: CashOutKind; label: string; hint: string }[];

export type CashInput = {
  accounts: readonly CashAccount[];
  paid: readonly DropPaid[];
  imports: readonly CashPayment[];
  customs: readonly CashPayment[];
  transfers: readonly CashPayment[];
  labs: readonly CashPayment[];
  expenses: readonly Expense[];
  rates: CurrencyRates;
};

const DAYS_IN = (ym: string) => Number(monthEnd(`${ym}-01`).slice(8));

/**
 * Los días en que se paga un gasto entre `from` y `to`: el de una vez, en su fecha; el que se repite,
 * cada mes el mismo día que el primero (el último del mes si ese mes es más corto), desde su fecha
 * hasta el mes de `ends_on`.
 */
export function expensePayDays(e: Pick<Expense, "spent_on" | "recurring" | "ends_on">, from: string, to: string): string[] {
  if (!e.recurring) return e.spent_on >= from && e.spent_on <= to ? [e.spent_on] : [];
  const out: string[] = [];
  const day = Number(e.spent_on.slice(8));
  const last = e.ends_on ? e.ends_on.slice(0, 7) : to.slice(0, 7);
  for (let ym = (e.spent_on > from ? e.spent_on : from).slice(0, 7); ym <= last && ym <= to.slice(0, 7); ym = addDays(`${ym}-01`, 32).slice(0, 7)) {
    const d = `${ym}-${String(Math.min(day, DAYS_IN(ym))).padStart(2, "0")}`;
    if (d >= e.spent_on && d >= from && d <= to) out.push(d);
  }
  return out;
}

// ─── Mes a mes ───

export type CashColumn = {
  /** Cobrado de Drop por cuenta y en total. */
  in_by: Record<string, number>;
  in_total: number;
  /** Pedidos que pagó Drop. */
  orders: number;
  out: Record<CashOutKind, number>;
  expenses: Partial<Record<ExpenseCategory, number>>;
  expenses_total: number;
  out_total: number;
  net: number;
};
export type CashMonth = MonthSpan & CashColumn & {
  /** Neto acumulado desde el primer mes de la tabla. */
  running: number;
};

export type CashFlow = {
  months: CashMonth[];
  total: CashColumn;
  /** Cuentas con alguna entrada, en el orden de `accounts`. */
  accounts: CashAccount[];
  categories: ExpenseCategory[];
  /** Salidas que se usan (con algún monto en el período), en su orden. */
  outs: CashOutKind[];
  /** Montos que no se pudieron pasar a dólares (moneda sin tipo de cambio). */
  unconverted: number;
  /** Primer día con datos de cada salida (para avisar de los meses sin registros). */
  first: Partial<Record<CashOutKind | "expenses", string>>;
};

const emptyColumn = (): CashColumn => ({
  in_by: {}, in_total: 0, orders: 0, out: { imports: 0, customs: 0, transfers: 0, labs: 0 }, expenses: {}, expenses_total: 0, out_total: 0, net: 0,
});

/** El flujo de caja de los últimos `n` meses hasta `today` (el en curso, hasta hoy). */
export function buildCashFlow(input: CashInput, today: string, n = 6): CashFlow {
  const months = statementMonths(today, n);
  const from = months[0].from;
  const rate = new Map(input.accounts.map((a) => [a.id, a.usd_rate]));
  const cols = months.map(() => emptyColumn());
  const idx = (day: string) => months.findIndex((m) => day >= m.from && day <= m.to);
  let unconverted = 0;

  for (const p of input.paid) {
    const i = idx(p.d);
    if (i < 0) continue;
    const r = rate.get(p.a) ?? null;
    if (!r) {
      unconverted++;
      continue;
    }
    const usd = p.v * r;
    cols[i].in_by[p.a] = (cols[i].in_by[p.a] ?? 0) + usd;
    cols[i].in_total += usd;
    cols[i].orders += p.n;
  }
  const first: CashFlow["first"] = {};
  const outs: [CashOutKind, readonly CashPayment[]][] = [["imports", input.imports], ["customs", input.customs], ["transfers", input.transfers], ["labs", input.labs]];
  for (const [kind, list] of outs) {
    for (const p of list) {
      if (!first[kind] || p.day < first[kind]!) first[kind] = p.day;
      const i = idx(p.day);
      if (i >= 0) cols[i].out[kind] += p.usd;
    }
  }
  for (const e of input.expenses) {
    if (!first.expenses || e.spent_on < first.expenses) first.expenses = e.spent_on;
    const one = toUsd(1, e.currency, input.rates);
    const days = expensePayDays(e, from, today);
    if (one === null) {
      if (days.length) unconverted++;
      continue;
    }
    for (const d of days) {
      const i = idx(d);
      if (i < 0) continue;
      cols[i].expenses[e.category] = (cols[i].expenses[e.category] ?? 0) + e.amount * one;
      cols[i].expenses_total += e.amount * one;
    }
  }

  let running = 0;
  const out: CashMonth[] = months.map((m, i) => {
    const c = cols[i];
    c.out_total = c.out.imports + c.out.customs + c.out.transfers + c.out.labs + c.expenses_total;
    c.net = c.in_total - c.out_total;
    running += c.net;
    return { ...m, ...c, running };
  });

  const total = emptyColumn();
  for (const m of out) {
    for (const [a, v] of Object.entries(m.in_by)) total.in_by[a] = (total.in_by[a] ?? 0) + v;
    total.in_total += m.in_total;
    total.orders += m.orders;
    for (const k of Object.keys(total.out) as CashOutKind[]) total.out[k] += m.out[k];
    for (const [k, v] of Object.entries(m.expenses) as [ExpenseCategory, number][]) total.expenses[k] = (total.expenses[k] ?? 0) + v;
    total.expenses_total += m.expenses_total;
    total.out_total += m.out_total;
    total.net += m.net;
  }
  return {
    months: out,
    total,
    accounts: input.accounts.filter((a) => (total.in_by[a.id] ?? 0) > 0),
    categories: (Object.keys(total.expenses) as ExpenseCategory[])
      .filter((c) => (total.expenses[c] ?? 0) > 0)
      .sort((a, b) => EXPENSE_ORDER.indexOf(a) - EXPENSE_ORDER.indexOf(b)),
    outs: CASH_OUT.map((o) => o.id).filter((k) => total.out[k] > 0),
    unconverted,
    first,
  };
}

const EXPENSE_ORDER: ExpenseCategory[] = ["payroll", "ads", "rent", "logistics", "software", "services", "taxes", "bank", "other"];

// ─── Dónde está el dinero hoy ───

export type CashPositionRow = {
  account_id: string;
  name: string;
  /** Saldo de la billetera de Drop (en dólares) y cuándo se leyó. */
  wallet: number | null;
  wallet_at: string | null;
  /** Retiros pedidos que Drop todavía no transfiere. */
  withdrawing: number;
  /** Entregado que Drop todavía no paga. */
  receivable: number;
};

export type CashPosition = { rows: CashPositionRow[]; wallet: number; withdrawing: number; receivable: number; total: number };

/**
 * El dinero de Miranova que ya existe pero todavía no está en el banco: en las billeteras de Drop, en
 * retiros que Drop todavía no transfiere y lo entregado que Drop todavía no paga.
 */
export function cashPosition(
  accounts: readonly CashAccount[],
  wallets: readonly { account_id: string; usd: number | null; at: string | null }[],
  withdrawals: readonly { account_id: string | null; usd: number }[],
  open: readonly DropOpen[],
): CashPosition {
  const rows = accounts.map((a) => {
    const w = wallets.find((x) => x.account_id === a.id);
    const o = open.find((x) => x.a === a.id);
    return {
      account_id: a.id,
      name: a.name,
      wallet: w?.usd ?? null,
      wallet_at: w?.at ?? null,
      withdrawing: withdrawals.filter((x) => x.account_id === a.id).reduce((t, x) => t + x.usd, 0),
      receivable: o && a.usd_rate ? o.unpaid * a.usd_rate : 0,
    };
  }).filter((r) => r.wallet !== null || r.withdrawing > 0 || r.receivable > 0);
  const sum = (k: "withdrawing" | "receivable") => rows.reduce((t, r) => t + r[k], 0);
  const wallet = rows.reduce((t, r) => t + (r.wallet ?? 0), 0);
  return { rows, wallet, withdrawing: sum("withdrawing"), receivable: sum("receivable"), total: wallet + sum("withdrawing") + sum("receivable") };
}

// ─── Lo que viene ───

/** Tasa de entrega de la cuenta (entregados ÷ entregados + no entregados), o null con muy pocos pedidos. */
export const deliveryRate = (o: Pick<DropOpen, "delivered" | "failed">, min = 20) =>
  o.delivered + o.failed >= min ? o.delivered / (o.delivered + o.failed) : null;

export type ExpectedIn = {
  account_id: string;
  name: string;
  /** Entregado sin pagar: Drop lo paga en días. */
  receivable: number;
  /** En camino (últimos 30 días) y lo que se espera cobrar de eso con la tasa de entrega. */
  flight: number;
  rate: number | null;
  expected_flight: number;
  /** Abierto de hace más de 30 días: no se cuenta. */
  stale: number;
  stale_n: number;
};

/** Una importación con saldo por pagar. */
export type ImportDue = { import_id: string; code: string; status: string; total: number; paid: number; due: number };
export type ExpenseDue = { id: string; day: string; description: string; category: ExpenseCategory; usd: number; recurring: boolean };

export type Outlook = {
  from: string;
  to: string;
  ins: ExpectedIn[];
  in_total: number;
  imports: ImportDue[];
  imports_total: number;
  expenses: ExpenseDue[];
  expenses_total: number;
  out_total: number;
  net: number;
  stale: number;
};

/**
 * Lo que se espera en los próximos `days` días: entra lo entregado sin pagar y lo que está en camino
 * por la tasa de entrega de cada cuenta (sin una tasa confiable, la mitad); sale el saldo de las
 * importaciones compradas y los gastos que toca pagar. Es una estimación.
 */
export function cashOutlook(
  accounts: readonly CashAccount[], open: readonly DropOpen[], imports: readonly ImportDue[], expenses: readonly Expense[], rates: CurrencyRates, today: string, days = 30,
): Outlook {
  const from = addDays(today, 1);
  const to = addDays(today, days);
  const ins: ExpectedIn[] = [];
  for (const a of accounts) {
    const o = open.find((x) => x.a === a.id);
    if (!o || !a.usd_rate) continue;
    const rate = deliveryRate(o);
    const flight = o.flight * a.usd_rate;
    const row: ExpectedIn = {
      account_id: a.id, name: a.name, receivable: o.unpaid * a.usd_rate, flight, rate, expected_flight: flight * (rate ?? 0.5),
      stale: o.stale * a.usd_rate, stale_n: o.stale_n,
    };
    if (row.receivable > 0 || row.flight > 0 || row.stale > 0) ins.push(row);
  }
  const due: ExpenseDue[] = [];
  for (const e of expenses) {
    const usd = toUsd(e.amount, e.currency, rates);
    if (usd === null) continue;
    for (const d of expensePayDays(e, from, to)) due.push({ id: e.id, day: d, description: e.description, category: e.category, usd, recurring: e.recurring });
  }
  due.sort((a, b) => a.day.localeCompare(b.day) || b.usd - a.usd);
  const owed = imports.filter((i) => i.due > 0.5).sort((a, b) => b.due - a.due);
  const in_total = ins.reduce((t, r) => t + r.receivable + r.expected_flight, 0);
  const imports_total = owed.reduce((t, r) => t + r.due, 0);
  const expenses_total = due.reduce((t, r) => t + r.usd, 0);
  return {
    from, to, ins, in_total, imports: owed, imports_total, expenses: due, expenses_total, out_total: imports_total + expenses_total,
    net: in_total - imports_total - expenses_total, stale: ins.reduce((t, r) => t + r.stale, 0),
  };
}

/** Estados en los que una importación ya está comprada (lo que falta pagar es un compromiso). */
const COMMITTED = new Set(["paid", "production", "ready", "transit", "customs", "released", "to_warehouse", "received", "in_drop", "closed"]);

/** Saldo por pagar de cada importación comprada: su costo total menos lo pagado (nunca negativo). */
export function importsDue(rows: readonly { import_id: string; code: string; status: string; total: number; paid: number }[]): ImportDue[] {
  return rows.filter((r) => COMMITTED.has(r.status)).map((r) => ({ ...r, due: Math.max(0, r.total - r.paid) }));
}

/** El monto de una compra a laboratorio que es de Miranova: lo repartido a sus cuentas (no a Mireva), o todo si no se repartió. */
export function labShare(distribution: Partial<Record<string, number>>): number {
  const all = Object.values(distribution).reduce<number>((t, n) => t + (n ?? 0), 0);
  if (all <= 0) return 1;
  const mireva = Object.entries(distribution).filter(([k]) => k.startsWith("mireva")).reduce((t, [, n]) => t + (n ?? 0), 0);
  return (all - mireva) / all;
}

export const categoryLabel = (c: ExpenseCategory) => expenseCategory(c).label;
