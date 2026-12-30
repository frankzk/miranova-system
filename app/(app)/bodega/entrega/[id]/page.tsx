import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { LabReceptionTable, type ReceptionRow } from "@/components/lab-reception";
import { PageHead } from "@/components/ui";
import { requireBodega } from "@/lib/auth";
import { fmtInt } from "@/lib/format";
import { orderBase } from "@/lib/lab-purchases";
import { orderLook } from "@/lib/product-look";
import { arrivalFloor, canCountDelivery, handCount, handSent, isBoxKind, labDocLabel, passing } from "@/lib/production";
import { docsOf, getHubDelivery, incompleteOrder, listHubDeliveries, orderKey, type HubDelivery } from "@/lib/production-data";
import { localDay } from "@/lib/schedule";
import { dayLabel, shortPlace } from "@/lib/transfers";
import { listPoints } from "@/lib/transfers-data";
import "../../bodega.css";
import "../../../produccion/produccion.css";

export const metadata = { title: "Recibir del laboratorio" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Lo que viene del laboratorio visto desde la bodega que lo recibe: todo lo que falta contar en una tabla, con lo de
 * esta orden ya marcado, para contar varios productos de una vez. Si esta entrega ya se contó, se corrige solo ella.
 */
export default async function LabDeliveryPage({ params }: { params: Promise<{ id: string }> }) {
  const [user, { id }] = await Promise.all([requireBodega(), params]);
  if (!UUID.test(id)) notFound();
  const found = await getHubDelivery(id, user.point_ids);
  if (!found) notFound();
  const { order, delivery } = found;
  // ya entró a Drop: no se corrige aquí, solo se ve el comprobante
  if (!canCountDelivery(delivery)) redirect(`/bodega/entrega/${delivery.id}/comprobante`);
  const correction = !!delivery.reception;
  const here = (x: HubDelivery) => x.delivery.dest_point_id === delivery.dest_point_id;
  const pending = correction ? [found] : (await listHubDeliveries(user.point_ids)).filter((x) => !x.delivery.reception && here(x));
  const mine = pending.filter((x) => orderKey(x.order) === orderKey(order));
  const list = [...mine, ...pending.filter((x) => !mine.includes(x))];
  const [points, look, lack] = await Promise.all([listPoints(), orderLook(list.map((x) => x.order)), correction ? null : incompleteOrder(order)]);
  const lab = points.find((p) => p.id === order.lab_point_id)?.name ?? "El laboratorio";
  const dest = points.find((p) => p.id === delivery.dest_point_id)?.name ?? "Tu bodega";
  const rows: ReceptionRow[] = list.map(({ order: o, delivery: d }) => ({
    id: d.id, code: o.code ?? "Orden", number: d.number, product: o.product, image: look(o).image, units: handSent(d), through: passing(d), boxes: d.boxes, lot: d.lot, leaves: d.dispatched_at, expires: d.expires_on, note: d.note, from: arrivalFloor(d, o.requested_at),
    photos: o.documents.filter((x) => x.delivery_id === d.id && isBoxKind(x.kind)).map((x) => ({ id: x.id, label: labDocLabel(x.kind) })),
    landed: d.landed_at ? { at: localDay(d.landed_at), late: !!d.late_arrival } : null,
    received: d.reception ? { total: handCount(d)!.received, damaged: d.reception.damaged, at: d.reception.arrived_at, counted_on: d.counted_on ?? d.reception.arrived_at, late: !!d.late_arrival, note: d.received_note } : null,
  }));
  const code = (mine.length > 1 ? orderBase(order.code) : order.code) ?? "la orden";

  return (
    <div className="page page-narrow bd-page bd-wide">
      <p className="bd-back"><Link href="/bodega">← Mis recepciones</Link></p>
      <PageHead
        title={correction ? `Corregir ${code} · entrega ${delivery.number}` : `Recibir ${code}`}
        sub={<>De {lab} a <b>{dest}</b>{mine.length > 1 ? ` · ${mine.length} productos` : ` · ${order.product}`}</>}
      />
      {correction && (
        <div className="banner" data-tone="info" role="status">
          <span>Ya registraste esta llegada el {dayLabel(delivery.reception!.arrived_at)}. Puedes corregir tu conteo hasta que Miranova ingrese este inventario en Drop.</span>
        </div>
      )}
      {lack && (
        <div className="banner" data-tone="warning" role="status">
          <span><b>El pedido viene incompleto.</b> {lab} todavía no manda {lack.rows.map((x) => `${fmtInt(x.units)} u. de ${x.product}`).join(" ni ")}.{lack.reason && <> Motivo: «{lack.reason}».</>}</span>
        </div>
      )}
      <LabReceptionTable lab={lab} at={shortPlace(dest)} rows={rows} first={{ delivery_id: delivery.id, order_id: order.id }} checked={mine.map((x) => x.delivery.id)} saved={docsOf(order, "evidence", delivery.id).map((p) => ({ id: p.id }))} correction={correction} />
    </div>
  );
}
