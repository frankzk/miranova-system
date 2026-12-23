import Link from "next/link";
import { IconCheck, IconPlus } from "@/components/icons";
import { CourtesyTag, UnitsBreakdown } from "@/components/units-breakdown";
import { ShipChecklist } from "@/components/ship-checklist";
import { PageHead } from "@/components/ui";
import { requireDispatch } from "@/lib/auth";
import { countryByCode } from "@/lib/countries";
import type { DispatchEntry } from "@/lib/envios";
import { dispatchBoard } from "@/lib/envios-data";
import { fmtInt } from "@/lib/format";
import { dayLabel } from "@/lib/transfers";
import "../bodega/bodega.css";
import "./envios.css";

export const metadata = { title: "Mis envíos" };

/** "14 dic" */
const shortDay = (d: string | null) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString("es-HN", { day: "numeric", month: "short", timeZone: "UTC" }).replace(/\./g, "") : "sin fecha");
const countryName = (c: string) => countryByCode(c)?.name ?? c;

/** Productos del traslado en pocas líneas: "250 u. Drenaje" y "y 2 más". */
function Products({ e }: { e: DispatchEntry }) {
  const shown = e.products.slice(0, 3);
  return (
    <ul className="bd-prods" aria-label="Productos">
      {shown.map((l) => (
        <li key={l.id}><span className="q">{fmtInt(l.qty)} u.</span> {l.name}{l.variant && <span className="bd-variant">{l.variant}</span>} <CourtesyTag name={l.name} qty={l.qty} courtesy={l.courtesy} /></li>
      ))}
      {e.products.length > shown.length && <li className="more">y {e.products.length - shown.length} más</li>}
      {e.products.length === 0 && <li className="more">Sin productos</li>}
    </ul>
  );
}

/**
 * La sección de quien despacha desde una bodega de origen: lo que arma y todavía no sale, lo que Miranova ya
 * repartió y falta enviar, lo que va en camino y lo que ya llegó.
 */
export default async function EnviosPage() {
  const user = await requireDispatch();
  const { origins, entries, pending } = await dispatchBoard(user.point_ids);
  const preparing = entries.filter((e) => e.status === "preparing");
  const transit = entries.filter((e) => e.status === "transit");
  const arrived = entries.filter((e) => e.status === "arrived").slice(0, 20);
  const many = origins.length > 1;
  // lo que ya puede salir y, aparte, lo que Miranova todavía está juntando en la bodega
  const ready = pending.filter((g) => g.rows.length > 0);
  const waiting = pending.flatMap((g) => g.waiting.map((w) => ({ ...w, country: g.country })));

  return (
    <div className="page page-narrow bd-page">
      <PageHead title="Mis envíos" sub={origins.length ? <>Salen de {origins.map((p) => p.name).join(" · ")}</> : "Sin bodega asignada"} />

      {origins.length === 0 ? (
        <section className="panel">
          <div className="empty">
            <h3>Todavía no tienes una bodega asignada</h3>
            <p>Avísale a Miranova para que le asigne tu bodega de origen a tu usuario. Cuando lo haga, aquí vas a ver lo que hay por enviar.</p>
          </div>
        </section>
      ) : (
        <>
          {preparing.length > 0 && (
            <section aria-labelledby="ev-prep-h">
              <h2 className="bd-h" id="ev-prep-h">Armados, todavía no salen <span className="c">{preparing.length}</span></h2>
              <ul className="bd-cards">
                {preparing.map((e) => {
                  const left = e.checks.filter((c) => !c.ok && c.id !== "eta").length;
                  return (
                    <li key={e.id} className="bd-card">
                      <div className="bd-card-top">
                        <span className="bd-code">{e.code}</span>
                        {left ? <span className="pill" data-tone="warning">{left === 1 ? "Falta 1 cosa" : `Faltan ${left} cosas`}</span> : <span className="pill" data-tone="success">Listo para enviar</span>}
                      </div>
                      <p className="bd-route">{many && <>De {e.origin} </>}{many ? "a" : "A"} <b>{countryName(e.dest_country)}</b> · {e.dests.map((d) => d.name).join(" · ") || "sin bodega"} · {fmtInt(e.units)} u.</p>
                      <Products e={e} />
                      {e.courtesy > 0 && <UnitsBreakdown total={e.units} courtesy={e.courtesy} />}
                      <ShipChecklist checks={e.checks.filter((c) => c.id !== "eta")} />
                      <Link className="btn btn-primary bd-cta" href={`/envios/${e.id}`}>{left ? "Completar y enviar" : "Marcar como enviado"}</Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          <section aria-labelledby="ev-pending-h">
            <h2 className="bd-h" id="ev-pending-h">Por enviar <span className="c">{ready.length}</span></h2>
            {ready.length === 0 ? (
              <div className="panel"><p className="bd-empty">No hay nada repartido por enviar desde tu bodega. Cuando Miranova reparta unidades a otro país, aparecen aquí para armar el traslado.</p></div>
            ) : (
              <ul className="bd-cards">
                {ready.map((g) => (
                  <li key={`${g.origin_id}>${g.country}`} className="bd-card">
                    <div className="bd-card-top">
                      <span className="ev-country">{countryName(g.country)}</span>
                      <span className="ev-count">{g.rows.length} {g.rows.length === 1 ? "producto" : "productos"} · {fmtInt(g.units)} u.</span>
                    </div>
                    {many && <p className="bd-route">Sale de {g.origin}</p>}
                    <ul className="bd-prods" aria-label={`Por enviar a ${countryName(g.country)}`}>
                      {g.rows.slice(0, 5).map((r) => (
                        <li key={r.source}><span className="q">{fmtInt(r.pending)} u.</span> {r.product} <CourtesyTag name={r.product} qty={r.pending} courtesy={r.courtesy} /> <span className="ev-from">· {r.from}</span></li>
                      ))}
                      {g.rows.length > 5 && <li className="more">y {g.rows.length - 5} más</li>}
                    </ul>
                    {g.courtesy > 0 && <UnitsBreakdown total={g.units} courtesy={g.courtesy} />}
                    <Link className="btn bd-cta" href={`/envios/nuevo?c=${g.country}&o=${g.origin_id}`}><IconPlus /> Armar traslado a {countryName(g.country)}</Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {waiting.length > 0 && (
            <section aria-labelledby="ev-wait-h">
              <h2 className="bd-h" id="ev-wait-h">Todavía no salen <span className="c">{waiting.length}</span></h2>
              <div className="panel">
                <p className="ev-wait-note">Se están juntando en la bodega. Pasan solos a «Por enviar» cuando esté todo.</p>
                <ul className="ev-waiting">
                  {waiting.map((w) => (
                    <li key={w.source}>
                      <span><b>{w.product}</b> <span className="ev-from">{fmtInt(w.pending)} u. a {countryName(w.country)}</span></span>
                      <span className="ev-reason">{w.reason}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </section>
          )}

          <section aria-labelledby="ev-transit-h">
            <h2 className="bd-h" id="ev-transit-h">En camino <span className="c">{transit.length}</span></h2>
            {transit.length === 0 ? (
              <div className="panel"><p className="bd-empty">Ningún traslado tuyo va en camino.</p></div>
            ) : (
              <ul className="bd-cards">
                {transit.map((e) => (
                  <li key={e.id} className="bd-card" data-late={e.late > 0 || undefined}>
                    <div className="bd-card-top">
                      <span className="bd-code">{e.code}</span>
                      {e.late > 0 ? <span className="pill" data-tone="danger">Demorado {e.late} {e.late === 1 ? "día" : "días"}</span> : <span className="pill" data-tone="info">En camino</span>}
                    </div>
                    <p className="bd-route">A <b>{countryName(e.dest_country)}</b>{e.carrier && <> · lo lleva {e.carrier}</>}</p>
                    <dl className="bd-facts">
                      <div><dt>Unidades</dt><dd>{fmtInt(e.units)}</dd></div>
                      <div><dt>Salió</dt><dd>{shortDay(e.shipped_at)}</dd></div>
                      <div><dt>Llega</dt><dd className={e.late > 0 ? "bd-bad" : undefined}>{shortDay(e.eta)}</dd></div>
                    </dl>
                    <ul className="ev-dests" aria-label="Bodegas de destino">
                      {e.dests.map((d) => (
                        <li key={d.id}>
                          <span>{d.name}</span>
                          {d.arrival ? <span className="bd-ok"><IconCheck aria-hidden /> llegó el {shortDay(d.arrival.arrived_at)} · {fmtInt(d.arrival.received)} de {fmtInt(d.units)} u.</span> : <span className="ev-wait">todavía no llega</span>}
                        </li>
                      ))}
                    </ul>
                    <div className="bd-card-actions">
                      <Link className="btn" href={`/envios/${e.id}`}>Ver envío</Link>
                      <Link className="btn btn-ghost" href={`/envios/${e.id}/comprobante`}>Comprobante</Link>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {arrived.length > 0 && (
            <section aria-labelledby="ev-done-h">
              <h2 className="bd-h" id="ev-done-h">Llegaron <span className="c">{arrived.length}</span></h2>
              <ul className="bd-cards">
                {arrived.map((e) => {
                  const got = e.dests.reduce((s, d) => s + (d.arrival?.received ?? 0), 0);
                  const lost = e.dests.reduce((s, d) => s + (d.arrival?.shortage ?? 0) + (d.arrival?.damaged ?? 0), 0);
                  const last = e.dests.map((d) => d.arrival?.arrived_at ?? "").sort().at(-1) || null;
                  return (
                    <li key={e.id} className="bd-card bd-card-done">
                      <div className="bd-card-top">
                        <span className="bd-code">{e.code}</span>
                        <span className="pill" data-tone="success">Llegó</span>
                      </div>
                      <p className="bd-route">A <b>{countryName(e.dest_country)}</b> · llegó el {dayLabel(last)}</p>
                      <p className={lost ? "bd-result bd-bad" : "bd-result bd-ok"}>{!lost && <IconCheck aria-hidden />} Recibieron {fmtInt(got)} de {fmtInt(e.units)} u.{lost ? " · con merma o dañadas" : ""}</p>
                      <div className="bd-card-actions"><Link className="btn" href={`/envios/${e.id}`}>Ver envío</Link></div>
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
