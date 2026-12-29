import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ReceptionForm } from "@/components/bodega-forms";
import { PageHead } from "@/components/ui";
import { requireBodega } from "@/lib/auth";
import { canCount } from "@/lib/bodega";
import { evidencePhotos, getBodegaEntry, transferManifests } from "@/lib/bodega-data";
import { fmtInt, todayIn } from "@/lib/format";
import { productLook } from "@/lib/product-look";
import { dayLabel, shortPlace } from "@/lib/transfers";
import "../bodega.css";

export const metadata = { title: "Registrar llegada" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Un traslado visto desde la bodega: lo que le mandaron y el formulario para registrar (o corregir) lo que llegó. */
export default async function BodegaTransferPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ b?: string }> }) {
  const [user, { id }, { b }] = await Promise.all([requireBodega(), params, searchParams]);
  if (!UUID.test(id)) notFound();
  // sin ?b= se toma la primera bodega suya que tenga productos en este traslado
  const candidates = b && UUID.test(b) ? [b] : user.point_ids;
  let entry = null;
  for (const dest of candidates) {
    entry = await getBodegaEntry(id, dest, user.point_ids);
    if (entry) break;
  }
  if (!entry) notFound();
  // ya entró a Drop: no se corrige aquí, solo se ve el comprobante
  if (!canCount(entry.arrival)) redirect(`/bodega/${entry.transfer_id}/comprobante?b=${entry.dest_id}`);
  const [photos, manifests, look] = await Promise.all([evidencePhotos(entry.transfer_id, entry.dest_id), transferManifests(entry.transfer_id), productLook(entry.lines.filter((l) => !l.image_url).map((l) => l.name))]);
  const correction = !!entry.arrival;

  return (
    <div className="page page-narrow bd-page bd-wide">
      <p className="bd-back"><Link href="/bodega">← Mis recepciones</Link></p>
      <PageHead
        title={correction ? `Corregir ${entry.code}` : `Recibir ${entry.code}`}
        sub={<>De {entry.origin} a <b>{entry.dest}</b>{entry.carrier && <> · lo lleva {entry.carrier}</>}</>}
      />

      {entry.late > 0 && !correction && (
        <div className="banner" data-tone="warning" role="status">
          <span>Este traslado lleva {entry.late} {entry.late === 1 ? "día" : "días"} de demora. Si ya llegó, regístralo aquí.</span>
        </div>
      )}
      {correction && (
        <div className="banner" data-tone="info" role="status">
          <span>Ya registraste esta llegada el {dayLabel(entry.arrival!.arrived_at)}. Puedes corregir tu conteo hasta que Miranova ingrese este inventario en Drop.</span>
        </div>
      )}

      <dl className="bd-facts bd-facts-wide">
        <div><dt>Te enviaron</dt><dd>{fmtInt(entry.totals.sent)} u.</dd></div>
        <div><dt>Productos</dt><dd>{entry.lines.length}</dd></div>
        <div><dt>{entry.shipped_at && entry.shipped_at > todayIn() ? "Sale" : "Salió"}</dt><dd>{entry.shipped_at ? dayLabel(entry.shipped_at) : "—"}</dd></div>
        <div><dt>Llegada estimada</dt><dd>{entry.eta ? dayLabel(entry.eta) : "Sin fecha"}</dd></div>
        {entry.reference && <div><dt>Manifiesto</dt><dd>{entry.reference}</dd></div>}
      </dl>
      {manifests.length > 0 && (
        <p className="bd-manifests">
          Coteja con el manifiesto:{" "}
          {manifests.map((m, i) => (
            <a key={m.id} href={`/api/bodega/doc/${m.id}`} target="_blank" rel="noreferrer">{m.filename ?? `Manifiesto ${i + 1}`}</a>
          ))}
        </p>
      )}

      <ReceptionForm
        transferId={entry.transfer_id}
        destId={entry.dest_id}
        from={shortPlace(entry.origin)}
        at={shortPlace(entry.dest)}
        lines={entry.lines.map((l) => ({ ...l, image_url: l.image_url ?? look(l.name).image }))}
        arrivedAt={entry.arrival?.arrived_at ?? null}
        note={entry.arrival?.note ?? null}
        minDate={entry.from}
        photos={photos.map((p) => ({ id: p.id }))}
        correction={correction}
      />
    </div>
  );
}
