import Link from "next/link";
import { LandedButton } from "@/components/lab-reception";
import { PageHead } from "@/components/ui";
import { CountFacts, FindBox, LightPill, ProductLine, StateTabs } from "@/components/warehouse-ui";
import { requireBodega } from "@/lib/auth";
import { canCount, lineMissing, lineReplace, receptionState, type BodegaEntry } from "@/lib/bodega";
import { listBodegaEntries } from "@/lib/bodega-data";
import { importCountable, importCounted, importTotals, listHubImports, type HubImport } from "@/lib/bodega-imports";
import { countryByCode } from "@/lib/countries";
import { fmtInt, todayIn } from "@/lib/format";
import { orderBase } from "@/lib/lab-purchases";
import { orderLook, productLook } from "@/lib/product-look";
import { canCountDelivery, handCount, handSent, hubOwed, hubPoint, replaceMode, type HandCount } from "@/lib/production";
import { incompleteOrder, listHubDeliveries, listOrders, orderKey, type HubDelivery, type Order } from "@/lib/production-data";
import { countLight, localDay } from "@/lib/schedule";
import { norm } from "@/lib/store-requests";
import { dayLabel, shortPlace } from "@/lib/transfers";
import { listPoints } from "@/lib/transfers-data";
import "./bodega.css";

export const metadata = { title: "Mis recepciones" };

/** "14 dic" */
const shortDay = (d: string | null) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString("es-HN", { day: "numeric", month: "short", timeZone: "UTC" }).replace(/\./g, "") : "sin fecha");
const href = (e: BodegaEntry, receipt = false) => `/bodega/${e.transfer_id}${receipt ? "/comprobante" : ""}?b=${e.dest_id}`;
const TABS = ["recibir", "recibidos", "drop", "pendientes"] as const;
type Tab = (typeof TABS)[number];

const sumCounts = (list: readonly HandCount[]): HandCount => list.reduce((t, c) => ({
  sent: t.sent + c.sent, through: t.through + c.through, received: t.received + c.received, damaged: t.damaged + c.damaged, missing: t.missing + c.missing, extra: t.extra + c.extra, good: t.good + c.good, replace: t.replace + c.replace,
}), { sent: 0, through: 0, received: 0, damaged: 0, missing: 0, extra: 0, good: 0, replace: 0 });
const asCount = (sent: number, received: number, damaged: number, missing: number): HandCount => ({ sent, through: 0, received, damaged, missing, extra: Math.max(0, received - sent), good: Math.max(0, received - damaged), replace: missing + damaged });

/** Lo que le falta a una orden que ya entregó algo en esta bodega: productos que no han llegado y lo que hay que reponer. */
type Owed = { key: string; code: string; lab: string; reason: string | null; rows: { order: Order; missing: number; replace: number; next: number; open: number }[] };

/**
 * La sección de la persona de una bodega, un estado a la vez: lo que viene en camino, lo que ya contó, lo que ya entró a
 * Drop y, en la de Guatemala, lo que el laboratorio todavía debe. A una bodega de destino le llegan traslados; a la de
 * Guatemala, las entregas del laboratorio y las importaciones de su país.
 */
export default async function BodegaPage({ searchParams }: { searchParams: Promise<{ ver?: string; q?: string }> }) {
  const [user, { ver, q = "" }] = await Promise.all([requireBodega(), searchParams]);
  const [entries, points, lab] = await Promise.all([listBodegaEntries(user.point_ids), listPoints(), listHubDeliveries(user.point_ids)]);
  const mine = points.filter((p) => user.point_ids.includes(p.id));
  const many = mine.length > 1, today = todayIn();
  const pointName = (id: string | null | undefined, fallback = "el laboratorio") => points.find((p) => p.id === id)?.name ?? fallback;
  // las importaciones que llegan a su país, si su bodega es la de Guatemala
  const hub = hubPoint(points), isHub = !!hub && user.point_ids.includes(hub.id);
  const imports = isHub ? await listHubImports(hub.country) : [];

  const find = norm(q);
  const hit = (...texts: (string | null | undefined)[]) => !find || texts.some((t) => norm(t ?? "").includes(find));
  // una orden con varios productos se recibe junta: una tarjeta por orden (y, ya contada, por conteo)
  const group = (list: HubDelivery[], key: (x: HubDelivery) => string) => [...list.reduce((m, x) => m.set(key(x), [...(m.get(key(x)) ?? []), x]), new Map<string, HubDelivery[]>()).values()].filter((g) => g.some((x) => hit(x.order.product, x.order.code)));
  const counted = (list: HubDelivery[]) => group(list, (x) => `${orderKey(x.order)}|${x.delivery.received_logged_at ?? x.delivery.received_at}|${x.delivery.dest_point_id}`);
  const trHit = (e: BodegaEntry) => hit(e.code, ...e.lines.map((l) => l.name)), impHit = (i: HubImport) => hit(i.code, ...i.lines.map((l) => l.name));
  const gotLab = lab.filter((x) => x.delivery.reception), gotImp = imports.filter((i) => importCounted(i) && impHit(i)), gotTr = entries.filter((e) => e.arrival && trHit(e));

  const recibir = { lab: group(lab.filter((x) => !x.delivery.reception), (x) => `${orderKey(x.order)}|${x.delivery.dest_point_id}`), imp: imports.filter((i) => !importCounted(i) && impHit(i)), tr: entries.filter((e) => !e.arrival && trHit(e)) };
  const recibidos = { lab: counted(gotLab.filter((x) => !x.delivery.stocked_at)), imp: gotImp.filter((i) => importCountable(i)), tr: gotTr.filter((e) => receptionState(e) !== "stocked") };
  const drop = { lab: counted(gotLab.filter((x) => x.delivery.stocked_at)).slice(0, 40), imp: gotImp.filter((i) => !importCountable(i)).slice(0, 40), tr: gotTr.filter((e) => receptionState(e) === "stocked").slice(0, 40) };
  const size = (x: { lab: unknown[]; imp: unknown[]; tr: unknown[] }) => x.lab.length + x.imp.length + x.tr.length;

  // lo que el laboratorio debe de las órdenes que ya empezaron a llegar a esta bodega
  const pendientes: Owed[] = [];
  if (isHub && lab.length) {
    const all = await listOrders();
    for (const g of group(lab, (x) => orderKey(x.order))) {
      const lack = await incompleteOrder(g[0].order, all);
      const siblings = all.filter((o) => orderKey(o) === orderKey(g[0].order) && o.status !== "cancelled");
      const rows = siblings.map((order) => ({ order, ...hubOwed(order), next: order.progress.replace_next, open: order.progress.replace_open })).filter((r) => r.missing > 0 || r.replace > 0);
      if (rows.length) pendientes.push({ key: orderKey(g[0].order), code: orderBase(g[0].order.code) ?? "Orden", lab: shortPlace(pointName(g[0].order.lab_point_id)), reason: lack?.reason ?? null, rows });
    }
  }

  const lights = new Map(recibir.lab.map((g) => [g[0].delivery.id, g.map((x) => countLight(x.delivery, today)).sort((a, b) => Number(a?.ok ?? 2) - Number(b?.ok ?? 2))[0] ?? null]));
  const tabs = [
    { id: "recibir", label: "Por recibir", count: size(recibir), late: [...lights.values()].some((l) => l && !l.ok) || recibir.tr.some((e) => e.late > 0) },
    { id: "recibidos", label: "Recibidos", count: size(recibidos) },
    { id: "drop", label: "Ingresados a Drop", count: size(drop) },
    ...(isHub ? [{ id: "pendientes", label: "Pendientes", count: pendientes.length }] : []),
  ];
  const tab: Tab = tabs.find((t) => t.id === ver)?.id as Tab ?? "recibir";

  // la foto de cada producto que se muestra
  const labShown = tab === "pendientes" ? pendientes.flatMap((p) => p.rows.map((r) => r.order)) : tab === "recibir" ? recibir.lab.flat().map((x) => x.order) : (tab === "drop" ? drop : recibidos).lab.flat().map((x) => x.order);
  const rest = tab === "recibir" ? recibir : tab === "drop" ? drop : recibidos;
  const [labLook, look] = await Promise.all([orderLook(labShown), productLook(tab === "pendientes" ? [] : [...rest.imp.flatMap((i) => i.lines.map((l) => l.name)), ...rest.tr.flatMap((e) => e.lines.filter((l) => !l.image_url).map((l) => l.name))])]);

  const done = (x: typeof recibidos, empty: string) => size(x) === 0 ? <div className="panel"><p className="bd-empty">{q ? `Nada con «${q}» aquí.` : empty}</p></div> : (
    <ul className="bd-cards">
      {x.lab.map((g) => {
        const { order, delivery: d } = g[0], counts = g.map((y) => handCount(y.delivery)!), total = sumCounts(counts);
        const other = g.slice(1).map((y) => y.delivery.id);
        return (
          <li key={d.id} className="bd-card bd-card-done">
            <div className="bd-card-top">
              <span className="bd-code">{g.length > 1 ? orderBase(order.code) ?? "Orden" : `${order.code ?? "Orden"} · entrega ${d.number}`}</span>
              {d.stocked_at ? <span className="pill" data-tone="success">Ingresado en Drop</span> : <span className="pill" data-tone="accent">Recibido</span>}
            </div>
            <p className="bd-route">De {shortPlace(pointName(order.lab_point_id))}{many && <> a <b>{pointName(d.dest_point_id)}</b></>} · llegó el {dayLabel(d.reception!.arrived_at)} · se contó el {dayLabel(d.counted_on ?? d.reception!.arrived_at)}</p>
            <div className="wh-prods">
              {g.map((y, i) => (
                <ProductLine key={y.delivery.id} name={y.order.product} image={labLook(y.order).image} units={counts[i].good} unit="buenas">
                  {g.length > 1 && <Diff c={counts[i]} />}lote {y.delivery.lot} · {fmtInt(y.delivery.boxes)} {y.delivery.boxes === 1 ? "caja" : "cajas"}{counts[i].through > 0 && ` · ${fmtInt(counts[i].through)} siguen a El Salvador`}
                </ProductLine>
              ))}
            </div>
            <CountFacts c={total} sentBy={shortPlace(pointName(order.lab_point_id))} at={shortPlace(pointName(d.dest_point_id, "la bodega"))} />
            <div className="bd-card-actions">
              <Link className="btn" href={`/bodega/entrega/${d.id}/comprobante${other.length ? `?con=${other.join(",")}` : ""}`}>Ver comprobante</Link>
              {g.length === 1 && canCountDelivery(d) && <Link className="btn btn-ghost" href={`/bodega/entrega/${d.id}`}>Corregir conteo</Link>}
              {g.length > 1 && canCountDelivery(d) && g.map((y) => <Link key={y.delivery.id} className="btn btn-ghost" href={`/bodega/entrega/${y.delivery.id}`}>Corregir {y.order.product}</Link>)}
            </div>
          </li>
        );
      })}
      {x.imp.map((i) => {
        const t = importTotals(i);
        return (
          <li key={i.id} className="bd-card bd-card-done">
            <div className="bd-card-top">
              <span className="bd-code">{i.code}</span>
              {importCountable(i) ? <span className="pill" data-tone="accent">Recibido</span> : <span className="pill" data-tone="success">Ingresado en Drop</span>}
            </div>
            <p className="bd-route">Importación · llegó el {dayLabel(i.arrived_at)}</p>
            <div className="wh-prods">
              {i.lines.map((l) => { const c = asCount(l.qty, l.received_qty ?? 0, l.damaged_qty, Math.max(0, l.qty - (l.received_qty ?? 0))); return <ProductLine key={l.id} name={l.name} image={look(l.name).image} units={c.good} unit="buenas">{i.lines.length > 1 && <Diff c={c} />}</ProductLine>; })}
            </div>
            <CountFacts c={asCount(t.ordered, t.received, t.damaged, t.missing)} sentBy="el proveedor" at={shortPlace(hub?.name ?? "la bodega")} replace="Con problema" />
            <div className="bd-card-actions">
              <Link className="btn" href={`/bodega/importacion/${i.id}/comprobante`}>Ver comprobante</Link>
              {importCountable(i) && <Link className="btn btn-ghost" href={`/bodega/importacion/${i.id}`}>Corregir conteo</Link>}
            </div>
          </li>
        );
      })}
      {x.tr.map((e) => (
        <li key={`${e.transfer_id}:${e.dest_id}`} className="bd-card bd-card-done">
          <div className="bd-card-top">
            <span className="bd-code">{e.code}</span>
            {receptionState(e) === "stocked" ? <span className="pill" data-tone="success">Ingresado en Drop</span> : <span className="pill" data-tone="accent">Recibido</span>}
          </div>
          <p className="bd-route">De {shortPlace(e.origin)}{many && <> a <b>{e.dest}</b></>} · llegó el {dayLabel(e.arrival!.arrived_at)}</p>
          <div className="wh-prods">
            {e.lines.map((l) => { const c = asCount(l.qty, l.received_qty ?? 0, l.damaged_qty, lineMissing(l) ?? 0); return <ProductLine key={l.id} name={l.name} variant={l.variant} image={l.image_url ?? look(l.name).image} units={c.good} unit="buenas">{e.lines.length > 1 && <Diff c={c} />}</ProductLine>; })}
          </div>
          <CountFacts c={asCount(e.totals.sent, e.totals.received, e.totals.damaged, e.lines.reduce((s, l) => s + (lineReplace(l) ?? 0) - l.damaged_qty, 0))} sentBy={shortPlace(e.origin)} at={shortPlace(e.dest)} replace="Con problema" />
          <div className="bd-card-actions">
            <Link className="btn" href={href(e, true)}>Ver comprobante</Link>
            {canCount(e.arrival) && <Link className="btn btn-ghost" href={href(e)}>Corregir conteo</Link>}
          </div>
        </li>
      ))}
    </ul>
  );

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
          <StateTabs tabs={tabs} current={tab} href={(id) => `/bodega?${new URLSearchParams({ ver: id, ...(q ? { q } : {}) })}`} />
          <FindBox action="/bodega" q={q} keep={{ ver: tab }} />

          {tab === "recibir" && (size(recibir) === 0 ? (
            <div className="panel"><p className="bd-empty">{q ? `Nada con «${q}» por recibir.` : "No hay nada en camino a tu bodega."}</p></div>
          ) : (
            <ul className="bd-cards">
              {recibir.lab.map((g) => {
                const { order, delivery: d } = g[0];
                const days = [...new Set(g.map((x) => x.delivery.dispatched_at))].sort();
                const light = lights.get(d.id) ?? null, through = g.reduce((s, x) => s + (x.delivery.through_qty ?? 0), 0);
                const landed = g.every((x) => x.delivery.landed_at) ? localDay(d.landed_at!) : null, reason = g.find((x) => x.delivery.partial_reason)?.delivery.partial_reason;
                return (
                  <li key={d.id} className="bd-card" data-late={(light && !light.ok) || undefined}>
                    <div className="bd-card-top">
                      <span className="bd-code">{g.length > 1 ? orderBase(order.code) ?? "Orden" : `${order.code ?? "Orden"} · entrega ${d.number}`}</span>
                      <LightPill light={light} />
                    </div>
                    <p className="bd-route">De {shortPlace(pointName(order.lab_point_id))}{many && <> a <b>{pointName(d.dest_point_id)}</b></>}{landed && ` · llegó el ${shortDay(landed)}, falta contarlo`}</p>
                    <div className="wh-prods">
                      {g.map((x) => <ProductLine key={x.delivery.id} name={x.order.product} image={labLook(x.order).image} units={handSent(x.delivery)}>lote {x.delivery.lot} · {fmtInt(x.delivery.boxes)} {x.delivery.boxes === 1 ? "caja" : "cajas"}</ProductLine>)}
                    </div>
                    {reason && <p className="bd-result bd-bad">El pedido viene incompleto: {reason}</p>}
                    <dl className="bd-facts">
                      <div><dt>Para contar</dt><dd>{fmtInt(g.reduce((s, x) => s + handSent(x.delivery), 0))} u.</dd></div>
                      {through > 0 && <div><dt>Siguen a El Salvador</dt><dd>{fmtInt(through)} u., sin contar</dd></div>}
                      <div><dt>{days[0] > today ? "Sale" : "Salió"}</dt><dd>{days.length > 1 ? `${shortDay(days[0])} y ${shortDay(days.at(-1)!)}` : shortDay(days[0])}</dd></div>
                    </dl>
                    <Link className="btn btn-primary bd-cta" href={`/bodega/entrega/${d.id}`}>{g.length > 1 ? "Contar lo que llegó" : "Registrar lo que llegó"}</Link>
                    {!landed && days[0] <= today && <LandedButton ids={g.map((x) => x.delivery.id)} />}
                  </li>
                );
              })}
              {recibir.imp.map((i) => (
                <li key={i.id} className="bd-card">
                  <div className="bd-card-top">
                    <span className="bd-code">{i.code}</span>
                    <span className="pill" data-tone="info">Importación</span>
                  </div>
                  <p className="bd-route">{i.status_label}{i.carrier && <> · la trae {i.carrier}</>}</p>
                  <div className="wh-prods">{i.lines.map((l) => <ProductLine key={l.id} name={l.name} image={look(l.name).image} units={l.qty} />)}</div>
                  <dl className="bd-facts">
                    <div><dt>Unidades</dt><dd>{fmtInt(i.lines.reduce((s, l) => s + l.qty, 0))}</dd></div>
                    <div><dt>Productos</dt><dd>{i.lines.length}</dd></div>
                    <div><dt>Llega</dt><dd>{shortDay(i.eta)}</dd></div>
                  </dl>
                  <Link className="btn btn-primary bd-cta" href={`/bodega/importacion/${i.id}`}>Registrar lo que llegó</Link>
                </li>
              ))}
              {recibir.tr.map((e) => (
                <li key={`${e.transfer_id}:${e.dest_id}`} className="bd-card" data-late={e.late > 0 || undefined}>
                  <div className="bd-card-top">
                    <span className="bd-code">{e.code}</span>
                    {(e.eta ?? e.shipped_at) && <LightPill light={e.late > 0 ? { ok: false, text: `Demorado ${e.late} ${e.late === 1 ? "día" : "días"}` } : { ok: true, text: "A tiempo" }} />}
                  </div>
                  <p className="bd-route">De {shortPlace(e.origin)}{many && <> a <b>{e.dest}</b></>}{e.carrier && <> · lo lleva {e.carrier}</>}</p>
                  <div className="wh-prods">{e.lines.map((l) => <ProductLine key={l.id} name={l.name} variant={l.variant} image={l.image_url ?? look(l.name).image} units={l.qty} />)}</div>
                  <dl className="bd-facts">
                    <div><dt>Unidades</dt><dd>{fmtInt(e.totals.sent)}</dd></div>
                    <div><dt>{e.shipped_at && e.shipped_at > today ? "Sale" : "Salió"}</dt><dd>{shortDay(e.shipped_at)}</dd></div>
                    <div><dt>Llega</dt><dd className={e.late > 0 ? "bd-bad" : undefined}>{shortDay(e.eta)}</dd></div>
                  </dl>
                  <Link className="btn btn-primary bd-cta" href={href(e)}>Registrar lo que llegó</Link>
                </li>
              ))}
            </ul>
          ))}

          {tab === "recibidos" && <><p className="bd-hint bd-h-hint">Ya los contaste. Falta que entren a Drop: hasta entonces puedes corregir tu conteo.</p>{done(recibidos, "Lo que registres queda aquí hasta que entre a Drop.")}</>}
          {tab === "drop" && <><p className="bd-hint bd-h-hint">Fin del proceso: ya están en el inventario de Drop.</p>{done(drop, "Todavía no entra nada a Drop.")}</>}

          {tab === "pendientes" && (
            <>
              <p className="bd-hint bd-h-hint">Lo que falta de los pedidos que ya empezaron a llegar: lo que el laboratorio no ha mandado y lo que tiene que reponer.</p>
              {pendientes.length === 0 ? <div className="panel"><p className="bd-empty">{q ? `Nada con «${q}» pendiente.` : "No falta nada: todo lo pedido llegó en buen estado."}</p></div> : (
                <ul className="bd-cards">
                  {pendientes.map((p) => (
                    <li key={p.key} className="bd-card">
                      <div className="bd-card-top"><span className="bd-code">{p.code}</span><span className="pill" data-tone="warning">Incompleto</span></div>
                      <p className="bd-route">De {p.lab}{p.reason && <> · motivo: «{p.reason}»</>}</p>
                      <div className="wh-prods">
                        {p.rows.map((r) => (
                          <ProductLine key={r.order.id} name={r.order.product} image={labLook(r.order).image} aside={<span className="wh-units bd-bad">{fmtInt(r.missing + r.replace)} <small>u.</small></span>}>
                            {[r.missing > 0 && `${fmtInt(r.missing)} que no han llegado`, r.replace > 0 && `${fmtInt(r.replace)} por reponer (${r.open >= r.replace ? "Miranova decide si ya o en la siguiente orden" : replaceMode(r.next >= r.replace ? "next" : "now")!.say})`].filter(Boolean).join(" · ")}
                          </ProductLine>
                        ))}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}

/** Lo que faltó y lo dañado de un producto, en rojo, cuando la entrada trae varios. */
function Diff({ c }: { c: HandCount }) {
  const parts = [c.missing && `${c.missing === 1 ? "falta" : "faltan"} ${fmtInt(c.missing)}`, c.damaged && `${fmtInt(c.damaged)} ${c.damaged === 1 ? "dañada" : "dañadas"}`].filter(Boolean);
  return parts.length ? <><span className="bd-bad">{parts.join(" y ")}</span> · </> : null;
}
