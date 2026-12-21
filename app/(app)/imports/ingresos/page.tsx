import Link from "next/link";
import { CheckEntriesButton } from "@/components/drop-entry-forms";
import { DropApprovalNote, EntryLines, EntryPill } from "@/components/drop-entry-state";
import { RemoveButton } from "@/components/import-forms";
import { ImportsSubnav } from "@/components/imports-subnav";
import { PageHead } from "@/components/ui";
import { requireAnyPermission } from "@/lib/auth";
import { agoText, awaitsEntry, diffText, DROP_ENTRY_HOURS, entryOverdue, needsEntry } from "@/lib/drop-entry";
import { entryBoard, type EntryRow } from "@/lib/drop-entry-data";
import { fmtInt } from "@/lib/format";
import { can, comprasViews } from "@/lib/permissions";
import { setDeliveryStocked } from "../../produccion/actions";
import { setArrivalStocked } from "../transfers/actions";
import { checkDropEntries } from "./actions";
import "../imports.css";
import "../transfers/transfers.css";
import "./ingresos.css";

export const metadata = { title: "Entrada a Drop" };

const DAY = 86_400_000;
/** Lo ya ingresado se sigue viendo estos días, para revisar diferencias con lo que contó la bodega. */
const DONE_DAYS = 30;
const when = (iso: string) => new Date(iso).toLocaleString("es-HN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "America/Tegucigalpa" });

export default async function EntryPage() {
  const user = await requireAnyPermission("imports", "imports_view");
  // "Compras (solo ver)": se ve todo igual, sin botones para marcar ni comprobar
  const edit = can(user, "imports");
  const views = comprasViews(user);
  const { rows, imports } = await entryBoard();
  const now = Date.now();

  const pending = rows.filter((r) => awaitsEntry(r.reception)).sort((a, b) => Date.parse(a.reception.received_at) - Date.parse(b.reception.received_at));
  const done = rows
    .filter((r) => needsEntry(r.reception) && !awaitsEntry(r.reception) && now - Date.parse(r.reception.received_at) <= DONE_DAYS * DAY)
    .sort((a, b) => Date.parse(b.reception.received_at) - Date.parse(a.reception.received_at));
  const skipped = rows.filter((r) => !needsEntry(r.reception) && now - Date.parse(r.reception.received_at) <= DONE_DAYS * DAY);
  // las que Drop ya registró completas (se marcan en la próxima revisión) no cuentan como atrasadas
  const isLate = (r: EntryRow) => !r.check.done && entryOverdue(r.reception.received_at, now);
  const late = pending.filter(isLate).length + imports.filter((i) => entryOverdue(i.received_at, now)).length;
  const total = pending.length + imports.length;
  const units = pending.reduce((t, r) => t + r.check.pending_units, 0) + imports.reduce((t, i) => t + i.units, 0);
  // la orden de producción solo la abre Compras completo
  const linkTo = (r: EntryRow) => (r.reception.kind === "lab" && !views.labs ? null : r.reception.href);

  const markButton = (r: EntryRow) => {
    if (!edit) return null;
    return r.ref.kind === "transfer"
      ? <RemoveButton action={setArrivalStocked} name="id" value={r.ref.transfer_id} label="Marcar ingresado en Drop" extra={{ dest_id: r.ref.dest_id, stocked: "1" }} />
      : <RemoveButton action={setDeliveryStocked} name="delivery_id" value={r.ref.delivery_id} label="Marcar ingresado en Drop" extra={{ id: r.ref.purchase_id, stocked: "1" }} />;
  };

  return (
    <div className="page im-page tr-page de-page">
      <PageHead
        title="Entrada a Drop"
        sub={<>
          {total ? <>{fmtInt(total)} {total === 1 ? "recepción" : "recepciones"} por ingresar · {fmtInt(units)} u.</> : "Nada por ingresar"}
          {late > 0 && <> · <span className="im-alert-text">{late} con más de {DROP_ENTRY_HOURS} horas</span></>}
          {" "}· lo que las bodegas ya contaron y debe entrar al inventario de Drop
        </>}
        actions={edit && <CheckEntriesButton action={checkDropEntries} />}
      />
      <ImportsSubnav money={can(user, "money")} views={views} />

      <p className="de-how">
        Cuando una bodega registra su conteo, ingresa esas unidades buenas en Drop del país. El panel lee Drop cada 10 minutos y marca sola
        cada recepción cuando ve la entrada de todos sus productos. Si pasan {DROP_ENTRY_HOURS} horas sin entrada, avisa en Inicio y por correo.
        {" "}En Honduras (San Pedro Sula) y en Guatemala la bodega es de Drop: después de ingresarlo, <b>llama a Drop para que lo aprueben</b>;
        sin la llamada pueden tardar días en habilitar el stock.
      </p>

      {total === 0 ? (
        <div className="panel">
          <div className="empty">
            <h3>Todo lo recibido ya está en Drop</h3>
            <p>Cuando una bodega registre una llegada, aparece aquí con lo que hay que ingresar.</p>
          </div>
        </div>
      ) : (
        <>
          {pending.map((r) => {
            const href = linkTo(r);
            return (
              <section className="panel de-card" key={r.reception.key} data-alert={isLate(r) ? true : undefined} aria-labelledby={`de-${r.reception.key}`}>
                <div className="panel-head">
                  <h2 id={`de-${r.reception.key}`}>
                    {href ? <Link href={href}>{r.reception.code}</Link> : r.reception.code} <span className="de-place">→ {r.reception.place}</span>
                  </h2>
                  <span className="aside">Contado el {when(r.reception.received_at)}</span>
                </div>
                <div className="de-body">
                  <div className="tr-stocked">
                    <EntryPill reception={r.reception} check={r.check} now={now} />
                    {markButton(r)}
                  </div>
                  <EntryLines reception={r.reception} check={r.check} now={now} />
                  <DropApprovalNote reception={r.reception} />
                  {r.reception.kind === "lab" && <p className="de-note">De esta entrega entra a {r.reception.account} solo lo repartido a ese país; lo demás sigue viaje y entra a Drop allá.</p>}
                </div>
              </section>
            );
          })}

          {imports.length > 0 && (
            <section className="panel" aria-labelledby="de-imports">
              <div className="panel-head">
                <h2 id="de-imports">Importaciones recibidas</h2>
                <span className="aside">Pasan solas a “Ingresado en Drop” cuando Drop registra todos sus productos</span>
              </div>
              <ul className="im-list de-imports">
                {imports.map((i) => (
                  <li key={i.key}>
                    <span className="grow">
                      {views.imports ? <Link className="strong" href={i.href}>{i.code}</Link> : <span className="strong">{i.code}</span>}
                      <span className="sub"> · {i.place} · {fmtInt(i.units)} u. buenas{i.account ? ` · entra a ${i.account}` : ""}</span>
                    </span>
                    <span className="pill" data-tone={entryOverdue(i.received_at, now) ? "danger" : "warning"}>Recibida {agoText(i.received_at, now)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      {done.length > 0 && (
        <section className="panel" aria-labelledby="de-done">
          <div className="panel-head">
            <h2 id="de-done">Ya en Drop</h2>
            <span className="aside">Últimos {DONE_DAYS} días · con lo que Drop registró frente a lo que contó la bodega</span>
          </div>
          <div className="table-scroll">
            <table className="table stack de-table">
              <thead>
                <tr>
                  <th>Recepción</th>
                  <th>Contado</th>
                  <th className="r">Contó la bodega</th>
                  <th className="r">Registró Drop</th>
                  <th>Estado</th>
                </tr>
              </thead>
              <tbody>
                {done.map((r) => {
                  const href = linkTo(r);
                  // lo que Drop registró: lo que se ve ahora o, si ya no se ve, lo anotado al marcar. Marcada a mano
                  // con productos sin comprobar: solo lo que sí se vio, sin compararlo con el total
                  const partial = !r.check.done && r.reception.seen_units === null;
                  const seen = r.check.done ? r.check.seen : r.reception.seen_units ?? (r.check.seen > 0 ? r.check.seen : null);
                  const diff = seen === null || partial ? null : diffText(seen, r.check.expected);
                  return (
                    <tr key={r.reception.key}>
                      <td data-slot="id">
                        {href ? <Link className="strong" href={href}>{r.reception.code}</Link> : <span className="strong">{r.reception.code}</span>}
                        <div className="sub">{r.reception.place}</div>
                      </td>
                      <td className="nowrap" data-label="Contado">{when(r.reception.received_at)}</td>
                      <td className="num" data-label="Contó la bodega">{fmtInt(r.check.expected)}</td>
                      <td className="num" data-label="Registró Drop">
                        {seen === null ? <span className="subtle">—</span> : fmtInt(seen)}
                        {diff && <div className="sub im-alert-text">{diff}</div>}
                        {partial && <div className="sub">{seen === null ? "marcada a mano" : `${r.check.pending} ${r.check.pending === 1 ? "producto" : "productos"} sin comprobar`}</div>}
                      </td>
                      <td data-label="Estado"><EntryPill reception={r.reception} check={r.check} now={now} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {skipped.length > 0 && (
        <p className="de-how de-skipped">
          {skipped.length === 1 ? "1 recepción reciente no entra a Drop" : `${fmtInt(skipped.length)} recepciones recientes no entran a Drop`}: son de bodegas de Mireva o no trajeron unidades buenas
          ({skipped.slice(0, 4).map((r) => `${r.reception.code} en ${r.reception.place}`).join(", ")}{skipped.length > 4 ? "…" : ""}).
        </p>
      )}
    </div>
  );
}
