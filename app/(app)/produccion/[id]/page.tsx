import Link from "next/link";
import { notFound } from "next/navigation";
import { IconCheck, IconDownload } from "@/components/icons";
import { RemoveButton } from "@/components/import-forms";
import { LabDeliveryForm } from "@/components/lab-delivery";
import { SpecsView } from "@/components/product-specs-view";
import { ConfirmOrderForm, PromiseButton } from "@/components/production-forms";
import { PageHead } from "@/components/ui";
import { LightPill, ProductLine } from "@/components/warehouse-ui";
import { requireLab } from "@/lib/auth";
import { countryByCode } from "@/lib/countries";
import { fmtInt, todayIn } from "@/lib/format";
import { deliveryLines } from "@/lib/lab-delivery-data";
import { orderBase, sameOrder } from "@/lib/lab-purchases";
import { producesAt } from "@/lib/permissions";
import { orderLook } from "@/lib/product-look";
import { hasLabSpecs } from "@/lib/product-specs";
import { countryAllocation, handCount, movedPromise, progressText, receptionText, sailText, visibleToLab } from "@/lib/production";
import { docsOf, getOrder, listLabOrders, type Order } from "@/lib/production-data";
import { orderLight } from "@/lib/schedule";
import { dayLabel } from "@/lib/transfers";
import { listPoints } from "@/lib/transfers-data";
import { removeDelivery } from "../actions";
import "../../bodega/bodega.css";
import "../produccion.css";

export const metadata = { title: "Orden de producción" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Una orden vista por el laboratorio, completa: qué se pidió de cada producto con sus características y su reparto por
 * país, las entregas que ya hizo (con lo que contó la bodega), lo que hay que reponer y un solo formulario para registrar
 * la siguiente entrega de todo. Sin tiendas ni precios.
 */
export default async function LabOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const [user, { id }] = await Promise.all([requireLab(), params]);
  if (!UUID.test(id)) notFound();
  const order = await getOrder(id);
  if (!order || !producesAt(user, order.lab_point_id) || !visibleToLab(order, order.has_spec)) notFound();
  const [points, group] = await Promise.all([listPoints(), order.group_id ? listLabOrders(user.point_ids).then((all) => sameOrder(all, order)) : [order as Order]]);
  const [look, lines] = await Promise.all([orderLook(group), deliveryLines(order, points)]);
  const several = group.length > 1, code = (several ? orderBase(order.code) : order.code) ?? "Orden";
  const wait = group.some((o) => !o.confirmed_at) && group.every((o) => o.deliveries.length === 0);
  const today = todayIn();
  const sum = (f: (o: Order) => number) => group.reduce((s, o) => s + f(o), 0);
  const pending = sum((o) => o.progress.pending), replace = sum((o) => o.progress.to_replace), next = sum((o) => o.progress.replace_next);
  const complete = group.every((o) => o.progress.complete);
  const pointName = (pid: string) => points.find((x) => x.id === pid)?.name ?? "Bodega";
  const name = (c: string) => countryByCode(c)?.name ?? c;
  const light = orderLight(group, today);

  return (
    <div className="page page-narrow bd-page">
      <p className="bd-back"><Link href="/produccion">← Producción</Link></p>
      <PageHead
        title={several ? <>{code} · {group.length} productos</> : <>{code} · {order.product}</>}
        sub={<>
          Solicitada el {dayLabel(order.requested_at)}{order.promised_at && <> · prometida para el {dayLabel(order.promised_at)}{movedPromise(order) && ` (${movedPromise(order)})`}</>}
          {order.confirmed_at && <> · confirmada</>} <LightPill light={light} />
        </>}
        actions={complete ? undefined : <PromiseButton id={order.id} promised={order.promised_at ?? null} several={several} />}
      />

      {wait && (
        <section className="bd-step pr-confirm" aria-labelledby="pr-confirm-h">
          <div className="bd-step-head"><h2 id="pr-confirm-h">Revisa y confirma {several ? code : "la orden"}</h2></div>
          <p className="bd-hint">Mira abajo las características, las unidades y el reparto{several ? ` de los ${group.length} productos` : ""}. Cuando la confirmes queda así: si Miranova necesita un cambio, te llega como una orden nueva.</p>
          <ConfirmOrderForm id={order.id} />
        </section>
      )}

      {replace > 0 && (
        <section className="bd-step rp-owed" aria-labelledby="pr-owed">
          <div className="bd-step-head"><h2 id="pr-owed">Pendiente de reponer</h2><span className="wh-units bd-bad">{fmtInt(replace)} <small>u.</small></span></div>
          {group.flatMap((o) => o.deliveries.map((d) => ({ o, d, c: handCount(d) }))).filter((x) => x.c && x.c.replace > 0 && x.d.replace_mode !== "waived" && x.o.progress.to_replace > 0).map(({ o, d, c }) => (
            <ProductLine key={d.id} name={o.product} image={look(o).image} units={c!.replace}>
              Entrega {d.number}, lote {d.lot}: {[c!.missing && `faltaron ${fmtInt(c!.missing)}`, c!.damaged && `${fmtInt(c!.damaged)} ${c!.damaged === 1 ? "llegó dañada" : "llegaron dañadas"}`].filter(Boolean).join(" y ")}.{" "}
              <b className={d.replace_mode === "next" ? undefined : "bd-bad"}>{d.replace_mode === "now" ? "Urgente: Miranova las necesita ya." : d.replace_mode === "next" ? "Pueden ir en la siguiente orden." : "Miranova todavía decide para cuándo."}</b>
            </ProductLine>
          ))}
          <p className="bd-hint">Es lo que contó la bodega al recibir. {next === replace ? "Cuando las mandes, regístralas abajo o junto con otra orden." : "Regístralas abajo cuando las mandes."}</p>
        </section>
      )}

      {group.map((o) => {
        const p = o.progress, seen = look(o), specs = docsOf(o, "spec"), byCountry = countryAllocation(o.distribution);
        return (
          <section className="bd-step pr-asked" key={o.id} aria-label={o.product}>
            <ProductLine size="lg" name={o.product} image={seen.image} units={p.requested}>
              {several && <>{o.code} · </>}{p.complete ? <span className="bd-ok">Completa</span> : progressText(p)}
            </ProductLine>
            <SpecsView name={o.product} specs={seen.specs} photo={null} />
            {!hasLabSpecs(seen.specs) && !specs.length && <p className="bd-hint">Ya has hecho este producto y Miranova no guardó sus características. Si te falta un dato, pregúntale.</p>}
            {specs.map((d, i) => (
              <p className="pr-spec" key={d.id}>
                <a href={`/api/labs/doc/${d.id}`} target="_blank" rel="noreferrer">Ficha técnica{specs.length > 1 && ` ${i + 1}`}: {d.filename ?? "ver archivo"}</a>
                <a className="btn btn-sm" href={`/api/labs/doc/${d.id}?dl=1`}><IconDownload /> Descargar</a>
              </p>
            ))}
            {byCountry.length > 0 && <ul className="pr-alloc" aria-label="Reparto por país">{byCountry.map((c) => <li key={c.country}>{name(c.country)} <b>{fmtInt(c.qty)}</b></li>)}</ul>}
            {(p.good > 0 || p.courtesy_dispatched > 0 || p.waived > 0) && (
              <dl className="wh-counts">
                <div data-tone="good"><dt>Recibidas buenas, se cobran</dt><dd>{fmtInt(p.good)}</dd></div>
                {p.courtesy_dispatched > 0 && <div><dt>Cortesía, no se cobra</dt><dd>{fmtInt(p.courtesy_received || p.courtesy_dispatched)}</dd></div>}
                {p.to_replace > 0 && <div data-tone="bad"><dt>Por reponer</dt><dd>{fmtInt(p.to_replace)}</dd></div>}
                {p.waived > 0 && <div><dt>Ya no se cobran</dt><dd>{fmtInt(p.waived)}</dd></div>}
              </dl>
            )}
            {o.notes && <p className="bd-hint">Nota de Miranova: {o.notes}</p>}
          </section>
        );
      })}

      {group.some((o) => o.deliveries.length > 0) && (
        <section className="bd-step" aria-labelledby="pr-done">
          <div className="bd-step-head"><h2 id="pr-done">Entregas</h2></div>
          <ul className="pr-list-deliveries">
            {group.flatMap((o) => o.deliveries.map((d) => ({ o, d }))).sort((a, b) => b.d.created_at.localeCompare(a.d.created_at)).map(({ o, d }) => {
              const bad = !!d.reception && (d.reception.received < d.qty || d.reception.damaged > 0);
              return (
                <li key={d.id}>
                  <div className="top">
                    <b>{several && `${o.product} · `}Entrega {d.number} · {fmtInt(d.qty)} u.{d.courtesy_qty > 0 && ` + ${fmtInt(d.courtesy_qty)} cortesía`}</b>
                    {d.reception ? <span className="pill" data-tone="success">Recibida</span> : <span className="pill" data-tone="info">{d.dispatched_at > today ? "Lista" : d.landed_at ? "Llegó, falta contarla" : "En camino"}</span>}
                  </div>
                  <span className="sub">Lote {d.lot} · {fmtInt(d.boxes)} {d.boxes === 1 ? "caja" : "cajas"} · {sailText(d.dispatched_at, today).toLowerCase()} → {pointName(d.dest_point_id)}{d.transfer_id && " (directo)"}{(d.through_qty ?? 0) > 0 && ` · ${fmtInt(d.through_qty!)} siguen a El Salvador`}</span>
                  {d.partial_reason && <span className="sub">El pedido salió incompleto: {d.partial_reason}</span>}
                  {d.reception && <span className={bad ? "sub bd-bad" : "sub bd-ok"}>{!bad && <IconCheck aria-hidden />} La bodega contó: {receptionText(d)}</span>}
                  <div className="acts">
                    <Link className="btn btn-sm" href={`/produccion/${o.id}/rotulo?e=${d.id}`}>Rótulo de las cajas</Link>
                    {!d.reception && !d.transfer_id && <RemoveButton action={removeDelivery} name="delivery_id" value={d.id} label="Quitar entrega" extra={{ id: o.id }} confirmText={`¿Quitar la entrega ${d.number} de ${o.product}? Úsalo solo si la registraste por error.`} />}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {pending > 0 ? (
        <>
          <h2 className="bd-h">Registrar entrega</h2>
          <LabDeliveryForm key={lines.map((l) => `${l.id}:${l.plan.pending}`).join()} orderId={order.id} lines={lines} labels />
        </>
      ) : (
        <div className="panel"><p className="bd-empty">{complete ? "Orden completa: ya no falta nada por entregar." : "Todo lo pedido ya va en camino. Si la bodega cuenta menos, lo que falte aparece aquí para reponer."}</p></div>
      )}
    </div>
  );
}
