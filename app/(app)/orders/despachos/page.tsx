import Link from "next/link";
import { DispatchActions } from "@/components/dispatch-actions";
import { PageHead } from "@/components/ui";
import { listAccounts } from "@/lib/accounts";
import { requirePermission } from "@/lib/auth";
import { countryByCode } from "@/lib/countries";
import type { DispatchGroup } from "@/lib/dispatch-report";
import { dispatchReport } from "@/lib/dispatch-report-data";
import { fmtAgo, fmtInt } from "@/lib/format";
import { LATE_DISPATCH_HOURS } from "@/lib/status";
import { getScope } from "@/lib/scope";
import "../avisos/avisos.css";
import "./despachos.css";

export const metadata = { title: "Despachos a bodegas" };

const countryName = (c: string) => countryByCode(c)?.name ?? c;

function Card({ g }: { g: DispatchGroup }) {
  const n = g.lines.length;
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
        <pre className="nt-message ds-message">{g.message}</pre>
        <DispatchActions message={g.message} excelHref={`/api/export/dispatch?bodega=${encodeURIComponent(g.key)}`} />
      </div>
    </article>
  );
}

export default async function DispatchPage() {
  await requirePermission("orders");
  const scope = await getScope(await listAccounts());
  const report = await dispatchReport(scope.account);
  const total = report.groups.reduce((s, g) => s + g.lines.length, 0);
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
        El reporte de cada bodega para su grupo de WhatsApp, que se manda a las <b>8:00 a. m.</b> y a las <b>2:00 p. m.</b> Copia el
        mensaje y pégalo en el grupo, o baja el Excel (Orden, Fecha y Guía). Van todas las órdenes de <b>Por despachar</b>, con o sin
        guía, de la más nueva a la más vieja. Drop se sincroniza cada 10 minutos.
      </p>
      <section className="nt-list" aria-label="Reportes por bodega">
        {report.groups.map((g) => <Card key={g.key} g={g} />)}
      </section>
    </div>
  );
}
