import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ImportReceptionForm } from "@/components/bodega-import-form";
import { PageHead } from "@/components/ui";
import { requireBodega } from "@/lib/auth";
import { getHubImport, importCountable, importCounted } from "@/lib/bodega-imports";
import { fmtInt } from "@/lib/format";
import { hubPoint } from "@/lib/production";
import { dayLabel } from "@/lib/transfers";
import { listPoints } from "@/lib/transfers-data";
import "../../bodega.css";

export const metadata = { title: "Recibir importación" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Una importación vista desde la bodega de Guatemala que la recibe: qué viene y el formulario para contarla. */
export default async function HubImportPage({ params }: { params: Promise<{ id: string }> }) {
  const [user, { id }] = await Promise.all([requireBodega(), params]);
  if (!UUID.test(id)) notFound();
  const hub = hubPoint(await listPoints());
  const imp = hub && user.point_ids.includes(hub.id) ? await getHubImport(id, hub.country) : null;
  if (!imp || !hub) notFound();
  // ya entró a Drop: no se corrige aquí, solo se ve el comprobante
  if (!importCountable(imp)) redirect(`/bodega/importacion/${imp.id}/comprobante`);
  const correction = importCounted(imp);
  const units = imp.lines.reduce((s, l) => s + l.qty, 0);

  return (
    <div className="page page-narrow bd-page">
      <p className="bd-back"><Link href="/bodega">← Mis recepciones</Link></p>
      <PageHead title={`${correction ? "Corregir" : "Recibir"} ${imp.code}`} sub={<>Importación que llega a <b>{hub.name}</b>{imp.carrier && <> · la trae {imp.carrier}</>}</>} />

      {correction && (
        <div className="banner" data-tone="info" role="status">
          <span>Ya contaste esta importación. Puedes corregir tu conteo hasta que entre a Drop.</span>
        </div>
      )}

      <dl className="bd-facts bd-facts-wide">
        <div><dt>Vienen</dt><dd>{fmtInt(units)} u.</dd></div>
        <div><dt>Productos</dt><dd>{imp.lines.length}</dd></div>
        <div><dt>Estado</dt><dd>{imp.status_label}</dd></div>
        <div><dt>Llegada estimada</dt><dd>{imp.eta ? dayLabel(imp.eta) : "Sin fecha"}</dd></div>
      </dl>

      <ImportReceptionForm importId={imp.id} lines={imp.lines} arrivedAt={correction ? imp.arrived_at : null} photos={imp.photos.map((p) => ({ id: p.id }))} correction={correction} />
    </div>
  );
}
