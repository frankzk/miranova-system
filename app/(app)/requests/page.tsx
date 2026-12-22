import Link from "next/link";
import { AutoSelect, GetForm } from "@/components/client";
import { IconDownload, IconPlus, IconSearch } from "@/components/icons";
import { LinkDropProduct, RequestForm } from "@/components/request-forms";
import { SideSheet } from "@/components/side-sheet";
import { LowStockPanel, StockAlertsPanel } from "@/components/stock-alerts-panel";
import { SupplyNav, supplyTitle } from "@/components/supply-nav";
import { PageHead } from "@/components/ui";
import { requirePermission } from "@/lib/auth";
import { countryByCode } from "@/lib/countries";
import { fmtInt, todayIn } from "@/lib/format";
import { can } from "@/lib/permissions";
import { boardOf, isOurs, type BoardRow } from "@/lib/request-board";
import { holdText } from "@/lib/request-flow";
import { requestBoard } from "@/lib/request-page-data";
import { agoText, stepInfo } from "@/lib/request-steps";
import {
  CLIENT_KINDS, dropReason, norm, OWN_STORE, requestItems, demandByProduct, filterRequests, inScope, inView, isOverdue, isProspect, parseRequestFilters, REQUEST_VIEWS, requestLines,
  requestProductIndex, requestStatus, requestType, type RequestProduct,
} from "@/lib/store-requests";
import { listRequestProducts, listRequests, requestCountries, requestFormOptions, type RequestRow } from "@/lib/store-requests-data";
import type { StoredAlert } from "@/lib/stock-alerts";
import { listOpenAlerts } from "@/lib/stock-alerts-data";
import { saveRequest } from "./actions";
import "../imports/imports.css";
import "./requests.css";

export const metadata = { title: "Abastecimiento" };

type SP = Record<string, string | string[] | undefined>;
type Row = BoardRow<RequestRow>;
const names = (l: string[]) => (l.length <= 1 ? l.join("") : `${l.slice(0, -1).join(", ")} y ${l.at(-1)}`);

/** Foto del producto nuevo (o, si ya se vinculó, la de Drop). */
function Thumb({ p, size }: { p: RequestProduct | undefined; size?: "sm" }) {
  const src = p?.photo ?? p?.linked?.image_url ?? null;
  if (!src) return null;
  return <img className={size ? "rq-thumb rq-thumb-sm" : "rq-thumb"} src={src} alt="" loading="lazy" />;
}

export default async function RequestsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const [user, all, countries, sp, newProducts, notices] = await Promise.all([
    requirePermission("requests"), listRequests(), requestCountries(), searchParams,
    // productos nuevos (lo que piden y no está en Drop): si no se pueden leer, la página se ve igual
    listRequestProducts().catch((e) => (console.error("solicitudes: productos nuevos", e), [] as RequestProduct[])),
    // alertas de inventario (la etapa previa): si no se pueden leer, la página se ve igual
    listOpenAlerts().catch((e) => (console.error("solicitudes: alertas de inventario", e), [] as StoredAlert[])),
  ]);
  const today = todayIn();
  const alerts = notices.filter((a) => a.urgency !== "low");
  const low = notices.filter((a) => a.urgency === "low");
  const very = alerts.filter((a) => a.urgency === "very_urgent").length;
  const [options, board] = await Promise.all([requestFormOptions(all, newProducts), requestBoard(all, today)]);
  const created = requestProductIndex(newProducts);
  const f = parseRequestFilters(sp);
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string).trim() : "");
  // además de las pestañas por estado: las alertas (la etapa previa) y lo pedido por producto
  const extra = one("v") === "alertas" ? "alertas" : one("v") === "productos" ? "productos" : null;
  const scoped = board.filter((b) => inScope(b.request, f));
  const rows = scoped.filter((b) => inView(b.request, f.view));
  const b = boardOf(scoped.filter((x) => inView(x.request, REQUEST_VIEWS[0])), one("p"));
  const codes = countries.map((c) => c.code);
  const countryName = (c: string) => countryByCode(c)?.name ?? c;
  const open = board.filter((x) => inView(x.request, REQUEST_VIEWS[0]));
  const ours = open.filter(isOurs).length, late = open.filter((x) => x.late).length;

  const query = (patch: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    const merged = { v: extra ?? (f.view.id === "abiertas" ? undefined : f.view.id), p: b.person ?? undefined, c: f.country, k: f.kind, q: f.q, ...patch };
    for (const [k, v] of Object.entries(merged)) if (v) p.set(k, v);
    return p.toString();
  };
  const href = (patch: Record<string, string | undefined>) => {
    const s = query(patch);
    return s ? `/requests?${s}` : "/requests";
  };
  // llega desde Inventario ("Pedir en Solicitudes"): la solicitud nueva se abre con el producto, la cantidad y el país
  const preProduct = one("producto").slice(0, 160);
  const preQty = Number(one("cantidad"));
  const preCountry = codes.includes(one("pais").toUpperCase()) ? one("pais").toUpperCase() : null;
  const prefill = preProduct
    ? {
        store_name: OWN_STORE, countries: preCountry ? [preCountry] : [],
        items: [{ product: preProduct, quantity: Number.isSafeInteger(preQty) && preQty > 0 ? preQty : 0, ...(preCountry && preQty > 0 ? { country_quantities: { [preCountry]: preQty } } : {}) }],
      }
    : undefined;
  const list = (items: Row[]) => <BoardList rows={items} today={today} countryName={countryName} created={created} />;
  const tab = (id: string, label: string, count: number | null, tone?: string) => (
    <Link key={id} href={href({ v: id === "abiertas" ? undefined : id, p: undefined })} aria-current={(extra ?? f.view.id) === id}>
      {label}{count !== null && <> <span className="c" data-tone={tone}>{fmtInt(count)}</span></>}
    </Link>
  );
  const count = (id: string) => scoped.filter((x) => inView(x.request, REQUEST_VIEWS.find((v) => v.id === id)!)).length;
  const nothing = (
    <div className="panel empty">
      <h3>{all.length ? "Nada con estos filtros" : "Aún no hay solicitudes"}</h3>
      <p>{all.length ? "Cambia de pestaña, de país o la búsqueda." : "Cuando una tienda o un cliente potencial pida algo, anótalo con «Nueva solicitud». De ahí sale todo lo demás: la orden, el traslado y la entrada a Drop."}</p>
    </div>
  );

  return (
    <div className="page im-page rq-page">
      <PageHead
        title={supplyTitle(user, "Solicitudes")}
        sub={<>
          {fmtInt(open.length)} {open.length === 1 ? "solicitud" : "solicitudes"} en curso
          {ours > 0 && <> · {fmtInt(ours)} {ours === 1 ? "les toca" : "les tocan"} a ustedes</>}
          {late > 0 && <> · <span className="im-alert-text">{fmtInt(late)} con atraso</span></>}
          {" "}· todo lo que se pide, hasta que está en Drop
        </>}
        actions={
          <>
            {can(user, "export") && all.length > 0 && (
              <a className="btn" href={`/api/export/requests?${query({ v: f.view.id, p: undefined })}`} download title="Descargar en Excel (.xlsx), con los filtros aplicados">
                <IconDownload /> Descargar Excel
              </a>
            )}
            <SideSheet key={prefill ? `${preProduct}:${preQty}:${preCountry}` : "nueva"} hash="nueva" trigger={<><IconPlus /> Nueva solicitud</>} triggerClass="btn btn-primary" title="Nueva solicitud" sub="Qué pide la tienda o el cliente, cuánto y para dónde">
              <RequestForm action={saveRequest} v={prefill} countries={countries} stores={options.stores} prospects={options.prospects} products={options.products} today={today} />
            </SideSheet>
          </>
        }
      />
      <SupplyNav user={user} />

      <nav className="tabs" aria-label="Solicitudes">
        {tab("abiertas", "En curso", count("abiertas"))}
        {tab("alertas", "Alertas", notices.length, very ? "danger" : undefined)}
        {tab("productos", "Por producto", null)}
        {tab("espera", "En espera", count("espera"))}
        {tab("atendidas", "Terminadas", count("atendidas"))}
        {tab("descartadas", "Descartadas", count("descartadas"))}
        {tab("todas", "Todas", count("todas"))}
      </nav>

      {extra === "alertas" ? (
        <>
          <StockAlertsPanel alerts={alerts} countryName={countryName} />
          <LowStockPanel alerts={low} countryName={countryName} />
          {notices.length === 0 && <div className="panel empty"><h3>Sin alertas</h3><p>Cuando un producto se esté quedando corto, aparece aquí para que lo pidas a tiempo.</p></div>}
        </>
      ) : (
        <>
          {!extra && f.view.id === "abiertas" && alerts.length > 0 && (
            <div className="banner rq-alerts" data-tone={very ? "danger" : "warning"} id="alertas" role="status">
              <span>
                <b>{fmtInt(alerts.length)} {alerts.length === 1 ? "producto se está quedando corto" : "productos se están quedando cortos"}</b>
                {very > 0 && <>, {fmtInt(very)} muy {very === 1 ? "urgente" : "urgentes"}</>}. Confírmalos para que pasen a solicitud.
              </span>
              <Link className="btn btn-sm" href="/requests?v=alertas">Ver alertas</Link>
            </div>
          )}

          <div className="rq-bar">
            {!extra && f.view.id === "abiertas" && b.people.length > 0 && (
              <nav className="chips" aria-label="A quién le toca">
                <Link href={href({ p: undefined })} aria-current={!b.person}>Todas</Link>
                {b.people.map((p) => <Link key={p.name} href={href({ p: p.name })} aria-current={b.person === p.name}>{p.name} <span className="c">{fmtInt(p.count)}</span></Link>)}
              </nav>
            )}
            <GetForm className="rq-find" action="/requests" role="search">
              {(extra ?? (f.view.id !== "abiertas" && f.view.id)) && <input type="hidden" name="v" value={extra ?? f.view.id} />}
              {b.person && <input type="hidden" name="p" value={b.person} />}
              <label className="input-icon">
                <IconSearch />
                <input className="input" type="search" name="q" defaultValue={f.q} placeholder="Producto, tienda o contacto" aria-label="Buscar solicitudes" />
              </label>
              <AutoSelect name="k" defaultValue={f.kind ?? ""} aria-label="Quién lo pide">
                <option value="">Tiendas y clientes</option>
                {CLIENT_KINDS.map((k) => <option key={k.id} value={k.id}>{k.plural}</option>)}
              </AutoSelect>
              {codes.length > 1 && (
                <AutoSelect name="c" defaultValue={f.country ?? ""} aria-label="País">
                  <option value="">Todos los países</option>
                  {countries.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
                </AutoSelect>
              )}
            </GetForm>
          </div>

          {extra === "productos" ? <Demand rows={filterRequests(all, { ...f, view: REQUEST_VIEWS[0] })} countries={countries} codes={codes} created={created} empty={nothing} />
            : f.view.id === "abiertas" || f.view.id === "todas" ? (
              <>
                <Group title="Les toca a ustedes" rows={b.ours} list={list} />
                <Group title="Esperando a otros" note="lo más atrasado primero" rows={b.others} list={list} />
                {f.view.id === "todas" && REQUEST_VIEWS.slice(1, 4).map((v) => <Group key={v.id} title={v.label} rows={rows.filter((x) => inView(x.request, v))} list={list} />)}
                {(f.view.id === "todas" ? rows.length : b.ours.length + b.others.length) === 0 && nothing}
              </>
            ) : rows.length ? list(rows) : nothing}
        </>
      )}
    </div>
  );
}

const Group = ({ title, note, rows, list }: { title: string; note?: string; rows: Row[]; list: (rows: Row[]) => React.ReactNode }) =>
  rows.length ? <section className="rb-group"><h2>{title} <span>{fmtInt(rows.length)}{note && rows.length > 1 && ` · ${note}`}</span></h2>{list(rows)}</section> : null;

/** La lista: qué producto y para quién, a quién le toca y desde cuándo, y cuánto lleva recorrido. Cada fila abre su página. */
function BoardList({ rows, today, countryName, created }: { rows: Row[]; today: string; countryName: (c: string) => string; created: Map<string, RequestProduct> }) {
  return (
    <ul className="panel rb-list">
      {rows.map(({ request: r, journey: j, whoText, late }) => {
        const items = requestItems(r);
        const info = j.current ? stepInfo(j.current) : null;
        const product = created.get(norm(items[0].product));
        const ago = agoText(j.since, today);
        const pill = r.status === "on_hold" ? { tone: "neutral", label: "En espera" } : r.status === "dropped" ? { tone: "neutral", label: "Descartada" } : info ? { tone: info.tone, label: info.pill } : { tone: "success", label: "Terminada" };
        const places = [...new Set(requestLines(r).flatMap((l) => Object.keys(l.byCountry)))];
        return (
          <li key={r.id}>
            <Link className="rb-item" href={`/requests/${r.id}`}>
              <div className="rb-what">
                <Thumb p={product} size="sm" />
                <div>
                  <b>{items[0].product}{items.length > 1 && ` y ${items.length - 1} más`}</b>
                  <span className="sub">
                    {r.store_name} · {fmtInt(r.quantity)} u. · {names((places.length ? places : r.countries).map(countryName))}
                    {isProspect(r) && " · cliente potencial"}{r.request_type && r.request_type !== "product" && ` · ${requestType(r.request_type).label.toLowerCase()}`}
                    {product && !product.linked && " · producto nuevo"}
                  </span>
                </div>
              </div>
              <div className="rb-turn">
                {r.status === "on_hold" ? <span>{holdText(r) ?? "Sin motivo anotado"}</span>
                  : r.status === "dropped" ? <span>{dropReason(r) ?? "Sin motivo anotado"}</span>
                  : j.current ? <span>Le toca a <strong>{whoText}</strong>{ago && <> · <span className={late ? "im-alert-text" : undefined}>{ago}</span></>}</span>
                  : <span>Ya está en Drop</span>}
                {isOverdue(r, today) && <span className="im-alert-text">La querían para antes</span>}
              </div>
              <div className="rb-steps" aria-hidden="true">
                {j.steps.map((s) => <i key={s.id} data-state={s.state} />)}
                {j.open_ended && [0, 1, 2].map((i) => <i key={i} />)}
              </div>
              <span className="pill" data-tone={pill.tone}>{pill.label}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/** Lo pedido por producto: cuánto suma entre todas las solicitudes en curso y cuánto va a cada país. */
function Demand({ rows, countries, codes, created, empty }: { rows: RequestRow[]; countries: { code: string; name: string }[]; codes: string[]; created: Map<string, RequestProduct>; empty: React.ReactNode }) {
  const demand = demandByProduct(rows, codes);
  if (!demand.length) return empty;
  return (
    <section className="panel rq-demand" aria-labelledby="rq-demand-h">
      <div className="panel-head">
        <h2 id="rq-demand-h">Lo más pedido</h2>
        <span className="aside">{fmtInt(rows.reduce((t, r) => t + r.quantity, 0))} unidades en {fmtInt(rows.length)} {rows.length === 1 ? "solicitud" : "solicitudes"} en curso</span>
      </div>
      <div className="rq-demand-scroll" tabIndex={0} role="region" aria-label="Cantidades por producto y país">
        <table className="table rq-demand-table">
          <caption className="sr-only">Cantidad solicitada, reparto por país y solicitudes de cada producto.</caption>
          <thead><tr>
            <th scope="col">Producto</th><th scope="col" className="r">Cantidad</th>
            {countries.map((c) => <th scope="col" className="r" key={c.code}>{c.name}</th>)}
            <th scope="col">Solicitudes</th>
          </tr></thead>
          <tbody>{demand.map((d) => {
            const key = norm(d.product);
            const np = created.get(key);
            return (
              <tr key={key}>
                <th scope="row">
                  <div className="rq-product-head">
                    <Thumb p={np} />
                    <div>
                      <span className="rq-product-name">{d.product}</span>
                      {np && (
                        <div className="rq-new">
                          {np.linked ? (
                            <span className="pill" data-tone="success" title={np.linked.sku ? `SKU ${np.linked.sku}` : undefined}>En Drop: {np.linked.name}{np.linked.account_name ? ` · ${np.linked.account_name}` : ""}</span>
                          ) : (
                            <span className="pill" data-tone="accent">Producto nuevo · sin vincular</span>
                          )}
                          <LinkDropProduct product={np} />
                        </div>
                      )}
                    </div>
                  </div>
                </th>
                <td className="num strong">{fmtInt(d.units)}{d.unallocated > 0 && <span className="sub rq-pending-allocation">{fmtInt(d.unallocated)} por repartir</span>}</td>
                {countries.map((c) => <td key={c.code} className="num">{d.country_quantities[c.code] !== undefined ? fmtInt(d.country_quantities[c.code]) : d.unallocated > 0 && d.countries.includes(c.code) ? "—" : "0"}</td>)}
                <td>
                  <ul className="rq-sources">
                    {rows.filter((r) => requestItems(r).some((it) => norm(it.product) === key)).map((r) => (
                      <li key={r.id}><Link className="rq-open" href={`/requests/${r.id}`}>{r.store_name}</Link> <span className="sub">{requestStatus(r.status).label}</span></li>
                    ))}
                  </ul>
                </td>
              </tr>
            );
          })}</tbody>
        </table>
      </div>
      <p className="panel-note subtle">«—» indica un reparto pendiente: abre la solicitud y repártela por país.</p>
    </section>
  );
}
