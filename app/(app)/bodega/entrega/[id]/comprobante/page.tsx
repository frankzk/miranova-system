import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { IconCheck } from "@/components/icons";
import { CountFacts } from "@/components/warehouse-ui";
import { requireBodega } from "@/lib/auth";
import { userName } from "@/lib/bodega-data";
import { DROP_APPROVAL_FOR_BODEGA, pointNeedsDropApproval } from "@/lib/drop-entry";
import { fmtInt } from "@/lib/format";
import { orderBase } from "@/lib/lab-purchases";
import { canCountDelivery, handCount } from "@/lib/production";
import { docsOf, getHubDelivery, type HubDelivery } from "@/lib/production-data";
import { dayLabel, shortPlace } from "@/lib/transfers";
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
  const total = all.map((x) => handCount(x.delivery)!).reduce((t, c) => ({ sent: t.sent + c.sent, through: t.through + c.through, received: t.received + c.received, damaged: t.damaged + c.damaged, missing: t.missing + c.missing, extra: t.extra + c.extra, good: t.good + c.good, replace: t.replace + c.replace }));
  const issues = total.replace > 0;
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
          <div><dt>Llegó el</dt><dd>{dayLabel(r.arrived_at)}{d.late_arrival && <small> después de las 3 pm</small>}</dd></div>
          <div><dt>Contado el</dt><dd>{dayLabel(d.counted_on ?? r.arrived_at)}{who && ` por ${who}`}</dd></div>
          <div><dt>{several ? "Productos" : "Lote"}</dt><dd>{several ? all.length : d.lot}</dd></div>
          <div><dt>Cajas</dt><dd>{fmtInt(all.reduce((s, x) => s + x.delivery.boxes, 0))}</dd></div>
        </dl>

        <div className="bd-receipt-counts"><CountFacts c={total} sentBy={shortPlace(name(order.lab_point_id, "el laboratorio"))} at={shortPlace(name(d.dest_point_id, "la bodega"))} /></div>

        <table className="bd-receipt-table bd-receipt-wide">
          <thead>
            <tr><th>Producto</th><th className="r">Enviadas</th><th className="r">Llegaron</th><th className="r">Dañadas</th><th className="r">Faltan</th><th className="r">Reponer</th></tr>
          </thead>
          <tbody>
            {all.map(({ order: o, delivery: x }) => {
              const c = handCount(x)!;
              return (
                <tr key={x.id}>
                  <td><b>{o.product}</b><span className="bd-receipt-note">{o.code} · E{x.number} · lote {x.lot}{c.through > 0 && ` · ${fmtInt(c.through)} siguen a El Salvador`}</span></td>
                  <td className="r">{fmtInt(c.sent)}</td>
                  <td className="r strong">{fmtInt(c.received)}</td>
                  <td className={c.damaged ? "r bd-bad" : "r"}>{fmtInt(c.damaged)}</td>
                  <td className={c.missing ? "r bd-bad" : "r"}>{fmtInt(c.missing)}</td>
                  <td className={c.replace ? "r bd-bad" : "r"}>{fmtInt(c.replace)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>

        <p className={issues ? "bd-receipt-result bd-bad" : "bd-receipt-result bd-ok"}>{!issues ? (several ? `Los ${all.length} productos llegaron completos` : "Llegó completo") : [total.missing && `${fmtInt(total.missing)} ${total.missing === 1 ? "faltante" : "faltantes"}`, total.damaged && `${fmtInt(total.damaged)} ${total.damaged === 1 ? "dañada" : "dañadas"}`].filter(Boolean).join(" y ") + `: ${fmtInt(total.replace)} por reponer`}</p>
        {issues && <p className="bd-receipt-comment">Miranova decide si {name(order.lab_point_id, "el laboratorio")} lo repone ya o en la siguiente orden. Lo que llegó bien sigue su camino.</p>}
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
