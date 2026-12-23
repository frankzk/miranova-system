import Link from "next/link";
import { notFound } from "next/navigation";
import { IconDownload, IconPlus } from "@/components/icons";
import { RemoveButton } from "@/components/import-forms";
import { SideSheet } from "@/components/side-sheet";
import {
  AddLineForm, ArrivalForm, DeleteTransferForm, EditLineForm, ShipForm, TransferCostForm, TransferDocUpload, TransferHeaderForm,
} from "@/components/transfer-forms";
import { ShipChecklist } from "@/components/ship-checklist";
import { DropApprovalNote, EntryLines, EntryPill } from "@/components/drop-entry-state";
import { PageHead } from "@/components/ui";
import { CourtesyTag } from "@/components/units-breakdown";
import { requireAnyPermission } from "@/lib/auth";
import { COUNTRIES, countryByCode } from "@/lib/countries";
import { can } from "@/lib/permissions";
import { fmtInt, todayIn } from "@/lib/format";
import { currencyRates } from "@/lib/expenses-data";
import { catalogChoices } from "@/lib/imports-data";
import { moneySymbol, toUsd } from "@/lib/money";
import { marketAccounts } from "@/lib/profit-data";
import {
  byDestination, dayLabel, delayAction, delayText, destinationsFor, lineLabel, goodUnits, hasIssues, lateDays, shipChecklist, shortage, sourceRequest, totals, transferCostSummary, transferDocLabel, transferStatus,
} from "@/lib/transfers";
import { getTransfer, listPoints, listTransferCosts } from "@/lib/transfers-data";
import { transferEntries, type EntryRow } from "@/lib/drop-entry-data";
import {
  addTransferCost, addTransferLine, deleteTransfer, registerArrival, removeTransferCost, removeTransferDocument, removeTransferLine, setArrivalStocked, setTransferCancelled, shipTransfer,
  updateTransfer, updateTransferLine,
} from "../actions";
import "../../imports.css";
import "../transfers.css";

export const metadata = { title: "Traslado" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const day = dayLabel;
const when = (iso: string) => new Date(iso).toLocaleString("es-HN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "America/Tegucigalpa" });
const kb = (n: number | null) => (n ? (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`) : "");
const amount = (n: number, currency = "USD") => `${moneySymbol(currency)}${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default async function TransferPage({ params }: { params: Promise<{ id: string }> }) {
  const [user, { id }] = await Promise.all([requireAnyPermission("imports", "imports_view"), params]);
  // "Compras (solo ver)": se ve todo igual, sin botones para cambiar nada
  const edit = can(user, "imports");
  if (!UUID.test(id)) notFound();
  const [t, points] = await Promise.all([getTransfer(id), listPoints()]);
  if (!t) notFound();
  const today = todayIn();
  const st = transferStatus(t.status);
  const tt = totals(t.items);
  const groups = byDestination(t, points);
  const origin = points.find((p) => p.id === t.origin_id);
  const country = countryByCode(t.dest_country)?.name ?? t.dest_country;
  const dests = destinationsFor(points, t.dest_country).filter((p) => p.id !== t.origin_id);
  // demorado: pasó su fecha estimada o, sin ella, lleva 7 días en camino
  const lateBy = lateDays(t, today);
  const late = lateBy > 0;
  const traveling = t.shipped_at ? Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${t.shipped_at}T00:00:00Z`)) / 86_400_000) : null;
  const closed = t.status === "cancelled" || t.status === "arrived";
  const canAdd = edit && !closed && dests.some((d) => !t.arrivals.some((a) => a.dest_id === d.id));
  // catálogo de Drop solo si se pueden agregar productos (pesa): el del país destino y, al buscar, los de otros países
  const catalog = canAdd ? await catalogChoices(t.dest_country).catch(() => ({ choices: [], foreign: [] })) : { choices: [], foreign: [] };
  const choices = [...catalog.choices, ...catalog.foreign.map((f) => ({ ...f, account_name: undefined, also: undefined }))];
  const countries = COUNTRIES.map((c) => ({ code: c.code, name: c.name }));
  const manifest = t.documents.filter((d) => d.kind === "manifest");
  // lo que costó el traslado: lo ve y lo carga Compras (el candado de envío lo exige), y lo ve Dinero.
  // "Compras (solo ver)" no ve montos; mientras se prepara igual se leen, solo para saber si el candado se cumple
  const showCosts = edit || can(user, "money");
  const [costs, rates] = showCosts ? await Promise.all([listTransferCosts(t.id), marketAccounts().then(currencyRates)]) : [t.status === "preparing" ? await listTransferCosts(t.id) : [], {}];
  const cost = transferCostSummary(costs, t.items, rates);
  const destCurrency = countryByCode(t.dest_country)?.currency;
  // candado de envío: lo que falta para poder marcarlo como enviado (vale para todos)
  const checks = shipChecklist({ items: t.items.length, documents: t.documents, costs, eta: t.eta });
  const pendingChecks = checks.filter((c) => !c.ok && c.id !== "eta").length;
  // el comprobante de un costo trae montos: no se lista para quien no ve costos ("Compras (solo ver)" sin Dinero)
  const docs = t.documents.filter((d) => showCosts || d.kind !== "cost");
  // lo que cada bodega contó frente a las entradas que registró Drop; si falla, la página se ve igual sin ese detalle
  const entries: Map<string, EntryRow> = t.arrivals.length ? await transferEntries(t.id).catch((e) => (console.error("traslado: entrada a Drop", e), new Map<string, EntryRow>())) : new Map<string, EntryRow>();
  const now = Date.now();

  return (
    <div className="page im-page tr-page">
      <p className="tr-back"><Link href="/imports/transfers">← Traslados</Link></p>
      <PageHead
        title={t.code}
        sub={<>
          <span className="pill" data-tone={st.tone}>{st.label}</span>
          {late && <> <span className="pill" data-tone="danger">Demorado</span></>}
          {" "}· {origin?.name ?? "Origen borrado"} → <b>{country}</b>
          {t.carrier && <> · lo lleva {t.carrier}</>}
          {t.reference && <> · manifiesto {t.reference}</>}
        </>}
        actions={edit && <>
          {t.status === "preparing" && (
            <SideSheet trigger="Marcar como enviado" triggerClass="btn btn-primary" title={`Enviar ${t.code}`} sub={t.items.length ? `${t.items.length} ${t.items.length === 1 ? "producto" : "productos"} · ${fmtInt(tt.sent)} u.` : "Primero agrega los productos"}>
              <ShipForm action={shipTransfer} id={t.id} carrier={t.carrier} reference={t.reference} eta={t.eta} checks={checks} country={t.dest_country} countryName={country} />
            </SideSheet>
          )}
          <SideSheet trigger="Editar datos" title={`Editar ${t.code}`} sub="Origen, quién lo lleva, manifiesto y fechas">
            <TransferHeaderForm action={updateTransfer} v={t} points={points} countries={countries} hasItems={t.items.length > 0} />
          </SideSheet>
          {t.status !== "arrived" && (
            <RemoveButton
              action={setTransferCancelled} name="id" value={t.id} label={t.status === "cancelled" ? "Reabrir" : "Cancelar traslado"}
              confirmText={t.status === "cancelled" ? undefined : `¿Cancelar ${t.code}? No cuenta como enviado (vuelve a "Por enviar").`}
              extra={{ cancel: t.status === "cancelled" ? "0" : "1" }}
            />
          )}
          {!t.arrivals.length && (
            <SideSheet trigger="Eliminar" triggerClass="btn btn-ghost btn-danger" title={`Eliminar ${t.code}`}>
              <DeleteTransferForm action={deleteTransfer} transferId={t.id} />
            </SideSheet>
          )}
        </>}
      />

      {late && (
        <div className="banner" data-tone="danger" role="status">
          <span><b>{delayText({ eta: t.eta, days: lateBy, traveling })}.</b> {delayAction({ carrier: t.carrier, missing: groups.filter((g) => !g.arrival).map((g) => g.point.name) })}.</span>
        </div>
      )}

      {t.status === "preparing" && (
        <section className="panel tr-lock" aria-labelledby="tr-lock-h">
          <div className="panel-head">
            <h2 id="tr-lock-h">Para marcarlo como enviado</h2>
            <span className="aside">{pendingChecks ? <span className="im-warn-text">{pendingChecks === 1 ? "Falta 1 cosa" : `Faltan ${pendingChecks} cosas`}</span> : "Todo listo: ya se puede enviar"}</span>
          </div>
          <div className="panel-body">
            <ShipChecklist checks={checks} notes={{ eta: "se escribe al enviarlo" }} />
            <p className="tr-lock-note">Vale para todos, también dueños y gerencia: sin manifiesto, foto de la carga, costo con su comprobante y fecha estimada de llegada, el traslado no sale.</p>
          </div>
        </section>
      )}

      <section className="metrics" aria-label="Resumen">
        <div className="metric">
          <span className="label">Salieron</span>
          <span className="value">{fmtInt(tt.sent)} u.</span>
          <span className="foot">{tt.lines} {tt.lines === 1 ? "producto" : "productos"} · {groups.length} {groups.length === 1 ? "bodega" : "bodegas"}</span>
        </div>
        <div className="metric">
          <span className="label">Salió</span>
          <span className="value sm">{t.shipped_at ? day(t.shipped_at) : "Todavía no"}</span>
          <span className="foot">{t.status === "preparing" ? "Se está preparando" : t.carrier ?? ""}</span>
        </div>
        <div className="metric" data-alert={late || undefined}>
          <span className="label">{t.status === "arrived" ? "Llegó" : "Llegada estimada"}</span>
          <span className="value sm">{t.status === "arrived" ? day(t.arrivals.map((a) => a.arrived_at).sort().at(-1) ?? null) : !t.eta && t.status === "transit" ? "Sin fecha" : day(t.eta)}</span>
          <span className="foot">{late ? (t.eta ? `${lateBy} ${lateBy === 1 ? "día" : "días"} de demora` : `Salió hace ${traveling} días`) : t.arrivals.length && t.status === "transit" ? `Llegó a ${t.arrivals.length} de ${groups.length} bodegas` : ""}</span>
        </div>
        <div className="metric" data-alert={tt.counted > 0 && hasIssues(tt) ? true : undefined}>
          <span className="label">Llegaron</span>
          <span className="value">{tt.counted ? `${fmtInt(tt.received)} u.` : "—"}</span>
          <span className="foot">{tt.counted ? ([tt.shortage && `merma ${fmtInt(tt.shortage)}`, tt.damaged && `${fmtInt(tt.damaged)} dañadas`].filter(Boolean).join(" · ") || "Completo, sin daños") : "Se registra en cada bodega"}</span>
        </div>
      </section>

      {groups.length === 0 && (
        <section className="panel">
          <div className="panel-head"><h2>Productos</h2></div>
          <p className="panel-body muted">{edit ? "Agrega los productos que salen en este traslado, cada uno con la bodega a la que va." : "Todavía no tiene productos."}</p>
        </section>
      )}

      {groups.map((g) => {
        const editable = edit && !closed && !g.arrival;
        const canArrive = edit && (t.status === "transit" || (t.status === "arrived" && !!g.arrival));
        // fotos que subió la bodega como evidencia de su conteo
        const evidence = t.documents.filter((d) => d.kind === "photo" && d.dest_id === g.point.id);
        const entry = entries.get(g.point.id);
        // lo de una bodega de Mireva no entra a Drop: la marca solo cierra su conteo
        const toDrop = !entry || !!entry.reception.account_id;
        return (
          <section className="panel tr-dest" key={g.point.id} aria-labelledby={`tr-d-${g.point.id}`}>
            <div className="panel-head">
              <h2 id={`tr-d-${g.point.id}`}>→ {g.point.name}</h2>
              <span className="aside">
                {g.arrival ? <>Llegó el {day(g.arrival.arrived_at)}{g.arrival.received_by && t.people[g.arrival.received_by] ? ` · registró ${t.people[g.arrival.received_by].split(" ")[0]}` : ""}</> : t.status === "transit" ? (late ? <span className="im-alert-text">Sin llegar · demorado</span> : "En camino") : t.status === "preparing" ? "Preparando" : st.label}
              </span>
              {canArrive && (
                <SideSheet trigger={g.arrival ? "Corregir llegada" : "Registrar llegada"} triggerClass={g.arrival ? "btn btn-ghost btn-sm" : "btn btn-primary btn-sm"} title={`Llegada a ${g.point.name}`} sub={`${t.code} · ${fmtInt(g.totals.sent)} u. salieron`}>
                  <ArrivalForm
                    action={registerArrival} transferId={t.id} destId={g.point.id} arrivedAt={g.arrival?.arrived_at ?? null} note={g.arrival?.note ?? null} minDate={t.shipped_at}
                    lines={g.items.map((i) => ({ id: i.id, name: i.name, variant: i.variant ?? null, qty: i.qty, received_qty: i.received_qty, damaged_qty: i.damaged_qty, received_note: i.received_note }))}
                  />
                </SideSheet>
              )}
            </div>
            {g.arrival?.note && <p className="panel-note">{g.arrival.note}</p>}
            <div className="table-scroll">
              <table className="table stack tr-lines">
                <thead>
                  <tr>
                    <th>Producto</th>
                    <th className="r">Salieron</th>
                    <th className="r">Llegaron</th>
                    <th className="r">Dañadas</th>
                    <th className="r">Merma</th>
                    <th className="r">Buenas</th>
                    {editable && <th><span className="sr-only">Acciones</span></th>}
                  </tr>
                </thead>
                <tbody>
                  {g.items.map((i) => {
                    const miss = shortage(i);
                    return (
                      <tr key={i.id}>
                        <td data-slot="id">
                          <div className="tr-prod">
                            {i.image_url ? <img src={i.image_url} alt="" loading="lazy" /> : <span className="im-noimg" aria-hidden />}
                            <div>
                              <span className="strong">{i.name}</span>{i.variant && <span className="tr-variant">{i.variant}</span>} <CourtesyTag name={i.name} qty={i.qty} courtesy={i.courtesy_qty} />
                              <div className="sub">{[i.kind === "maquila" ? "Maquilado" : "Importado", i.sku && `SKU ${i.sku}`, i.source?.startsWith("lab:") && "de una orden de producción"].filter(Boolean).join(" · ")}{sourceRequest(i.source) && <> · {can(user, "requests") ? <Link className="link" href={`/requests/${sourceRequest(i.source)}`}>ver su solicitud</Link> : "de una solicitud"}</>}</div>
                              {i.received_note && <div className="sub tr-note">{i.received_note}</div>}
                            </div>
                          </div>
                        </td>
                        <td className="num strong" data-label="Salieron">{fmtInt(i.qty)}</td>
                        <td className="num" data-label="Llegaron">{i.received_qty === null ? <span className="subtle">—</span> : fmtInt(i.received_qty)}</td>
                        <td className="num" data-label="Dañadas">{i.received_qty === null ? <span className="subtle">—</span> : i.damaged_qty ? <span className="im-alert-text">{fmtInt(i.damaged_qty)}</span> : "0"}</td>
                        <td className="num" data-label="Merma">{miss === null ? <span className="subtle">—</span> : miss ? <span className="im-alert-text">{fmtInt(miss)}</span> : "0"}</td>
                        <td className="num" data-label="Buenas">{i.received_qty === null ? <span className="subtle">—</span> : fmtInt(goodUnits(i) ?? 0)}</td>
                        {editable && (
                          <td className="r nowrap">
                            <SideSheet trigger="Editar" triggerClass="btn btn-ghost btn-sm" title={lineLabel(i)} sub="Unidades, clase y bodega">
                              <EditLineForm action={updateTransferLine} transferId={t.id} item={i} dests={dests} />
                            </SideSheet>
                            <RemoveButton action={removeTransferLine} name="item_id" value={i.id} confirmText={`¿Quitar ${lineLabel(i)} del traslado?`} extra={{ id: t.id }} />
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {(evidence.length > 0 || g.arrival) && (
              <div className="tr-recv-foot">
                {evidence.length > 0 && (
                  <ul className="tr-evidence" aria-label={`Fotos de evidencia de ${g.point.name}`}>
                    {evidence.map((d, n) => (
                      <li key={d.id}>
                        <a href={`/api/transfers/doc/${d.id}`} target="_blank" rel="noreferrer" title={d.filename ?? `Foto ${n + 1}`}>
                          <img src={`/api/transfers/doc/${d.id}`} alt={`Foto de evidencia ${n + 1} de ${g.point.name}`} loading="lazy" />
                        </a>
                      </li>
                    ))}
                  </ul>
                )}
                {g.arrival && (
                  <div className="tr-stocked">
                    {!toDrop ? (
                      // bodega de Mireva: no hay entrada a Drop; la marca cierra el conteo
                      <>
                        <span className="pill" data-tone={g.arrival.stocked_at ? "success" : undefined}>{g.arrival.stocked_at ? `Conteo cerrado · ${when(g.arrival.stocked_at)}` : "No entra a Drop"}</span>
                        {edit && (g.arrival.stocked_at
                          ? <RemoveButton action={setArrivalStocked} name="id" value={t.id} label="Reabrir conteo" extra={{ dest_id: g.point.id, stocked: "0" }} confirmText="¿Reabrir el conteo? La bodega podrá volver a corregirlo." />
                          : <RemoveButton action={setArrivalStocked} name="id" value={t.id} label="Cerrar conteo" extra={{ dest_id: g.point.id, stocked: "1" }} />)}
                      </>
                    ) : g.arrival.stocked_at ? (
                      <>
                        {entry
                          ? <EntryPill reception={entry.reception} check={entry.check} now={now} who={g.arrival.stocked_by && t.people[g.arrival.stocked_by] ? t.people[g.arrival.stocked_by].split(" ")[0] : null} />
                          : <span className="pill" data-tone="success">Ingresado en Drop · {when(g.arrival.stocked_at)}{g.arrival.stocked_by && t.people[g.arrival.stocked_by] ? ` · ${t.people[g.arrival.stocked_by].split(" ")[0]}` : ""}</span>}
                        {edit && <RemoveButton action={setArrivalStocked} name="id" value={t.id} label="Quitar marca" extra={{ dest_id: g.point.id, stocked: "0" }} confirmText="¿Quitar la marca? La bodega podrá volver a corregir su conteo." />}
                      </>
                    ) : (
                      <>
                        {entry
                          ? <EntryPill reception={entry.reception} check={entry.check} now={now} />
                          : <span className="pill" data-tone="warning">Falta ingresar en Drop {fmtInt(g.totals.received - g.totals.damaged)} u. buenas</span>}
                        {edit && <RemoveButton action={setArrivalStocked} name="id" value={t.id} label="Marcar ingresado en Drop" extra={{ dest_id: g.point.id, stocked: "1" }} />}
                      </>
                    )}
                    <span className="sub">{g.arrival.stocked_at ? "La bodega ya no puede corregir su conteo." : toDrop ? "Mientras no esté marcado, la bodega puede corregir su conteo. Se marca solo cuando Drop registra la entrada." : "Mientras no se cierre, la bodega puede corregir su conteo."}</span>
                  </div>
                )}
              </div>
            )}
            {g.arrival && entry && toDrop && entry.check.lines.length > 0 && (
              <div className="tr-entry">
                <h3>Entrada a {entry.reception.account}</h3>
                <EntryLines reception={entry.reception} check={entry.check} now={now} />
                <DropApprovalNote reception={entry.reception} />
              </div>
            )}
          </section>
        );
      })}

      {canAdd && (
        <div className="tr-add">
          <SideSheet trigger={<><IconPlus /> Agregar producto</>} triggerClass="btn" title="Agregar producto" sub={`A una bodega de ${country}`}>
            <AddLineForm action={addTransferLine} transferId={t.id} dests={dests.filter((d) => !t.arrivals.some((a) => a.dest_id === d.id))} choices={choices} foreign={[]} country={country} />
          </SideSheet>
        </div>
      )}

      {showCosts && (
        <section className="panel tr-cost" aria-labelledby="tr-cost">
          <div className="panel-head">
            <h2 id="tr-cost">Costo del traslado</h2>
            <span className="aside">
              {cost.per_unit !== null
                ? <><b>{amount(cost.total_usd)}</b> en total · <b>{amount(cost.per_unit)}</b> por unidad ({fmtInt(cost.units)} u.)</>
                : costs.length ? "Sin tipo de cambio para pasarlo a dólares" : "Todavía sin costos"}
            </span>
          </div>
          <div className="panel-body">
            {costs.length > 0 && (
              <ul className="im-list">
                {costs.map((c) => {
                  const usd = toUsd(c.amount, c.currency, rates);
                  return (
                    <li key={c.id}>
                      <span className="grow">
                        {c.label}{" "}
                        {c.document_id
                          ? <a className="tr-receipt" href={`/api/transfers/doc/${c.document_id}`} target="_blank" rel="noreferrer">Ver comprobante</a>
                          : <span className="pill" data-tone="warning">Sin comprobante</span>}
                      </span>
                      <span className="num">
                        {amount(c.amount, c.currency)}
                        {c.currency !== "USD" && <span className="sub"> {usd === null ? "· sin tipo de cambio" : `≈ ${amount(usd)}`}</span>}
                      </span>
                      {edit && <RemoveButton action={removeTransferCost} name="cost_id" value={c.id} confirmText={`¿Quitar el costo “${c.label}”?`} />}
                    </li>
                  );
                })}
              </ul>
            )}
            {cost.per_unit !== null && (
              <p className="tr-cost-note">
                Se reparte por igual entre las unidades{tt.counted ? " buenas (lo que faltó o llegó dañado lo pagan las demás)" : " enviadas"}. Sirve para revisar el traslado
                de cada ficha en Costos por producto.
              </p>
            )}
            {edit && <TransferCostForm action={addTransferCost} transferId={t.id} defaultCurrency={destCurrency === "GTQ" || destCurrency === "HNL" || destCurrency === "CRC" ? destCurrency : "USD"} />}
            {!edit && costs.length === 0 && <p className="muted">Nadie cargó todavía lo que costó este traslado.</p>}
          </div>
        </section>
      )}

      <div className="im-two">
        <section className="panel" aria-labelledby="tr-docs">
          <div className="panel-head">
            <h2 id="tr-docs">Manifiesto y documentos</h2>
            <span className="aside">{manifest.length ? "Manifiesto subido" : <span className="im-warn-text">Falta el manifiesto</span>}</span>
          </div>
          <div className="panel-body">
            {docs.length > 0 && (
              <ul className="im-list">
                {docs.map((d) => (
                  <li key={d.id}>
                    <span className="tag">{transferDocLabel(d.kind)}</span>
                    <span className="grow clip"><a href={`/api/transfers/doc/${d.id}`} target="_blank" rel="noreferrer">{d.filename ?? "archivo"}</a><span className="sub"> · {kb(d.size_bytes)}</span></span>
                    <a className="btn btn-ghost btn-sm" href={`/api/transfers/doc/${d.id}?dl=1`} aria-label={`Descargar ${d.filename ?? "archivo"}`}><IconDownload /></a>
                    {/* el comprobante de un costo se borra con su costo */}
                    {edit && d.kind !== "cost" && <RemoveButton action={removeTransferDocument} name="doc_id" value={d.id} label="Borrar" confirmText={`¿Borrar ${d.filename ?? "el archivo"}?`} />}
                  </li>
                ))}
              </ul>
            )}
            {edit && <TransferDocUpload transferId={t.id} />}
            {t.notes && <p className="tr-notes"><b>Notas:</b> {t.notes}</p>}
          </div>
        </section>

        <section className="panel" aria-labelledby="tr-hist">
          <div className="panel-head"><h2 id="tr-hist">Historial</h2></div>
          <div className="panel-body">
            <ol className="im-timeline">
              {t.events.map((e) => (
                <li key={e.id}>
                  <span className="dot" data-tone="neutral" aria-hidden />
                  <div>
                    <div><b>{e.note}</b></div>
                    <div className="sub">{when(e.at)}{e.by_user && t.people[e.by_user] ? ` · ${t.people[e.by_user]}` : ""}</div>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>
      </div>
    </div>
  );
}
