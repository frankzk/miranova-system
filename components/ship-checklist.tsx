import type { ShipCheck, ShipCheckId } from "@/lib/transfers";
import { IconCheck } from "./icons";
import "./ship-checklist.css";

/**
 * El candado de envío a la vista: qué ya está y qué falta para marcar un traslado como enviado. Sin estado:
 * sirve en páginas del servidor y dentro de formularios de cliente. `notes` agrega una aclaración a lo que falta
 * (por ejemplo, que la fecha estimada se escribe al enviarlo).
 */
export function ShipChecklist({ checks, notes = {} }: { checks: readonly ShipCheck[]; notes?: Partial<Record<ShipCheckId, string>> }) {
  return (
    <ul className="ship-checks" aria-label="Lo que hace falta para enviarlo">
      {checks.map((c) => (
        <li key={c.id} data-ok={c.ok || undefined}>
          <span className="ship-mark" aria-hidden>{c.ok ? <IconCheck /> : null}</span>
          <span>{c.label}{!c.ok && notes[c.id] && <span className="ship-note"> · {notes[c.id]}</span>}</span>
          <span className="sr-only">{c.ok ? ": listo" : ": falta"}</span>
        </li>
      ))}
    </ul>
  );
}
