import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { IconCheck } from "@/components/icons";
import { requireBodega } from "@/lib/auth";
import { userName } from "@/lib/bodega-data";
import { DROP_APPROVAL_FOR_BODEGA, pointNeedsDropApproval } from "@/lib/drop-entry";
import { fmtInt } from "@/lib/format";
import { orderBase } from "@/lib/lab-purchases";
import { canCountDelivery, deliveryCount, receptionText } from "@/lib/production";
import { docsOf, getHubDelivery, type HubDelivery } from "@/lib/production-data";
import { dayLabel } from "@/lib/transfers";
import { listPoints } from "@/lib/transfers-data";
import "../../../bodega.css";

export const metadata = { title: "Comprobante de recepción" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** "18 dic 2026, 12:49 p. m." (hora de Centroamérica) */
const stamp = (iso: string) => {
  const d = new Date(iso);
  const tz = "America/Tegucigalpa";
  return `${d.toLocaleDateString("es-HN", { day: "numeric", month: "short", year: "numeric", timeZone: tz }).replace(/\./g, "")}, ${d.toLocaleTimeString("es-HN", { hour: "numeric", minute: "2-digit", timeZone: tz })}`;
};

/**
 * Comprobante de lo que la bodega contó al recibir una entrega del laboratorio: una sola tarjeta limpia para
 * tomarle captura y mandarla al grupo de WhatsApp.
 */
export default async function LabReceiptPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ con?: string | string[] }> }) {
  const [user, { id }, { con }] = await Promise.all([requireBodega(), params, searchParams]);
  if (!UUID.test(id)) notFound();
  const found = await getHubDelivery(id, user.point_ids);
  if (!found) notFound();
  const { order, delivery: d } = found;
  // lo que se contó junto con esta: un solo comprobante para todo
  const more = [...new Set(String(Array.isArray(con) ? con[0] : con ?? "").split(","))].filter((x) => UUID.test(x) && x !== id).slice(0, 40);
  const all: HubDelivery[] = [found, ...(await Promise.all(more.map((x) => getHubDelivery(x, user.point_ids)))).filter((x): x is HubDelivery => !!x?.delivery.reception && x.delivery.dest_point_id === d.dest_point_id)];
  const several = all.length > 1;
  // sin recibir todavía no hay nada que comprobar
  if (!d.reception) redirect(`/bodega/entrega/${d.id}`);
  const [points, who] = await Promise.all([listPoints(), userName(d.received_by)]);
  const photos = docsOf(order, "evidence", d.id);
  const r = d.reception;
  const issues = all.some((x) => { const c = deliveryCount(x.delivery)!; return c.shortage > 0 || c.damaged > 0; });
  const codes = [...new Set(all.map((x) => orderBase(x.order.code) ?? "Orden"))];
  const name = (pid: string | null | undefined, fallback: string) => points.find((p) => p.id === pid)?.name ?? fallback;
  const here = points.find((p) => p.id === d.dest_point_id);
  const approve = !!here && pointNeedsDropApproval(here) && !d.stocked_at;

  return (
    <div className="page page-narrow bd-page">
      <p className="bd-back"><Link href="/bodega">← Mis recepciones</Link></p>

      <article className="bd-receipt" aria-label={`Comprobante de recepción de ${order.code ?? "la orden"}, entrega ${d.number}`}>
        <header className="bd-receipt-head" data-issues={issues || undefined}>
          <span className="bd-receipt-mark" aria-hidden><IconCheck /></span>
          <div>
            <p className="bd-receipt-kicker">Recepción registrada</p>
            <h1>{several ? codes.join(" · ") : `${order.code ?? "Orden"} · E${d.number}`}</h1>
          </div>
          <span className="bd-receipt-brand">Miranova</span>
        </header>

        <dl className="bd-receipt-facts">
          <div><dt>Bodega</dt><dd>{name(d.dest_point_id, "Bodega")}</dd></div>
          <div><dt>Viene de</dt><dd>{name(order.lab_point_id, "Laboratorio")}</dd></div>
          <div><dt>Llegó el</dt><dd>{dayLabel(r.arrived_at)}</dd></div>
          <div><dt>Recibió</dt><dd>{who ?? "—"}</dd></div>
          <div><dt>{several ? "Productos" : "Lote"}</dt><dd>{several ? all.length : d.lot}</dd></div>
          <div><dt>Cajas</dt><dd>{fmtInt(all.reduce((s, x) => s + x.delivery.boxes, 0))}</dd></div>
        </dl>

        <table className="bd-receipt-table">
          <thead>
            <tr><th>Producto</th><th className="r">Enviadas</th><th className="r">Llegaron</th><th className="r">Dañadas</th><th className="r">Faltan</th></tr>
          </thead>
          {all.map(({ order: o, delivery: x }) => {
            const c = deliveryCount(x)!, got = x.reception!;
            return (
              <tbody key={x.id}>
                <tr>
                  <td>{o.product}{several && <span className="bd-receipt-note">{o.code} · E{x.number} · lote {x.lot}</span>}</td>
                  <td className="r">{fmtInt(x.qty)}</td>
                  <td className="r strong">{fmtInt(got.received)}</td>
                  <td className={c.damaged ? "r bd-bad" : "r"}>{fmtInt(c.damaged)}</td>
                  <td className={c.shortage ? "r bd-bad" : "r"}>{fmtInt(c.shortage)}</td>
                </tr>
                {(x.courtesy_qty > 0 || got.courtesy > 0) && (
                  <tr>
                    <td>Cortesía</td>
                    <td className="r">{fmtInt(x.courtesy_qty)}</td>
                    <td className="r strong">{fmtInt(got.courtesy)}</td>
                    <td className="r">—</td>
                    <td className={got.courtesy < x.courtesy_qty ? "r bd-bad" : "r"}>{fmtInt(Math.max(0, x.courtesy_qty - got.courtesy))}</td>
                  </tr>
                )}
              </tbody>
            );
          })}
        </table>

        <p className={issues ? "bd-receipt-result bd-bad" : "bd-receipt-result bd-ok"}>{!several ? receptionText(d) : issues ? "Llegó con faltantes o dañadas" : `Los ${all.length} productos llegaron completos`}</p>
        {issues && <p className="bd-receipt-comment">Lo que faltó o llegó dañado queda por reponer en la siguiente entrega del laboratorio.</p>}
        {d.received_note && <p className="bd-receipt-comment">“{d.received_note}”</p>}

        <footer className="bd-receipt-foot">
          <span>{photos.length} {photos.length === 1 ? "foto" : "fotos"} de evidencia</span>
          <span>Registrado el {stamp(d.received_logged_at ?? `${r.arrived_at}T18:00:00Z`)}</span>
        </footer>
      </article>

      <p className="bd-receipt-tip">Tómale captura a este comprobante y mándalo al grupo de WhatsApp.</p>
      {approve && <p className="bd-call" role="note"><b>Falta un paso tuyo en Drop.</b> {DROP_APPROVAL_FOR_BODEGA}</p>}

      {photos.length > 0 && (
        <ul className="bd-photos bd-photos-view" aria-label="Fotos de evidencia">
          {photos.map((p, i) => (
            <li key={p.id}>
              <a href={`/api/labs/doc/${p.id}`} target="_blank" rel="noreferrer" aria-label={`Ver la foto ${i + 1}`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/api/labs/doc/${p.id}`} alt={`Foto de evidencia ${i + 1}`} loading="lazy" />
              </a>
            </li>
          ))}
        </ul>
      )}

      <div className="bd-card-actions">
        <Link className="btn btn-primary" href="/bodega">Volver a mis recepciones</Link>
        {canCountDelivery(d) ? (
          several ? <span className="bd-hint">Para corregir un producto, ábrelo en «Recibidos».</span> : <Link className="btn" href={`/bodega/entrega/${d.id}`}>Corregir conteo</Link>
        ) : (
          <span className="bd-hint">Este inventario ya entró a Drop: si hay un error, avísale a Miranova.</span>
        )}
      </div>
    </div>
  );
}
