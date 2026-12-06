import Link from "next/link";
import { DeleteExpenseForm, ExpenseForm } from "@/components/expense-forms";
import { IconPlus, IconSearch } from "@/components/icons";
import { ProfitSubnav } from "@/components/profit-subnav";
import { SideSheet } from "@/components/side-sheet";
import { PageHead } from "@/components/ui";
import { requirePermission } from "@/lib/auth";
import { countryByCode } from "@/lib/countries";
import { currencyRates, listExpenses, type ExpenseRow } from "@/lib/expenses-data";
import { fmtInt, todayIn } from "@/lib/format";
import {
  EXPENSE_CATEGORIES, expenseCategory, expenseInMonth, expenseSymbol, isActiveRecurring, isExpenseCategory, matchesExpense, recurringMonthly, statementMonths, toUsd,
} from "@/lib/income-statement";
import { permissionFlags } from "@/lib/permissions";
import { capitalize, dayLabel, monthLabel, monthShortLabel } from "@/lib/profit";
import { marketAccounts } from "@/lib/profit-data";
import { requestCountries } from "@/lib/store-requests-data";
import { deleteExpense, saveExpense } from "./actions";
import "../../imports/imports.css";
import "../profit.css";

export const metadata = { title: "Gastos" };

type SP = Record<string, string | string[] | undefined>;
const one = (sp: SP, k: string) => {
  const v = sp[k];
  return (Array.isArray(v) ? v[0] : v)?.trim() || undefined;
};

const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const money = (n: number, currency: string) => `${expenseSymbol(currency)}${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const MAX_ROWS = 300;

export default async function ExpensesPage({ searchParams }: { searchParams: Promise<SP> }) {
  const [user, sp] = await Promise.all([requirePermission("statement"), searchParams]);
  const today = todayIn();
  const [all, markets, countries] = await Promise.all([listExpenses(), marketAccounts(), requestCountries()]);
  const rates = currencyRates(markets);
  const cat = one(sp, "cat");
  const category = isExpenseCategory(cat) ? cat : undefined;
  const q = one(sp, "q")?.slice(0, 120);
  const rows = all.filter((e) => (!category || e.category === category) && matchesExpense(e, q));
  const fixed = rows.filter((e) => e.recurring).sort((a, b) => Number(isActiveRecurring(b, today)) - Number(isActiveRecurring(a, today)) || a.description.localeCompare(b.description, "es"));
  const once = rows.filter((e) => !e.recurring);

  // resumen: siempre de todos los gastos, sin filtros
  const [prev, cur] = statementMonths(today, 2);
  const inMonth = (m: typeof cur) => all.reduce((t, e) => t + (toUsd(expenseInMonth(e, m), e.currency, rates) ?? 0), 0);
  const activeFixed = all.filter((e) => isActiveRecurring(e, today));
  const used = EXPENSE_CATEGORIES.filter((c) => all.some((e) => e.category === c.id));
  const year = (d: string) => (d.slice(0, 4) === today.slice(0, 4) ? "" : ` ${d.slice(0, 4)}`);
  const day = (d: string) => `${dayLabel(d)}${year(d)}`;
  const href = (patch: { cat?: string; q?: string }) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ cat: category, q, ...patch })) if (v) p.set(k, v);
    const s = p.toString();
    return s ? `/profit/expenses?${s}` : "/profit/expenses";
  };
  // al formulario (cliente) solo va lo que edita
  const form = (e?: ExpenseRow) => (
    <ExpenseForm
      action={saveExpense} countries={countries} today={today}
      v={e && { id: e.id, spent_on: e.spent_on, category: e.category, description: e.description, amount: e.amount, currency: e.currency, country: e.country, recurring: e.recurring, ends_on: e.ends_on, notes: e.notes }}
    />
  );
  const noRate = (e: ExpenseRow) => toUsd(1, e.currency, rates) === null;

  const line = (e: ExpenseRow) => {
    const inUsd = toUsd(e.amount, e.currency, rates);
    const active = isActiveRecurring(e, today);
    return (
      <tr key={e.id}>
        <td className="nowrap">
          {e.recurring ? <>Desde {day(e.spent_on)}</> : day(e.spent_on)}
          {e.recurring && e.ends_on && <div className="sub">hasta {monthShortLabel(e.ends_on)}{year(e.ends_on)}</div>}
        </td>
        <td>
          <div className="strong">{e.description}</div>
          <div className="ex-tags">
            <span className="tag">{expenseCategory(e.category).label}</span>
            {e.recurring && !active && <span className="pill" data-tone="neutral">{e.spent_on > today ? "Todavía no empieza" : "Ya no se repite"}</span>}
            {!e.recurring && e.spent_on > today && <span className="pill" data-tone="info">Cuenta desde su fecha</span>}
          </div>
          {e.notes && <div className="sub">{e.notes}</div>}
        </td>
        <td>{e.country ? countryByCode(e.country)?.name ?? e.country : <span className="muted">General</span>}</td>
        <td className="num">
          {money(e.amount, e.currency)}{e.recurring && <span className="muted"> /mes</span>}
          {e.currency !== "USD" && <div className="sub">{inUsd === null ? "sin tipo de cambio" : `≈ ${usd(inUsd)}`}</div>}
        </td>
        <td className="pf-actions-cell">
          <SideSheet trigger="Editar" triggerClass="btn btn-ghost btn-sm" title={e.description} sub={`${expenseCategory(e.category).label}${e.created_by_name ? ` · lo cargó ${e.created_by_name}` : ""}`}>
            {form(e)}
            <div className="ex-delete"><DeleteExpenseForm action={deleteExpense} id={e.id} label={e.description} /></div>
          </SideSheet>
        </td>
      </tr>
    );
  };
  const table = (list: ExpenseRow[], first: string) => (
    <div className="table-scroll">
      <table className="table pf-table ex-table">
        <thead>
          <tr>
            <th>{first}</th>
            <th>Gasto</th>
            <th>País</th>
            <th className="r">Monto</th>
            <th><span className="sr-only">Acciones</span></th>
          </tr>
        </thead>
        <tbody>{list.map(line)}</tbody>
      </table>
    </div>
  );

  return (
    <div className="page pf-page">
      <PageHead
        title="Gastos"
        sub="Lo que cuesta operar el negocio aparte del producto: sueldos, publicidad, bodega… Con esto el estado de resultados llega a la utilidad neta."
        actions={
          <SideSheet trigger={<><IconPlus /> Nuevo gasto</>} triggerClass="btn btn-primary" title="Nuevo gasto" sub="En qué se gastó, cuánto y si se repite cada mes" hash="nuevo">
            {form()}
          </SideSheet>
        }
      />
      <ProfitSubnav perms={permissionFlags(user)} />

      <section className="metrics pf-metrics ex-metrics" aria-label="Resumen de gastos">
        <div className="metric">
          <span className="label">{capitalize(monthLabel(cur.from))} al día {Number(today.slice(8))}</span>
          <span className="value">{usd(inMonth(cur))}</span>
          <span className="foot">Los que se repiten, en proporción a los días del mes</span>
        </div>
        <div className="metric">
          <span className="label">{capitalize(monthLabel(prev.from))}</span>
          <span className="value">{usd(inMonth(prev))}</span>
          <span className="foot">Mes completo</span>
        </div>
        <div className="metric">
          <span className="label">Gastos fijos al mes</span>
          <span className="value">{usd(recurringMonthly(all, rates, today))}</span>
          <span className="foot">{activeFixed.length === 1 ? "1 gasto que se repite" : `${fmtInt(activeFixed.length)} gastos que se repiten`}</span>
        </div>
      </section>

      {all.some(noRate) && (
        <p className="pf-cover" data-tone="warning">
          Hay gastos en una moneda que todavía no tiene tipo de cambio sincronizado: no cuentan en los totales en dólares hasta que lo tenga.
        </p>
      )}

      {all.length > 0 && (
        <div className="ex-filters">
          <nav className="chips" aria-label="Categoría">
            <Link href={href({ cat: undefined })} aria-current={!category}>Todas</Link>
            {used.map((c) => <Link key={c.id} href={href({ cat: c.id })} aria-current={category === c.id}>{c.label}</Link>)}
          </nav>
          <form className="ex-search" action="/profit/expenses" role="search">
            {category && <input type="hidden" name="cat" value={category} />}
            <label className="input-icon">
              <IconSearch />
              <input className="input" type="search" name="q" defaultValue={q} placeholder="Descripción o notas" aria-label="Buscar gastos" />
            </label>
          </form>
        </div>
      )}

      {all.length === 0 ? (
        <div className="table-wrap">
          <div className="empty">
            <h3>Aún no hay gastos registrados</h3>
            <p>
              Empieza por los fijos (sueldos, alquiler, suscripciones): se registran una vez y cuentan todos los meses. Después, los de una vez
              (publicidad de una campaña, un trámite) con su fecha.
            </p>
          </div>
        </div>
      ) : rows.length === 0 ? (
        <div className="table-wrap">
          <div className="empty">
            <h3>Ningún gasto coincide</h3>
            <p><Link href="/profit/expenses">Quitar los filtros</Link></p>
          </div>
        </div>
      ) : (
        <>
          {fixed.length > 0 && (
            <section className="table-wrap pf-block" aria-labelledby="ex-fixed">
              <div className="panel-head st-head">
                <h2 id="ex-fixed">Se repiten cada mes</h2>
                <span className="aside">{fmtInt(fixed.length)} · cuentan todos los meses desde su fecha</span>
              </div>
              {table(fixed, "Desde")}
            </section>
          )}
          {once.length > 0 && (
            <section className="table-wrap pf-block" aria-labelledby="ex-once">
              <div className="panel-head st-head">
                <h2 id="ex-once">De una vez</h2>
                <span className="aside">{fmtInt(once.length)} · cuentan en el mes de su fecha</span>
              </div>
              {table(once.slice(0, MAX_ROWS), "Fecha")}
              {once.length > MAX_ROWS && <p className="pf-help">Se muestran los {MAX_ROWS} más recientes de {fmtInt(once.length)}: busca o filtra por categoría para ver los demás.</p>}
            </section>
          )}
        </>
      )}

      <p className="footnote">
        Los montos en lempiras, quetzales o colones se pasan a dólares con el tipo de cambio de Drop. No registres aquí lo que ya está en la ficha de
        costos de un producto (compra, importación, traslado): se contaría dos veces.
      </p>
    </div>
  );
}
