import Link from "next/link";
import { notFound } from "next/navigation";
import { DispatchFiles } from "@/components/envios-forms";
import { IconCheck } from "@/components/icons";
import { RemoveButton } from "@/components/import-forms";
import { CourtesyTag, UnitsBreakdown } from "@/components/units-breakdown";
import { ShipForm, TransferCostForm } from "@/components/transfer-forms";
import { PageHead } from "@/components/ui";
import { requireDispatch } from "@/lib/auth";
import { countryByCode } from "@/lib/countries";
import { getDispatch } from "@/lib/envios-data";
import { fmtInt, todayIn } from "@/lib/format";
import { moneySymbol } from "@/lib/money";
import { byDestination, courtesyOf, dayLabel, lateDays, lineLabel, shipChecklist, shortage, totals, transferStatus } from "@/lib/transfers";
import { addTransferCost, removeTransferCost, removeTransferLine, setTransferCancelled, shipTransfer } from "../../imports/transfers/actions";
import "../../imports/imports.css";
import "../../imports/transfers/transfers.css";
import "../../bodega/bodega.css";
import "../envios.css";

export const metadata = { title: "Mi envío" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const amount = (n: number, currency: string) => `${moneySymbol(currency)}${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Encabezado de un paso del candado: número, título y si ya está o falta. */
function StepHead({ n, id, title, done, optional }: { n: number; id: string; title: string; done: boolean; optional?: boolean }) {
  return (
    <div className="bd-step-head">
      <h2 id={id}><span className="bd-n" aria-hidden>{n}</span> {title}</h2>
      {done ? <span className="ev-done"><IconCheck aria-hidden /> Listo</span> : optional ? null : <span className="bd-req">Obligatorio</span>}
    </div>
  );
}

/**
 * Un traslado visto por quien lo despacha. Mientras se prepara: sus productos y los cuatro pasos del candado
 * (manifiesto, foto de la carga, costo con comprobante y enviar). Cuando ya salió: solo se ve, con lo que
 * recibió cada bodega.
 */
export default async function DispatchPage({ params }: { params: Promise<{ id: string }> }) {
  const [user, { id }] = await Promise.all([requireDispatch(), params]);
  if (!UUID.test(id)) notFound();
  const found = await getDispatch(id, user.point_ids);
  if (!found) notFound();
  const { t, points, costs } = found;
  const groups = byDestination(t, points);
  const origin = points.find((p) => p.id === t.origin_id)?.name ?? "Tu bodega";
  const country = countryByCode(t.dest_country)?.name ?? t.dest_country;
  const preparing = t.status === "preparing";
  const tt = totals(t.items);
  const checks = shipChecklist({ items: t.items.length, documents: t.documents, costs, eta: t.eta });
  const ok = (cid: string) => !!checks.find((c) => c.id === cid)?.ok;
  const manifests = t.documents.filter((d) => d.kind === "manifest");
  const cargo = t.documents.filter((d) => d.kind === "cargo");
  const late = lateDays(t, todayIn());
  const st = transferStatus(t.status);

  const costList = costs.length > 0 && (
    <ul className="ev-costs">
      {costs.map((c) => (
        <li key={c.id}>
          <span className="grow">
            <b>{c.label}</b>
            {c.document_id
              ? <a href={`/api/transfers/doc/${c.document_id}`} target="_blank" rel="noreferrer">Ver comprobante</a>
              : <span className="pill" data-tone="warning">Sin comprobante</span>}
          </span>
          <span className="ev-amount">{amount(c.amount, c.currency)}</span>
          {preparing && <RemoveButton action={removeTransferCost} name="cost_id" value={c.id} confirmText={`¿Quitar el costo “${c.label}” y su comprobante?`} />}
        </li>
      ))}
    </ul>
  );

  return (
    <div className="page page-narrow bd-page ev-page">
      <p className="bd-back"><Link href="/envios">← Mis envíos</Link></p>
      <PageHead
        title={preparing ? `Enviar ${t.code}` : t.code}
        sub={<>
          {!preparing && <><span className="pill" data-tone={st.tone}>{st.label}</span>{late > 0 && <> <span className="pill" data-tone="danger">Demorado {late} {late === 1 ? "día" : "días"}</span></>} · </>}
          De {origin} a <b>{country}</b> · {fmtInt(tt.sent)} u.{t.carrier && <> · lo lleva {t.carrier}</>}
        </>}
      />

      {!preparing && (
        <>
          <dl className="bd-facts bd-facts-wide">
            <div><dt>Salió</dt><dd>{dayLabel(t.shipped_at)}</dd></div>
            <div><dt>Llegada estimada</dt><dd className={late > 0 ? "bd-bad" : undefined}>{t.eta ? dayLabel(t.eta) : "Sin fecha"}</dd></div>
            <div><dt>Lo lleva</dt><dd>{t.carrier ?? "—"}</dd></div>
            {t.reference && <div><dt>Manifiesto o guía</dt><dd>{t.reference}</dd></div>}
          </dl>
          <div className="bd-card-actions ev-top-actions">
            <Link className="btn btn-primary" href={`/envios/${t.id}/comprobante`}>Ver comprobante de envío</Link>
          </div>
        </>
      )}

      <section className="bd-step" aria-labelledby="ev-products">
        <div className="bd-step-head">
          <h2 id="ev-products">Productos</h2>
          <span className="bd-hint">{tt.lines} {tt.lines === 1 ? "producto" : "productos"} · {fmtInt(tt.sent)} u.</span>
        </div>
        {groups.length === 0 && <p className="bd-hint">Este traslado se quedó sin productos. Cancélalo y ármalo de nuevo desde “Por enviar”.</p>}
        {groups.map((g) => (
          <div className="ev-dest" key={g.point.id}>
            <h3>
              → {g.point.name}
              {!preparing && (g.arrival
                ? <span className="bd-ok"><IconCheck aria-hidden /> llegó el {dayLabel(g.arrival.arrived_at)} · {fmtInt(g.totals.received)} de {fmtInt(g.totals.sent)} u.</span>
                : <span className="ev-wait">todavía no llega</span>)}
            </h3>
            <ul className="ev-lines">
              {g.items.map((i) => {
                const miss = shortage(i);
                return (
                  <li key={i.id}>
                    <div className="ev-line-name">
                      <b>{i.name}</b>{i.variant && <span className="bd-variant">{i.variant}</span>} <CourtesyTag name={i.name} qty={i.qty} courtesy={i.courtesy_qty} />
                      <span className="bd-sent">
                        Salen <strong>{fmtInt(i.qty)}</strong>
                        {i.received_qty !== null && <> · llegaron <strong>{fmtInt(i.received_qty)}</strong>{miss ? <em data-bad> · merma {fmtInt(miss)}</em> : null}{i.damaged_qty ? <em data-bad> · {fmtInt(i.damaged_qty)} dañadas</em> : null}</>}
                      </span>
                    </div>
                    {preparing && (
                      <div className="ev-line-actions">
                        <RemoveButton action={removeTransferLine} name="item_id" value={i.id} confirmText={`¿Quitar ${lineLabel(i)} de este traslado? Vuelve a “Por enviar”.`} extra={{ id: t.id }} />
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
        {groups.length > 0 && <UnitsBreakdown total={tt.sent} courtesy={courtesyOf(t.items)} />}
      </section>

      {preparing ? (
        <>
          <section className="bd-step" aria-labelledby="ev-manifest">
            <StepHead n={1} id="ev-manifest" title="Manifiesto" done={ok("manifest")} />
            <DispatchFiles transferId={t.id} kind="manifest" docs={manifests.map((d) => ({ id: d.id, filename: d.filename }))} />
            <p className="bd-hint">El documento con lo que va en el traslado: PDF, foto o Excel.</p>
          </section>

          <section className="bd-step" aria-labelledby="ev-cargo">
            <StepHead n={2} id="ev-cargo" title="Foto de la carga" done={ok("cargo")} />
            <DispatchFiles transferId={t.id} kind="cargo" docs={cargo.map((d) => ({ id: d.id, filename: d.filename }))} />
            <p className="bd-hint">Fotos de las cajas ya cargadas o listas para salir. Al menos una.</p>
          </section>

          <section className="bd-step" aria-labelledby="ev-cost">
            <StepHead n={3} id="ev-cost" title="Costo del traslado" done={ok("cost")} />
            {costList}
            <TransferCostForm action={addTransferCost} transferId={t.id} defaultCurrency="GTQ" defaultLabel={costs.length ? "" : "Flete"} receiptRequired />
            <p className="bd-hint">Lo que cobra quien lo lleva, con su comprobante (factura, recibo o captura del pago).</p>
          </section>

          <section className="bd-step" aria-labelledby="ev-ship">
            <StepHead n={4} id="ev-ship" title="Enviar" done={false} optional />
            <ShipForm action={shipTransfer} id={t.id} carrier={t.carrier} reference={t.reference} eta={t.eta} checks={checks} comment country={t.dest_country} countryName={country} />
          </section>

          <div className="ev-cancel">
            <RemoveButton
              action={setTransferCancelled} name="id" value={t.id} label="Cancelar este traslado" extra={{ cancel: "1" }}
              confirmText={`¿Cancelar ${t.code}? Sus productos vuelven a “Por enviar”.`}
            />
          </div>
        </>
      ) : (
        <section className="bd-step" aria-labelledby="ev-docs">
          <div className="bd-step-head"><h2 id="ev-docs">Lo que subiste</h2></div>
          {manifests.length > 0 && (
            <p className="bd-manifests">
              Manifiesto:{" "}
              {manifests.map((m, i) => <a key={m.id} href={`/api/transfers/doc/${m.id}`} target="_blank" rel="noreferrer">{m.filename ?? `Manifiesto ${i + 1}`}</a>)}
            </p>
          )}
          {cargo.length > 0 && (
            <ul className="bd-photos" aria-label="Fotos de la carga">
              {cargo.map((p, i) => (
                <li key={p.id}>
                  <a href={`/api/transfers/doc/${p.id}`} target="_blank" rel="noreferrer" aria-label={`Ver la foto ${i + 1} de la carga`}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={`/api/transfers/doc/${p.id}`} alt={`Foto ${i + 1} de la carga`} loading="lazy" />
                  </a>
                </li>
              ))}
            </ul>
          )}
          {costList}
          {t.notes && <p className="bd-hint ev-notes">{t.notes}</p>}
          <p className="bd-hint">Ya salió: si hay que corregir algo, pídeselo a Miranova.</p>
        </section>
      )}
    </div>
  );
}
