import Link from "next/link";
import { AlertSupplyForm, ConfirmAlertForm, CopyAlertMessage, DismissAlertForm } from "./stock-alert-forms";
import { confirmStockAlert, dismissStockAlert, saveAlertSupply } from "@/app/(app)/requests/actions";
import { fmtAgo, fmtInt } from "@/lib/format";
import { alertAction, alertDetail, alertMessage, lowMessage, ORIGIN, STOCK_ALERT, URGENCY, type StoredAlert } from "@/lib/stock-alerts";
import { OWN_STORE } from "@/lib/store-requests";
import "./stock-alerts.css";

// Alertas de inventario en Solicitudes: la etapa previa a "Solicitado por el cliente". Cada alerta se confirma
// (pasa a solicitud a nombre de Miranova) o se descarta con un motivo. Debajo, "Por agotarse": los que venden menos
// y a las tiendas les queda para pocos días, en una lista corta que no compite con las alertas.

const plural = (n: number, one: string, many: string) => `${fmtInt(n)} ${n === 1 ? one : many}`;

/** Lo que sigue después de confirmar: el traslado ya aparece en "Por enviar" (lo arma quien despacha) y la orden de producción se abre llena. */
export function ConfirmedAlert({ alert, countryName, canOrder }: { alert: StoredAlert; countryName: (c: string) => string; canOrder: boolean }) {
  const a = alert.data;
  const place = countryName(a.country);
  // "Por agotarse" sin origen marcado: puede ser del laboratorio o importado, se ofrecen los dos caminos
  const unsure = a.urgency === "low" && !a.originKnown;
  const lab = `/imports/labs?${new URLSearchParams({ producto: a.name, cantidad: String(a.order), pais: a.country })}#nueva`;
  return (
    <div className="sa-next" role="status">
      <div>
        <strong>{a.name}</strong> pasó a solicitud de Miranova para {place}.
        <span className="sub"> Queda en la lista de abajo como «Solicitado por el cliente», a nombre de «{OWN_STORE}».{a.transfer > 0 && ` Las ${fmtInt(a.transfer)} u. que salen de Guatemala ya están en «Por enviar»: quien despacha en Guatemala arma el traslado desde «Mis envíos».`}</span>
      </div>
      {canOrder ? (
        <div className="sa-next-actions">
          {a.transfer > 0 && <Link className="btn btn-primary btn-sm" href="/imports/transfers?s=enviar">Ver en «Por enviar»</Link>}
          {a.order > 0 && a.origin === "lab" && <Link className="btn btn-primary btn-sm" href={lab}>Crear la orden de producción</Link>}
          {a.order > 0 && (a.origin === "import" || unsure) && <Link className={unsure ? "btn btn-sm" : "btn btn-primary btn-sm"} href="/imports">Crear la importación</Link>}
        </div>
      ) : (
        <span className="sub">Quien despacha en Guatemala arma el traslado; quien lleva Compras hace el pedido.</span>
      )}
    </div>
  );
}

export function StockAlertsPanel({ alerts, countryName }: { alerts: StoredAlert[]; countryName: (c: string) => string }) {
  if (!alerts.length) return null;
  const very = alerts.filter((x) => x.urgency === "very_urgent").length;
  return (
    <section className="panel sa-panel" id="alertas" aria-labelledby="sa-h">
      <div className="panel-head">
        <h2 id="sa-h">Alertas de inventario</h2>
        <span className="aside">
          {plural(alerts.length, "producto", "productos")}
          {very > 0 && <> · <span className="im-alert-text">{plural(very, "muy urgente", "muy urgentes")}</span></>}
          {" "}· confírmalas para que pasen a solicitud, o descártalas
        </span>
      </div>
      <ul className="sa-list">
        {alerts.map((s) => {
          const a = s.data;
          const u = URGENCY[a.urgency];
          const units = a.transfer + a.order;
          return (
            <li key={s.id} className="sa-card" data-urgency={a.urgency}>
              <div className="sa-head">
                <span className="pill" data-tone={u.tone}>{u.label}</span>
                <span className="sa-country">{countryName(a.country)}</span>
                <span className="sub sa-since" title="Desde cuándo está abierta">{fmtAgo(s.first_seen_at)}</span>
              </div>
              <h3 className="sa-name">{a.name}</h3>
              <p className="sa-detail">{alertDetail(a)}</p>
              <p className="sa-stores">
                {a.stores > 0
                  ? <>Lo {a.stores === 1 ? "vende" : "venden"} {plural(a.stores, "tienda", "tiendas")} esta semana{a.storeNames.length > 0 && <>: {a.storeNames.slice(0, 3).join(", ")}{a.stores > 3 ? "…" : ""}</>}</>
                  : "Ninguna tienda lo vendió esta semana"}
                {a.refs.length > 0 && <> · en camino: {a.refs.slice(0, 3).join(", ")}</>}
              </p>
              <p className="sa-action"><span className="sub">Qué hacer</span> {alertAction(a)}</p>
              <p className="sub sa-supply">
                Viene de {ORIGIN[a.origin].label.toLowerCase()}{a.originKnown ? "" : " (sin marcar)"} · {plural(a.newLead, "día", "días")} de abastecimiento{a.manualLead ? " fijados a mano" : ""}
                {a.hubAvailable > 0 && <> · Guatemala puede mandar {fmtInt(a.hubAvailable)} u.</>}
              </p>
              <div className="sa-actions">
                {units > 0 && (
                  <details className="sa-more" name={`sa-${s.id}`}>
                    <summary className="btn btn-primary btn-sm">Confirmar</summary>
                    <ConfirmAlertForm action={confirmStockAlert} id={s.id} units={units} label={a.name} />
                  </details>
                )}
                <details className="sa-more" name={`sa-${s.id}`}>
                  <summary className="btn btn-sm">Descartar</summary>
                  <DismissAlertForm action={dismissStockAlert} id={s.id} label={a.name} />
                </details>
                <details className="sa-more" name={`sa-${s.id}`}>
                  <summary className="btn btn-ghost btn-sm">Origen y días</summary>
                  <AlertSupplyForm
                    action={saveAlertSupply} accountId={s.account_id} externalId={s.product_external_id} origin={a.origin} known={a.originKnown}
                    leadDays={a.manualLead ? a.newLead : null} defaults={{ lab: STOCK_ALERT.lead.lab, import: STOCK_ALERT.lead.import }}
                  />
                </details>
                <CopyAlertMessage text={alertMessage(a, countryName)} />
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Cuántos "Por agotarse" se ven sin abrir la lista. */
const SHOWN = 5;

function LowStockRow({ alert: s, countryName }: { alert: StoredAlert; countryName: (c: string) => string }) {
  const a = s.data;
  const units = a.transfer + a.order;
  const out = (a.usable ?? a.stock) <= 0;
  return (
    <li className="sl-row">
      <div className="sl-what">
        <div className="sa-head">
          <span className="pill" data-tone={out ? "danger" : URGENCY.low.tone}>{out ? "Agotado" : URGENCY.low.label}</span>
          <span className="sa-country">{countryName(a.country)}</span>
          <span className="sub sl-since" title="Desde cuándo está en la lista">{fmtAgo(s.first_seen_at)}</span>
        </div>
        <h3 className="sa-name">{a.name}</h3>
        {/* "Agotado" ya lo dice la etiqueta */}
        <p className="sa-detail">{alertDetail(a).replace(/^Agotado · v/, "V")}</p>
      </div>
      <div className="sl-do">
        <p className="sa-action"><span className="sub">Qué hacer</span> {alertAction(a)}</p>
        {a.stores > 0 && <p className="sa-stores">Lo {a.stores === 1 ? "vende" : "venden"} {plural(a.stores, "tienda", "tiendas")} esta semana{a.storeNames.length > 0 && <>: {a.storeNames.slice(0, 3).join(", ")}{a.stores > 3 ? "…" : ""}</>}</p>}
        <div className="sa-actions">
          {units > 0 && (
            <details className="sa-more" name={`sa-${s.id}`}>
              <summary className="btn btn-sm">Confirmar</summary>
              <ConfirmAlertForm action={confirmStockAlert} id={s.id} units={units} label={a.name} />
            </details>
          )}
          <details className="sa-more" name={`sa-${s.id}`}>
            <summary className="btn btn-ghost btn-sm">Descartar</summary>
            <DismissAlertForm action={dismissStockAlert} id={s.id} label={a.name} />
          </details>
          <details className="sa-more" name={`sa-${s.id}`}>
            <summary className="btn btn-ghost btn-sm">Origen y días</summary>
            <AlertSupplyForm
              action={saveAlertSupply} accountId={s.account_id} externalId={s.product_external_id} origin={a.origin} known={a.originKnown}
              leadDays={a.manualLead ? a.newLead : null} defaults={{ lab: STOCK_ALERT.lead.lab, import: STOCK_ALERT.lead.import }}
            />
          </details>
        </div>
      </div>
    </li>
  );
}

/** "Por agotarse": lo que no vende tanto como para una alerta, pero a las tiendas les queda para pocos días. */
export function LowStockPanel({ alerts, countryName }: { alerts: StoredAlert[]; countryName: (c: string) => string }) {
  if (!alerts.length) return null;
  const rest = alerts.slice(SHOWN);
  const { minPerDay, days } = STOCK_ALERT.low;
  return (
    <section className="panel sa-panel" id="por-agotarse" aria-labelledby="sl-h">
      <div className="panel-head">
        <h2 id="sl-h">Por agotarse</h2>
        <span className="aside">
          {plural(alerts.length, "producto", "productos")} · venden {minPerDay} o más al día y a las tiendas les queda para {days} días o menos
        </span>
      </div>
      <ul className="sl-list">{alerts.slice(0, SHOWN).map((s) => <LowStockRow key={s.id} alert={s} countryName={countryName} />)}</ul>
      {rest.length > 0 && (
        <details className="sl-rest">
          <summary>Ver {rest.length === 1 ? "el que falta" : `los otros ${fmtInt(rest.length)}`}</summary>
          <ul className="sl-list">{rest.map((s) => <LowStockRow key={s.id} alert={s} countryName={countryName} />)}</ul>
        </details>
      )}
      <div className="sl-foot">
        <span className="sub">Lo privatizado que una tienda no usó en 14 días no cuenta: las demás no lo pueden vender.</span>
        <CopyAlertMessage text={lowMessage(alerts.map((s) => s.data), countryName)} label="Copiar la lista para WhatsApp" />
      </div>
    </section>
  );
}
