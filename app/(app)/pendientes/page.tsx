import Link from "next/link";
import { redirect } from "next/navigation";
import { PageHead } from "@/components/ui";
import { requireBodega } from "@/lib/auth";
import { fmtAgo, fmtInt } from "@/lib/format";
import { listPoints } from "@/lib/transfers-data";
import { isStep, STEPS, trackablePoints, waitText, type StepId } from "@/lib/warehouse-tracking";
import { warehouseTracking } from "@/lib/warehouse-tracking-data";
import "../bodega/bodega.css";
import "./pendientes.css";

export const metadata = { title: "Pendientes en Drop" };

const FIRST = 5;
const HELP: Record<StepId, { title: string; text: string }> = {
  guide: { title: "Generar guía", text: "Pedidos con más de 36 horas sin guía." },
  pickup: { title: "Entregar a la paquetera", text: "Tienen guía hace más de 48 horas y la paquetera no los ha recolectado." },
  return: { title: "Marcar devolución", text: "No se entregaron hace más de 15 días. Los que ya volvieron, márcalos en Drop. Si no te aparece la opción, avísale a Miranova." },
};

/**
 * Lo que la persona de una bodega propia tiene atrasado en Drop. Solo ver: lo marca en Drop y sale solo de aquí.
 * Nada del cliente final ni montos: orden, paquetera, guía y espera.
 */
export default async function PendingPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [user, sp, points] = await Promise.all([requireBodega(), searchParams, listPoints()]);
  const mine = trackablePoints(points).filter((p) => user.point_ids.includes(p.id));
  if (!mine.length) redirect("/bodega");
  const all = [sp.ver].flat().find(isStep);
  const tracked = await Promise.all(mine.map(async (point) => ({ point, t: await warehouseTracking(point) })));

  return (
    <div className="page page-narrow bd-page">
      <PageHead title="Te falta en Drop" sub="Cuando lo haces en Drop, sale solo de esta lista." />
      {tracked.map(({ point, t }) => {
        const groups = STEPS.map((s) => ({ s, rows: t.rows.filter((r) => r.step === s.id && r.late) })).filter((g) => g.rows.length && (!all || g.s.id === all));
        return (
          <section key={point.id} aria-label={point.name}>
            {mine.length > 1 && <h2 className="bd-h">{point.name}</h2>}
            {all && <p className="bd-back"><Link href="/pendientes">← Todos los pendientes</Link></p>}
            <div className="bd-cards">
              {groups.length === 0 && <div className="panel"><p className="bd-empty">Todo al día, no tienes nada atrasado.</p></div>}
              {groups.map(({ s, rows }) => (
                <article key={s.id} className="bd-card">
                  <div className="bd-card-top"><h3 className="pd-title">{HELP[s.id].title}</h3><span className="pd-count">{fmtInt(rows.length)}</span></div>
                  <p className="bd-route">{HELP[s.id].text}</p>
                  <ul className="pd-list">
                    {(all ? rows : rows.slice(0, FIRST)).map((r) => (
                      <li key={r.id}>
                        <span><b>#{r.order}</b><span className="sub">{[r.carrier, r.guide].filter(Boolean).join(" · ") || "Sin guía"}</span></span>
                        <span className="pd-wait">{waitText(r.hours)}</span>
                      </li>
                    ))}
                  </ul>
                  {!all && rows.length > FIRST && <Link className="btn bd-cta" href={`/pendientes?ver=${s.id}`}>Ver los {fmtInt(rows.length)}</Link>}
                </article>
              ))}
              {!all && t.arrivals.length > 0 && (
                <article className="bd-card">
                  <div className="bd-card-top"><h3 className="pd-title">Confirmar mercadería</h3><span className="pd-count">{fmtInt(t.arrivals.length)}</span></div>
                  <p className="bd-route">Ya debía haber llegado: {t.arrivals.map((a) => a.code).join(", ")}. Esto se registra aquí, en Miranova.</p>
                  <Link className="btn bd-cta" href="/bodega">Ir a Mis recepciones</Link>
                </article>
              )}
            </div>
            <p className="bd-hint pd-sync">Leído de Drop {fmtAgo(t.synced_at)}.</p>
          </section>
        );
      })}
    </div>
  );
}
