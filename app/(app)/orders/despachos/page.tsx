import Link from "next/link";
import { BodegaGroupForm, DispatchActions } from "@/components/dispatch-actions";
import { PageHead } from "@/components/ui";
import { listAccounts } from "@/lib/accounts";
import { requirePermission } from "@/lib/auth";
import { countryByCode } from "@/lib/countries";
import { dispatchReport, type DispatchCard } from "@/lib/dispatch-report-data";
import { fmtAgo, fmtInt } from "@/lib/format";
import { LATE_DISPATCH_HOURS } from "@/lib/status";
import { getScope } from "@/lib/scope";
import { markDispatchSentAction, saveBodegaGroupAction } from "./actions";
import "../avisos/avisos.css";
import "./despachos.css";

export const metadata = { title: "Despachos a bodegas" };

const countryName = (c: string) => countryByCode(c)?.name ?? c;
/** El equipo que manda los reportes está en Perú: la hora del envío, en la de Perú. */
const peru = (iso: string) => new Date(iso).toLocaleString("es-PE", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "America/Lima" });

function Card({ g, ready }: { g: DispatchCard; ready: boolean }) {
  const n = g.lines.length;
  const wa = g.whatsapp;
  const hasGroup = Boolean(wa?.group_url || wa?.group_name);
  return (
    <article className="panel nt-card">
      <div className="panel-head">
        <div>
          <h3>{g.name}</h3>
          <p className="sub">{countryName(g.country)}</p>
        </div>
        <p className="nt-counts">
          <span className="pill" data-tone={n ? "info" : "neutral"}>{fmtInt(n)} {n === 1 ? "orden" : "órdenes"}</span>
          {g.without_guide > 0 && <span className="pill" data-tone="warning">{fmtInt(g.without_guide)} sin guía</span>}
          {g.late > 0 && (
            <span className="pill" data-tone="danger" title={`Sin "Orden despachada" pasadas ${LATE_DISPATCH_HOURS} h desde que se creó`}>
              {fmtInt(g.late)} con retraso
            </span>
          )}
        </p>
      </div>
      <div className="panel-body nt-body">
        <dl className="ds-meta">
          <div>
            <dt>Grupo de WhatsApp</dt>
            <dd>
              {hasGroup ? (
                <>
                  <b>{wa?.group_name ?? "Sin nombre"}</b>
                  {!wa?.group_url && <span className="ds-warn"> · falta el enlace</span>}
                  {wa?.email && <span className="sub"> · {wa.email}</span>}
                </>
              ) : (
                <span className="ds-warn">Sin registrar: cárgalo abajo para que el asistente sepa a qué grupo escribir</span>
              )}
            </dd>
          </div>
          <div>
            <dt>Último envío</dt>
            <dd>
              {g.last_sent ? (
                <>{peru(g.last_sent.sent_at)} <span className="sub">· {g.last_sent.sent_via === "mcp" ? `${g.last_sent.sent_by ?? "asistente"} (asistente)` : `${g.last_sent.sent_by ?? "—"} (a mano)`} · {fmtInt(g.last_sent.orders)} órdenes</span></>
              ) : (
                <span className="sub">Ninguno marcado</span>
              )}
            </dd>
          </div>
        </dl>
        <pre className="nt-message ds-message">{g.message}</pre>
        <DispatchActions
          bodega={g.key}
          message={g.message}
          groupUrl={wa?.group_url ?? null}
          excelHref={`/api/export/dispatch?bodega=${encodeURIComponent(g.key)}`}
          markAction={markDispatchSentAction}
        />
        {ready && (
          <details className="ds-edit" open={!hasGroup}>
            <summary>{hasGroup ? "Cambiar el grupo de WhatsApp" : "Registrar el grupo de WhatsApp"}</summary>
            <BodegaGroupForm bodega={g.key} action={saveBodegaGroupAction} defaults={{ group_name: wa?.group_name ?? null, group_url: wa?.group_url ?? null, email: wa?.email ?? null }} />
          </details>
        )}
      </div>
    </article>
  );
}

export default async function DispatchPage() {
  await requirePermission("orders");
  const scope = await getScope(await listAccounts());
  const report = await dispatchReport(scope.account);
  const total = report.groups.reduce((s, g) => s + g.lines.length, 0);
  const missing = report.groups.filter((g) => !g.whatsapp?.group_url).length;
  return (
    <div className="page">
      <p className="nt-back"><Link href="/orders">← Órdenes</Link></p>
      <PageHead
        title="Despachos a bodegas"
        sub={
          <>
            {fmtInt(total)} {total === 1 ? "orden" : "órdenes"} por despachar
            {scope.account ? ` en ${scope.label}` : ""} · datos de Drop {fmtAgo(report.synced_at)}
          </>
        }
      />
      <p className="nt-help">
        El reporte de cada bodega para su grupo de WhatsApp, todos los días a las <b>9:00 a. m.</b> y a las <b>2:00 p. m.</b> (hora de Perú).
        Va un <b>mensaje corto</b> con el total y el <b>Excel</b> con la lista: todas las órdenes de <b>Por despachar</b>, con o sin guía,
        de la más nueva a la más vieja. Lo puede mandar el asistente (GrokBot, por MCP) o tú: baja el Excel, adjúntalo en el grupo con
        el mensaje y márcalo enviado. Drop se sincroniza cada 10 minutos.
      </p>
      {!report.ready && (
        <div className="banner" data-tone="warning" role="status"><span>Falta activar los grupos de bodegas en la base de datos.</span></div>
      )}
      {report.ready && missing > 0 && (
        <div className="banner" data-tone="warning" role="status">
          <span>{fmtInt(missing)} {missing === 1 ? "bodega no tiene" : "bodegas no tienen"} el enlace de su grupo de WhatsApp: sin él, el asistente no sabe a dónde escribir.</span>
        </div>
      )}
      <section className="nt-list" aria-label="Reportes por bodega">
        {report.groups.map((g) => <Card key={g.key} g={g} ready={report.ready} />)}
      </section>
    </div>
  );
}
