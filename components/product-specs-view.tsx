import { LAB_FIELDS, type ProductSpecs } from "@/lib/product-specs";

/**
 * Las características de un producto, para leerlas: su foto y cada dato con su nombre. Es lo mismo que ve Miranova en
 * la solicitud y en la orden, y el laboratorio en la suya.
 */
export function SpecsView({ name, specs, photo }: { name: string; specs: ProductSpecs; photo: string | null }) {
  const rows = LAB_FIELDS.flatMap((f) => (specs[f.id] ? [[f.label, specs[f.id]!] as const] : []));
  if (!rows.length && !photo && !specs.notes && !specs.description && !specs.link) return null;
  const link = specs.link && /^https?:\/\//i.test(specs.link) ? specs.link : null;
  return (
    <div className="ps-view">
      {photo && (
        <a href={photo} target="_blank" rel="noreferrer" aria-label={`Ver la foto de ${name} en grande`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={photo} alt={`Foto de ${name}`} loading="lazy" />
        </a>
      )}
      <div>
        {specs.description && <p>{specs.description}</p>}
        {rows.length > 0 && <dl>{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
        {specs.link && <p className="sub">Proveedor: {link ? <a className="link" href={link} target="_blank" rel="noopener noreferrer">{link.replace(/^https?:\/\//i, "")}</a> : specs.link}</p>}
        {specs.notes && <p className="sub">Observaciones: {specs.notes}</p>}
      </div>
    </div>
  );
}
