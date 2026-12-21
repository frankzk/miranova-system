import { agoText, diffText, DROP_APPROVAL_NOTE, entryStatus, needsDropApproval, needsEntry, type EntryCheck, type EntryReception } from "@/lib/drop-entry";
import { fmtInt } from "@/lib/format";
import "./drop-entry-state.css";

// Entrada a Drop de una recepción: en qué va y, por producto, lo que contó la bodega frente a lo que Drop
// registró. Se usa en la lista de Compras, en el traslado y en la orden de producción.

const when = (iso: string) => new Date(iso).toLocaleString("es-HN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "America/Tegucigalpa" });

/** En qué va frente a Drop, en una etiqueta: por ingresar (en plazo o pasado), ya registrada, marcada o no aplica. */
export function EntryPill({ reception: r, check, now, who }: { reception: EntryReception; check: EntryCheck; now: number; who?: string | null }) {
  const status = entryStatus(r, now);
  if (status === "none") return <span className="pill de-pill">{r.account_id ? "Nada que ingresar en Drop" : "No entra a Drop"}</span>;
  if (status === "stocked") {
    return (
      <span className="pill de-pill" data-tone="success">
        Ingresado en Drop · {when(r.stocked_at!)}{who ? ` · ${who}` : r.seen_at ? " · lo detectó el panel" : ""}
      </span>
    );
  }
  if (status === "seen") return <span className="pill de-pill" data-tone="info">Drop registró la entrada · {when(r.seen_at!)} · marca quitada</span>;
  if (check.done) return <span className="pill de-pill" data-tone="info">Drop ya registró la entrada: se marca sola en la próxima revisión</span>;
  return (
    <span className="pill de-pill" data-tone={status === "late" ? "danger" : "warning"}>
      Falta ingresar {fmtInt(check.pending_units)} u. en {r.account ?? "Drop"} · recibido {agoText(r.received_at, now)}
      {check.pending < check.lines.length && ` · ${check.lines.length - check.pending} de ${check.lines.length} productos ya entraron`}
    </span>
  );
}

/** Cada producto con las unidades buenas que contó la bodega y lo que Drop registró. */
export function EntryLines({ reception: r, check, now }: { reception: EntryReception; check: EntryCheck; now: number }) {
  if (!check.lines.length) return null;
  const late = entryStatus(r, now) === "late";
  return (
    <ul className="de-lines" aria-label={`Entrada a ${r.account ?? "Drop"} por producto`}>
      {check.lines.map((l, i) => {
        const diff = l.state.kind === "in" ? diffText(l.state.units, l.units) : null;
        return (
          <li key={`${l.name}-${i}`}>
            <span className="de-name">
              {l.name}
              {l.variants.length > 0 && <span className="sub"> · {l.variants.map((v) => `${v.label} ${fmtInt(v.units)}`).join(" · ")}</span>}
            </span>
            <span className="de-units">{fmtInt(l.units)} u. buenas</span>
            <span className="de-drop">
              {l.state.kind === "in" ? (
                <>Drop registró <b>{fmtInt(l.state.units)} u.</b> <span className="sub">· {when(l.state.at)}</span>{diff && <span className="im-alert-text"> · {diff} que lo contado</span>}</>
              ) : l.state.kind === "unlinked" ? (
                <span className="im-warn-text">Todavía no está en {r.account ?? "Drop"}: no se puede comprobar sola</span>
              ) : r.stocked_at ? (
                <span className="sub">Marcada a mano: Drop no mostró esta entrada</span>
              ) : (
                <span className={late ? "im-alert-text" : "sub"}>Drop todavía no la muestra</span>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * El paso que Drop no muestra: donde la bodega es de Drop (Honduras y Guatemala), hay que llamar para que
 * aprueben el inventario ingresado. Sale mientras haya algo que ingresar o recién ingresado.
 */
export function DropApprovalNote({ reception: r }: { reception: EntryReception }) {
  if (!needsEntry(r) || !needsDropApproval(r)) return null;
  return <p className="de-call"><b>No olvides la llamada.</b> {DROP_APPROVAL_NOTE}. Lo aprueba quien recibe en {r.place}.</p>;
}
