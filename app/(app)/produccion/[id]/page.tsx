import Link from "next/link";
import { notFound } from "next/navigation";
import { IconCheck, IconDownload } from "@/components/icons";
import { RemoveButton } from "@/components/import-forms";
import { OrderLines } from "@/components/order-lines";
import { SpecsView } from "@/components/product-specs-view";
import { ConfirmOrderForm, DeliveryForm, PromiseButton } from "@/components/production-forms";
import { PageHead } from "@/components/ui";
import { requireLab } from "@/lib/auth";
import { countryByCode } from "@/lib/countries";
import { fmtInt, todayIn } from "@/lib/format";
import { orderBase, orderPhotoUrl, sameOrder } from "@/lib/lab-purchases";
import { producesAt } from "@/lib/permissions";
import { hasLabSpecs } from "@/lib/product-specs";
import { countryAllocation, movedPromise, progressText, receptionText, replaceLines, sailText, visibleToLab } from "@/lib/production";
import { docsOf, getOrder, listLabOrders } from "@/lib/production-data";
import { orderDestinations } from "@/lib/request-supply-data";
import { dayLabel } from "@/lib/transfers";
import { listPoints } from "@/lib/transfers-data";
import { removeDelivery } from "../actions";
import "../../bodega/bodega.css";
import "../produccion.css";

export const metadata = { title: "Orden de producción" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Una orden vista por el laboratorio: qué se pidió, la ficha técnica, el reparto por país, las entregas que ya
 * hizo (con lo que contó la bodega) y el formulario para registrar la siguiente. Sin tiendas ni precios.
 */
export default async function LabOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const [user, { id }] = await Promise.all([requireLab(), params]);
  if (!UUID.test(id)) notFound();
  const order = await getOrder(id);
  if (!order || !producesAt(user, order.lab_point_id) || !visibleToLab(order, order.has_spec)) notFound();
  const [points, group] = await Promise.all([listPoints(), order.group_id ? listLabOrders(user.point_ids).then((all) => sameOrder(all, order)) : [order]]);
  const several = group.length > 1, place = group.findIndex((o) => o.id === order.id) + 1;
  const wait = group.some((o) => !o.confirmed_at) && group.every((o) => o.deliveries.length === 0);
  const photo = orderPhotoUrl(order), described = hasLabSpecs(order.specs ?? {}) || !!photo;
  const p = order.progress;
  const today = todayIn();
  const specs = docsOf(order, "spec");
  const dests = p.pending > 0 ? await orderDestinations(order, points) : [];
  const pointName = (pid: string) => points.find((x) => x.id === pid)?.name ?? "Bodega";
  const byCountry = countryAllocation(order.distribution);

  return (
    <div className="page page-narrow bd-page">
      <p className="bd-back"><Link href="/produccion">← Producción</Link></p>
      <PageHead
        title={<>{order.code ?? "Orden"} · {order.product}</>}
        sub={<>
          {several && `Producto ${place} de ${group.length} · `}Solicitada el {dayLabel(order.requested_at)}{order.promised_at && <> · prometida para el {dayLabel(order.promised_at)}{movedPromise(order) && ` (${movedPromise(order)})`}</>}
          {order.confirmed_at && <> · confirmada</>}
        </>}
        actions={p.complete ? undefined : <PromiseButton id={order.id} promised={order.promised_at ?? null} several={several} />}
      />

      {wait ? (
        <section className="bd-step pr-confirm" aria-labelledby="pr-confirm-h">
          <div className="bd-step-head"><h2 id="pr-confirm-h">Revisa y confirma {several ? orderBase(order.code) ?? "la orden" : "la orden"}</h2></div>
          <p className="bd-hint">{several ? `Son ${group.length} productos. Abre cada uno para ver sus características y su reparto.` : "Mira abajo las características, las unidades y el reparto."} Cuando la confirmes queda así: si Miranova necesita un cambio, te llega como una orden nueva.</p>
          {several && <OrderLines orders={group} current={order.id} base="/produccion" />}
          <ConfirmOrderForm id={order.id} />
        </section>
      ) : several && <nav className="pr-siblings" aria-label="Productos de esta orden"><OrderLines orders={group} current={order.id} base="/produccion" /></nav>}

      {p.to_replace > 0 && (
        <div className="banner" data-tone="danger" role="status">
          <span>
            <b>Aviso de Miranova: hay {fmtInt(p.to_replace)} {p.to_replace === 1 ? "unidad" : "unidades"} por reponer.</b>{" "}
            {replaceLines(order.deliveries).join(" · ")}. Es lo que contó la bodega al recibir; inclúyelas en tu siguiente entrega.
          </span>
        </div>
      )}

      <dl className="bd-facts bd-facts-wide">
        <div><dt>Pedidas</dt><dd>{fmtInt(p.requested)} u.</dd></div>
        {p.courtesy_dispatched > 0 && <div><dt>Cortesía entregada</dt><dd>{fmtInt(p.courtesy_dispatched)} u.</dd></div>}
        <div><dt>Recibidas buenas</dt><dd>{fmtInt(p.good)} u.</dd></div>
        {p.in_transit > 0 && <div><dt>En camino</dt><dd>{fmtInt(p.in_transit)} u.</dd></div>}
        <div><dt>Faltan por entregar</dt><dd className={p.to_replace ? "bd-bad" : undefined}>{p.complete ? "Nada" : `${fmtInt(p.pending)} u.`}</dd></div>
      </dl>

      <section className="bd-step" aria-labelledby="pr-spec">
        <div className="bd-step-head"><h2 id="pr-spec">Qué se pidió</h2></div>
        {described && <SpecsView name={order.product} specs={order.specs ?? {}} photo={photo} />}
        {!described && !specs.length && <p className="bd-hint">Ya has hecho este producto y la orden no trae características. Si te falta un dato, pregúntale a Miranova.</p>}
        {specs.map((d, i) => (
          <p className="pr-spec" key={d.id}>
            <a href={`/api/labs/doc/${d.id}`} target="_blank" rel="noreferrer">Ficha técnica{specs.length > 1 && ` ${i + 1}`}: {d.filename ?? "ver archivo"}</a>
            <a className="btn btn-sm" href={`/api/labs/doc/${d.id}?dl=1`}><IconDownload /> Descargar</a>
          </p>
        ))}
        {byCountry.length > 0 && (
          <>
            <p className="bd-hint">Cómo se reparte lo producido (si salen unidades de cortesía, Miranova las reparte sola):</p>
            <ul className="pr-alloc">
              {byCountry.map((c) => <li key={c.country}>{countryByCode(c.country)?.name ?? c.country} <b>{fmtInt(c.qty)}</b></li>)}
            </ul>
          </>
        )}
        {order.notes && <p className="bd-hint">Nota de Miranova: {order.notes}</p>}
      </section>

      {order.deliveries.length > 0 && (
        <section className="bd-step" aria-labelledby="pr-done">
          <div className="bd-step-head">
            <h2 id="pr-done">Entregas</h2>
            <span className="bd-hint">{progressText(p)}</span>
          </div>
          <ul className="pr-list-deliveries">
            {order.deliveries.map((d) => (
              <li key={d.id}>
                <div className="top">
                  <b>Entrega {d.number} · {fmtInt(d.qty)} u.{d.courtesy_qty > 0 && ` + ${fmtInt(d.courtesy_qty)} cortesía`}</b>
                  {d.reception ? <span className="pill" data-tone="success">Recibida</span> : <span className="pill" data-tone="info">{d.dispatched_at > today ? "Lista" : "En camino"}</span>}
                </div>
                <span className="sub">Lote {d.lot} · {fmtInt(d.boxes)} {d.boxes === 1 ? "caja" : "cajas"} · {sailText(d.dispatched_at, today).toLowerCase()} → {pointName(d.dest_point_id)}{d.transfer_id && " (directo)"}</span>
                {d.reception && (
                  <span className={d.reception.received < d.qty || d.reception.damaged > 0 ? "sub bd-bad" : "sub bd-ok"}>
                    {!(d.reception.received < d.qty || d.reception.damaged > 0) && <IconCheck aria-hidden />} La bodega contó: {receptionText(d)}
                  </span>
                )}
                <div className="acts">
                  <Link className="btn btn-sm" href={`/produccion/${order.id}/rotulo?e=${d.id}`}>Rótulo de las cajas</Link>
                  {!d.reception && !d.transfer_id && <RemoveButton action={removeDelivery} name="delivery_id" value={d.id} label="Quitar entrega" extra={{ id: order.id }} confirmText={`¿Quitar la entrega ${d.number}? Úsalo solo si la registraste por error.`} />}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {p.pending > 0 ? (
        <>
          <h2 className="bd-h">Registrar entrega</h2>
          <DeliveryForm orderId={order.id} pending={p.pending} dests={dests} labels />
        </>
      ) : (
        <div className="panel"><p className="bd-empty">{p.complete ? "Orden completa: ya no falta nada por entregar." : "Todo lo pedido ya va en camino. Si la bodega cuenta menos, lo que falte aparece aquí para reponer."}</p></div>
      )}
    </div>
  );
}
