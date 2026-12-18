import Link from "next/link";
import { notFound } from "next/navigation";
import { PrintButton } from "@/components/print-button";
import { requireLab } from "@/lib/auth";
import { fmtInt } from "@/lib/format";
import { producesAt } from "@/lib/permissions";
import { boxLabels, visibleToLab } from "@/lib/production";
import { getOrder } from "@/lib/production-data";
import { dayLabel } from "@/lib/transfers";
import { listPoints } from "@/lib/transfers-data";
import "../../../bodega/bodega.css";
import "../../produccion.css";

export const metadata = { title: "Rótulo de las cajas" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Rótulos de una entrega: uno por caja ("Caja 3 de 10"), con la orden, el producto, el lote y a dónde va. Se
 * imprime o se guarda como PDF desde el navegador; al imprimir solo salen los rótulos.
 */
export default async function LabelPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ e?: string }> }) {
  const [user, { id }, { e }] = await Promise.all([requireLab(), params, searchParams]);
  if (!UUID.test(id)) notFound();
  const order = await getOrder(id);
  if (!order || !producesAt(user, order.lab_point_id) || !visibleToLab(order, order.has_spec)) notFound();
  const d = order.deliveries.find((x) => x.id === e) ?? order.deliveries.at(-1);
  if (!d) notFound();
  const points = await listPoints();
  const dest = points.find((p) => p.id === d.dest_point_id);
  const lab = points.find((p) => p.id === order.lab_point_id);
  const labels = boxLabels(d);

  return (
    <div className="page page-narrow bd-page">
      <div className="pr-no-print">
        <p className="bd-back"><Link href={`/produccion/${order.id}`}>← {order.code ?? "La orden"}</Link></p>
        <div className="banner" data-tone="success" role="status">
          <span><b>Entrega {d.number} registrada.</b> Imprime un rótulo para cada caja ({fmtInt(d.boxes)}) y pégalo antes de que salga.</span>
        </div>
        <div className="bd-card-actions">
          <PrintButton />
          <Link className="btn" href={`/produccion/${order.id}`}>Volver a la orden</Link>
        </div>
        {d.boxes > labels.length && <p className="bd-hint">Se muestran los primeros {labels.length} rótulos de {fmtInt(d.boxes)}.</p>}
      </div>

      <div className="pr-labels">
        {labels.map((l) => (
          <article className="pr-label" key={l.n} aria-label={`Rótulo de la caja ${l.n} de ${l.of}`}>
            <div className="pr-label-top"><b>MIRANOVA</b><span>{order.code ?? ""}</span></div>
            <h2>{order.product}</h2>
            <dl>
              <div><dt>Lote</dt><dd>{d.lot}</dd></div>
              <div><dt>Entrega</dt><dd>{d.number} · {dayLabel(d.dispatched_at)}</dd></div>
              <div><dt>Va a</dt><dd>{dest?.name ?? "Bodega"}</dd></div>
              <div><dt>De</dt><dd>{lab?.name ?? "Laboratorio"}</dd></div>
              <div><dt>Unidades de la entrega</dt><dd>{fmtInt(d.qty)}{d.courtesy_qty > 0 && ` + ${fmtInt(d.courtesy_qty)} cortesía`}</dd></div>
              {d.expires_on && <div><dt>Vence</dt><dd>{dayLabel(d.expires_on)}</dd></div>}
            </dl>
            <div className="pr-label-box"><span>Caja</span><b>{l.n} de {fmtInt(l.of)}</b></div>
          </article>
        ))}
      </div>
    </div>
  );
}
