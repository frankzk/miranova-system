import { redirect } from "next/navigation";
import { PageHead } from "@/components/ui";
import { ProductLine } from "@/components/warehouse-ui";
import { requireUser } from "@/lib/auth";
import { countryByCode } from "@/lib/countries";
import { fmtInt, todayIn } from "@/lib/format";
import { homeFor } from "@/lib/permissions";
import { countText, handCount, handSent, hubPoint, progressText, sailText, visibleToLab } from "@/lib/production";
import { listOrders } from "@/lib/production-data";
import { orderLook, productLook } from "@/lib/product-look";
import { dayLabel, joinCourtesy, plainName, totals, transferStatus } from "@/lib/transfers";
import { listPoints, listTransfers } from "@/lib/transfers-data";
import "../bodega/bodega.css";
import "../produccion/produccion.css";

export const metadata = { title: "Movimientos de la bodega" };

/**
 * Solo para ver: lo que pasa en la bodega de Guatemala, para quien recibe ahí y para quien despacha desde ahí.
 * La producción del laboratorio que viene, lo que la bodega ya recibió y los traslados que salen. Sin tiendas,
 * sin precios y sin botones: cada quien registra lo suyo en su sección.
 */
export default async function MovementsPage() {
  const user = await requireUser({ allowExternal: true });
  const points = await listPoints();
  const hub = hubPoint(points);
  const mine = (user.permissions.includes("bodega") || user.permissions.includes("envios")) && !!hub && user.point_ids.includes(hub.id);
  if (!mine || !hub) redirect(homeFor(user));
  const [orders, transfers] = await Promise.all([listOrders(), listTransfers()]);
  const name = (id: string | null | undefined) => points.find((p) => p.id === id)?.name ?? "—";
  // producción que viene: órdenes que el laboratorio ya ve y todavía no termina de entregar
  const coming = orders.filter((o) => visibleToLab(o, o.has_spec) && !o.progress.complete);
  const received = orders.flatMap((o) => o.deliveries.filter((d) => d.dest_point_id === hub.id && !d.transfer_id && d.reception).map((d) => ({ o, d })))
    .sort((a, b) => b.d.reception!.arrived_at.localeCompare(a.d.reception!.arrived_at)).slice(0, 30);
  const leaving = transfers.filter((t) => t.origin_id === hub.id && (t.status === "preparing" || t.status === "transit"));
  const [photo, look] = await Promise.all([orderLook([...coming, ...received.map((x) => x.o)]), productLook(leaving.flatMap((t) => t.items.filter((i) => !i.image_url).map((i) => i.name)))]);
  const today = todayIn();

  return (
    <div className="page page-narrow bd-page">
      <PageHead title="Movimientos de la bodega" sub={<>{hub.name} · solo para ver</>} />

      <section aria-labelledby="mv-coming">
        <h2 className="bd-h" id="mv-coming">Producción que viene <span className="c">{coming.length}</span></h2>
        {coming.length === 0 ? <div className="panel"><p className="bd-empty">No hay producción pendiente del laboratorio.</p></div> : (
          <ul className="bd-cards">
            {coming.map((o) => {
              const onWay = o.deliveries.filter((d) => d.dest_point_id === hub.id && !d.transfer_id && !d.reception);
              return (
                <li key={o.id} className="bd-card">
                  <div className="bd-card-top">
                    <span className="bd-code">{o.code ?? "Orden"}</span>
                    {onWay.length ? <span className="pill" data-tone="info">Viene en camino</span> : <span className="pill" data-tone="neutral">En producción</span>}
                  </div>
                  <ProductLine name={o.product} image={photo(o).image} units={o.progress.requested}>De {name(o.lab_point_id)}</ProductLine>
                  <dl className="bd-facts">
                    <div><dt>Pedidas</dt><dd>{fmtInt(o.progress.requested)}</dd></div>
                    <div><dt>Recibidas</dt><dd>{fmtInt(o.progress.good)}</dd></div>
                    <div><dt>Faltan</dt><dd>{fmtInt(o.progress.pending)}</dd></div>
                  </dl>
                  <p className="bd-hint">
                    {progressText(o.progress)}{o.promised_at && <> · prometida para el {dayLabel(o.promised_at)}</>}
                    {onWay.map((d) => <span key={d.id}> · entrega {d.number}: {fmtInt(handSent(d))} u., lote {d.lot}, {fmtInt(d.boxes)} cajas, {sailText(d.dispatched_at, today).toLowerCase()}</span>)}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section aria-labelledby="mv-received">
        <h2 className="bd-h" id="mv-received">Recibido del laboratorio <span className="c">{received.length}</span></h2>
        {received.length === 0 ? <div className="panel"><p className="bd-empty">Todavía no se ha recibido nada del laboratorio.</p></div> : (
          <ul className="bd-cards">
            {received.map(({ o, d }) => (
              <li key={d.id} className="bd-card bd-card-done">
                <div className="bd-card-top">
                  <span className="bd-code">{o.code ?? "Orden"} · entrega {d.number}</span>
                  {d.stocked_at ? <span className="pill" data-tone="success">Ingresado en Drop</span> : <span className="pill" data-tone="accent">Recibido</span>}
                </div>
                <ProductLine name={o.product} image={photo(o).image} units={handCount(d)!.good} unit="buenas">Llegó el {dayLabel(d.reception!.arrived_at)} · lote {d.lot}</ProductLine>
                <p className={handCount(d)!.replace > 0 ? "bd-result bd-bad" : "bd-result bd-ok"}>{countText(d)}</p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="mv-leaving">
        <h2 className="bd-h" id="mv-leaving">Traslados que salen <span className="c">{leaving.length}</span></h2>
        {leaving.length === 0 ? <div className="panel"><p className="bd-empty">No hay traslados preparándose ni en camino desde esta bodega.</p></div> : (
          <ul className="bd-cards">
            {leaving.map((t) => {
              const st = transferStatus(t.status);
              return (
                <li key={t.id} className="bd-card">
                  <div className="bd-card-top">
                    <span className="bd-code">{t.code}</span>
                    <span className="pill" data-tone={st.tone}>{st.label}</span>
                  </div>
                  <p className="bd-route">A <b>{countryByCode(t.dest_country)?.name ?? t.dest_country}</b>{t.carrier && <> · lo lleva {t.carrier}</>} · {fmtInt(totals(t.items).sent)} u.</p>
                  <div className="wh-prods">
                    {joinCourtesy(t.items).map(({ main: i, gifts }) => <ProductLine key={i.id} name={plainName(i.name)} variant={i.variant} image={i.image_url ?? look(i.name).image} units={gifts.reduce((s, x) => s + x.qty, i.qty)} />)}
                  </div>
                  <p className="bd-hint">{t.shipped_at ? `${sailText(t.shipped_at, today)}${t.eta ? ` · llega el ${dayLabel(t.eta)}` : ""}` : "Todavía no sale"}</p>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
