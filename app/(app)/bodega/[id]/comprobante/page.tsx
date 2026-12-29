import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { IconCheck } from "@/components/icons";
import { CountFacts } from "@/components/warehouse-ui";
import { requireBodega } from "@/lib/auth";
import { canCount, countSummary } from "@/lib/bodega";
import { evidencePhotos, getBodegaEntry, userName } from "@/lib/bodega-data";
import { DROP_APPROVAL_FOR_BODEGA } from "@/lib/drop-entry";
import { fmtInt } from "@/lib/format";
import { dayLabel, hasIssues, shortage, shortPlace } from "@/lib/transfers";
import "../../bodega.css";

export const metadata = { title: "Comprobante de recepción" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** "18 dic 2026, 12:49 p. m." (hora de Centroamérica) */
const stamp = (iso: string) => {
  const d = new Date(iso);
  const tz = "America/Tegucigalpa";
  return `${d.toLocaleDateString("es-HN", { day: "numeric", month: "short", year: "numeric", timeZone: tz }).replace(/\./g, "")}, ${d.toLocaleTimeString("es-HN", { hour: "numeric", minute: "2-digit", timeZone: tz })}`;
};

/**
 * Comprobante de lo que la bodega registró al recibir un traslado: una sola tarjeta limpia, pensada para
 * tomarle captura y mandarla al grupo de WhatsApp. Los botones quedan fuera de la tarjeta.
 */
export default async function ReceiptPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ b?: string }> }) {
  const [user, { id }, { b }] = await Promise.all([requireBodega(), params, searchParams]);
  if (!UUID.test(id)) notFound();
  const candidates = b && UUID.test(b) ? [b] : user.point_ids;
  let entry = null;
  for (const dest of candidates) {
    entry = await getBodegaEntry(id, dest, user.point_ids);
    if (entry) break;
  }
  if (!entry) notFound();
  // sin llegada registrada todavía no hay nada que comprobar
  if (!entry.arrival) redirect(`/bodega/${entry.transfer_id}?b=${entry.dest_id}`);
  const [photos, who] = await Promise.all([evidencePhotos(entry.transfer_id, entry.dest_id), userName(entry.arrival.received_by)]);
  const t = entry.totals;
  const issues = hasIssues(t);
  // cuándo se registró: la llegada guarda su momento; si no lo trae, el de la última foto
  const registered = entry.arrival.created_at ?? photos.at(-1)?.created_at ?? `${entry.arrival.arrived_at}T18:00:00Z`;

  return (
    <div className="page page-narrow bd-page">
      <p className="bd-back"><Link href="/bodega">← Mis recepciones</Link></p>

      <article className="bd-receipt" aria-label={`Comprobante de recepción de ${entry.code}`}>
        <header className="bd-receipt-head" data-issues={issues || undefined}>
          <span className="bd-receipt-mark" aria-hidden><IconCheck /></span>
          <div>
            <p className="bd-receipt-kicker">Recepción registrada</p>
            <h1>{entry.code}</h1>
          </div>
          <span className="bd-receipt-brand">Miranova</span>
        </header>

        <dl className="bd-receipt-facts">
          <div><dt>Bodega</dt><dd>{entry.dest}</dd></div>
          <div><dt>Viene de</dt><dd>{entry.origin}{entry.carrier ? ` · ${entry.carrier}` : ""}</dd></div>
          <div><dt>Llegó el</dt><dd>{dayLabel(entry.arrival.arrived_at)}</dd></div>
          <div><dt>Recibió</dt><dd>{who ?? "—"}</dd></div>
        </dl>

        <div className="bd-receipt-counts"><CountFacts c={{ sent: t.sent, through: 0, received: t.received, damaged: t.damaged, missing: t.shortage, extra: Math.max(0, t.received - t.sent), good: Math.max(0, t.received - t.damaged), replace: 0 }} sentBy={shortPlace(entry.origin)} at={shortPlace(entry.dest)} /></div>

        <table className="bd-receipt-table bd-receipt-wide">
          <thead>
            <tr><th>Producto</th><th className="r">Enviadas</th><th className="r">Llegaron</th><th className="r">Dañadas</th><th className="r">Faltan</th><th className="r">En buen estado</th></tr>
          </thead>
          <tbody>
            {entry.lines.map((l) => {
              const miss = shortage(l) ?? 0;
              return (
                <tr key={l.id}>
                  <td><b>{l.name}</b>{l.variant && <span className="bd-variant">{l.variant}</span>}{l.received_note && <span className="bd-receipt-note">{l.received_note}</span>}</td>
                  <td className="r">{fmtInt(l.qty)}</td>
                  <td className="r strong">{l.received_qty === null ? "—" : fmtInt(l.received_qty)}</td>
                  <td className={l.damaged_qty ? "r bd-bad" : "r"}>{fmtInt(l.damaged_qty)}</td>
                  <td className={miss ? "r bd-bad" : "r"}>{fmtInt(miss)}</td>
                  <td className="r bd-ok">{fmtInt(Math.max(0, (l.received_qty ?? 0) - l.damaged_qty))}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">Total</th>
              <td className="r">{fmtInt(t.sent)}</td>
              <td className="r strong">{fmtInt(t.received)}</td>
              <td className={t.damaged ? "r bd-bad" : "r"}>{fmtInt(t.damaged)}</td>
              <td className={t.shortage ? "r bd-bad" : "r"}>{fmtInt(t.shortage)}</td>
              <td className="r bd-ok">{fmtInt(Math.max(0, t.received - t.damaged))}</td>
            </tr>
          </tfoot>
        </table>

        <p className={issues ? "bd-receipt-result bd-bad" : "bd-receipt-result bd-ok"}>
          {fmtInt(t.received)} de {fmtInt(t.sent)} unidades · {countSummary(t)}
        </p>
        {entry.arrival.note && <p className="bd-receipt-comment">“{entry.arrival.note}”</p>}

        <footer className="bd-receipt-foot">
          <span>{photos.length} {photos.length === 1 ? "foto" : "fotos"} de evidencia</span>
          <span>Registrado el {stamp(registered)}</span>
        </footer>
      </article>

      <p className="bd-receipt-tip">Tómale captura a este comprobante y mándalo al grupo de WhatsApp.</p>
      {entry.approve_in_drop && !entry.arrival.stocked_at && <p className="bd-call" role="note"><b>Falta un paso tuyo en Drop.</b> {DROP_APPROVAL_FOR_BODEGA}</p>}

      {photos.length > 0 && (
        <ul className="bd-photos bd-photos-view" aria-label="Fotos de evidencia">
          {photos.map((p, i) => (
            <li key={p.id}>
              <a href={`/api/bodega/doc/${p.id}`} target="_blank" rel="noreferrer" aria-label={`Ver la foto ${i + 1}`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/api/bodega/doc/${p.id}`} alt={`Foto de evidencia ${i + 1}`} loading="lazy" />
              </a>
            </li>
          ))}
        </ul>
      )}

      <div className="bd-card-actions">
        <Link className="btn btn-primary" href="/bodega">Volver a mis recepciones</Link>
        {canCount(entry.arrival) ? (
          <Link className="btn" href={`/bodega/${entry.transfer_id}?b=${entry.dest_id}`}>Corregir conteo</Link>
        ) : (
          <span className="bd-hint">Este inventario ya entró a Drop: si hay un error, avísale a Miranova.</span>
        )}
      </div>
    </div>
  );
}
