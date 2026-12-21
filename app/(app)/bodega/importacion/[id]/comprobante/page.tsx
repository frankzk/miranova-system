import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { IconCheck } from "@/components/icons";
import { requireBodega } from "@/lib/auth";
import { userName } from "@/lib/bodega-data";
import { DROP_APPROVAL_FOR_BODEGA, pointNeedsDropApproval } from "@/lib/drop-entry";
import { getHubImport, importCountable, importCounted, importTotals } from "@/lib/bodega-imports";
import { fmtInt } from "@/lib/format";
import { hubPoint } from "@/lib/production";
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

/** Comprobante de lo que la bodega contó de una importación: una tarjeta limpia para la captura de WhatsApp. */
export default async function HubImportReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  const [user, { id }] = await Promise.all([requireBodega(), params]);
  if (!UUID.test(id)) notFound();
  const hub = hubPoint(await listPoints());
  const imp = hub && user.point_ids.includes(hub.id) ? await getHubImport(id, hub.country) : null;
  if (!imp || !hub) notFound();
  if (!importCounted(imp)) redirect(`/bodega/importacion/${imp.id}`);
  const t = importTotals(imp);
  const issues = t.missing > 0 || t.damaged > 0;
  const who = await userName(imp.received_by);
  const result = [`${fmtInt(t.received)} de ${fmtInt(t.ordered)} unidades`, t.missing ? `faltan ${fmtInt(t.missing)}` : "", t.extra ? `sobran ${fmtInt(t.extra)}` : "", t.damaged ? `${fmtInt(t.damaged)} dañadas` : "", !issues && !t.extra ? "completo, sin daños" : ""].filter(Boolean).join(" · ");

  return (
    <div className="page page-narrow bd-page">
      <p className="bd-back"><Link href="/bodega">← Mis recepciones</Link></p>

      <article className="bd-receipt" aria-label={`Comprobante de recepción de ${imp.code}`}>
        <header className="bd-receipt-head" data-issues={issues || undefined}>
          <span className="bd-receipt-mark" aria-hidden><IconCheck /></span>
          <div>
            <p className="bd-receipt-kicker">Recepción registrada</p>
            <h1>{imp.code}</h1>
          </div>
          <span className="bd-receipt-brand">Miranova</span>
        </header>

        <dl className="bd-receipt-facts">
          <div><dt>Bodega</dt><dd>{hub.name}</dd></div>
          <div><dt>Qué es</dt><dd>Importación</dd></div>
          <div><dt>Llegó el</dt><dd>{dayLabel(imp.arrived_at)}</dd></div>
          <div><dt>Recibió</dt><dd>{who ?? "—"}</dd></div>
        </dl>

        <table className="bd-receipt-table">
          <thead>
            <tr><th>Producto</th><th className="r">Venían</th><th className="r">Llegaron</th><th className="r">Dañadas</th><th className="r">Faltan</th></tr>
          </thead>
          <tbody>
            {imp.lines.map((l) => {
              const miss = l.received_qty === null ? 0 : Math.max(0, l.qty - l.received_qty);
              return (
                <tr key={l.id}>
                  <td>{l.name}{l.received_note && <span className="bd-receipt-note">{l.received_note}</span>}</td>
                  <td className="r">{fmtInt(l.qty)}</td>
                  <td className="r strong">{l.received_qty === null ? "—" : fmtInt(l.received_qty)}</td>
                  <td className={l.damaged_qty ? "r bd-bad" : "r"}>{fmtInt(l.damaged_qty)}</td>
                  <td className={miss ? "r bd-bad" : "r"}>{fmtInt(miss)}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">Total</th>
              <td className="r">{fmtInt(t.ordered)}</td>
              <td className="r strong">{fmtInt(t.received)}</td>
              <td className={t.damaged ? "r bd-bad" : "r"}>{fmtInt(t.damaged)}</td>
              <td className={t.missing ? "r bd-bad" : "r"}>{fmtInt(t.missing)}</td>
            </tr>
          </tfoot>
        </table>

        <p className={issues ? "bd-receipt-result bd-bad" : "bd-receipt-result bd-ok"}>{result}</p>

        <footer className="bd-receipt-foot">
          <span>{imp.photos.length} {imp.photos.length === 1 ? "foto" : "fotos"} de evidencia</span>
          {imp.received_at && <span>Registrado el {stamp(imp.received_at)}</span>}
        </footer>
      </article>

      <p className="bd-receipt-tip">Tómale captura a este comprobante y mándalo al grupo de WhatsApp.</p>
      {pointNeedsDropApproval(hub) && importCountable(imp) && <p className="bd-call" role="note"><b>Falta un paso tuyo en Drop.</b> {DROP_APPROVAL_FOR_BODEGA}</p>}

      {imp.photos.length > 0 && (
        <ul className="bd-photos bd-photos-view" aria-label="Fotos de evidencia">
          {imp.photos.map((p, i) => (
            <li key={p.id}>
              <a href={`/api/bodega/import-doc/${p.id}`} target="_blank" rel="noreferrer" aria-label={`Ver la foto ${i + 1}`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/api/bodega/import-doc/${p.id}`} alt={`Foto de evidencia ${i + 1}`} loading="lazy" />
              </a>
            </li>
          ))}
        </ul>
      )}

      <div className="bd-card-actions">
        <Link className="btn btn-primary" href="/bodega">Volver a mis recepciones</Link>
        {importCountable(imp) ? (
          <Link className="btn" href={`/bodega/importacion/${imp.id}`}>Corregir conteo</Link>
        ) : (
          <span className="bd-hint">Esta importación ya entró a Drop: si hay un error, avísale a Miranova.</span>
        )}
      </div>
    </div>
  );
}
