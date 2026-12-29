import Link from "next/link";
import { IconCheck, IconPlus } from "@/components/icons";
import { ShipChecklist } from "@/components/ship-checklist";
import { PageHead } from "@/components/ui";
import { FindBox, LightPill, ProductLine, StateTabs } from "@/components/warehouse-ui";
import { requireDispatch } from "@/lib/auth";
import { countryByCode } from "@/lib/countries";
import { dispatchDests, type DispatchEntry, type DispatchGroup } from "@/lib/envios";
import { dispatchBoard } from "@/lib/envios-data";
import { fmtInt, todayIn } from "@/lib/format";
import { productLook } from "@/lib/product-look";
import { shipLight, tentative } from "@/lib/schedule";
import { norm } from "@/lib/store-requests";
import { carriersFor, dayLabel } from "@/lib/transfers";
import "../bodega/bodega.css";
import "./envios.css";

export const metadata = { title: "Mis envíos" };

/** "14 dic" y "lun 14 dic" */
const shortDay = (d: string | null) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString("es-HN", { day: "numeric", month: "short", timeZone: "UTC" }).replace(/\./g, "") : "sin fecha");
const weekDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("es-HN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).replace(/[.,]/g, "");
const countryName = (c: string) => countryByCode(c)?.name ?? c;
const TABS = ["enviar", "armados", "camino", "llegaron", "espera"] as const;

/**
 * La sección de quien despacha desde una bodega de origen, un estado a la vez: lo que ya puede salir, lo que armó y
 * todavía no sale, lo que va en camino, lo que llegó y lo que todavía se está juntando en la bodega.
 */
export default async function EnviosPage({ searchParams }: { searchParams: Promise<{ ver?: string; q?: string }> }) {
  const [user, { ver, q = "" }] = await Promise.all([requireDispatch(), searchParams]);
  const { origins, entries, pending } = await dispatchBoard(user.point_ids);
  const today = todayIn(), many = origins.length > 1, find = norm(q);
  const hit = (...texts: (string | null)[]) => !find || texts.some((t) => norm(t ?? "").includes(find));
  const mine = (status: DispatchEntry["status"]) => entries.filter((e) => e.status === status && hit(e.code, ...e.products.map((p) => p.name)));
  const preparing = mine("preparing"), transit = mine("transit"), arrived = mine("arrived").slice(0, 40);
  const ready = pending.map((g) => ({ ...g, rows: g.rows.filter((r) => hit(r.product, r.code)) })).filter((g) => g.rows.length > 0);
  const waiting = pending.flatMap((g) => g.waiting.map((w) => ({ ...w, country: g.country }))).filter((w) => hit(w.product, w.code));
  const light = (g: DispatchGroup) => shipLight(g.rows.map((r) => r.ready_on).filter((d): d is string => !!d).sort()[0] ?? null, today);

  const tabs = [
    { id: "enviar", label: "Por enviar", count: ready.reduce((s, g) => s + g.rows.length, 0), late: ready.some((g) => light(g)?.ok === false) },
    { id: "armados", label: "Armados", count: preparing.length },
    { id: "camino", label: "En camino", count: transit.length, late: transit.some((e) => e.late > 0) },
    { id: "llegaron", label: "Llegaron", count: arrived.length },
    { id: "espera", label: "Todavía no salen", count: waiting.length },
  ];
  const tab = TABS.find((t) => t === ver) ?? (!ready.length && preparing.length ? "armados" : "enviar");
  const shown = tab === "enviar" ? ready.flatMap((g) => g.rows.map((r) => r.product)) : tab === "espera" ? waiting.map((w) => w.product)
    : (tab === "armados" ? preparing : tab === "camino" ? transit : arrived).flatMap((e) => e.products.filter((p) => !p.image_url).map((p) => p.name));
  const look = await productLook(shown);

  const products = (e: DispatchEntry) => (
    <div className="wh-prods">
      {e.products.map((p) => <ProductLine key={p.id} name={p.name} variant={p.variant} image={p.image_url ?? look(p.name).image} units={p.qty}>{e.dests.length > 1 && `a ${p.dest}`}</ProductLine>)}
      {e.products.length === 0 && <p className="bd-hint">Sin productos</p>}
    </div>
  );
  const places = (e: DispatchEntry) => e.dests.map((d) => d.name).join(" y ") || countryName(e.dest_country);
  const none = (text: string) => <div className="panel"><p className="bd-empty">{q ? `Nada con «${q}» aquí.` : text}</p></div>;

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
          <StateTabs tabs={tabs} current={tab} href={(id) => `/envios?${new URLSearchParams({ ver: id, ...(q ? { q } : {}) })}`} />
          <FindBox action="/envios" q={q} keep={{ ver: tab }} />

          {tab === "enviar" && (!ready.length ? none("No hay nada listo para enviar. Cuando la bodega termine de contar lo que llegó, aparece aquí para armar el traslado.") : (
            <ul className="bd-cards">
              {ready.map((g) => {
                const dests = [...new Set(g.rows.flatMap((r) => dispatchDests(g, r).slice(0, 1).map((d) => d.name)))];
                const since = g.rows.map((r) => r.ready_on ?? today).sort().at(-1)!, plan = tentative(g.country, today, since > today ? since : today);
                const carriers = carriersFor(g.country);
                return (
                  <li key={`${g.origin_id}>${g.country}`} className="bd-card">
                    <div className="bd-card-top">
                      <span className="ev-country">{dests.join(" y ") || countryName(g.country)}</span>
                      <LightPill light={light(g)} />
                    </div>
                    <p className="bd-route">{countryName(g.country)} · {g.rows.length} {g.rows.length === 1 ? "producto" : "productos"} · {fmtInt(g.rows.reduce((s, r) => s + r.pending, 0))} u.{many && ` · sale de ${g.origin}`}</p>
                    <div className="wh-prods">
                      {g.rows.map((r) => <ProductLine key={r.source} name={r.product} image={look(r.product).image} units={r.pending}>{[r.code, r.ready_on ? `listo desde el ${shortDay(r.ready_on)}` : r.from].filter(Boolean).join(" · ")}</ProductLine>)}
                    </div>
                    <p className="ev-plan">{carriers.length === 1 ? `${carriers[0]} lo recoge` : "Lo recogen"} hoy o el siguiente día de trabajo. Llegaría entre el <b>{weekDay(plan.from)}</b> y el <b>{weekDay(plan.to)}</b>.</p>
                    <Link className="btn btn-primary bd-cta" href={`/envios/nuevo?c=${g.country}&o=${g.origin_id}`}><IconPlus /> Armar traslado a {countryName(g.country)}</Link>
                  </li>
                );
              })}
            </ul>
          ))}

          {tab === "armados" && (!preparing.length ? none("No tienes traslados armados. Se arman desde «Por enviar».") : (
            <ul className="bd-cards">
              {preparing.map((e) => {
                const left = e.checks.filter((c) => !c.ok && c.id !== "eta").length;
                return (
                  <li key={e.id} className="bd-card">
                    <div className="bd-card-top">
                      <span className="bd-code">{e.code}</span>
                      {left ? <span className="pill" data-tone="warning">{left === 1 ? "Falta 1 cosa" : `Faltan ${left} cosas`}</span> : <span className="pill" data-tone="success">Listo para enviar</span>}
                    </div>
                    <p className="bd-route">A <b>{places(e)}</b> · {fmtInt(e.units)} u.{many && ` · de ${e.origin}`}</p>
                    {products(e)}
                    <ShipChecklist checks={e.checks.filter((c) => c.id !== "eta")} />
                    <Link className="btn btn-primary bd-cta" href={`/envios/${e.id}`}>{left ? "Completar y enviar" : "Marcar como enviado"}</Link>
                  </li>
                );
              })}
            </ul>
          ))}

          {tab === "camino" && (!transit.length ? none("Ningún traslado tuyo va en camino.") : (
            <ul className="bd-cards">
              {transit.map((e) => {
                const leaving = (e.shipped_at ?? "") > today;
                return (
                  <li key={e.id} className="bd-card" data-late={e.late > 0 || undefined}>
                    <div className="bd-card-top">
                      <span className="bd-code">{e.code}</span>
                      <LightPill light={e.late > 0 ? { ok: false, text: `Demorado ${e.late} ${e.late === 1 ? "día" : "días"}` } : { ok: true, text: leaving ? `Sale el ${shortDay(e.shipped_at)}` : "A tiempo" }} />
                    </div>
                    <p className="bd-route">A <b>{places(e)}</b>{e.carrier && <> · lo lleva {e.carrier}</>}</p>
                    {products(e)}
                    <dl className="bd-facts">
                      <div><dt>Unidades</dt><dd>{fmtInt(e.units)}</dd></div>
                      <div><dt>{leaving ? "Sale" : "Salió"}</dt><dd>{shortDay(e.shipped_at)}</dd></div>
                      <div><dt>Llega</dt><dd className={e.late > 0 ? "bd-bad" : undefined}>{shortDay(e.eta)}</dd></div>
                    </dl>
                    {e.dests.length > 1 && (
                      <ul className="ev-dests" aria-label="Bodegas de destino">
                        {e.dests.map((d) => (
                          <li key={d.id}>
                            <span>{d.name}</span>
                            {d.arrival ? <span className="bd-ok"><IconCheck aria-hidden /> llegó el {shortDay(d.arrival.arrived_at)} · {fmtInt(d.arrival.received)} de {fmtInt(d.units)} u.</span> : <span className="ev-wait">todavía no llega</span>}
                          </li>
                        ))}
                      </ul>
                    )}
                    <div className="bd-card-actions">
                      <Link className="btn" href={`/envios/${e.id}`}>Ver envío</Link>
                      <Link className="btn btn-ghost" href={`/envios/${e.id}/comprobante`}>Comprobante</Link>
                    </div>
                  </li>
                );
              })}
            </ul>
          ))}

          {tab === "llegaron" && (!arrived.length ? none("Todavía no llega ningún traslado tuyo.") : (
            <ul className="bd-cards">
              {arrived.map((e) => {
                const got = e.dests.reduce((s, d) => s + (d.arrival?.received ?? 0), 0);
                const missing = e.dests.reduce((s, d) => s + (d.arrival?.shortage ?? 0), 0), damaged = e.dests.reduce((s, d) => s + (d.arrival?.damaged ?? 0), 0);
                const last = e.dests.map((d) => d.arrival?.arrived_at ?? "").sort().at(-1) || null;
                return (
                  <li key={e.id} className="bd-card bd-card-done">
                    <div className="bd-card-top">
                      <span className="bd-code">{e.code}</span>
                      <span className="pill" data-tone="success">Llegó</span>
                    </div>
                    <p className="bd-route">A <b>{places(e)}</b> · llegó el {dayLabel(last)}</p>
                    {products(e)}
                    <p className={missing || damaged ? "bd-result bd-bad" : "bd-result bd-ok"}>{!missing && !damaged && <IconCheck aria-hidden />} Recibieron {fmtInt(got)} de {fmtInt(e.units)} u.{missing > 0 && ` · ${missing === 1 ? "falta" : "faltan"} ${fmtInt(missing)}`}{damaged > 0 && ` · ${fmtInt(damaged)} ${damaged === 1 ? "dañada" : "dañadas"}`}</p>
                    <div className="bd-card-actions"><Link className="btn" href={`/envios/${e.id}`}>Ver envío</Link></div>
                  </li>
                );
              })}
            </ul>
          ))}

          {tab === "espera" && (!waiting.length ? none("No hay nada esperando.") : (
            <div className="panel ev-waits">
              <p className="ev-wait-note">Todavía no se pueden armar. Pasan solos a «Por enviar» cuando esté todo.</p>
              <div className="wh-prods">
                {waiting.map((w) => <ProductLine key={w.source} name={w.product} image={look(w.product).image} units={w.pending}>{[w.code, `a ${countryName(w.country)}`, w.reason].filter(Boolean).join(" · ")}</ProductLine>)}
              </div>
            </div>
          ))}
        </>
      )}
    </div>
  );
}
