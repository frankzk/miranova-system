import Link from "next/link";
import { IconCheck } from "@/components/icons";
import { PageHead } from "@/components/ui";
import { requireBodega } from "@/lib/auth";
import { canCount, countSummary, receptionState, type BodegaEntry } from "@/lib/bodega";
import { listBodegaEntries } from "@/lib/bodega-data";
import { countryByCode } from "@/lib/countries";
import { fmtInt } from "@/lib/format";
import { importCountable, importCounted, importTotals, listHubImports } from "@/lib/bodega-imports";
import { canCountDelivery, hubPoint, receptionText } from "@/lib/production";
import { listHubDeliveries, type HubDelivery } from "@/lib/production-data";
import { dayLabel, hasIssues } from "@/lib/transfers";
import { listPoints } from "@/lib/transfers-data";
import "./bodega.css";

export const metadata = { title: "Mis recepciones" };

/** "14 dic" */
const shortDay = (d: string | null) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString("es-HN", { day: "numeric", month: "short", timeZone: "UTC" }).replace(/\./g, "") : "sin fecha");
const href = (e: BodegaEntry, receipt = false) => `/bodega/${e.transfer_id}${receipt ? "/comprobante" : ""}?b=${e.dest_id}`;

/** Productos de la entrada en una línea: "250 u. Drenaje · 120 u. Brasier y 2 más". */
function Products({ e }: { e: BodegaEntry }) {
  const shown = e.lines.slice(0, 3);
  return (
    <ul className="bd-prods" aria-label="Productos">
      {shown.map((l) => (
        <li key={l.id}><span className="q">{fmtInt(l.qty)} u.</span> {l.name}{l.variant && <span className="bd-variant">{l.variant}</span>}</li>
      ))}
      {e.lines.length > shown.length && <li className="more">y {e.lines.length - shown.length} más</li>}
    </ul>
  );
}

/**
 * La sección de la persona de una bodega: lo que viene en camino a su bodega y lo que ya recibió. A una bodega
 * de destino le llegan traslados; a la de Guatemala, las entregas del laboratorio.
 */
export default async function BodegaPage() {
  const user = await requireBodega();
  const [entries, points, lab] = await Promise.all([listBodegaEntries(user.point_ids), listPoints(), listHubDeliveries(user.point_ids)]);
  const mine = points.filter((p) => user.point_ids.includes(p.id));
  const pending = entries.filter((e) => !e.arrival);
  const received = entries.filter((e) => e.arrival).slice(0, 40);
  const many = mine.length > 1;
  // lo que entrega el laboratorio en su bodega (la de Guatemala)
  const labPending = lab.filter((x) => !x.delivery.reception);
  const labReceived = lab.filter((x) => x.delivery.reception).slice(0, 40);
  const pointName = (id: string) => points.find((p) => p.id === id)?.name ?? "Laboratorio";
  const labTitle = (x: HubDelivery) => `${x.order.code ?? "Orden"} · entrega ${x.delivery.number}`;
  // las importaciones que llegan a su país, si su bodega es la de Guatemala
  const hub = hubPoint(points);
  const imports = hub && user.point_ids.includes(hub.id) ? await listHubImports(hub.country) : [];
  const impPending = imports.filter((i) => !importCounted(i));
  const impReceived = imports.filter((i) => importCounted(i));

  return (
    <div className="page page-narrow bd-page">
      <PageHead
        title="Mis recepciones"
        sub={mine.length ? <>{mine.map((p) => `${p.name} (${countryByCode(p.country)?.name ?? p.country})`).join(" · ")}</> : "Sin bodega asignada"}
      />

      {mine.length === 0 ? (
        <section className="panel">
          <div className="empty">
            <h3>Todavía no tienes una bodega asignada</h3>
            <p>Avísale a Miranova para que le asigne tu bodega a tu usuario. Cuando lo haga, aquí vas a ver lo que viene en camino.</p>
          </div>
        </section>
      ) : (
        <>
          <section aria-labelledby="bd-pending-h">
            <h2 className="bd-h" id="bd-pending-h">Por recibir <span className="c">{pending.length + labPending.length + impPending.length}</span></h2>
            {pending.length + labPending.length + impPending.length === 0 ? (
              <div className="panel"><p className="bd-empty">No hay nada en camino a tu bodega.</p></div>
            ) : (
              <ul className="bd-cards">
                {labPending.map(({ order, delivery: d }) => (
                  <li key={d.id} className="bd-card">
                    <div className="bd-card-top">
                      <span className="bd-code">{labTitle({ order, delivery: d })}</span>
                      <span className="pill" data-tone="info">Del laboratorio</span>
                    </div>
                    <p className="bd-route">De {pointName(order.lab_point_id ?? "")}{many && <> a <b>{pointName(d.dest_point_id)}</b></>}</p>
                    <ul className="bd-prods" aria-label="Productos">
                      <li><span className="q">{fmtInt(d.qty)} u.</span> {order.product}</li>
                      {d.courtesy_qty > 0 && <li><span className="q">{fmtInt(d.courtesy_qty)} u.</span> de cortesía</li>}
                    </ul>
                    <dl className="bd-facts">
                      <div><dt>Lote</dt><dd>{d.lot}</dd></div>
                      <div><dt>Cajas</dt><dd>{fmtInt(d.boxes)}</dd></div>
                      <div><dt>Salió</dt><dd>{shortDay(d.dispatched_at)}</dd></div>
                    </dl>
                    <Link className="btn btn-primary bd-cta" href={`/bodega/entrega/${d.id}`}>Registrar lo que llegó</Link>
                  </li>
                ))}
                {impPending.map((i) => (
                  <li key={i.id} className="bd-card">
                    <div className="bd-card-top">
                      <span className="bd-code">{i.code}</span>
                      <span className="pill" data-tone="info">Importación</span>
                    </div>
                    <p className="bd-route">{i.status_label}{i.carrier && <> · la trae {i.carrier}</>}</p>
                    <ul className="bd-prods" aria-label="Productos">
                      {i.lines.slice(0, 3).map((l) => <li key={l.id}><span className="q">{fmtInt(l.qty)} u.</span> {l.name}</li>)}
                      {i.lines.length > 3 && <li className="more">y {i.lines.length - 3} más</li>}
                    </ul>
                    <dl className="bd-facts">
                      <div><dt>Unidades</dt><dd>{fmtInt(i.lines.reduce((s, l) => s + l.qty, 0))}</dd></div>
                      <div><dt>Productos</dt><dd>{i.lines.length}</dd></div>
                      <div><dt>Llega</dt><dd>{shortDay(i.eta)}</dd></div>
                    </dl>
                    <Link className="btn btn-primary bd-cta" href={`/bodega/importacion/${i.id}`}>Registrar lo que llegó</Link>
                  </li>
                ))}
                {pending.map((e) => (
                  <li key={`${e.transfer_id}:${e.dest_id}`} className="bd-card" data-late={e.late > 0 || undefined}>
                    <div className="bd-card-top">
                      <span className="bd-code">{e.code}</span>
                      {e.late > 0 ? <span className="pill" data-tone="danger">Demorado {e.late} {e.late === 1 ? "día" : "días"}</span> : <span className="pill" data-tone="info">En camino</span>}
                    </div>
                    <p className="bd-route">De {e.origin}{many && <> a <b>{e.dest}</b></>}{e.carrier && <> · lo lleva {e.carrier}</>}</p>
                    <Products e={e} />
                    <dl className="bd-facts">
                      <div><dt>Unidades</dt><dd>{fmtInt(e.totals.sent)}</dd></div>
                      <div><dt>Salió</dt><dd>{shortDay(e.shipped_at)}</dd></div>
                      <div><dt>Llega</dt><dd className={e.late > 0 ? "bd-bad" : undefined}>{shortDay(e.eta)}</dd></div>
                    </dl>
                    <Link className="btn btn-primary bd-cta" href={href(e)}>Registrar lo que llegó</Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="bd-done-h">
            <h2 className="bd-h" id="bd-done-h">Recibidos <span className="c">{received.length + labReceived.length + impReceived.length}</span></h2>
            {received.length + labReceived.length + impReceived.length === 0 ? (
              <div className="panel"><p className="bd-empty">Cuando registres una llegada, queda aquí con su comprobante.</p></div>
            ) : (
              <ul className="bd-cards">
                {labReceived.map(({ order, delivery: d }) => {
                  const r = d.reception!;
                  const issues = r.received < d.qty || r.damaged > 0;
                  return (
                    <li key={d.id} className="bd-card bd-card-done">
                      <div className="bd-card-top">
                        <span className="bd-code">{labTitle({ order, delivery: d })}</span>
                        {d.stocked_at ? <span className="pill" data-tone="success">Ingresado en Drop</span> : <span className="pill" data-tone="accent">Recibido</span>}
                      </div>
                      <p className="bd-route">{order.product} · llegó el {dayLabel(r.arrived_at)}</p>
                      <p className={issues ? "bd-result bd-bad" : "bd-result bd-ok"}>{!issues && <IconCheck aria-hidden />} {receptionText(d)}</p>
                      <div className="bd-card-actions">
                        <Link className="btn" href={`/bodega/entrega/${d.id}/comprobante`}>Ver comprobante</Link>
                        {canCountDelivery(d) && <Link className="btn btn-ghost" href={`/bodega/entrega/${d.id}`}>Corregir conteo</Link>}
                      </div>
                    </li>
                  );
                })}
                {impReceived.map((i) => {
                  const t = importTotals(i);
                  const issues = t.missing > 0 || t.damaged > 0;
                  return (
                    <li key={i.id} className="bd-card bd-card-done">
                      <div className="bd-card-top">
                        <span className="bd-code">{i.code}</span>
                        {importCountable(i) ? <span className="pill" data-tone="accent">Recibido</span> : <span className="pill" data-tone="success">Ingresado en Drop</span>}
                      </div>
                      <p className="bd-route">Importación · llegó el {dayLabel(i.arrived_at)}</p>
                      <p className={issues ? "bd-result bd-bad" : "bd-result bd-ok"}>
                        {!issues && <IconCheck aria-hidden />} {fmtInt(t.received)} de {fmtInt(t.ordered)} u.{t.missing ? ` · faltan ${fmtInt(t.missing)}` : ""}{t.damaged ? ` · ${fmtInt(t.damaged)} dañadas` : ""}
                      </p>
                      <div className="bd-card-actions">
                        <Link className="btn" href={`/bodega/importacion/${i.id}/comprobante`}>Ver comprobante</Link>
                        {importCountable(i) && <Link className="btn btn-ghost" href={`/bodega/importacion/${i.id}`}>Corregir conteo</Link>}
                      </div>
                    </li>
                  );
                })}
                {received.map((e) => {
                  const state = receptionState(e);
                  const issues = hasIssues(e.totals);
                  return (
                    <li key={`${e.transfer_id}:${e.dest_id}`} className="bd-card bd-card-done">
                      <div className="bd-card-top">
                        <span className="bd-code">{e.code}</span>
                        {state === "stocked" ? <span className="pill" data-tone="success">Ingresado en Drop</span> : <span className="pill" data-tone="accent">Recibido</span>}
                      </div>
                      <p className="bd-route">De {e.origin}{many && <> a <b>{e.dest}</b></>} · llegó el {dayLabel(e.arrival!.arrived_at)}</p>
                      <p className={issues ? "bd-result bd-bad" : "bd-result bd-ok"}>
                        {!issues && <IconCheck aria-hidden />} {fmtInt(e.totals.received)} de {fmtInt(e.totals.sent)} u. · {countSummary(e.totals)}
                      </p>
                      <div className="bd-card-actions">
                        <Link className="btn" href={href(e, true)}>Ver comprobante</Link>
                        {canCount(e.arrival) && <Link className="btn btn-ghost" href={href(e)}>Corregir conteo</Link>}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
