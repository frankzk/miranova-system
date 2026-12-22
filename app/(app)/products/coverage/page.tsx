import Link from "next/link";
import { LinkProductForm } from "@/components/coverage-forms";
import { IconDownload, IconSearch } from "@/components/icons";
import { ProductsSubnav } from "@/components/products-subnav";
import { PageHead } from "@/components/ui";
import { requirePermission } from "@/lib/auth";
import { countryByCode } from "@/lib/countries";
import { COVERAGE_STATE, filterCoverage, parseCoverageFilters, SHORT_STATES, type CoverageRow } from "@/lib/coverage";
import { fmtInt } from "@/lib/format";
import { can } from "@/lib/permissions";
import { STOCK_ALERT } from "@/lib/stock-alerts";
import { coverageReport } from "@/lib/stock-alerts-data";
import { saveProductLink } from "./actions";
import "../../imports/imports.css";
import "./coverage.css";

export const metadata = { title: "Cobertura" };

type SP = Record<string, string | string[] | undefined>;

const u = (n: number) => `${fmtInt(n)}\u00a0u.`;
const rate = (n: number) => (n >= 10 ? fmtInt(Math.round(n)) : n.toFixed(1));
const days = (n: number | null) => (n === null ? "—" : n < 1 ? "menos de 1 día" : `${fmtInt(Math.floor(n))} ${Math.floor(n) === 1 ? "día" : "días"}`);

export default async function CoveragePage({ searchParams }: { searchParams: Promise<SP> }) {
  const [user, report, sp] = await Promise.all([requirePermission("products"), coverageReport(), searchParams]);
  const f = parseCoverageFilters(sp);
  const rows = filterCoverage(report.rows, f);
  const countryName = (c: string) => countryByCode(c)?.name ?? c;
  const short = report.rows.filter((r) => SHORT_STATES.includes(r.state));
  const alerts = report.rows.filter((r) => r.state === "very_urgent" || r.state === "urgent").length;
  const soon = report.rows.filter((r) => r.state === "soon").length;
  const canLink = can(user, "requests");

  const query = (patch: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    const merged = { c: f.country, v: f.all ? "todo" : undefined, q: f.q, ...patch };
    for (const [k, v] of Object.entries(merged)) if (v) p.set(k, v);
    return p.toString();
  };
  const href = (patch: Record<string, string | undefined>) => {
    const s = query(patch);
    return s ? `/products/coverage?${s}` : "/products/coverage";
  };
  const inScope = (r: CoverageRow) => !f.country || r.country === f.country;

  return (
    <div className="page im-page cv-page">
      <PageHead
        title="Cobertura"
        sub={<>
          {fmtInt(report.rows.length)} productos con existencia o movimiento
          {alerts > 0 && <> · <span className="im-alert-text">{fmtInt(alerts)} en alerta</span></>}
          {soon > 0 && <> · {fmtInt(soon)} por agotarse</>}
          {short.length - alerts - soon > 0 && <> · {fmtInt(short.length - alerts - soon)} agotados o bajo el punto</>}
          {" "}· cuánto hay en cada país, para cuántos días alcanza y qué viene en camino
        </>}
        actions={can(user, "export") && report.rows.length > 0 && (
          <a className="btn" href={`/api/export/coverage?${query({})}`} download title="Descargar en Excel (.xlsx), con los filtros aplicados">
            <IconDownload /> Descargar Excel
          </a>
        )}
      />
      <ProductsSubnav />

      {report.doubts.length > 0 && (
        <section className="panel cv-doubts" aria-labelledby="cv-doubts-h">
          <div className="panel-head">
            <h2 id="cv-doubts-h">Equivalencias por confirmar</h2>
            <span className="aside">{fmtInt(report.doubts.length)} {report.doubts.length === 1 ? "producto se parece" : "productos se parecen"} a uno de Guatemala pero no se {report.doubts.length === 1 ? "llama" : "llaman"} igual · se confirma una sola vez</span>
          </div>
          <ul className="cv-doubt-list">
            {report.doubts.map((d) => (
              <li key={`${d.product.account_id}:${d.product.external_id}`} className="cv-doubt">
                <div><span className="sub">{countryName(d.product.country)}</span> <strong>{d.product.name}</strong>{d.product.sku && <span className="sub"> · SKU {d.product.sku}</span>}</div>
                {canLink ? (
                  <div className="cv-doubt-options">
                    {d.options.map((o, i) => (
                      <LinkProductForm key={o.external_id} action={saveProductLink} accountId={d.product.account_id} externalId={d.product.external_id} hubExternalId={o.external_id} primary={i === 0}>
                        Es el mismo que «{o.name}»{o.reason === "sku" ? " (mismo SKU)" : ""}
                      </LinkProductForm>
                    ))}
                    <LinkProductForm action={saveProductLink} accountId={d.product.account_id} externalId={d.product.external_id} hubExternalId={null}>
                      {d.options.length === 1 ? "No es el mismo" : "Ninguno es el mismo"}
                    </LinkProductForm>
                  </div>
                ) : (
                  <div className="sub">Se parece a: {d.options.map((o) => `«${o.name}»`).join(", ")}. Lo confirma quien lleva las solicitudes.</div>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="cv-filters">
        <div className="cv-chip-rows">
          <nav className="chips" aria-label="Qué mostrar">
            <Link href={href({ v: undefined })} aria-current={!f.all}>Lo que falta <span className="c">{fmtInt(short.filter(inScope).length)}</span></Link>
            <Link href={href({ v: "todo" })} aria-current={f.all}>Todo <span className="c">{fmtInt(report.rows.filter(inScope).length)}</span></Link>
          </nav>
          {report.countries.length > 1 && (
            <nav className="chips" aria-label="País">
              <Link href={href({ c: undefined })} aria-current={!f.country}>Todos los países</Link>
              {report.countries.sort((a, b) => countryName(a).localeCompare(countryName(b), "es")).map((c) => <Link key={c} href={href({ c })} aria-current={f.country === c}>{countryName(c)}</Link>)}
            </nav>
          )}
        </div>
        <form className="cv-search" action="/products/coverage" role="search">
          {f.all && <input type="hidden" name="v" value="todo" />}
          {f.country && <input type="hidden" name="c" value={f.country} />}
          <label className="input-icon">
            <IconSearch />
            <input className="input" type="search" name="q" defaultValue={f.q} placeholder="Producto, código o bodega" aria-label="Buscar en cobertura" />
          </label>
        </form>
      </div>

      <div className="table-wrap">
        {rows.length === 0 ? (
          <div className="empty">
            <h3>{report.rows.length ? (f.all || f.q || f.country ? "Nada con estos filtros" : "No falta nada") : "Todavía no hay inventario"}</h3>
            <p>{report.rows.length ? (f.all || f.q || f.country ? "Cambia de país, la búsqueda, o mira «Todo»." : "Ningún producto está agotado ni por debajo de su punto de alerta. En «Todo» está la lista completa.") : "Cuando Drop tenga productos con existencia o ventas, aparecen aquí."}</p>
          </div>
        ) : (
          <div className="table-scroll">
            <table className="table stack im-table cv-table">
              <thead>
                <tr>
                  <th>Producto</th>
                  <th>País y bodega</th>
                  <th className="r">Existencia</th>
                  <th className="r">Vende por día</th>
                  <th className="r">Le alcanza</th>
                  <th className="r">Viene en camino</th>
                  <th className="r">Punto de alerta</th>
                  <th>Estado</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => {
                  const same = i > 0 && rows[i - 1].name === r.name;
                  const st = COVERAGE_STATE[r.state];
                  return (
                    <tr key={`${r.account_id}:${r.external_id}`} className={same ? "cv-same" : undefined}>
                      <td data-slot="id">
                        <span className="cv-name">{r.name}</span>
                        {!same && r.code && <span className="sub">{r.code}</span>}
                      </td>
                      <td data-label="País y bodega">
                        {countryName(r.country)}
                        <div className="sub">{r.bodega}</div>
                      </td>
                      <td className="num" data-label="Existencia">
                        <span className="strong">{u(r.stock)}</span>
                        {r.exclusive > 0 && <div className="sub">{fmtInt(r.exclusive)} privatizadas</div>}
                        {r.idle > 0 && <div className="sub" title="Privatizadas a una tienda que no despachó ninguna en 14 días: no cuentan para los días que alcanza">{fmtInt(r.idle)} sin uso</div>}
                      </td>
                      <td className="num" data-label="Vende por día">{r.rate > 0 ? rate(r.rate) : <span className="subtle">0</span>}</td>
                      <td className="num" data-label="Le alcanza">
                        {days(r.daysLeft)}
                        {r.incoming > 0 && r.coverDays !== null && <div className="sub">{days(r.coverDays)} con lo que viene</div>}
                      </td>
                      <td className="num" data-label="Viene en camino">
                        {r.incoming > 0 ? u(r.incoming) : <span className="subtle">—</span>}
                        {r.refs.length > 0 && <div className="sub">{r.refs.slice(0, 2).join(", ")}{r.refs.length > 2 ? "…" : ""}</div>}
                      </td>
                      <td className="num" data-label="Punto de alerta">
                        {r.point !== null ? u(r.point) : <span className="subtle">—</span>}
                        {r.pointDays !== null && <div className="sub">{fmtInt(r.pointDays)} días</div>}
                      </td>
                      <td data-slot="status">
                        <span className="pill" data-tone={st.tone} title={st.hint}>{st.label}</span>
                        {r.action && <span className="cv-action">{r.action}</span>}
                        {!r.action && r.hub > 0 && <span className="cv-action">Guatemala puede mandar {u(r.hub)}</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <p className="panel-note subtle">
        Alertan en Abastecimiento los productos que venden {STOCK_ALERT.minPerDay} o más al día; los que venden desde {STOCK_ALERT.low.minPerDay} salen ahí como «Por agotarse» cuando les quedan {STOCK_ALERT.low.days} días o menos.
        Lo privatizado que ninguna tienda usó en 14 días no cuenta para los días que alcanza. Punto de alerta: la venta diaria por los días de abastecimiento más {STOCK_ALERT.cushion} de colchón
        (laboratorio {STOCK_ALERT.lead.lab}, importación {STOCK_ALERT.lead.import}, traslado desde Guatemala {STOCK_ALERT.lead.transfer}). Los traslados con más de {STOCK_ALERT.staleDays} días sin llegada no cuentan como en camino.
      </p>
    </div>
  );
}
