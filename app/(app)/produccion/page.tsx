import Link from "next/link";
import { IconCheck } from "@/components/icons";
import { OrderLines } from "@/components/order-lines";
import { PageHead } from "@/components/ui";
import { requireLab } from "@/lib/auth";
import { countryByCode } from "@/lib/countries";
import { fmtInt } from "@/lib/format";
import { orderBase, sameOrder } from "@/lib/lab-purchases";
import { countryAllocation, movedPromise, progressText } from "@/lib/production";
import { listLabOrders, type Order } from "@/lib/production-data";
import { dayLabel } from "@/lib/transfers";
import { listPoints } from "@/lib/transfers-data";
import "../bodega/bodega.css";
import "./produccion.css";

export const metadata = { title: "Producción" };

const pct = (part: number, total: number) => `${Math.max(0, Math.min(100, total ? (part / total) * 100 : 0))}%`;

/** Reparto por país en una línea: "Guatemala 500 · Honduras 400". */
const allocation = (o: Order) => countryAllocation(o.distribution).map((c) => `${countryByCode(c.country)?.name ?? c.country} ${fmtInt(c.qty)}`).join(" · ");

/** Las órdenes, cada una con todos sus productos juntos. */
const grouped = (orders: Order[]): Order[][] => orders.filter((o, i) => orders.findIndex((x) => x.id === o.id || (!!o.group_id && x.group_id === o.group_id)) === i).map((o) => sameOrder(orders, o));
const sum = (rows: Order[], f: (o: Order) => number) => rows.reduce((s, o) => s + f(o), 0);
/** Todavía no la confirma nadie ni ha salido nada. */
const unconfirmed = (rows: Order[]) => rows.some((o) => !o.confirmed_at) && rows.every((o) => o.deliveries.length === 0);

/**
 * La sección del laboratorio: sus órdenes de producción (las que ya tienen ficha técnica), con lo que falta
 * entregar de cada una. Sin tiendas ni precios.
 */
export default async function ProductionPage() {
  const user = await requireLab();
  const [orders, points] = await Promise.all([listLabOrders(user.point_ids), listPoints()]);
  const labs = points.filter((p) => user.point_ids.includes(p.id));
  const all = grouped(orders);
  const open = all.filter((g) => g.some((o) => !o.progress.complete));
  const done = all.filter((g) => g.every((o) => o.progress.complete)).slice(0, 20);

  return (
    <div className="page page-narrow bd-page">
      <PageHead title="Producción" sub={labs.length ? <>Órdenes de {labs.map((p) => p.name).join(" · ")}</> : "Sin laboratorio asignado"} />

      {labs.length === 0 ? (
        <section className="panel">
          <div className="empty">
            <h3>Todavía no tienes un laboratorio asignado</h3>
            <p>Avísale a Miranova para que le asigne tu laboratorio a tu usuario. Cuando lo haga, aquí vas a ver las órdenes de producción.</p>
          </div>
        </section>
      ) : (
        <>
          <section aria-labelledby="pr-open-h">
            <h2 className="bd-h" id="pr-open-h">Por entregar <span className="c">{open.length}</span></h2>
            {open.length === 0 ? (
              <div className="panel"><p className="bd-empty">No hay órdenes pendientes. Cuando Miranova te pida una producción, aparece aquí.</p></div>
            ) : (
              <ul className="bd-cards">
                {open.map((g) => {
                  const o = g[0], several = g.length > 1, wait = unconfirmed(g);
                  const p = { requested: sum(g, (x) => x.progress.requested), good: sum(g, (x) => x.progress.good), in_transit: sum(g, (x) => x.progress.in_transit), pending: sum(g, (x) => x.progress.pending), to_replace: sum(g, (x) => x.progress.to_replace), dispatched: sum(g, (x) => x.progress.dispatched) };
                  return (
                    <li key={o.id} className="bd-card">
                      <div className="bd-card-top">
                        <span className="bd-code">{(several ? orderBase(o.code) : o.code) ?? "Orden"}</span>
                        {p.to_replace > 0
                          ? <span className="pill" data-tone="danger">{fmtInt(p.to_replace)} por reponer</span>
                          : wait ? <span className="pill" data-tone="accent">Por confirmar</span>
                          : <span className="pill" data-tone={p.dispatched ? "info" : "warning"}>{p.dispatched ? "En entregas" : "Por producir"}</span>}
                      </div>
                      {several ? <OrderLines orders={g} base="/produccion" /> : <p className="bd-route"><b>{o.product}</b></p>}
                      <dl className="bd-facts">
                        <div><dt>Pedidas</dt><dd>{fmtInt(p.requested)}</dd></div>
                        <div><dt>Entregadas</dt><dd>{fmtInt(p.good + p.in_transit)}</dd></div>
                        <div><dt>Faltan</dt><dd className={p.to_replace ? "bd-bad" : undefined}>{fmtInt(p.pending)}</dd></div>
                      </dl>
                      <div className="pr-bar" aria-hidden><i style={{ width: pct(p.good, p.requested) }} /><i data-transit style={{ width: pct(p.in_transit, p.requested) }} /></div>
                      <p className="bd-hint">
                        {several ? `${g.length} productos` : progressText(o.progress)}
                        {o.promised_at && <> · prometida para el {dayLabel(o.promised_at)}{movedPromise(o) && ` (antes ${dayLabel(o.promised_first!)})`}</>}
                        {!several && allocation(o) && <> · reparto: {allocation(o)}</>}
                      </p>
                      <Link className="btn btn-primary bd-cta" href={`/produccion/${(g.find((x) => x.progress.pending > 0) ?? o).id}`}>{wait ? "Revisar y confirmar la orden" : p.pending > 0 ? "Ver la orden y registrar entrega" : "Ver la orden"}</Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {done.length > 0 && (
            <section aria-labelledby="pr-done-h">
              <h2 className="bd-h" id="pr-done-h">Completas <span className="c">{done.length}</span></h2>
              <ul className="bd-cards">
                {done.map((g) => {
                  const o = g[0], several = g.length > 1, n = sum(g, (x) => x.deliveries.length);
                  return (
                  <li key={o.id} className="bd-card bd-card-done">
                    <div className="bd-card-top">
                      <span className="bd-code">{(several ? orderBase(o.code) : o.code) ?? "Orden"}</span>
                      <span className="pill" data-tone="success">Completa</span>
                    </div>
                    {several ? <OrderLines orders={g} base="/produccion" /> : <p className="bd-route"><b>{o.product}</b></p>}
                    <p className="bd-result bd-ok"><IconCheck aria-hidden /> {fmtInt(sum(g, (x) => x.progress.good))} de {fmtInt(sum(g, (x) => x.progress.requested))} u. en {n} {n === 1 ? "entrega" : "entregas"}</p>
                    <div className="bd-card-actions"><Link className="btn" href={`/produccion/${o.id}`}>Ver la orden</Link></div>
                  </li>
                  );
                })}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}
