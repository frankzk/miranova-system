import Link from "next/link";
import { IconCheck } from "@/components/icons";
import { PageHead } from "@/components/ui";
import { LightPill, ProductLine, StateTabs } from "@/components/warehouse-ui";
import { requireLab } from "@/lib/auth";
import { countryByCode } from "@/lib/countries";
import { fmtInt, todayIn } from "@/lib/format";
import { orderBase, sameOrder } from "@/lib/lab-purchases";
import { orderLook } from "@/lib/product-look";
import { countryAllocation, handCount, movedPromise } from "@/lib/production";
import { listLabOrders, type Order } from "@/lib/production-data";
import { orderLight } from "@/lib/schedule";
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
const codeOf = (g: Order[]) => (g.length > 1 ? orderBase(g[0].code) : g[0].code) ?? "Orden";

const VIEWS = ["entregar", "reponer", "completas"] as const;
type View = (typeof VIEWS)[number];

/**
 * La sección del laboratorio: sus órdenes de producción, un estado a la vez (lo que falta entregar, lo que hay que
 * reponer y lo que ya está completo), con el semáforo de cuánto lleva cada una. Sin tiendas ni precios.
 */
export default async function ProductionPage({ searchParams }: { searchParams: Promise<{ ver?: string }> }) {
  const [user, { ver }] = await Promise.all([requireLab(), searchParams]);
  const [orders, points] = await Promise.all([listLabOrders(user.point_ids), listPoints()]);
  const labs = points.filter((p) => user.point_ids.includes(p.id));
  const today = todayIn();
  const all = grouped(orders);
  const open = all.filter((g) => g.some((o) => o.progress.pending > o.progress.to_replace || o.progress.in_transit > 0));
  // lo más urgente primero
  const owed = all.filter((g) => g.some((o) => o.progress.to_replace > 0)).sort((a, b) => sum(b, (o) => o.progress.to_replace - o.progress.replace_next) - sum(a, (o) => o.progress.to_replace - o.progress.replace_next));
  const done = all.filter((g) => g.every((o) => o.progress.complete)).slice(0, 40);
  const view: View = VIEWS.find((v) => v === ver) ?? (open.length || !owed.length ? "entregar" : "reponer");
  const shown = view === "entregar" ? open : view === "reponer" ? owed : done;
  const look = await orderLook(shown.flat());
  const late = (g: Order[]) => orderLight(g, today)?.ok === false;

  const productsOf = (g: Order[]) => (
    <div className="wh-prods">
      {g.map((o) => {
        const p = o.progress, fresh = p.pending - p.to_replace;
        return (
          <ProductLine key={o.id} name={o.product} image={look(o).image} units={o.progress.requested}>
            {allocation(o)}{p.dispatched > 0 && <>{" · "}{fresh > 0 ? <b className="bd-bad">falta empacar {fmtInt(fresh)}</b> : p.to_replace > 0 ? <b className="bd-bad">{fmtInt(p.to_replace)} por reponer</b> : p.in_transit > 0 ? "en camino" : "entregado"}</>}
          </ProductLine>
        );
      })}
    </div>
  );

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
          <StateTabs current={view} href={(id) => `/produccion?ver=${id}`} tabs={[
            { id: "entregar", label: "Por entregar", count: open.length, late: open.some(late) },
            { id: "reponer", label: "Por reponer", count: owed.length, late: owed.some((g) => g.some((o) => o.progress.to_replace > o.progress.replace_next)) },
            { id: "completas", label: "Completas", count: done.length },
          ]} />

          {view === "entregar" && (open.length === 0 ? (
            <div className="panel"><p className="bd-empty">No hay órdenes pendientes. Cuando Miranova te pida una producción, aparece aquí.</p></div>
          ) : (
            <ul className="bd-cards">
              {open.map((g) => {
                const o = g[0], wait = unconfirmed(g), light = orderLight(g, today);
                const p = { requested: sum(g, (x) => x.progress.requested), good: sum(g, (x) => x.progress.good), in_transit: sum(g, (x) => x.progress.in_transit), pending: sum(g, (x) => x.progress.pending), dispatched: sum(g, (x) => x.progress.dispatched) };
                const missing = g.filter((x) => x.progress.pending > x.progress.to_replace);
                return (
                  <li key={o.id} className="bd-card" data-late={light?.ok === false || undefined}>
                    <div className="bd-card-top">
                      <span className="bd-code">{codeOf(g)}</span>
                      {wait ? <span className="pill" data-tone="accent">Por confirmar</span> : <span className="pill" data-tone={p.dispatched ? "info" : "warning"}>{!p.dispatched ? "Por producir" : p.pending ? "Entrega incompleta" : "En camino"}</span>}
                    </div>
                    <LightPill light={light} />
                    {productsOf(g)}
                    <dl className="bd-facts">
                      <div><dt>Pedidas</dt><dd>{fmtInt(p.requested)}</dd></div>
                      <div><dt>Entregadas</dt><dd>{fmtInt(p.good + p.in_transit)}</dd></div>
                      <div><dt>Faltan</dt><dd className={p.dispatched && p.pending ? "bd-bad" : undefined}>{fmtInt(p.pending)}</dd></div>
                    </dl>
                    <div className="pr-bar" aria-hidden><i style={{ width: pct(p.good, p.requested) }} /><i data-transit style={{ width: pct(p.in_transit, p.requested) }} /></div>
                    {p.dispatched > 0 && missing.length > 0 && <p className="ld-left" role="status"><b>Te falta empacar:</b> {missing.map((x) => `${fmtInt(x.progress.pending - x.progress.to_replace)} u. de ${x.product}`).join(" · ")}.</p>}
                    {o.promised_at && <p className="bd-hint">Prometida para el {dayLabel(o.promised_at)}{movedPromise(o) && ` (antes ${dayLabel(o.promised_first!)})`}</p>}
                    <Link className="btn btn-primary bd-cta" href={`/produccion/${o.id}`}>{wait ? "Revisar y confirmar la orden" : p.pending > 0 ? "Ver la orden y registrar entrega" : "Ver la orden"}</Link>
                  </li>
                );
              })}
            </ul>
          ))}

          {view === "reponer" && (owed.length === 0 ? (
            <div className="panel"><p className="bd-empty">No debes ninguna reposición. Lo que la bodega cuente de menos o dañado aparece aquí.</p></div>
          ) : (
            <ul className="bd-cards">
              {owed.map((g) => {
                const light = orderLight(g, today), units = sum(g, (o) => o.progress.to_replace);
                return (
                  <li key={g[0].id} className="bd-card" data-late={light?.ok === false || undefined}>
                    <div className="bd-card-top"><span className="bd-code">{codeOf(g)}</span><span className="pill" data-tone="danger">{fmtInt(units)} por reponer</span></div>
                    {light && <LightPill light={light} />}
                    <div className="wh-prods">
                      {g.filter((o) => o.progress.to_replace > 0).map((o) => {
                        const p = o.progress, counts = o.deliveries.filter((d) => d.replace_mode !== "waived").map(handCount);
                        const damaged = counts.reduce((s, c) => s + (c?.damaged ?? 0), 0), missing = counts.reduce((s, c) => s + (c?.missing ?? 0), 0);
                        const now = p.to_replace - p.replace_next - p.replace_open;
                        return (
                          <ProductLine key={o.id} name={o.product} image={look(o).image} units={p.to_replace}>
                            {[missing && `${fmtInt(missing)} ${missing === 1 ? "faltante" : "faltantes"}`, damaged && `${fmtInt(damaged)} ${damaged === 1 ? "dañada" : "dañadas"}`].filter(Boolean).join(" · ")}{" · "}
                            {[now > 0 && <b key="n" className="bd-bad">{fmtInt(now)} urgentes</b>, p.replace_next > 0 && <span key="x">{fmtInt(p.replace_next)} en la siguiente orden</span>, p.replace_open > 0 && <span key="o">{fmtInt(p.replace_open)} por confirmar con Miranova</span>].filter(Boolean).map((x, i) => <span key={i}>{i > 0 && " · "}{x}</span>)}
                          </ProductLine>
                        );
                      })}
                    </div>
                    <Link className="btn btn-primary bd-cta" href={`/produccion/${(g.find((o) => o.progress.to_replace > 0) ?? g[0]).id}`}>Ver y registrar la reposición</Link>
                  </li>
                );
              })}
            </ul>
          ))}

          {view === "completas" && (done.length === 0 ? <div className="panel"><p className="bd-empty">Todavía no hay órdenes completas.</p></div> : (
            <ul className="bd-cards">
              {done.map((g) => {
                const n = sum(g, (x) => x.deliveries.length);
                return (
                  <li key={g[0].id} className="bd-card bd-card-done">
                    <div className="bd-card-top"><span className="bd-code">{codeOf(g)}</span><span className="pill" data-tone="success">Completa</span></div>
                    {productsOf(g)}
                    <p className="bd-result bd-ok"><IconCheck aria-hidden /> {fmtInt(sum(g, (x) => x.progress.good))} de {fmtInt(sum(g, (x) => x.progress.requested))} u. en {n} {n === 1 ? "entrega" : "entregas"}</p>
                    <div className="bd-card-actions"><Link className="btn" href={`/produccion/${g[0].id}`}>Ver la orden</Link></div>
                  </li>
                );
              })}
            </ul>
          ))}
        </>
      )}
    </div>
  );
}
