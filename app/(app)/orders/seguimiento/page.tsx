import Link from "next/link";
import { CopyText } from "@/components/copy-text";
import { IconExternal } from "@/components/icons";
import { PageHead } from "@/components/ui";
import { requirePermission } from "@/lib/auth";
import { bodegaGroups } from "@/lib/bodega-groups-data";
import { fmtAgo, fmtInt } from "@/lib/format";
import { can } from "@/lib/permissions";
import { listPoints } from "@/lib/transfers-data";
import { delaysByCarrier, isStep, stepById, STEPS, trackablePoints, waitText, type StepId } from "@/lib/warehouse-tracking";
import { warehouseTracking } from "@/lib/warehouse-tracking-data";
import "./seguimiento.css";

export const metadata = { title: "Seguimiento de bodega" };

const SHOWN = 200;
type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() || undefined;

/** Lo que una bodega propia hace en Drop y lo que le falta. Solo lee: cada paso se marca en Drop. */
export default async function TrackingPage({ searchParams }: { searchParams: Promise<SP> }) {
  const [user, sp, points] = await Promise.all([requirePermission("orders"), searchParams, listPoints()]);
  const bodegas = trackablePoints(points);
  const point = bodegas.find((p) => p.id === one(sp.bodega)) ?? bodegas[0];
  const back = <p className="sg-back"><Link href="/orders">← Órdenes</Link></p>;
  if (!point) {
    return (
      <div className="page">
        {back}
        <PageHead title="Seguimiento de bodega" />
        <section className="panel"><div className="empty"><h3>No hay una bodega propia para seguir</h3><p>En Abastecimiento › Traslados › Bodegas, marca la bodega con «En Drop despacha: Bodega propia». Debe ser la única de su país.</p></div></section>
      </div>
    );
  }

  const [t, wa] = await Promise.all([warehouseTracking(point), bodegaGroups()]);
  const step: StepId | undefined = [one(sp.paso)].find(isStep);
  const late = t.rows.filter((r) => r.late);
  const rows = late.filter((r) => !step || r.step === step);
  const carriers = delaysByCarrier(t.rows);
  const group = wa.groups.get(`${point.country}-vendor`);
  const supply = can(user, "imports") || can(user, "imports_view");
  const url = (s?: StepId) => {
    const p = new URLSearchParams();
    if (bodegas.length > 1) p.set("bodega", point.id);
    if (s) p.set("paso", s);
    return `/orders/seguimiento${p.size ? `?${p}` : ""}`;
  };
  const units = t.arrivals.reduce((s, a) => s + a.units, 0);

  return (
    <div className="page">
      {back}
      <PageHead title={`Seguimiento: ${point.name}`} sub={<>Lo que le falta hacer en Drop · datos de Drop {fmtAgo(t.synced_at)}</>} />
      {bodegas.length > 1 && (
        <nav className="chips" aria-label="Bodega">
          {bodegas.map((b) => <Link key={b.id} href={`/orders/seguimiento?bodega=${b.id}`} aria-current={b.id === point.id}>{b.name}</Link>)}
        </nav>
      )}
      {!t.returns_ready && <div className="banner" data-tone="warning" role="status"><span>Falta activar las devoluciones en la base de datos: no se sabe cuáles faltan.</span></div>}

      <section className="metrics" aria-label="Pasos atrasados">
        {STEPS.map((s) => (
          <Link key={s.id} className="metric" href={url(step === s.id ? undefined : s.id)} aria-current={step === s.id ? "true" : undefined} title={s.hint} data-alert={t.count[s.id].late > 0}>
            <span className="label">{s.label}</span>
            <span className="value">{s.id === "return" && !t.returns_ready ? "—" : fmtInt(t.count[s.id].late)}</span>
            <span className="foot">más de {s.limit}, de {fmtInt(t.count[s.id].total)} pendientes</span>
          </Link>
        ))}
        <div className="metric" data-alert={t.arrivals.length > 0} title="Traslados que ya debían haber llegado y la bodega no ha registrado en Mis recepciones">
          <span className="label">Mercadería sin confirmar</span>
          <span className="value">{fmtInt(t.arrivals.length)}</span>
          <span className="foot">{t.arrivals.length ? `${fmtInt(units)} unidades` : "nada demorado"}</span>
        </div>
      </section>

      <div className="sg-cols">
        <section className="sg-main" aria-label="Pedidos atrasados">
          <nav className="chips" aria-label="Filtrar por lo que falta">
            <Link href={url()} aria-current={!step}>Todos {fmtInt(late.length)}</Link>
            {STEPS.map((s) => <Link key={s.id} href={url(s.id)} aria-current={step === s.id}>{s.label} {fmtInt(t.count[s.id].late)}</Link>)}
          </nav>
          <div className="table-wrap">
            {rows.length === 0 ? (
              <div className="empty"><h3>Nada atrasado</h3><p>Lo pendiente está dentro de su plazo.</p></div>
            ) : (
              <>
                <div className="table-scroll">
                  <table className="table stack">
                    <thead><tr><th>Orden</th><th>Guía</th><th>Último paso en Drop</th><th>Le falta</th><th className="r">Espera</th></tr></thead>
                    <tbody>
                      {rows.slice(0, SHOWN).map((r) => (
                        <tr key={r.id}>
                          <td data-slot="id"><Link className="order-no" href={`/orders/${r.id}`}>#{r.order}</Link></td>
                          <td data-slot="customer"><div className="nowrap">{r.carrier ?? "—"}</div><div className="sub nowrap">{r.guide ?? "sin guía"}</div></td>
                          <td className="hide-sm">{r.last}</td>
                          <td data-slot="date"><span className="strong">{stepById(r.step).action}</span></td>
                          <td data-slot="status" className="num nowrap">{waitText(r.hours)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {rows.length > SHOWN && (
                  <p className="panel-note subtle">Se muestran {SHOWN} de {fmtInt(rows.length)}. {step ? "Son las que más llevan esperando." : "Elige un paso para ver las que más llevan esperando."}</p>
                )}
              </>
            )}
          </div>
        </section>

        <aside className="sg-side">
          <section className="panel">
            <div className="panel-head"><h2>Aviso para el grupo de la bodega</h2></div>
            <div className="panel-body sg-notice">
              <pre>{t.message}</pre>
              <div className="sg-actions">
                <CopyText text={t.message} label="Copiar aviso" className="btn btn-primary" />
                {group?.group_url && <a className="btn" href={group.group_url} target="_blank" rel="noreferrer"><IconExternal /> Abrir grupo</a>}
              </div>
              <p className="subtle">No se envía solo: cópialo y pégalo en el grupo.</p>
            </div>
          </section>

          {carriers.length > 0 && (
            <section>
              <h2 className="sg-h">Atrasos por paquetera</h2>
              <div className="table-wrap"><table className="table">
                <thead><tr><th>Paquetera</th><th className="r">Sin recolectar</th><th className="r">Sin devolver</th></tr></thead>
                <tbody>{carriers.map((c) => <tr key={c.carrier}><td>{c.carrier}</td><td className="num">{fmtInt(c.pickup)}</td><td className="num">{fmtInt(c.return)}</td></tr>)}</tbody>
              </table></div>
            </section>
          )}

          {t.arrivals.length > 0 && (
            <section>
              <h2 className="sg-h">Mercadería sin confirmar</h2>
              <div className="table-wrap"><table className="table">
                <thead><tr><th>Traslado</th><th className="r">Unidades</th><th className="r">Demora</th></tr></thead>
                <tbody>{t.arrivals.map((a) => (
                  <tr key={a.transfer_id}>
                    <td>{supply ? <Link className="order-no" href={`/imports/transfers/${a.transfer_id}`}>{a.code}</Link> : a.code}</td>
                    <td className="num">{fmtInt(a.units)}</td>
                    <td className="num nowrap">{a.days} {a.days === 1 ? "día" : "días"}</td>
                  </tr>
                ))}</tbody>
              </table></div>
            </section>
          )}
        </aside>
      </div>

      <p className="sg-help">
        Drop no registra si la guía se imprimió o si el paquete se empacó. <b>Sin devolución</b> puede ser que el paquete no ha vuelto, o que volvió y nadie lo
        marcó en Drop. Para reclamarle a la paquetera, usa <Link href="/orders/devoluciones">Devoluciones pendientes</Link>, que mide el plazo normal de cada bodega.
      </p>
    </div>
  );
}
