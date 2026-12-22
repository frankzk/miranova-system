import Link from "next/link";
import { IconDownload, IconPlus, IconSearch } from "@/components/icons";
import { DeleteRequestForm, LinkDropProduct, RequestForm, RequestStatusSelect } from "@/components/request-forms";
import { SideSheet } from "@/components/side-sheet";
import { ConfirmedAlert, LowStockPanel, StockAlertsPanel } from "@/components/stock-alerts-panel";
import { PageHead } from "@/components/ui";
import { requirePermission } from "@/lib/auth";
import { countryByCode } from "@/lib/countries";
import { fmtAgo, fmtInt, todayIn } from "@/lib/format";
import { can } from "@/lib/permissions";
import { holdText, nextStep, type RequestEvidence } from "@/lib/request-flow";
import { requestsEvidence } from "@/lib/request-flow-data";
import { formatPhone, whatsappChat } from "@/lib/store-contacts";
import {
  CLIENT_KINDS, OWN_STORE, REQUEST_STATUSES, norm, requestItems, demandByProduct, filterRequests, inScope, inView, isOverdue, isProspect, parseRequestFilters, REQUEST_VIEWS,
  requestProductIndex, requestType, type RequestProduct,
} from "@/lib/store-requests";
import { listRequestProducts, listRequests, requestCountries, requestFormOptions } from "@/lib/store-requests-data";
import type { StoredAlert } from "@/lib/stock-alerts";
import { confirmedAlert, listOpenAlerts } from "@/lib/stock-alerts-data";
import { deleteRequest, saveRequest, setRequestStatus } from "./actions";
import "../imports/imports.css";
import "./requests.css";

export const metadata = { title: "Solicitudes" };

type SP = Record<string, string | string[] | undefined>;

/** Foto del producto nuevo (o, si ya se vinculó, la de Drop). */
function Thumb({ p, size }: { p: RequestProduct | undefined; size?: "sm" }) {
  const src = p?.photo ?? p?.linked?.image_url ?? null;
  if (!src) return null;
  return <img className={size ? "rq-thumb rq-thumb-sm" : "rq-thumb"} src={src} alt="" loading="lazy" />;
}

/** Nombre de una línea, con la foto y la marca de producto nuevo si es uno de los creados aquí. */
function ProductLabel({ name, p }: { name: string; p: RequestProduct | undefined }) {
  return (
    <span className="rq-product-label">
      <Thumb p={p} size="sm" />
      <span>{name}</span>
      {p && !p.linked && <span className="pill rq-new-pill" data-tone="accent" title="Todavía no está en Drop: vincúlalo desde «Lo más pedido»">Nuevo</span>}
    </span>
  );
}

/** "15 oct" de un día "YYYY-MM-DD" (con el año si no es el actual). */
const day = (ymd: string, today: string) =>
  new Intl.DateTimeFormat("es-HN", { timeZone: "UTC", day: "numeric", month: "short", ...(ymd.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }) })
    .format(new Date(`${ymd}T12:00:00Z`))
    .replace(/\./g, "");



export default async function RequestsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const [user, all, countries, sp, newProducts, notices] = await Promise.all([
    requirePermission("requests"), listRequests(), requestCountries(), searchParams,
    // productos nuevos (lo que piden y no está en Drop): si no se pueden leer, la página se ve igual
    listRequestProducts().catch((e) => (console.error("solicitudes: productos nuevos", e), [] as RequestProduct[])),
    // alertas de inventario (la etapa previa): si no se pueden leer, la página se ve igual
    listOpenAlerts().catch((e) => (console.error("solicitudes: alertas de inventario", e), [] as StoredAlert[])),
  ]);
  const alerts = notices.filter((a) => a.urgency !== "low");
  const low = notices.filter((a) => a.urgency === "low");
  // recién confirmada: se muestra qué sigue (armar el traslado o crear la orden)
  const justConfirmed = typeof sp.confirmada === "string" ? await confirmedAlert(sp.confirmada).catch(() => null) : null;
  // lo que ya pasó con cada solicitud (órdenes, traslados, llegadas, entrada a Drop): para decir qué le falta
  const [options, evidence] = await Promise.all([
    requestFormOptions(all, newProducts),
    requestsEvidence(all).catch((e) => (console.error("solicitudes: qué falta", e), new Map<string, RequestEvidence>())),
  ]);
  const created = requestProductIndex(newProducts);
  const f = parseRequestFilters(sp);
  const rows = filterRequests(all, f);
  const codes = countries.map((c) => c.code);
  const countryName = (c: string) => countryByCode(c)?.name ?? c;
  const countryList = (cs: string[]) => (codes.length > 1 && codes.every((c) => cs.includes(c)) ? `Los ${codes.length} países` : cs.map(countryName).join(", "));
  const demand = demandByProduct(rows, codes);
  const units = rows.reduce((t, r) => t + r.quantity, 0);
  const open = all.filter((r) => inView(r, REQUEST_VIEWS[0]));
  const today = todayIn();
  const overdue = open.filter((r) => isOverdue(r, today)).length;

  const query = (patch: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    const merged = { v: f.view.id === "abiertas" ? undefined : f.view.id, c: f.country, k: f.kind, q: f.q, ...patch };
    for (const [k, v] of Object.entries(merged)) if (v) p.set(k, v);
    return p.toString();
  };
  const href = (patch: Record<string, string | undefined>) => {
    const s = query(patch);
    return s ? `/requests?${s}` : "/requests";
  };
  const exportHref = `/api/export/requests?${query({ v: f.view.id })}`;
  // llega desde Inventario ("Pedir en Solicitudes"): la solicitud nueva se abre con el producto, la cantidad y el país
  const preProduct = typeof sp.producto === "string" ? sp.producto.trim().slice(0, 160) : "";
  const preQty = Number(typeof sp.cantidad === "string" ? sp.cantidad : "");
  const preCountry = typeof sp.pais === "string" && codes.includes(sp.pais.toUpperCase()) ? sp.pais.toUpperCase() : null;
  const prefill = preProduct
    ? {
        store_name: OWN_STORE, countries: preCountry ? [preCountry] : [],
        items: [{ product: preProduct, quantity: Number.isSafeInteger(preQty) && preQty > 0 ? preQty : 0, ...(preCountry && preQty > 0 ? { country_quantities: { [preCountry]: preQty } } : {}) }],
      }
    : undefined;
  /** Debajo del estado: por qué está en espera o qué falta para el siguiente paso. */
  const stateNote = (r: (typeof all)[number]) => {
    const hold = holdText(r);
    if (r.status === "on_hold") return <p className="sub rq-next">{hold ?? "Sin motivo anotado"}</p>;
    const e = evidence.get(r.id);
    const step = e ? nextStep(r, e, countryName) : null;
    return step ? <p className="sub rq-next">{step}</p> : null;
  };
  const form = (v?: Parameters<typeof RequestForm>[0]["v"]) => (
    <RequestForm action={saveRequest} v={v} countries={countries} stores={options.stores} prospects={options.prospects} products={options.products} today={today} />
  );

  return (
    <div className="page im-page rq-page">
      <PageHead
        title="Solicitudes"
        sub={<>
          {fmtInt(open.length)} {open.length === 1 ? "abierta" : "abiertas"}
          {open.length > 0 && <> · {fmtInt(open.reduce((t, r) => t + r.quantity, 0))} unidades pedidas</>}
          {alerts.length > 0 && <> · <span className="im-alert-text">{alerts.length} {alerts.length === 1 ? "alerta de inventario" : "alertas de inventario"}</span></>}
          {low.length > 0 && <> · {low.length} por agotarse</>}
          {overdue > 0 && <> · <span className="im-alert-text">{overdue} con la fecha de llegada vencida</span></>}
          {" "}· lo que piden las tiendas y los clientes potenciales, para decidir qué traer
        </>}
        actions={
          <>
            {can(user, "export") && all.length > 0 && (
              <a className="btn" href={exportHref} download title="Descargar en Excel (.xlsx), con los filtros aplicados">
                <IconDownload /> Descargar Excel
              </a>
            )}
            <SideSheet key={prefill ? `${preProduct}:${preQty}:${preCountry}` : "nueva"} hash="nueva" trigger={<><IconPlus /> Nueva solicitud</>} triggerClass="btn btn-primary" title="Nueva solicitud" sub="Qué pide la tienda o el cliente potencial, cuánto y para qué países">
              {form(prefill)}
            </SideSheet>
          </>
        }
      />

      {justConfirmed && <ConfirmedAlert alert={justConfirmed} countryName={countryName} canOrder={can(user, "imports")} />}
      <StockAlertsPanel alerts={alerts} countryName={countryName} />
      <LowStockPanel alerts={low} countryName={countryName} />

      <p className="rq-how">
        El estado de cada solicitud avanza solo cuando pasa lo que pide cada paso: la orden de producción o la importación, la recepción en Guatemala,
        el traslado enviado (con su manifiesto, la foto de la carga y el costo), la llegada que cuenta la bodega y la entrada a Drop. Si lo cambias a mano
        y falta algo, te dice qué falta. Lo que todavía no se puede atender va a <b>En espera</b>, con su motivo.
      </p>

      <nav className="tabs" aria-label="Solicitudes">
        {REQUEST_VIEWS.map((v) => (
          <Link key={v.id} href={href({ v: v.id === "abiertas" ? undefined : v.id })} aria-current={f.view.id === v.id}>
            {v.label} <span className="c">{fmtInt(all.filter((r) => inView(r, v) && inScope(r, f)).length)}</span>
          </Link>
        ))}
      </nav>

      <div className="rq-filters">
        <div className="rq-chip-rows">
          <nav className="chips" aria-label="Quién lo pide">
            <Link href={href({ k: undefined })} aria-current={!f.kind}>Tiendas y clientes</Link>
            {CLIENT_KINDS.map((k) => (
              <Link key={k.id} href={href({ k: k.id })} aria-current={f.kind === k.id}>
                {k.plural} <span className="c">{fmtInt(all.filter((r) => inView(r, f.view) && inScope(r, { ...f, kind: k.id })).length)}</span>
              </Link>
            ))}
          </nav>
          {codes.length > 1 && (
            <nav className="chips" aria-label="País">
              <Link href={href({ c: undefined })} aria-current={!f.country}>Todos los países</Link>
              {countries.map((c) => <Link key={c.code} href={href({ c: c.code })} aria-current={f.country === c.code}>{c.name}</Link>)}
            </nav>
          )}
        </div>
        <form className="rq-search" action="/requests" role="search">
          {f.view.id !== "abiertas" && <input type="hidden" name="v" value={f.view.id} />}
          {f.country && <input type="hidden" name="c" value={f.country} />}
          {f.kind && <input type="hidden" name="k" value={f.kind} />}
          <label className="input-icon">
            <IconSearch />
            <input className="input" type="search" name="q" defaultValue={f.q} placeholder="Tienda, cliente, contacto o producto" aria-label="Buscar solicitudes" />
          </label>
        </form>
      </div>

      {demand.length > 0 && (
        <section className="panel rq-demand" aria-labelledby="rq-demand-h">
          <div className="panel-head">
            <h2 id="rq-demand-h">Lo más pedido</h2>
            <span className="aside">{fmtInt(units)} unidades en {fmtInt(rows.length)} {rows.length === 1 ? "solicitud" : "solicitudes"} · {f.view.label.toLowerCase()}</span>
          </div>
          <div className="rq-demand-scroll" tabIndex={0} role="region" aria-label="Cantidades por producto y país">
            <table className="table rq-demand-table">
              <caption className="sr-only">Cantidad solicitada, reparto por país, total repartido y estado de las solicitudes.</caption>
              <thead><tr><th scope="col">Producto</th><th scope="col" className="r">Cantidad</th>
                {countries.map((c) => <th scope="col" className="r" key={c.code}>{c.name}</th>)}
                <th scope="col" className="r">Total</th><th scope="col">Estado</th></tr></thead>
              <tbody>{demand.map((d) => {
                const sources = rows.filter((r) => requestItems(r).some((it) => norm(it.product) === norm(d.product)));
                const np = created.get(norm(d.product));
                return <tr key={norm(d.product)}>
                  <th scope="row">
                    <div className="rq-product-head">
                      <Thumb p={np} />
                      <div>
                        <span className="rq-product-name">{d.product}</span>
                        <span className="sub">
                          {[d.stores > 0 && `${d.stores} ${d.stores === 1 ? "tienda" : "tiendas"}`, d.prospects > 0 && `${d.prospects} ${d.prospects === 1 ? "cliente potencial" : "clientes potenciales"}`].filter(Boolean).join(" · ")}
                        </span>
                        {np && (
                          <div className="rq-new">
                            {np.linked ? (
                              <span className="pill" data-tone="success" title={np.linked.sku ? `SKU ${np.linked.sku}` : undefined}>
                                En Drop: {np.linked.name}{np.linked.account_name ? ` · ${np.linked.account_name}` : ""}
                              </span>
                            ) : (
                              <span className="pill" data-tone="accent">Producto nuevo · sin vincular</span>
                            )}
                            <LinkDropProduct product={np} />
                          </div>
                        )}
                      </div>
                    </div>
                  </th>
                  <td className="num strong">{fmtInt(d.units)}</td>
                  {countries.map((c) => <td key={c.code} className="num">{d.country_quantities[c.code] !== undefined ? fmtInt(d.country_quantities[c.code]) : d.unallocated > 0 && d.countries.includes(c.code) ? "—" : "0"}</td>)}
                  <td className="num strong">{fmtInt(d.allocated)}{d.unallocated > 0 && <span className="sub rq-pending-allocation">{fmtInt(d.unallocated)} por repartir</span>}</td>
                  <td className="rq-summary-state">
                    <div className="rq-state-list">{REQUEST_STATUSES.filter((s) => d.statuses[s.id]).map((s) => <span className="pill" data-tone={s.tone} key={s.id}>{s.label}{Object.keys(d.statuses).length > 1 ? ": " + fmtInt(d.statuses[s.id]!) : ""}</span>)}</div>
                    <details className="rq-manage"><summary>Gestionar solicitudes</summary>
                      <p className="sub">El estado se aplica a todos los productos de cada solicitud y avanza solo con lo que va pasando (la orden, el traslado enviado, la llegada y la entrada a Drop).</p>
                      {sources.map((r) => <div className="rq-manage-row" key={r.id}>
                        <span>{r.store_name}</span><RequestStatusSelect key={r.id + r.status} action={setRequestStatus} id={r.id} status={r.status} />
                        <SideSheet trigger="Editar reparto" triggerClass="btn btn-ghost btn-sm" title={r.store_name} sub="Productos y cantidades por país">{form(r)}</SideSheet>
                      </div>)}
                    </details>
                  </td>
                </tr>;
              })}</tbody>
            </table>
          </div>
          <p className="panel-note subtle">Cantidad: unidades solicitadas. Total: suma repartida entre países. «—» indica un reparto pendiente. Completa las cantidades con «Gestionar solicitudes → Editar reparto».</p>
        </section>
      )}

      <div className="table-wrap">
        {rows.length === 0 ? (
          <div className="empty">
            <h3>{all.length ? "Nada con estos filtros" : "Aún no hay solicitudes"}</h3>
            <p>
              {all.length
                ? "Cambia de pestaña, de país o la búsqueda."
                : "Cuando una tienda pida algo (p. ej. 500 drenajes en gotas para Honduras) o un cliente potencial pida maquila o desarrollar un producto, anótalo con “Nueva solicitud”: quién lo pide, productos con su cantidad, países y fechas."}
            </p>
          </div>
        ) : (
          <div className="table-scroll">
            <table className="table stack im-table rq-table">
              <thead>
                <tr>
                  <th>Tienda o cliente</th>
                  <th>Producto</th>
                  <th className="r">Cantidad</th>
                  <th>Países</th>
                  <th>Estado</th>
                  <th className="nowrap">Solicitud</th>
                  <th className="nowrap">Llegada</th>
                  <th><span className="sr-only">Acciones</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td data-slot="id">
                      <div className="strong">{r.store_name}</div>
                      {(isProspect(r) || r.request_type !== "product") && (
                        <div className="rq-tags">
                          {isProspect(r) && <span className="pill" data-tone="accent">Cliente potencial</span>}
                          {r.request_type !== "product" && <span className="pill" data-tone="info">{requestType(r.request_type ?? "product").label}</span>}
                        </div>
                      )}
                      <div className="sub">{r.owner_name ?? (isProspect(r) ? "Contacto sin indicar" : "Dueño sin indicar")}</div>
                      {isProspect(r) && (r.contact_phone || r.contact_email) && (
                        <div className="sub rq-contact">
                          {r.contact_phone && <a href={whatsappChat(r.contact_phone)} target="_blank" rel="noopener noreferrer" title="Abrir chat de WhatsApp">{formatPhone(r.contact_phone)}</a>}
                          {r.contact_email && <a href={`mailto:${r.contact_email}`}>{r.contact_email}</a>}
                        </div>
                      )}
                    </td>
                    <td>
                      {r.items.length > 1 ? (
                        <ul className="rq-items" aria-label="Productos">
                          {r.items.map((it, i) => <li key={i}><span className="q">{fmtInt(it.quantity)}</span><ProductLabel name={it.product} p={created.get(norm(it.product))} /></li>)}
                        </ul>
                      ) : (
                        <div><ProductLabel name={r.items[0]?.product ?? r.product} p={created.get(norm(r.items[0]?.product ?? r.product))} /></div>
                      )}
                      {r.notes && <div className="sub rq-notes" title={r.notes}>{r.notes}</div>}
                    </td>
                    <td className="num">
                      <span className="strong">{fmtInt(r.quantity)}</span>
                      {r.items.length > 1 && <div className="sub">{r.items.length} productos</div>}
                    </td>
                    <td className="rq-countries-cell">
                      {countryList(r.countries)}
                      {r.origin_country && <div className="sub">Origen: {r.origin_country}</div>}
                    </td>
                    <td data-slot="status">
                      <RequestStatusSelect key={`${r.id}-${r.status}`} action={setRequestStatus} id={r.id} status={r.status} />
                      {stateNote(r)}
                    </td>
                    <td className="nowrap" data-label="Solicitud">
                      {day(r.requested_at, today)}
                      <div className="sub">{r.created_by_name ? `cargada por ${r.created_by_name.split(" ")[0]}` : fmtAgo(r.created_at)}</div>
                    </td>
                    <td className="nowrap" data-label="Llegada">
                      {r.arrival_at ? (
                        isOverdue(r, today) ? <span className="im-alert-text" title="La solicitud sigue abierta y la fecha de llegada ya pasó">{day(r.arrival_at, today)} · vencida</span> : day(r.arrival_at, today)
                      ) : (
                        <span className="subtle">—</span>
                      )}
                    </td>
                    <td className="r nowrap">
                      <SideSheet trigger="Editar" triggerClass="btn btn-ghost btn-sm" title={r.store_name} sub={`Solicitud del ${day(r.requested_at, today)}`}>
                        {form(r)}
                        <div className="section im-recv-photos">
                          <DeleteRequestForm action={deleteRequest} id={r.id} label={r.store_name} />
                        </div>
                      </SideSheet>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
