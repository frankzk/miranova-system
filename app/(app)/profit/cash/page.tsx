import Link from "next/link";
import { IconPlus } from "@/components/icons";
import { ProfitBars } from "@/components/profit-bars";
import { ProfitSubnav } from "@/components/profit-subnav";
import { PageHead } from "@/components/ui";
import { requirePermission } from "@/lib/auth";
import { buildCashFlow, CASH_OUT, cashOutlook, cashPosition, categoryLabel, type CashColumn, type CashMonth } from "@/lib/cash-flow";
import { cashData } from "@/lib/cash-flow-data";
import { fmtAgo, fmtInt, todayIn } from "@/lib/format";
import { statementMonths } from "@/lib/income-statement";
import { statusInfo } from "@/lib/imports";
import { importsAccess, permissionFlags } from "@/lib/permissions";
import { capitalize, dayLabel, monthLabel, monthShortLabel, pctChange } from "@/lib/profit";
import "../../imports/imports.css";
import "../profit.css";

export const metadata = { title: "Flujo de caja" };

type SP = Record<string, string | string[] | undefined>;
const one = (sp: SP, k: string) => {
  const v = sp[k];
  return (Array.isArray(v) ? v[0] : v)?.trim() || undefined;
};

/** Dólares enteros. */
const usd = (n: number) => `${Math.round(n) < 0 ? "−" : ""}$${Math.abs(Math.round(n)).toLocaleString("en-US")}`;
const pctText = (p: number | null) => (p === null ? "—" : `${Math.round(p * 100)}%`);

/** Un monto que resta (una salida): con su signo, o un guion si es cero. */
function Minus({ n }: { n: number }) {
  return Math.round(n) === 0 ? <span className="subtle">—</span> : <>−{usd(n)}</>;
}
/** Un monto que suma (una entrada), o un guion si es cero. */
function Plus({ n }: { n: number }) {
  return Math.round(n) === 0 ? <span className="subtle">—</span> : <>{usd(n)}</>;
}
/** Un resultado: en rojo si es negativo. */
function Result({ n }: { n: number }) {
  return <b data-tone={Math.round(n) < 0 ? "down" : undefined}>{usd(n)}</b>;
}
function Delta({ change }: { change: number | null }) {
  if (change === null) return null;
  const p = Math.round(change * 100);
  return <span className="delta" data-tone={p >= 1 ? "up" : p <= -1 ? "down" : "flat"}>{p > 0 ? "↑" : p < 0 ? "↓" : ""} {Math.abs(p)}%</span>;
}

export default async function CashFlowPage({ searchParams }: { searchParams: Promise<SP> }) {
  const [user, sp] = await Promise.all([requirePermission("statement"), searchParams]);
  const today = todayIn();
  const span = one(sp, "m") === "12" ? 12 : 6;
  const data = await cashData(statementMonths(today, span)[0].from);
  const f = buildCashFlow(data.input, today, span);
  const position = cashPosition(data.input.accounts, data.wallets, data.withdrawals, data.open);
  const outlook = cashOutlook(data.input.accounts, data.open, data.imports, data.input.expenses, data.input.rates, today);
  const cur = f.months[f.months.length - 1];
  const last = f.months[f.months.length - 2];
  const before = f.months[f.months.length - 3];
  const crossYear = f.months[0].key.slice(0, 4) !== cur.key.slice(0, 4);
  const head = (m: CashMonth) => `${capitalize(monthShortLabel(m.from))}${crossYear ? ` ${m.key.slice(2, 4)}` : ""}`;
  const seeImports = importsAccess(user) !== null;
  const from = f.months[0].from;
  const cols: (CashColumn & { key: string })[] = [...f.months, { ...f.total, key: "total" }];
  const row = (label: React.ReactNode, cell: (c: CashColumn & { key: string }) => React.ReactNode, cls?: string) => (
    <tr className={cls}>
      <th scope="row">{label}</th>
      {cols.map((c) => <td key={c.key} className="num" data-total={c.key === "total" || undefined}>{cell(c)}</td>)}
    </tr>
  );
  // salidas que todavía no se registran en todos los meses de la tabla
  const since = (k: keyof typeof f.first) => f.first[k];
  const lateImports = !since("imports") || since("imports")! > from;
  const noExpenses = !data.input.expenses.length;

  return (
    <div className="page pf-page">
      <PageHead
        title="Flujo de caja"
        sub="El dinero que entró y salió cada mes, dónde está hoy y lo que viene · Miranova, en dólares"
        actions={<Link className="btn btn-primary" href="/profit/expenses#nuevo"><IconPlus /> Registrar gasto</Link>}
      />
      <ProfitSubnav perms={permissionFlags(user)} />

      <div className="pf-toolbar">
        <nav className="segmented" aria-label="Meses">
          <Link href="/profit/cash" aria-current={span === 6}>6 meses</Link>
          <Link href="/profit/cash?m=12" aria-current={span === 12}>12 meses</Link>
        </nav>
      </div>

      <section className="metrics pf-metrics" aria-label="Resumen">
        <div className="metric">
          <span className="label"><span className="dot" data-tone={last.net < 0 ? "danger" : "success"} aria-hidden />Neto · {monthLabel(last.from)}</span>
          <span className="value" data-tone={last.net < 0 ? "down" : undefined}>{usd(last.net)}</span>
          <span className="foot">
            <span>Entró {usd(last.in_total)} · salió {usd(last.out_total)}{before && <> · <Delta change={pctChange(last.net, before.net)} /> vs. {monthLabel(before.from)}</>}</span>
          </span>
        </div>
        <div className="metric">
          <span className="label">{capitalize(monthLabel(cur.from))} al día {Number(today.slice(8))}</span>
          <span className="value" data-tone={cur.net < 0 ? "down" : undefined}>{usd(cur.net)}</span>
          <span className="foot">Entró {usd(cur.in_total)} · salió {usd(cur.out_total)}</span>
        </div>
        <div className="metric">
          <span className="label">Dinero en Drop hoy</span>
          <span className="value">{usd(position.total)}</span>
          <span className="foot"><span>Billeteras {usd(position.wallet)} · por cobrar {usd(position.receivable)}{position.withdrawing > 0.5 && <> · retiros en camino {usd(position.withdrawing)}</>}</span></span>
        </div>
        <div className="metric">
          <span className="label">Próximos 30 días <span className="pf-est">estimado</span></span>
          <span className="value" data-tone={outlook.net < 0 ? "down" : undefined}>{usd(outlook.net)}</span>
          <span className="foot"><span>Entraría ~{usd(outlook.in_total)} · sale {usd(outlook.out_total)}</span></span>
        </div>
      </section>

      {(noExpenses || lateImports || f.unconverted > 0) && (
        <div className="cf-notes">
          {noExpenses && (
            <p className="pf-cover">
              <b>Todavía no hay gastos registrados:</b> las salidas son solo pagos de importaciones{f.outs.includes("transfers") ? " y traslados" : ""}. Registra sueldos, publicidad
              y alquiler en <Link href="/profit/expenses#nuevo">Gastos</Link> para ver el flujo completo.
            </p>
          )}
          {lateImports && (
            <p className="pf-cover">
              {since("imports")
                ? <>Los pagos de importaciones están registrados desde el <b>{dayLabel(since("imports")!)}</b>: los meses anteriores no muestran lo que se pagó a proveedores.</>
                : <>No hay pagos de importaciones registrados en estos meses.</>}
            </p>
          )}
          {f.unconverted > 0 && (
            <p className="pf-cover" data-tone="warning">
              {f.unconverted === 1 ? "Un monto no se pudo pasar" : `${fmtInt(f.unconverted)} montos no se pudieron pasar`} a dólares: su moneda todavía no tiene tipo de cambio sincronizado.
            </p>
          )}
        </div>
      )}

      <section className="panel pf-block pf-chart-panel" aria-labelledby="cf-chart">
        <div className="panel-head">
          <h2 id="cf-chart">Neto por mes</h2>
          <span className="aside">lo que entró menos lo que salió · el mes en curso va al día {Number(today.slice(8))}</span>
        </div>
        <div className="pf-chart-body">
          <ProfitBars
            height={150}
            label="Neto de caja por mes"
            bars={f.months.map((m) => ({
              key: m.key,
              label: head(m),
              value: m.net,
              title: `${capitalize(monthLabel(m.from))}${m.current ? ` (1–${Number(today.slice(8))}, en curso)` : ""}`,
              lines: [`Neto ${usd(m.net)}`, `Entró ${usd(m.in_total)} · salió ${usd(m.out_total)}`, `Acumulado ${usd(m.running)}`],
              current: m.current,
            }))}
          />
        </div>
      </section>

      <section className="table-wrap pf-block" aria-labelledby="cf-table">
        <div className="panel-head st-head">
          <h2 id="cf-table">Mes a mes</h2>
          <span className="aside">entradas el día en que Drop pagó · salidas el día en que se pagaron</span>
        </div>
        <div className="table-scroll">
          <table className="table st-table">
            <thead>
              <tr>
                <th scope="col">Concepto</th>
                {f.months.map((m) => (
                  <th key={m.key} scope="col" className="r">
                    {head(m)}
                    {m.current && <span className="th-sub">al día {Number(today.slice(8))}</span>}
                  </th>
                ))}
                <th scope="col" className="r" data-total>Total</th>
              </tr>
            </thead>
            <tbody>
              <tr className="st-section"><th scope="rowgroup" colSpan={cols.length + 1}>Entradas</th></tr>
              {row("Cobrado de Drop", (c) => <Plus n={c.in_total} />, "st-strong")}
              {f.accounts.length > 1 && f.accounts.map((a) => (
                <tr key={a.id} className="st-sub">
                  <th scope="row">{a.name}</th>
                  {cols.map((c) => <td key={c.key} className="num" data-total={c.key === "total" || undefined}><Plus n={c.in_by[a.id] ?? 0} /></td>)}
                </tr>
              ))}

              <tr className="st-section"><th scope="rowgroup" colSpan={cols.length + 1}>Salidas</th></tr>
              {f.outs.map((k) => (
                <tr key={k} className="st-sub">
                  <th scope="row" title={CASH_OUT.find((o) => o.id === k)!.hint}>{CASH_OUT.find((o) => o.id === k)!.label}</th>
                  {cols.map((c) => <td key={c.key} className="num" data-total={c.key === "total" || undefined}><Minus n={c.out[k]} /></td>)}
                </tr>
              ))}
              {f.categories.map((id) => (
                <tr key={id} className="st-sub">
                  <th scope="row"><Link href={`/profit/expenses?cat=${id}`}>{categoryLabel(id)}</Link></th>
                  {cols.map((c) => <td key={c.key} className="num" data-total={c.key === "total" || undefined}><Minus n={c.expenses[id] ?? 0} /></td>)}
                </tr>
              ))}
              {f.outs.length + f.categories.length === 0 && (
                <tr className="st-sub"><th scope="row" className="subtle">Sin salidas registradas</th>{cols.map((c) => <td key={c.key} className="num" data-total={c.key === "total" || undefined}><span className="subtle">—</span></td>)}</tr>
              )}
              {row("Total de salidas", (c) => <Minus n={c.out_total} />, "st-strong")}

              {row("Neto del mes", (c) => <Result n={c.net} />, "st-result st-net")}
              <tr className="st-pct">
                <th scope="row">Acumulado desde {monthLabel(from)}</th>
                {f.months.map((m) => <td key={m.key} className="num">{usd(m.running)}</td>)}
                <td className="num" data-total><span className="subtle">—</span></td>
              </tr>

              <tr className="st-section"><th scope="rowgroup" colSpan={cols.length + 1}>Para leerlo</th></tr>
              {row("Pedidos que pagó Drop", (c) => fmtInt(c.orders), "st-sub")}
            </tbody>
          </table>
        </div>
      </section>

      <div className="im-two cf-two">
        <section className="table-wrap" aria-labelledby="cf-where">
          <div className="panel-head st-head">
            <h2 id="cf-where">Dónde está el dinero hoy</h2>
            <span className="aside">lo que ya es de Miranova y todavía no llega al banco</span>
          </div>
          <div className="table-scroll">
            <table className="table pf-table">
              <thead>
                <tr>
                  <th>Cuenta</th>
                  <th className="r">Billetera</th>
                  {position.withdrawing > 0.5 && <th className="r">Retiro en camino</th>}
                  <th className="r">Entregado sin pagar</th>
                  <th className="r">Total</th>
                </tr>
              </thead>
              <tbody>
                {position.rows.map((r) => (
                  <tr key={r.account_id}>
                    <td>
                      <span className="strong">{r.name}</span>
                      {r.wallet_at && <div className="sub">billetera leída {fmtAgo(r.wallet_at)}</div>}
                    </td>
                    <td className="num">{r.wallet === null ? <span className="subtle">—</span> : usd(r.wallet)}</td>
                    {position.withdrawing > 0.5 && <td className="num"><Plus n={r.withdrawing} /></td>}
                    <td className="num"><Plus n={r.receivable} /></td>
                    <td className="num strong">{usd((r.wallet ?? 0) + r.withdrawing + r.receivable)}</td>
                  </tr>
                ))}
              </tbody>
              {position.rows.length > 1 && (
                <tfoot>
                  <tr>
                    <td>Total</td>
                    <td className="num">{usd(position.wallet)}</td>
                    {position.withdrawing > 0.5 && <td className="num">{usd(position.withdrawing)}</td>}
                    <td className="num">{usd(position.receivable)}</td>
                    <td className="num">{usd(position.total)}</td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
          <p className="pf-help">El saldo de los bancos (Mercury y los demás) no está en el sistema: súmalo aparte para saber todo lo disponible.</p>
        </section>

        <section className="table-wrap" aria-labelledby="cf-next">
          <div className="panel-head st-head">
            <h2 id="cf-next">Lo que viene</h2>
            <span className="aside">del {dayLabel(outlook.from)} al {dayLabel(outlook.to)} · estimado con lo ya vendido, sin ventas nuevas</span>
          </div>
          <div className="table-scroll">
            <table className="table pf-table cf-next">
              <tbody>
                <tr className="cf-group"><th colSpan={2}>Entraría</th></tr>
                {outlook.ins.map((r) => (
                  <tr key={r.account_id}>
                    <td>
                      <span className="strong">{r.name}</span>
                      <div className="sub">
                        {usd(r.receivable)} entregado sin pagar
                        {r.flight > 0.5 && <> · {usd(r.flight)} en camino × {r.rate === null ? "50% (pocos pedidos para medir)" : `${pctText(r.rate)} de entrega`}</>}
                      </div>
                    </td>
                    <td className="num">{usd(r.receivable + r.expected_flight)}</td>
                  </tr>
                ))}
                <tr className="cf-sum"><td>Total que entraría</td><td className="num">{usd(outlook.in_total)}</td></tr>

                <tr className="cf-group"><th colSpan={2}>Sale</th></tr>
                {outlook.imports.map((i) => (
                  <tr key={i.import_id}>
                    <td>
                      {seeImports ? <Link className="pf-name strong" href={`/imports/${i.import_id}`}>{i.code}</Link> : <span className="strong">{i.code}</span>}
                      <span className="pill cf-pill" data-tone={statusInfo(i.status).tone}>{statusInfo(i.status).label}</span>
                      <div className="sub">Saldo de la importación: costo {usd(i.total)} · pagado {usd(i.paid)}</div>
                    </td>
                    <td className="num">−{usd(i.due)}</td>
                  </tr>
                ))}
                {outlook.expenses.map((e) => (
                  <tr key={`${e.id}-${e.day}`}>
                    <td>
                      <span className="strong">{e.description}</span>
                      <div className="sub">{dayLabel(e.day)} · {categoryLabel(e.category)}{e.recurring ? " · se repite" : ""}</div>
                    </td>
                    <td className="num">−{usd(e.usd)}</td>
                  </tr>
                ))}
                {outlook.imports.length + outlook.expenses.length === 0 && (
                  <tr><td className="muted">Nada por pagar registrado</td><td className="num"><span className="subtle">—</span></td></tr>
                )}
                <tr className="cf-sum"><td>Total que sale</td><td className="num">−{usd(outlook.out_total)}</td></tr>
                <tr className="cf-net"><td>Neto esperado</td><td className="num"><Result n={outlook.net} /></td></tr>
              </tbody>
            </table>
          </div>
          {outlook.stale > 0.5 && (
            <p className="pf-help">
              No cuenta <b>{usd(outlook.stale)}</b> en pedidos abiertos de hace más de 30 días ({outlook.ins.filter((r) => r.stale > 0.5).map((r) => `${r.name} ${usd(r.stale)}`).join(", ")}):
              probablemente detenidos con la paquetera.
            </p>
          )}
          {outlook.imports.length > 0 && (
            <p className="pf-help">El saldo de una importación es su costo registrado menos lo pagado. Si ya se pagó y falta registrarlo, regístralo en la importación.</p>
          )}
        </section>
      </div>

      <p className="footnote">
        <b>Cobrado de Drop</b>: lo que Drop pagó por los pedidos entregados (ya sin su comisión ni el fulfillment), el día en que lo pagó; queda en la
        billetera hasta que se retira al banco. <b>Salidas</b>: los pagos de importaciones el día del pago, los comprobantes de aduana el día en que se
        subieron, los traslados el día en que salieron, las compras a laboratorios el día en que se pidieron y los gastos en su fecha (los que se repiten,
        cada mes el mismo día). Una importación cuenta cuando se paga, no cuando se vende lo importado: por eso este neto no es la utilidad del estado de
        resultados. Lo que viene es una estimación. Mireva no está incluida. Las monedas se pasan a dólares con el tipo de cambio de Drop.
      </p>
    </div>
  );
}
