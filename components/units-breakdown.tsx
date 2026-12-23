import { fmtInt } from "@/lib/format";
import { courtesyNote } from "@/lib/transfers";

/** Lo solicitado, la cortesía y el total de un envío: la cortesía también viaja y la bodega la cuenta. */
export function UnitsBreakdown({ total, courtesy }: { total: number; courtesy: number }) {
  return (
    <dl className="ub">
      {courtesy > 0 && <div><dt>Unidades solicitadas</dt><dd>{fmtInt(total - courtesy)}</dd></div>}
      {courtesy > 0 && <div><dt>Unidades de cortesía</dt><dd>{fmtInt(courtesy)}</dd></div>}
      <div data-total><dt>Total</dt><dd>{fmtInt(total)} u.</dd></div>
    </dl>
  );
}

/** «Cortesía» o «incluye 50 de cortesía» al lado del nombre de un producto. */
export function CourtesyTag({ name, qty, courtesy }: { name: string; qty: number; courtesy?: number }) {
  const note = courtesyNote(qty, courtesy ?? 0);
  // las líneas de una entrega directa ya lo dicen en su nombre
  return !note || /\(cortes[ií]a\)$/i.test(name) ? null : <span className="bd-variant ub-tag">{note}</span>;
}
