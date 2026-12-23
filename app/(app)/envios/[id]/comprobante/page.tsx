import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { IconCheck } from "@/components/icons";
import { CourtesyTag } from "@/components/units-breakdown";
import { requireDispatch } from "@/lib/auth";
import { userName } from "@/lib/bodega-data";
import { countryByCode } from "@/lib/countries";
import { getDispatch } from "@/lib/envios-data";
import { fmtInt } from "@/lib/format";
import { byDestination, courtesyOf, dayLabel, totals } from "@/lib/transfers";
import "../../../bodega/bodega.css";
import "../../envios.css";

export const metadata = { title: "Comprobante de envío" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** "18 dic 2026, 12:49 p. m." (hora de Centroamérica) */
const stamp = (iso: string) => {
  const d = new Date(iso);
  const tz = "America/Tegucigalpa";
  return `${d.toLocaleDateString("es-HN", { day: "numeric", month: "short", year: "numeric", timeZone: tz }).replace(/\./g, "")}, ${d.toLocaleTimeString("es-HN", { hour: "numeric", minute: "2-digit", timeZone: tz })}`;
};

/**
 * Comprobante de un traslado enviado: una sola tarjeta limpia para tomarle captura y mandarla al grupo de
 * WhatsApp. Dice qué salió, a dónde, cuándo llega y que lleva sus documentos; sin montos.
 */
export default async function DispatchReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  const [user, { id }] = await Promise.all([requireDispatch(), params]);
  if (!UUID.test(id)) notFound();
  const found = await getDispatch(id, user.point_ids);
  if (!found) notFound();
  const { t, points, costs } = found;
  // sin salir todavía no hay nada que comprobar
  if (t.status === "preparing") redirect(`/envios/${t.id}`);
  const groups = byDestination(t, points);
  const tt = totals(t.items);
  const origin = points.find((p) => p.id === t.origin_id)?.name ?? "Bodega de origen";
  const country = countryByCode(t.dest_country)?.name ?? t.dest_country;
  // quién y cuándo lo marcó como enviado: lo dice el historial
  const shipped = [...t.events].reverse().find((e) => e.note.startsWith("Salió el"));
  const who = shipped?.by_user ? (t.people[shipped.by_user] ?? (await userName(shipped.by_user))) : null;
  const has = (kind: string) => t.documents.filter((d) => d.kind === kind).length;
  const receipts = costs.filter((c) => c.document_id).length;

  return (
    <div className="page page-narrow bd-page">
      <p className="bd-back"><Link href="/envios">← Mis envíos</Link></p>

      <article className="bd-receipt" aria-label={`Comprobante de envío de ${t.code}`}>
        <header className="bd-receipt-head">
          <span className="bd-receipt-mark" aria-hidden><IconCheck /></span>
          <div>
            <p className="bd-receipt-kicker">Traslado enviado</p>
            <h1>{t.code}</h1>
          </div>
          <span className="bd-receipt-brand">Miranova</span>
        </header>

        <dl className="bd-receipt-facts">
          <div><dt>Sale de</dt><dd>{origin}</dd></div>
          <div><dt>Va a</dt><dd>{country}</dd></div>
          <div><dt>Salió el</dt><dd>{dayLabel(t.shipped_at)}</dd></div>
          <div><dt>Llegada estimada</dt><dd>{t.eta ? dayLabel(t.eta) : "Sin fecha"}</dd></div>
          <div><dt>Lo lleva</dt><dd>{t.carrier ?? "—"}</dd></div>
          <div><dt>Manifiesto o guía</dt><dd>{t.reference ?? "—"}</dd></div>
        </dl>

        <table className="bd-receipt-table">
          <thead>
            <tr><th>Producto</th><th>Bodega</th><th className="r">Unidades</th></tr>
          </thead>
          <tbody>
            {groups.flatMap((g) => g.items.map((i) => (
              <tr key={i.id}>
                <td>{i.name}{i.variant && <span className="bd-variant">{i.variant}</span>} <CourtesyTag name={i.name} qty={i.qty} courtesy={i.courtesy_qty} /></td>
                <td>{g.point.name}</td>
                <td className="r strong">{fmtInt(i.qty)}</td>
              </tr>
            )))}
          </tbody>
          <tfoot>
            {courtesyOf(t.items) > 0 && (
              <>
                <tr><th scope="row">Unidades solicitadas</th><td /><td className="r">{fmtInt(tt.sent - courtesyOf(t.items))}</td></tr>
                <tr><th scope="row">Unidades de cortesía</th><td /><td className="r">{fmtInt(courtesyOf(t.items))}</td></tr>
              </>
            )}
            <tr>
              <th scope="row">Total</th>
              <td>{groups.length} {groups.length === 1 ? "bodega" : "bodegas"}</td>
              <td className="r strong">{fmtInt(tt.sent)}</td>
            </tr>
          </tfoot>
        </table>

        <ul className="ev-receipt-docs" aria-label="Documentos del traslado">
          <li><IconCheck aria-hidden /> Manifiesto{has("manifest") > 1 ? ` (${has("manifest")})` : ""}</li>
          <li><IconCheck aria-hidden /> {has("cargo") === 1 ? "1 foto de la carga" : `${has("cargo")} fotos de la carga`}</li>
          <li><IconCheck aria-hidden /> Costo con comprobante{receipts > 1 ? ` (${receipts})` : ""}</li>
        </ul>
        {t.notes && <p className="bd-receipt-comment">“{t.notes}”</p>}

        <footer className="bd-receipt-foot">
          <span>{who ? `Envió ${who}` : "Enviado"}</span>
          {shipped && <span>Registrado el {stamp(shipped.at)}</span>}
        </footer>
      </article>

      <p className="bd-receipt-tip">Tómale captura a este comprobante y mándalo al grupo de WhatsApp.</p>

      <div className="bd-card-actions">
        <Link className="btn btn-primary" href="/envios">Volver a mis envíos</Link>
        <Link className="btn" href={`/envios/${t.id}`}>Ver el envío</Link>
      </div>
    </div>
  );
}
