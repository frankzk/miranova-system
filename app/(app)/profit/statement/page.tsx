import Link from "next/link";
import { AccountChips } from "@/components/account-chips";
import { IconPlus } from "@/components/icons";
import { ProfitBars } from "@/components/profit-bars";
import { ProfitSubnav } from "@/components/profit-subnav";
import { PageHead } from "@/components/ui";
import { listAccounts } from "@/lib/accounts";
import { requirePermission } from "@/lib/auth";
import { countryByCode } from "@/lib/countries";
import { currencyRates, listExpenses } from "@/lib/expenses-data";
import { fmtInt, todayIn } from "@/lib/format";
import {
  buildStatement, costCoverage, expenseCategory, grossMargin, netMargin, statementMonths, type StatementColumn, type StatementMonth,
} from "@/lib/income-statement";
import { can, permissionFlags } from "@/lib/permissions";
import { capitalize, dailyTotals, monthLabel, monthShortLabel, pctChange } from "@/lib/profit";
import { listProfitProducts, marketAccounts, profitDelivered, ratesOf } from "@/lib/profit-data";
import { getScope } from "@/lib/scope";
import "../../imports/imports.css";
import "../profit.css";

export const metadata = { title: "Estado de resultados" };

type SP = Record<string, string | string[] | undefined>;
const one = (sp: SP, k: string) => {
  const v = sp[k];
  return (Array.isArray(v) ? v[0] : v)?.trim() || undefined;
};

/** Dólares enteros: en un estado de resultados los centavos solo estorban. */
const usd = (n: number) => `${Math.round(n) < 0 ? "−" : ""}$${Math.abs(Math.round(n)).toLocaleString("en-US")}`;
const pctText = (p: number | null) => (p === null ? "—" : `${Math.round(p * 100) < 0 ? "−" : ""}${Math.abs(Math.round(p * 100))}%`);
const NO_COST = "No se puede calcular: nada de lo entregado tiene costo cargado";

/** Un monto que resta (cobros, costos, gastos): con su signo, o un guion si es cero. */
function Minus({ n }: { n: number | null }) {
  if (n === null) return <span className="subtle" title={NO_COST}>—</span>;
  return Math.round(n) === 0 ? <span className="subtle">—</span> : <>−{usd(n).replace("−", "")}</>;
}
/** Un resultado (utilidad): en rojo si es pérdida. */
function Result({ n }: { n: number | null }) {
  if (n === null) return <span className="subtle" title={NO_COST}>—</span>;
  return <b data-tone={Math.round(n) < 0 ? "down" : undefined}>{usd(n)}</b>;
}
function Delta({ change }: { change: number | null }) {
  if (change === null) return null;
  const p = Math.round(change * 100);
  return <span className="delta" data-tone={p >= 1 ? "up" : p <= -1 ? "down" : "flat"}>{p > 0 ? "↑" : p < 0 ? "↓" : ""} {Math.abs(p)}%</span>;
}

export default async function StatementPage({ searchParams }: { searchParams: Promise<SP> }) {
  const [user, accounts, sp] = await Promise.all([requirePermission("statement"), listAccounts(), searchParams]);
  const scope = await getScope(accounts);
  const today = todayIn(scope.tz);
  const span = one(sp, "m") === "12" ? 12 : 6;
  const months = statementMonths(today, span);
  const [markets, products, data, expenses] = await Promise.all([
    marketAccounts(),
    listProfitProducts(),
    profitDelivered(months[0].from, "delivered"),
    listExpenses(),
  ]);
  const daily = dailyTotals(data, products, ratesOf(markets), scope.account);
  // con una cuenta elegida, solo los gastos de su país (los generales no se reparten)
  const country = scope.account ? scope.current?.country ?? null : null;
  const st = buildStatement(daily, expenses, currencyRates(markets), months, { country });
  const cols: (StatementColumn & { key: string })[] = [...st.months, { ...st.total, key: "total" }];
  const cur = st.months[st.months.length - 1];
  const last = st.months[st.months.length - 2];
  const before = st.months[st.months.length - 3];
  const anyEstimate = st.months.some((m) => (m.cost_estimated ?? 0) > 0.5 || m.cost_estimated === null);
  const noExpenses = st.total.expenses_total < 0.005;
  const empty = st.total.revenue < 0.005 && noExpenses;
  const here = span === 12 ? "/profit/statement?m=12" : "/profit/statement";
  const crossYear = months[0].key.slice(0, 4) !== cur.key.slice(0, 4);
  const head = (m: StatementMonth) => `${capitalize(monthShortLabel(m.from))}${crossYear ? ` ${m.key.slice(2, 4)}` : ""}`;
  const monthHref = (m: StatementMonth) => `/profit?${new URLSearchParams({ r: "custom", from: m.from, to: m.to })}`;
  const seeProfit = can(user, "profit");
  const countryName = country ? countryByCode(country)?.name ?? country : null;

  const row = (label: React.ReactNode, cell: (c: StatementColumn) => React.ReactNode, cls?: string) => (
    <tr className={cls}>
      <th scope="row">{label}</th>
      {cols.map((c) => <td key={c.key} className="num" data-total={c.key === "total" || undefined}>{cell(c)}</td>)}
    </tr>
  );

  return (
    <div className="page pf-page">
      <PageHead
        title="Estado de resultados"
        sub={<>Lo que queda cada mes después de costos y gastos, en dólares · {scope.label}</>}
        actions={<Link className="btn btn-primary" href="/profit/expenses#nuevo"><IconPlus /> Registrar gasto</Link>}
      />
      <ProfitSubnav sheets={products.length} perms={permissionFlags(user)} />
      <AccountChips accounts={markets} current={scope.account} next={here} />

      <div className="pf-toolbar">
        <nav className="segmented" aria-label="Meses">
          <Link href="/profit/statement" aria-current={span === 6}>6 meses</Link>
          <Link href="/profit/statement?m=12" aria-current={span === 12}>12 meses</Link>
        </nav>
      </div>

      {empty ? (
        <div className="table-wrap">
          <div className="empty">
            <h3>Sin entregas ni gastos en estos meses</h3>
            <p>Cuando haya pedidos entregados y gastos registrados, aquí verás mes a mes cuánto queda.</p>
          </div>
        </div>
      ) : (
        <>
          <section className="metrics pf-metrics" aria-label="Resumen">
            <div className="metric">
              <span className="label"><span className="dot" data-tone={(last.net ?? 0) < 0 ? "danger" : "success"} aria-hidden />Utilidad neta · {monthLabel(last.from)}</span>
              <span className="value" data-tone={(last.net ?? 0) < 0 ? "down" : undefined}>{last.net === null ? "—" : usd(last.net)}</span>
              <span className="foot">
                <span>
                  Margen {pctText(netMargin(last))}
                  {last.net !== null && before.net !== null && <> · <Delta change={pctChange(last.net, before.net)} /> vs. {usd(before.net)} en {monthLabel(before.from)}</>}
                </span>
              </span>
            </div>
            <div className="metric">
              <span className="label">{capitalize(monthLabel(cur.from))} al día {Number(today.slice(8))}</span>
              <span className="value" data-tone={(cur.net ?? 0) < 0 ? "down" : undefined}>{cur.net === null ? "—" : usd(cur.net)}</span>
              <span className="foot">Utilidad neta en curso · bruta {cur.gross === null ? "—" : usd(cur.gross)} − gastos {usd(cur.expenses_total)}</span>
            </div>
            <div className="metric">
              <span className="label">Gastos · {monthLabel(last.from)}</span>
              <span className="value">{usd(last.expenses_total)}</span>
              <span className="foot"><span>{last.revenue > 0 ? <>{pctText(last.expenses_total / last.revenue)} de lo entregado · </> : null}<Link href="/profit/expenses">Ver gastos</Link></span></span>
            </div>
            <div className="metric">
              <span className="label">Ventas con costo real · {monthLabel(last.from)}</span>
              <span className="value" data-tone={(costCoverage(last) ?? 1) < 0.9 ? "warn" : undefined}>{pctText(costCoverage(last))}</span>
              <span className="foot">
                <span>{(costCoverage(last) ?? 1) < 0.995 ? <>El resto se estima{seeProfit && <> · <Link href={`${monthHref(last)}#sin-ficha`}>Ver qué falta</Link></>}</> : "Todo lo entregado tiene ficha de costos"}</span>
              </span>
            </div>
          </section>

          {noExpenses && (
            <div className="banner" data-tone="info">
              <span>
                <b>Todavía no hay gastos registrados{countryName ? ` de ${countryName}` : ""}.</b> Por ahora la utilidad neta es igual a la bruta: registra
                sueldos, publicidad, bodega y lo demás en <Link href="/profit/expenses#nuevo">Gastos</Link> para ver lo que queda de verdad.
              </span>
            </div>
          )}
          {st.general_excluded > 0.5 && (
            <p className="pf-cover">
              Viendo solo {scope.label}: cuentan los gastos de {countryName}. Los generales del negocio (<b>{usd(st.general_excluded)}</b> en estos meses) no se
              reparten por país; se ven en “Todas”.
            </p>
          )}
          {st.unconverted > 0 && (
            <p className="pf-cover" data-tone="warning">
              {st.unconverted === 1 ? "Un gasto no se pudo pasar" : `${fmtInt(st.unconverted)} gastos no se pudieron pasar`} a dólares: su moneda todavía no tiene tipo de
              cambio sincronizado. No {st.unconverted === 1 ? "cuenta" : "cuentan"} en el total.
            </p>
          )}

          <section className="panel pf-block pf-chart-panel" aria-labelledby="st-chart">
            <div className="panel-head">
              <h2 id="st-chart">Utilidad neta por mes</h2>
              <span className="aside">{capitalize(monthLabel(months[0].from))} a {monthLabel(cur.from)} · el mes en curso va al día {Number(today.slice(8))}</span>
            </div>
            <div className="pf-chart-body">
              <ProfitBars
                height={150}
                label="Utilidad neta por mes"
                bars={st.months.map((m) => ({
                  key: m.key,
                  label: head(m),
                  value: m.net ?? 0,
                  title: `${capitalize(monthLabel(m.from))}${m.current ? ` (1–${Number(today.slice(8))}, en curso)` : ""}`,
                  lines: [
                    m.net === null ? "Sin costo cargado: no se puede calcular" : `Utilidad neta ${usd(m.net)} · margen ${pctText(netMargin(m))}`,
                    `Entregado ${usd(m.revenue)} · bruta ${m.gross === null ? "—" : usd(m.gross)}`,
                    `Gastos ${usd(m.expenses_total)}`,
                  ],
                  current: m.current,
                }))}
              />
            </div>
          </section>

          <section className="table-wrap pf-block" aria-labelledby="st-table">
            <div className="panel-head st-head">
              <h2 id="st-table">Mes a mes</h2>
              <span className="aside">por fecha de entrega · {scope.label}</span>
            </div>
            <div className="table-scroll">
              <table className="table st-table">
                <thead>
                  <tr>
                    <th scope="col">Concepto</th>
                    {st.months.map((m) => (
                      <th key={m.key} scope="col" className="r">
                        {seeProfit ? <Link href={monthHref(m)} title={`Ver ${monthLabel(m.from)} en Rentabilidad`}>{head(m)}</Link> : head(m)}
                        {m.current && <span className="th-sub">al día {Number(today.slice(8))}</span>}
                      </th>
                    ))}
                    <th scope="col" className="r" data-total>Total</th>
                  </tr>
                </thead>
                <tbody>
                  {row("Entregado", (c) => usd(c.revenue), "st-strong")}
                  {row("Cobros de Drop", (c) => <Minus n={c.fees} />)}
                  {row("Costo de lo vendido", (c) => <Minus n={c.cost_estimated === null ? null : c.cost_known + c.cost_estimated} />)}
                  {anyEstimate && row("Con ficha de costos", (c) => <Minus n={c.cost_known} />, "st-sub")}
                  {anyEstimate && row(<>Sin ficha <span className="hint">estimado</span></>, (c) => <Minus n={c.cost_estimated} />, "st-sub")}
                  {row("Utilidad bruta", (c) => <Result n={c.gross} />, "st-result")}
                  {row("Margen bruto", (c) => pctText(grossMargin(c)), "st-pct")}

                  <tr className="st-section"><th scope="rowgroup" colSpan={cols.length + 1}>Gastos</th></tr>
                  {st.categories.map((id) => (
                    <tr key={id} className="st-sub">
                      <th scope="row"><Link href={`/profit/expenses?cat=${id}`}>{expenseCategory(id).label}</Link></th>
                      {cols.map((c) => <td key={c.key} className="num" data-total={c.key === "total" || undefined}><Minus n={c.expenses[id] ?? 0} /></td>)}
                    </tr>
                  ))}
                  {st.categories.length === 0 && (
                    <tr className="st-sub"><th scope="row" className="subtle">Sin gastos registrados</th>{cols.map((c) => <td key={c.key} className="num" data-total={c.key === "total" || undefined}><span className="subtle">—</span></td>)}</tr>
                  )}
                  {row("Total de gastos", (c) => <Minus n={c.expenses_total} />, "st-strong")}

                  {row("Utilidad neta", (c) => <Result n={c.net} />, "st-result st-net")}
                  {row("Margen neto", (c) => pctText(netMargin(c)), "st-pct")}

                  <tr className="st-section"><th scope="rowgroup" colSpan={cols.length + 1}>Para leerlo</th></tr>
                  {row("Pedidos entregados", (c) => fmtInt(c.orders), "st-sub")}
                  {row("Ventas con costo real", (c) => {
                    const p = costCoverage(c);
                    return p === null ? <span className="subtle">—</span> : <span data-tone={p < 0.9 ? "warn" : undefined}>{pctText(p)}</span>;
                  }, "st-sub")}
                </tbody>
              </table>
            </div>
          </section>

          <p className="footnote">
            <b>Entregado</b> es lo que cobra Miranova por los pedidos entregados en el mes (no incluye Mireva). <b>Cobros de Drop</b>: fulfillment y
            comisión que descuenta la plataforma. <b>Costo de lo vendido</b>: el costo puesto en el país de cada ficha (compra, importación, recolección y
            traslado); lo entregado sin ficha se estima con la misma proporción de costo que lo que sí tiene, por eso conviene que “Ventas con costo real”
            esté cerca de 100%. <b>Gastos</b>: los registrados en Gastos; los que se repiten cuentan cada mes y, en el mes en curso, en proporción a los días
            transcurridos. Las monedas se pasan a dólares con el tipo de cambio de Drop.
          </p>
        </>
      )}
    </div>
  );
}
