import Link from "next/link";
import { notFound } from "next/navigation";
import { IconDownload, IconPlus } from "@/components/icons";
import { RemoveButton } from "@/components/import-forms";
import { LabForm } from "@/components/lab-forms";
import { OrderLines } from "@/components/order-lines";
import { SpecsView } from "@/components/product-specs-view";
import { LabDeliveryForm } from "@/components/lab-delivery";
import { ConfirmOrderForm, ReplaceForm, SpecUpload } from "@/components/production-forms";
import { CopyText } from "@/components/copy-text";
import { DropApprovalNote, EntryLines, EntryPill } from "@/components/drop-entry-state";
import { CoveredRequests } from "@/components/covered-requests";
import { SideSheet } from "@/components/side-sheet";
import { PageHead } from "@/components/ui";
import { LightPill, ReceptionCount } from "@/components/warehouse-ui";
import { requirePermission } from "@/lib/auth";
import { countryByCode } from "@/lib/countries";
import { fmtInt, todayIn } from "@/lib/format";
import { LAB_DESTINATIONS, labStatus, orderBase, sameOrder } from "@/lib/lab-purchases";
import { defaultGtqRate } from "@/lib/lab-purchases-data";
import { can } from "@/lib/permissions";
import { accountCountry, countryAllocation, courtesySplit, deliveryDiff, hubCourtesy, progressText, replaceNotice, isBoxKind, labDocLabel, movedPromise, SPEC_REQUIRED, specMissing } from "@/lib/production";
import { docsOf, getOrder, listOrders } from "@/lib/production-data";
import { hasLabSpecs } from "@/lib/product-specs";
import { requestType } from "@/lib/store-requests";
import { coveredRequests, type Share } from "@/lib/request-page-data";
import { deliveryLines } from "@/lib/lab-delivery-data";
import { orderLook } from "@/lib/product-look";
import { orderLight } from "@/lib/schedule";
import { needsEntry } from "@/lib/drop-entry";
import { orderEntries, type EntryRow } from "@/lib/drop-entry-data";
import { dayLabel, HUB_COUNTRY } from "@/lib/transfers";
import { listPoints } from "@/lib/transfers-data";
import { removeDelivery, removeSpec, setDeliveryStocked } from "../../../produccion/actions";
import { saveLabPurchase } from "../actions";
import "../../imports.css";
import "../../transfers/transfers.css";
import "../labs.css";
import "../../../produccion/produccion.css";
import "../../../bodega/bodega.css";

export const metadata = { title: "Orden de producción" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const when = (iso: string) => new Date(iso).toLocaleString("es-HN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "America/Tegucigalpa" });

/** Una orden de producción para Compras: ficha técnica, reparto (con la cortesía), entregas y lo que falta. */
export default async function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  const [user, { id }] = await Promise.all([requirePermission("imports"), params]);
  if (!UUID.test(id)) notFound();
  const [order, points, fx, covered] = await Promise.all([
    getOrder(id), listPoints(), defaultGtqRate().catch(() => 7.75),
    coveredRequests().catch((e) => (console.error("orden: solicitudes que cubre", e), new Map<string, Share[]>())),
  ]);
  if (!order) notFound();
  const group = order.group_id ? sameOrder(await listOrders(), order) : [order];
  const { image: photo, specs: known } = (await orderLook([order]))(order), described = hasLabSpecs(known) || !!photo;
  const money = can(user, "money");
  const today = todayIn();
  const p = order.progress;
  const st = labStatus(order.status);
  const lab = points.find((x) => x.id === order.lab_point_id);
  const pointName = (pid: string) => points.find((x) => x.id === pid)?.name ?? "Bodega borrada";
  const specs = docsOf(order, "spec");
  const cancelled = order.status === "cancelled";
  const canDeliver = !cancelled && !specMissing(order.has_spec) && p.pending > 0;
  const lines = canDeliver ? await deliveryLines(order, points) : [];
  const light = orderLight([order], today);
  const parts = LAB_DESTINATIONS.filter((d) => (order.distribution[d.id] ?? 0) > 0);
  const byCountry = countryAllocation(order.distribution);
  // la cortesía que llega a la bodega de Guatemala se reparte sola: al destino con más unidades (o por igual si empatan)
  const gift = courtesySplit(order.distribution, hubCourtesy(order.deliveries));
  const giftAway = Object.keys(gift).some((account) => accountCountry(account) !== HUB_COUNTRY);
  const giftDirect = p.courtesy_dispatched > 0 ? order.deliveries.filter((d) => d.transfer_id && d.courtesy_qty > 0) : [];
  const notice = replaceNotice(order, order.deliveries, p);
  // lo que la bodega de Guatemala recibió frente a las entradas de Drop; si falla, la página se ve igual sin ese detalle
  const entries: Map<string, EntryRow> = order.deliveries.some((d) => d.reception && !d.transfer_id)
    ? await orderEntries(order.id).catch((e) => (console.error("orden: entrada a Drop", e), new Map<string, EntryRow>()))
    : new Map<string, EntryRow>();
  const now = Date.now();

  return (
    <div className="page im-page pr-page">
      <p className="tr-back"><Link href="/imports/labs">← Producción</Link></p>
      <PageHead
        title={<>{order.code && <span className="pr-code">{order.code}</span>} {order.product}</>}
        sub={<>
          <span className="pill" data-tone={st.tone}>{st.label}</span>
          {" "}· {lab?.name ?? order.lab_name ?? "Laboratorio sin indicar"} · solicitada el {dayLabel(order.requested_at)}
          {order.requested_by && <> por {order.requested_by}</>}
          {order.promised_at && <> · prometida para el {dayLabel(order.promised_at)}</>}
          {order.request_type && order.request_type !== "product" && <> · {requestType(order.request_type).label}</>}
          {light && !cancelled && <> <LightPill light={light} /></>}
        </>}
        actions={<>
          {canDeliver && (
            <SideSheet trigger={<><IconPlus /> Registrar entrega</>} triggerClass="btn btn-primary" title={`Entrega de ${order.code ?? order.product}`} sub="A nombre del laboratorio: lote, cajas, fotos y a dónde va">
              <LabDeliveryForm orderId={order.id} lines={lines} />
            </SideSheet>
          )}
          <SideSheet trigger="Editar" title={order.product} sub="Producto, cantidad, reparto, entrega prometida y estado">
            <LabForm action={saveLabPurchase} v={order} today={today} money={money} defaultFx={fx} labs={[]} products={[]} />
          </SideSheet>
        </>}
      />

      {specMissing(order.has_spec) && !cancelled && (
        <div className="banner" data-tone="danger" role="status">
          <span><b>Falta la ficha técnica.</b> Mientras no la subas, el laboratorio no ve esta orden ni puede registrar entregas.</span>
        </div>
      )}
      {group.length > 1 && (
        <nav className="panel pr-group" aria-label="Productos de esta orden">
          <div className="panel-head"><h2>{orderBase(order.code)} lleva {group.length} productos</h2><span className="aside">{fmtInt(group.reduce((s, o) => s + o.qty_requested, 0))} u. por producir</span></div>
          <OrderLines orders={group} current={order.id} base="/imports/labs" />
        </nav>
      )}
      {!cancelled && !order.confirmed_at && order.deliveries.length === 0 && (
        <div className="banner" data-tone="info" role="status">
          <span><b>{lab?.name ?? "El laboratorio"} todavía no confirma la orden.</b> Lo hace desde su pantalla. Hasta entonces la puedes cambiar; después, un cambio va como una orden nueva.</span>
          <ConfirmOrderForm id={order.id} forLab />
        </div>
      )}
      {movedPromise(order) && !p.complete && !cancelled && (
        <div className="banner" data-tone="warning" role="status">
          <span><b>{lab?.name ?? "El laboratorio"} cambió la entrega prometida al {dayLabel(order.promised_at!)}</b> ({movedPromise(order)}).</span>
        </div>
      )}
      {notice && (
        <div className="banner" data-tone="warning" role="status">
          <span>
            <b>Hay {fmtInt(p.to_replace)} {p.to_replace === 1 ? "unidad" : "unidades"} por reponer.</b> {p.replace_open > 0 ? "Abajo, en su entrega, elige si se reponen ya, en la siguiente orden o no se cobran." : "El laboratorio ya lo ve en su orden."} Si quieres, mándale el aviso también por WhatsApp.
          </span>
          <CopyText text={notice} label="Copiar aviso para WhatsApp" />
        </div>
      )}

      <section className="metrics" aria-label="Resumen">
        <div className="metric">
          <span className="label">Solicitadas</span>
          <span className="value">{fmtInt(p.requested)} u.</span>
          <span className="foot">{p.courtesy_dispatched > 0 ? `+ ${fmtInt(p.courtesy_dispatched)} de cortesía que registró el laboratorio` : "La cortesía la registra el laboratorio al entregar"}</span>
        </div>
        <div className="metric">
          <span className="label">Recibidas buenas</span>
          <span className="value">{fmtInt(p.good)} u.</span>
          <span className="foot">{[p.shortage && `faltaron ${fmtInt(p.shortage)}`, p.damaged && `${fmtInt(p.damaged)} dañadas`, p.courtesy_received && `${fmtInt(p.courtesy_received)} de cortesía`].filter(Boolean).join(" · ") || (order.deliveries.length ? "Sin faltantes ni daños" : "Todavía sin entregas")}</span>
        </div>
        <div className="metric">
          <span className="label">En camino</span>
          <span className="value">{p.in_transit ? `${fmtInt(p.in_transit)} u.` : "—"}</span>
          <span className="foot">{p.in_transit ? "Despachadas, todavía sin recibir" : ""}</span>
        </div>
        <div className="metric" data-alert={p.to_replace > 0 || undefined}>
          <span className="label">Falta que entregue</span>
          <span className="value">{p.complete ? "Nada" : `${fmtInt(p.pending)} u.`}</span>
          <span className="foot">{p.waived ? `${fmtInt(p.waived)} ya no se cobran ni se producen` : p.complete ? "Orden completa" : p.to_replace ? `${fmtInt(p.to_replace)} ${p.to_replace === 1 ? "es" : "son"} reposición de faltante o dañadas` : progressText(p)}</span>
        </div>
      </section>

      <div className="im-two">
        <section className="panel" aria-labelledby="pr-spec">
          <div className="panel-head">
            <h2 id="pr-spec">Características</h2>
            <span className="aside">{order.confirmed_at ? `Confirmadas el ${dayLabel(order.confirmed_at.slice(0, 10))}` : "El laboratorio las ve en su orden"}</span>
          </div>
          <div className="panel-body">
            {described ? <SpecsView name={order.product} specs={known} photo={photo} /> : <p className="muted">Es un producto que ya existe y no tiene características guardadas.</p>}
            {order.store_name && <p className="sub pr-excl">Exclusivo de <b>{order.store_name}</b>. El laboratorio no lo ve.</p>}
            <h3 className="pr-sub">Ficha técnica <span className="sub">{specs.length ? "" : SPEC_REQUIRED ? "obligatoria" : "opcional"}</span></h3>
            {specs.length > 0 && (
              <ul className="im-list">
                {specs.map((d) => (
                  <li key={d.id}>
                    <span className="grow clip"><a href={`/api/labs/doc/${d.id}`} target="_blank" rel="noreferrer">{d.filename ?? "ficha técnica"}</a><span className="sub"> · {when(d.created_at)}</span></span>
                    <a className="btn btn-ghost btn-sm" href={`/api/labs/doc/${d.id}?dl=1`} aria-label={`Descargar ${d.filename ?? "la ficha técnica"}`}><IconDownload /></a>
                    <RemoveButton action={removeSpec} name="doc_id" value={d.id} label="Borrar" confirmText={`¿Borrar ${d.filename ?? "la ficha técnica"}?`} extra={{ id: order.id }} />
                  </li>
                ))}
              </ul>
            )}
            {!cancelled && <SpecUpload orderId={order.id} first={specs.length === 0} />}
          </div>
        </section>

        <section className="panel" aria-labelledby="pr-dist">
          <div className="panel-head">
            <h2 id="pr-dist">Reparto</h2>
            <span className="aside">El laboratorio lo ve por país, sin cuentas ni tiendas</span>
          </div>
          <div className="panel-body">
            {parts.length === 0 ? <p className="muted">Sin repartir todavía: edita la orden para repartir las unidades.</p> : (
              <>
                <ul className="lab-parts pr-parts">
                  {parts.map((d) => <li key={d.id}><span>{d.label}</span> <b>{fmtInt(order.distribution[d.id] ?? 0)}</b>{gift[d.id] ? <span className="sub"> + {fmtInt(gift[d.id]!)} de cortesía</span> : null}</li>)}
                </ul>
                <p className="pr-countries">Por país: {byCountry.map((c) => `${countryByCode(c.country)?.name ?? c.country} ${fmtInt(c.qty)}`).join(" · ")}</p>
                <p className="sub pr-gift">
                  {Object.keys(gift).length > 0
                    ? `La cortesía se reparte sola: va al destino con más unidades solicitadas y, si hay empate, por partes iguales.${giftAway ? " Lo que le toca a otro país ya cuenta en «Por enviar»." : " Como le toca a Guatemala, se queda en su bodega."}`
                    : "Si el laboratorio registra cortesía al entregar, se reparte sola: al destino con más unidades solicitadas y, si hay empate, por partes iguales."}
                  {giftDirect.length > 0 && ` La de una entrega directa (${giftDirect.map((d) => `${fmtInt(d.courtesy_qty)} u. en la entrega ${d.number}`).join(", ")}) se queda en la bodega a la que llegó.`}
                </p>
              </>
            )}
            {can(user, "requests") && <CoveredRequests shares={covered.get(order.id)} className="pr-covered" />}
            {order.notes && <p className="tr-notes"><b>Notas:</b> {order.notes}</p>}
          </div>
        </section>
      </div>

      <section className="panel" aria-labelledby="pr-deliveries">
        <div className="panel-head">
          <h2 id="pr-deliveries">Entregas</h2>
          <span className="aside">{order.deliveries.length ? `${order.deliveries.length} ${order.deliveries.length === 1 ? "entrega" : "entregas"} · ${fmtInt(p.dispatched)} u. despachadas` : "El laboratorio puede entregar por partes"}</span>
        </div>
        {order.deliveries.length === 0 ? (
          <p className="panel-body muted">{!specMissing(order.has_spec) ? "Todavía no hay entregas. El laboratorio las registra desde su usuario, con lote, cajas, fotos y la cortesía si la hay; también puedes registrarlas tú." : "Sube la ficha técnica para que el laboratorio pueda empezar."}</p>
        ) : (
          <ul className="pr-deliveries">
            {order.deliveries.map((d) => {
              const boxes = order.documents.filter((x) => x.delivery_id === d.id && isBoxKind(x.kind));
              const evidence = docsOf(order, "evidence", d.id);
              // lo que la bodega de Guatemala recibió de esta entrega frente a lo que registró Drop de Guatemala
              const entry = entries.get(d.id);
              const toDrop = !entry || needsEntry(entry.reception);
              return (
                <li key={d.id}>
                  <div className="pr-delivery-head">
                    <h3>Entrega {d.number} <span className="sub">→ {pointName(d.dest_point_id)}{d.transfer_id && " · directo"}</span></h3>
                    {d.reception ? <span className="pill" data-tone="success">Recibida el {dayLabel(d.reception.arrived_at)}{d.counted_on && d.counted_on !== d.reception.arrived_at && `, contada el ${dayLabel(d.counted_on)}`}</span> : <span className="pill" data-tone="info">{d.dispatched_at > today ? "Lista, sale después" : d.landed_at ? "Llegó, falta contarla" : "En camino"}</span>}
                  </div>
                  <dl className="pr-facts">
                    <div><dt>Unidades</dt><dd>{fmtInt(d.qty)}{d.courtesy_qty > 0 && <span className="sub"> + {fmtInt(d.courtesy_qty)} cortesía</span>}</dd></div>
                    <div><dt>Lote</dt><dd>{d.lot}</dd></div>
                    <div><dt>Cajas</dt><dd>{fmtInt(d.boxes)}</dd></div>
                    <div><dt>{d.dispatched_at > today ? "Sale" : "Salió"}</dt><dd>{dayLabel(d.dispatched_at)}</dd></div>
                    {d.expires_on && <div><dt>Vence</dt><dd>{dayLabel(d.expires_on)}</dd></div>}
                    {d.eta && <div><dt>Llegada estimada</dt><dd>{dayLabel(d.eta)}</dd></div>}
                    {(d.through_qty ?? 0) > 0 && <div><dt>Siguen a El Salvador</dt><dd>{fmtInt(d.through_qty!)}</dd></div>}
                  </dl>
                  {d.partial_reason && <p className="pr-note">El pedido salió incompleto: {d.partial_reason}</p>}
                  {d.note && <p className="pr-note">{d.note}</p>}
                  {d.reception ? <ReceptionCount d={d} /> : <p className="pr-count">Todavía no se recibe.</p>}
                  {d.reception && (d.received_note || (d.received_by && order.people[d.received_by])) && (
                    <p className="pr-count">{d.received_by && order.people[d.received_by] ? `Contó ${order.people[d.received_by].split(" ")[0]}.` : ""}{d.received_note && <span className="sub"> “{d.received_note}”</span>}</p>
                  )}
                  {deliveryDiff(d) > 0 && (p.to_replace > 0 || d.replace_mode) && <ReplaceForm orderId={order.id} deliveryId={d.id} units={deliveryDiff(d)} mode={d.replace_mode ?? null} />}
                  {(boxes.length > 0 || evidence.length > 0) && (
                    <div className="pr-photos">
                      {[{ label: "Cajas", list: boxes }, { label: "Recepción", list: evidence }].filter((g) => g.list.length).map((g) => (
                        <div key={g.label}>
                          <span className="sub">{g.label}</span>
                          <ul className="tr-evidence" aria-label={`Fotos de ${g.label.toLowerCase()} de la entrega ${d.number}`}>
                            {g.list.map((doc, i) => (
                              <li key={doc.id}>
                                <a href={`/api/labs/doc/${doc.id}`} target="_blank" rel="noreferrer" title={doc.kind === "evidence" ? doc.filename ?? `Foto ${i + 1}` : labDocLabel(doc.kind)}>
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img src={`/api/labs/doc/${doc.id}`} alt={doc.kind === "evidence" ? `Foto ${i + 1} de ${g.label.toLowerCase()}` : labDocLabel(doc.kind)} loading="lazy" />
                                </a>
                              </li>
                            ))}
                          </ul>
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="tr-stocked">
                    {d.transfer_id ? (
                      <Link className="btn btn-sm" href={`/imports/transfers/${d.transfer_id}`}>Ver su traslado</Link>
                    ) : d.reception && (
                      d.stocked_at ? (
                        <>
                          {entry
                            ? <EntryPill reception={entry.reception} check={entry.check} now={now} who={d.stocked_by && order.people[d.stocked_by] ? order.people[d.stocked_by].split(" ")[0] : null} />
                            : <span className="pill" data-tone="success">Ingresado en Drop · {when(d.stocked_at)}</span>}
                          <RemoveButton action={setDeliveryStocked} name="delivery_id" value={d.id} label="Quitar marca" extra={{ id: order.id, stocked: "0" }} confirmText="¿Quitar la marca? La bodega podrá volver a corregir su conteo." />
                        </>
                      ) : (
                        <>
                          {entry
                            ? <EntryPill reception={entry.reception} check={entry.check} now={now} />
                            : <span className="pill" data-tone="warning">Falta ingresar en Drop {fmtInt(Math.max(0, d.reception.received - d.reception.damaged))} u. buenas{d.reception.courtesy > 0 && ` + ${fmtInt(d.reception.courtesy)} de cortesía`}</span>}
                          <RemoveButton action={setDeliveryStocked} name="delivery_id" value={d.id} label={toDrop ? "Marcar ingresado en Drop" : "Cerrar conteo"} extra={{ id: order.id, stocked: "1" }} />
                        </>
                      )
                    )}
                    {!d.reception && <RemoveButton action={removeDelivery} name="delivery_id" value={d.id} label="Quitar entrega" extra={{ id: order.id }} confirmText={`¿Quitar la entrega ${d.number}?${d.transfer_id ? " Su traslado se cancela." : ""}`} />}
                  </div>
                  {entry && d.reception && !d.transfer_id && (
                    needsEntry(entry.reception) ? (
                      <div className="pr-entry">
                        <EntryLines reception={entry.reception} check={entry.check} now={now} />
                        <DropApprovalNote reception={entry.reception} />
                        <p className="sub">De lo recibido entra a {entry.reception.account} solo lo repartido a ese país; lo demás sigue viaje y entra a Drop allá.</p>
                      </div>
                    ) : (
                      <p className="pr-entry sub">{entry.reception.account ? `Nada de esta entrega entra a ${entry.reception.account}: lo repartido a ese país ya entró o todo va a otros países.` : "Lo de esta bodega no entra a Drop."}</p>
                    )
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="panel" aria-labelledby="pr-hist">
        <div className="panel-head"><h2 id="pr-hist">Historial</h2></div>
        <div className="panel-body">
          {order.events.length === 0 ? <p className="muted">Sin movimientos todavía.</p> : (
            <ol className="im-timeline">
              {order.events.map((e) => (
                <li key={e.id}>
                  <span className="dot" data-tone="neutral" aria-hidden />
                  <div>
                    <div><b>{e.note}</b></div>
                    <div className="sub">{when(e.at)}{e.by_user && order.people[e.by_user] ? ` · ${order.people[e.by_user]}` : ""}</div>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>
      </section>
    </div>
  );
}
