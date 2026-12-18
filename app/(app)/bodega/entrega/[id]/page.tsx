import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { LabReceptionForm } from "@/components/production-forms";
import { PageHead } from "@/components/ui";
import { requireBodega } from "@/lib/auth";
import { fmtInt } from "@/lib/format";
import { canCountDelivery } from "@/lib/production";
import { docsOf, getHubDelivery } from "@/lib/production-data";
import { dayLabel } from "@/lib/transfers";
import { listPoints } from "@/lib/transfers-data";
import "../../bodega.css";
import "../../../produccion/produccion.css";

export const metadata = { title: "Recibir entrega" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Una entrega del laboratorio vista desde la bodega que la recibe: lo que dice el laboratorio y el formulario para contarla. */
export default async function LabDeliveryPage({ params }: { params: Promise<{ id: string }> }) {
  const [user, { id }] = await Promise.all([requireBodega(), params]);
  if (!UUID.test(id)) notFound();
  const found = await getHubDelivery(id, user.point_ids);
  if (!found) notFound();
  const { order, delivery: d } = found;
  // ya entró a Drop: no se corrige aquí, solo se ve el comprobante
  if (!canCountDelivery(d)) redirect(`/bodega/entrega/${d.id}/comprobante`);
  const points = await listPoints();
  const lab = points.find((p) => p.id === order.lab_point_id)?.name ?? "El laboratorio";
  const dest = points.find((p) => p.id === d.dest_point_id)?.name ?? "Tu bodega";
  const boxes = docsOf(order, "boxes", d.id);
  const evidence = docsOf(order, "evidence", d.id);
  const correction = !!d.reception;

  return (
    <div className="page page-narrow bd-page">
      <p className="bd-back"><Link href="/bodega">← Mis recepciones</Link></p>
      <PageHead
        title={`${correction ? "Corregir" : "Recibir"} ${order.code ?? "la orden"} · entrega ${d.number}`}
        sub={<>De {lab} a <b>{dest}</b> · {order.product}</>}
      />

      {correction && (
        <div className="banner" data-tone="info" role="status">
          <span>Ya registraste esta llegada el {dayLabel(d.reception!.arrived_at)}. Puedes corregir tu conteo hasta que Miranova ingrese este inventario en Drop.</span>
        </div>
      )}

      <dl className="bd-facts bd-facts-wide">
        <div><dt>Te envían</dt><dd>{fmtInt(d.qty)} u.</dd></div>
        {d.courtesy_qty > 0 && <div><dt>Cortesía</dt><dd>{fmtInt(d.courtesy_qty)} u.</dd></div>}
        <div><dt>Lote</dt><dd>{d.lot}</dd></div>
        <div><dt>Cajas</dt><dd>{fmtInt(d.boxes)}</dd></div>
        <div><dt>Salió</dt><dd>{dayLabel(d.dispatched_at)}</dd></div>
        {d.expires_on && <div><dt>Vence</dt><dd>{dayLabel(d.expires_on)}</dd></div>}
      </dl>
      {d.note && <p className="bd-hint">Nota del laboratorio: {d.note}</p>}
      {boxes.length > 0 && (
        <>
          <p className="bd-hint">Así salieron las cajas del laboratorio:</p>
          <ul className="bd-photos bd-photos-view" aria-label="Fotos de las cajas al salir del laboratorio">
            {boxes.map((p, i) => (
              <li key={p.id}>
                <a href={`/api/labs/doc/${p.id}`} target="_blank" rel="noreferrer" aria-label={`Ver la foto ${i + 1} de las cajas`}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/api/labs/doc/${p.id}`} alt={`Foto ${i + 1} de las cajas`} loading="lazy" />
                </a>
              </li>
            ))}
          </ul>
        </>
      )}

      <LabReceptionForm
        orderId={order.id}
        deliveryId={d.id}
        qty={d.qty}
        courtesy={d.courtesy_qty}
        received={d.reception ? { qty: d.reception.received, damaged: d.reception.damaged, courtesy: d.reception.courtesy, at: d.reception.arrived_at, note: d.received_note } : null}
        minDate={d.dispatched_at}
        photos={evidence.map((p) => ({ id: p.id }))}
        correction={correction}
      />
    </div>
  );
}
