import Link from "next/link";
import { IconCheck } from "@/components/icons";
import { PageHead } from "@/components/ui";
import { requireLab } from "@/lib/auth";
import { countryByCode } from "@/lib/countries";
import { fmtInt } from "@/lib/format";
import { countryAllocation, progressText } from "@/lib/production";
import { listLabOrders, type Order } from "@/lib/production-data";
import { dayLabel } from "@/lib/transfers";
import { listPoints } from "@/lib/transfers-data";
import "../bodega/bodega.css";
import "./produccion.css";

export const metadata = { title: "Producción" };

const pct = (part: number, total: number) => `${Math.max(0, Math.min(100, total ? (part / total) * 100 : 0))}%`;

/** Reparto por país en una línea: "Guatemala 500 · Honduras 400". */
const allocation = (o: Order) => countryAllocation(o.distribution).map((c) => `${countryByCode(c.country)?.name ?? c.country} ${fmtInt(c.qty)}`).join(" · ");

/**
 * La sección del laboratorio: sus órdenes de producción (las que ya tienen ficha técnica), con lo que falta
 * entregar de cada una. Sin tiendas ni precios.
 */
export default async function ProductionPage() {
  const user = await requireLab();
  const [orders, points] = await Promise.all([listLabOrders(user.point_ids), listPoints()]);
  const labs = points.filter((p) => user.point_ids.includes(p.id));
  const open = orders.filter((o) => !o.progress.complete);
  const done = orders.filter((o) => o.progress.complete).slice(0, 20);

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
              <div className="panel"><p className="bd-empty">No hay órdenes pendientes. Cuando Miranova te pida una producción y suba su ficha técnica, aparece aquí.</p></div>
            ) : (
              <ul className="bd-cards">
                {open.map((o) => {
                  const p = o.progress;
                  return (
                    <li key={o.id} className="bd-card">
                      <div className="bd-card-top">
                        <span className="bd-code">{o.code ?? "Orden"}</span>
                        {p.to_replace > 0
                          ? <span className="pill" data-tone="danger">{fmtInt(p.to_replace)} por reponer</span>
                          : <span className="pill" data-tone={p.dispatched ? "info" : "warning"}>{p.dispatched ? "En entregas" : "Por producir"}</span>}
                      </div>
                      <p className="bd-route"><b>{o.product}</b></p>
                      <dl className="bd-facts">
                        <div><dt>Pedidas</dt><dd>{fmtInt(p.requested)}</dd></div>
                        <div><dt>Entregadas</dt><dd>{fmtInt(p.good + p.in_transit)}</dd></div>
                        <div><dt>Faltan</dt><dd className={p.to_replace ? "bd-bad" : undefined}>{fmtInt(p.pending)}</dd></div>
                      </dl>
                      <div className="pr-bar" aria-hidden><i style={{ width: pct(p.good, p.requested) }} /><i data-transit style={{ width: pct(p.in_transit, p.requested) }} /></div>
                      <p className="bd-hint">
                        {progressText(p)}
                        {o.promised_at && <> · prometida para el {dayLabel(o.promised_at)}</>}
                        {allocation(o) && <> · reparto: {allocation(o)}</>}
                      </p>
                      <Link className="btn btn-primary bd-cta" href={`/produccion/${o.id}`}>{p.pending > 0 ? "Ver la orden y registrar entrega" : "Ver la orden"}</Link>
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
                {done.map((o) => (
                  <li key={o.id} className="bd-card bd-card-done">
                    <div className="bd-card-top">
                      <span className="bd-code">{o.code ?? "Orden"}</span>
                      <span className="pill" data-tone="success">Completa</span>
                    </div>
                    <p className="bd-route"><b>{o.product}</b></p>
                    <p className="bd-result bd-ok"><IconCheck aria-hidden /> {fmtInt(o.progress.good)} de {fmtInt(o.progress.requested)} u. en {o.deliveries.length} {o.deliveries.length === 1 ? "entrega" : "entregas"}</p>
                    <div className="bd-card-actions"><Link className="btn" href={`/produccion/${o.id}`}>Ver la orden</Link></div>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}
