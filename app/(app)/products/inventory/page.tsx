import Link from "next/link";
import { AccountChips } from "@/components/account-chips";
import { Drawer, DrawerClose } from "@/components/client";
import { IconBox } from "@/components/icons";
import { ProductsSubnav } from "@/components/products-subnav";
import { CancelRestockForm, LeadTimeForm, SendDigestForm } from "@/components/restock-forms";
import { PageHead } from "@/components/ui";
import { listAccounts } from "@/lib/accounts";
import { requirePermission } from "@/lib/auth";
import { storeProfiles } from "@/lib/contacts";
import { fmtInt, fmtShort, todayHN } from "@/lib/format";
import {
  dayLabel, exclusiveByStore, exclusiveCover, INVENTORY_RULES, shortDate, LEAD_SOURCE, LEVEL_ORDER, productKey, REORDER, REORDER_LEVEL,
  reorderPlan, returnRate, urgency, type InventoryRow, type ReorderLevel, type ReorderPlan,
} from "@/lib/inventory";
import { inventoryStatus, inventorySupply } from "@/lib/inventory-data";
import { baseText, isSurge, runsOutText, surgePace, type SurgePace } from "@/lib/product-surge";
import { can, importsAccess } from "@/lib/permissions";
import { getScope } from "@/lib/scope";
import { storeHref } from "@/lib/store-links";
import type { Urgency } from "@/lib/stock-alerts";
import { listOpenAlerts } from "@/lib/stock-alerts-data";
import { cancelRestockOrder, saveLeadTime, sendDigestNow } from "./actions";
import "./inventory.css";

export const metadata = { title: "Inventario" };

const PATH = "/products/inventory";
const u = (n: number) => `${fmtInt(n)} u.`;
const rate = (n: number) => (n >= 10 ? String(Math.round(n)) : n.toFixed(1));
const days = (n: number) => `${n} ${n === 1 ? "día" : "días"}`;

/** Etiqueta de "cuándo pedir" para la tabla y la lista. */
function whenLabel(p: ReorderPlan, today: string) {
  if (p.level === "idle") return "Sin salidas";
  if (p.level === "out") return p.needsOrder ? "Agotado · pedir hoy" : "Agotado · ya viene";
  if (p.level === "now") return "Pedir hoy";
  const by = dayLabel(p.orderBy!, today);
  if (p.level === "soon") return by === "hoy" ? "Pedir hoy" : by === "mañana" ? "Pedir mañana" : `Pedir antes del ${by}`;
  return "Al día";
}

/** Una frase con la decisión, para el panel del producto. */
function verdict(p: ReorderPlan, today: string) {
  if (p.level === "idle") return "No salió nada en 14 días: no hace falta pedir.";
  const parts: string[] = [];
  if (p.level === "out") parts.push("Agotado", ...(p.needsOrder ? [`Pedir ya unas ${u(p.qty)}`] : []));
  else if (p.level === "now") parts.push(`Pedir hoy unas ${u(p.qty)}: con lo que hay${p.inTransit ? " y lo que viene" : ""} no alcanza mientras llega`);
  else if (p.level === "soon") parts.push(`${whenLabel(p, today)}: unas ${u(p.qty)}`);
  else parts.push(`Al día: el próximo pedido toca el ${dayLabel(p.orderBy!, today)}`);
  const eta = p.open.map((o) => o.eta).filter((e): e is string => Boolean(e)).sort()[0];
  if (p.inTransit) parts.push(`Vienen ${u(p.inTransit)}${eta ? ` (llegada ${dayLabel(eta, today)})` : ""}`);
  // "u." ya termina en punto: no se repite
  return parts.map((s) => (s.endsWith(".") ? s : `${s}.`)).join(" ");
}

export default async function InventoryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [user, accounts] = await Promise.all([requirePermission("products"), listAccounts()]);
  const sp = await searchParams;
  const pick = (k: string) => {
    const v = sp[k];
    return (Array.isArray(v) ? v[0] : v) ?? "";
  };
  const scope = await getScope(accounts);
  const [all, supply, profiles, alerts] = await Promise.all([
    inventoryStatus(scope.account),
    inventorySupply(scope.account),
    storeProfiles().catch((e) => (console.error("inventario: tiendas", e), [])),
    // alertas de inventario abiertas en Solicitudes: el producto que tiene una se pide desde allá
    listOpenAlerts().catch((e) => (console.error("inventario: alertas", e), [])),
  ]);
  const alerted = new Map(alerts.map((a) => [`${a.account_id}:${a.product_external_id}`, a.urgency]));
  const countryOf = new Map(accounts.map((a) => [a.id, a.country]));
  const today = todayHN();
  const canStores = can(user, "stores");
  // nombre de cada tienda: el que manda Drop en el movimiento o, si no viene, el de sus pedidos
  const storeName = new Map(profiles.map((p) => [`${p.account_id}:${p.store_id}`, p.name]));
  const nameOf = (accountId: string, sellerId: string, name?: string | null) => name || storeName.get(`${accountId}:${sellerId}`) || "Tienda sin nombre";
  const byStore = exclusiveByStore(all);
  const exclusiveUnits = byStore.reduce((t, s) => t + s.units, 0);

  const plans = new Map(all.map((r) => [r, reorderPlan(r, supply, today)]));
  const planOf = (r: InventoryRow) => plans.get(r)!;
  // se dispararon: venta de los últimos 3 días muy por encima de la de antes (lib/product-surge.ts)
  const surges = new Map(all.flatMap((r) => {
    const sp = surgePace(r.daily);
    return isSurge(sp) ? [[r, sp] as const] : [];
  }));
  const surgeOf = (r: InventoryRow) => surges.get(r) ?? null;
  const level = pick("l") in REORDER_LEVEL ? (pick("l") as ReorderLevel) : undefined;
  const selKey = pick("p");
  const counts = Object.fromEntries(LEVEL_ORDER.map((k) => [k, all.filter((r) => planOf(r).level === k).length]));
  const sorted = [...all].sort((a, b) => urgency(planOf(a)) - urgency(planOf(b)) || planOf(b).demand - planOf(a).demand || b.stock - a.stock);
  const rows = sorted.filter((r) => !level || planOf(r).level === level);
  const toOrder = sorted.filter((r) => planOf(r).needsOrder && ["out", "now", "soon"].includes(planOf(r).level));
  const coming = all.filter((r) => planOf(r).open.length > 0);
  const comingUnits = coming.reduce((t, r) => t + planOf(r).inTransit, 0);
  const late = coming.filter((r) => planOf(r).open.some((o) => o.status === "late")).length;
  const showAccount = !scope.account && accounts.length > 1;

  const href = (patch: { l?: string; p?: string }) => {
    const q = new URLSearchParams();
    const l = "l" in patch ? patch.l : level;
    const p = "p" in patch ? patch.p : selKey;
    if (l) q.set("l", l);
    if (p) q.set("p", p);
    const s = q.toString();
    return s ? `${PATH}?${s}` : PATH;
  };
  const closeHref = href({ p: undefined });
  const keyOf = (r: InventoryRow) => productKey(r.account_id, r.external_id);
  const sel = selKey ? all.find((r) => keyOf(r) === selKey) : undefined;

  return (
    <div className="page">
      <PageHead
        title="Inventario"
        sub={<>
          {fmtInt(all.length)} productos · {scope.label}
          {exclusiveUnits > 0 && <> · {u(exclusiveUnits)} privatizadas a {fmtInt(byStore.length)} {byStore.length === 1 ? "tienda" : "tiendas"}</>}
          {" "}· cuándo pedir según la venta reciente y lo que tarda en llegar cada reposición
        </>}
        actions={user.is_owner && <SendDigestForm action={sendDigestNow} />}
      />
      <ProductsSubnav />
      <AccountChips accounts={accounts} current={scope.account} next={href({ p: undefined })} />

      <section className="metrics" aria-label="Resumen de inventario">
        <Link className="metric" href={href({ l: "out", p: undefined })} data-alert={counts.out > 0 || undefined}>
          <span className="label"><span className="dot" data-tone="danger" aria-hidden />Agotados</span>
          <span className="value">{fmtInt(counts.out ?? 0)}</span>
          <span className="foot">Sin existencia y con demanda</span>
        </Link>
        <Link className="metric" href={href({ l: "now", p: undefined })}>
          <span className="label"><span className="dot" data-tone="danger" aria-hidden />Pedir hoy</span>
          <span className="value">{fmtInt(counts.now ?? 0)}</span>
          <span className="foot">Ya pasaron su punto de pedido</span>
        </Link>
        <Link className="metric" href={href({ l: "soon", p: undefined })}>
          <span className="label"><span className="dot" data-tone="warning" aria-hidden />Pedir esta semana</span>
          <span className="value">{fmtInt(counts.soon ?? 0)}</span>
          <span className="foot">Llegan al punto de pedido en {REORDER.soon} días</span>
        </Link>
        <div className="metric" data-alert={late > 0 || undefined}>
          <span className="label">En camino</span>
          <span className="value">{fmtInt(coming.length)}</span>
          <span className="foot">
            {coming.length === 0 ? "Lo pedido en Compras y Solicitudes" : <>{u(comingUnits)}{late > 0 && <> · {late} {late === 1 ? "atrasado" : "atrasados"}</>}</>}
          </span>
        </div>
      </section>

      {toOrder.length > 0 && !level && (
        <section className="panel inv-reorder" aria-labelledby="inv-reorder-title">
          <div className="panel-head">
            <h2 id="inv-reorder-title">Qué pedir</h2>
            <span className="aside">Cubre lo que tarda en llegar, un colchón y {REORDER.cover} días de venta</span>
          </div>
          <ul className="list-rows panel-flush">
            {toOrder.slice(0, 12).map((r) => {
              const p = planOf(r);
              return (
                <li key={keyOf(r)}>
                  <div className="inv-row">
                    <span className="t" title={r.name}>{r.name}</span>
                    <span className="need">Pedir {u(p.qty)}</span>
                    <span className="s">
                      <span className="pill" data-tone={REORDER_LEVEL[p.level].tone}>{whenLabel(p, today)}</span>
                      {" "}{u(r.stock)} · vende {rate(p.demand)}/día{surgeOf(r) && <> (<span className="inv-surge">se disparó a {rate(surgeOf(r)!.pace)}/día</span>)</>} · tarda {days(p.lead)}
                      {p.inTransit > 0 && <> · vienen {u(p.inTransit)}</>}
                      {showAccount && <> · {r.account_name}</>}
                    </span>
                    <Link className="btn btn-sm btn-primary" href={href({ p: keyOf(r) })} scroll={false}>Pedir</Link>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {byStore.length > 0 && !level && (
        <details className="panel inv-excl" open={byStore.length <= 6 || undefined}>
          <summary className="panel-head">
            <h2>Privatizado por tienda</h2>
            <span className="aside">{u(exclusiveUnits)} apartadas para {fmtInt(byStore.length)} {byStore.length === 1 ? "tienda" : "tiendas"} · solo esa tienda puede venderlas</span>
          </summary>
          <ul className="inv-excl-stores">
            {byStore.map((st) => {
              const name = nameOf(st.account_id, st.seller_id, st.name);
              return (
                <li key={`${st.account_id}:${st.seller_id}`} className="inv-excl-store">
                  <div className="inv-excl-head">
                    {canStores ? <Link className="strong" href={storeHref(st.account_id, st.seller_id)}>{name}</Link> : <span className="strong">{name}</span>}
                    <span className="u">{u(st.units)}</span>
                    {showAccount && <span className="sub">{st.account_name}</span>}
                  </div>
                  <ul className="inv-excl-products">
                    {st.products.map((pr) => {
                      const cover = exclusiveCover(pr);
                      return (
                        <li key={pr.external_id}>
                          <Link href={href({ p: productKey(st.account_id, pr.external_id) })} scroll={false} title={pr.name}>{pr.name}</Link>
                          <span className="v">{u(pr.units)}</span>
                          <span className="sub">{cover === null ? "sin despachos en 14 días" : `le alcanza ~${days(cover)}`}{pr.at && <> · último movimiento {shortDate(pr.at)}</>}</span>
                        </li>
                      );
                    })}
                  </ul>
                </li>
              );
            })}
          </ul>
        </details>
      )}

      <nav className="tabs" aria-label="Filtrar por nivel de inventario">
        <Link href={href({ l: undefined, p: undefined })} aria-current={!level}>Todos <span className="c">{fmtInt(all.length)}</span></Link>
        {LEVEL_ORDER.map((k) => (
          <Link key={k} href={href({ l: k, p: undefined })} aria-current={level === k} title={REORDER_LEVEL[k].hint}>
            <span className="dot" data-tone={REORDER_LEVEL[k].tone} aria-hidden />
            {REORDER_LEVEL[k].label} <span className="c">{fmtInt(counts[k] ?? 0)}</span>
          </Link>
        ))}
      </nav>

      <div className="table-wrap">
        {rows.length === 0 ? (
          <div className="empty">
            <h3>{all.length === 0 ? "Aún no hay movimientos de inventario" : "Ningún producto en este nivel"}</h3>
            <p>{all.length === 0 ? "Se descargan con la sincronización (unos 20 productos cada 10 minutos)." : "Prueba con otra pestaña."}</p>
          </div>
        ) : (
          <>
            <ul className="inv-cards only-sm">
              {rows.map((r) => <Card key={keyOf(r)} r={r} p={planOf(r)} hot={surgeOf(r)} today={today} showAccount={showAccount} open={href({ p: keyOf(r) })} />)}
            </ul>
            <div className="table-scroll not-sm">
              <table className="table inv-table">
                <thead>
                  <tr>
                    <th>Producto</th>
                    <th className="r">Existencia</th>
                    <th className="r" title="La más alta entre la venta neta de los últimos 7 y 14 días">Vende por día</th>
                    <th className="r" title="Días que tarda en llegar una reposición">Tarda</th>
                    <th className="r" title="Al bajar de aquí (existencia + lo que viene), hay que pedir">Punto de pedido</th>
                    <th>Cuándo pedir</th>
                    <th className="r">Pedir</th>
                    <th><span className="sr-only">Acción</span></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const p = planOf(r);
                    const hot = surgeOf(r);
                    const up = !hot && p.rate7 > p.rate14 * 1.2 && p.rate14 > 0;
                    return (
                      <tr key={keyOf(r)} aria-selected={selKey === keyOf(r) || undefined}>
                        <td>
                          <div className="product-cell">
                            {r.image_url ? <img src={r.image_url} alt="" loading="lazy" /> : <span className="ph" aria-hidden><IconBox /></span>}
                            <div style={{ minWidth: 0 }}>
                              <div className="strong clip" style={{ maxWidth: 230 }} title={r.name}>{r.name}</div>
                              <div className="sub">
                                {r.code ?? "—"}
                                {r.pending_orders > 0 && <> · {fmtInt(r.pending_orders)} por despachar</>}
                                {showAccount && <> · {r.account_name}</>}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="num" title={r.exclusive > 0 ? r.exclusive_stores.map((x) => `${nameOf(r.account_id, x.seller_id, x.name)}: ${u(x.units)}`).join(" · ") : undefined}>
                          <span className="strong">{u(r.stock)}</span>
                          {r.exclusive > 0 && (
                            <div className="sub inv-split">
                              <span data-zero={r.public_stock <= 0 || undefined}>{fmtInt(r.public_stock)} disponibles</span> · {fmtInt(r.exclusive)} privatizadas
                            </div>
                          )}
                          {p.inTransit > 0 && <div className="sub">+{fmtInt(p.inTransit)} en camino</div>}
                        </td>
                        <td className="num">
                          {p.demand > 0 ? rate(p.demand) : <span className="subtle">0</span>}
                          {hot && <SurgeNote s={hot} />}
                          {up && <div className="sub inv-up" title={`Últimos 7 días: ${rate(p.rate7)}/día · 14 días: ${rate(p.rate14)}/día`}>subiendo</div>}
                        </td>
                        <td className="num">
                          {days(p.lead)}
                          {p.leadSource !== "default" && <div className="sub">{p.leadSource === "manual" ? "a mano" : "medido"}</div>}
                        </td>
                        <td className="num">{p.demand > 0 ? u(p.reorderPoint) : <span className="subtle">—</span>}</td>
                        <td>
                          <span className="pill" data-tone={REORDER_LEVEL[p.level].tone} title={REORDER_LEVEL[p.level].hint}>
                            {p.level === "out" ? "Agotado" : whenLabel(p, today)}
                          </span>
                          {p.level === "out" && <div className="sub">{p.needsOrder ? "pedir hoy" : p.inTransit ? "ya viene" : "sin salidas recientes"}</div>}
                          {p.gapDays !== null && p.gapDays > 0 && <div className="sub inv-gap">{days(p.gapDays)} sin stock antes de que llegue</div>}
                          {p.open.some((o) => o.status === "late") && <div className="sub inv-gap">pedido atrasado</div>}
                        </td>
                        <td className="num strong">{p.needsOrder && p.qty > 0 ? u(p.qty) : <span className="subtle">—</span>}</td>
                        <td className="r">
                          <Link className={`btn btn-sm${p.needsOrder ? " btn-primary" : ""}`} href={href({ p: keyOf(r) })} scroll={false}>
                            {p.needsOrder ? "Pedir" : "Ver"}
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
      <p className="footnote">
        Venta por día: la más alta entre los últimos 7 y 14 días (salidas por pedido menos devoluciones), para no quedarse corto
        cuando la venta sube. Punto de pedido = venta por día × días que tarda en llegar + un colchón por lo que varía la venta.
        Si no fijas cuánto tarda, se usa lo medido con los pedidos que marcas como pedidos y llegan; si no hay, {REORDER.defaultLead} días.
        Un pedido deja de estar en camino cuando Drop registra la entrada de mercadería. Las importaciones cuentan como en camino
        desde que se pagan hasta que Drop registra su entrada. La existencia suma lo disponible para todas las tiendas (lo que muestra
        el catálogo de Drop) y lo privatizado a cada tienda, que sale de su último movimiento exclusivo en “Gestionar inventario”.
      </p>

      {sel && (
        <ProductDrawer
          r={sel} p={planOf(sel)} hot={surgeOf(sel)} today={today} closeHref={closeHref} canImports={importsAccess(user) !== null}
          canRequest={can(user, "requests")} alert={alerted.get(`${sel.account_id}:${sel.external_id}`) ?? null} country={countryOf.get(sel.account_id) ?? ""}
          storeName={(id, name) => nameOf(sel.account_id, id, name)} storeLink={canStores ? (id) => storeHref(sel.account_id, id) : null}
        />
      )}
    </div>
  );
}

function ProductDrawer({ r, p, hot, today, closeHref, canImports, canRequest, alert, country, storeName, storeLink }: {
  /** puede usar Solicitudes: ahí se pide la reposición */
  canRequest: boolean;
  /** el producto tiene una alerta de inventario (o un aviso "Por agotarse") abierta en Solicitudes */
  alert: Urgency | null;
  country: string;
  r: InventoryRow;
  p: ReorderPlan;
  hot: SurgePace | null;
  today: string;
  closeHref: string;
  canImports: boolean;
  storeName: (sellerId: string, name?: string | null) => string;
  storeLink: ((sellerId: string) => string) | null;
}) {
  const rr = returnRate(r);
  const arrived = p.orders.filter((o) => o.status === "arrived").slice(-3).reverse();
  return (
    <Drawer closeHref={closeHref} label={`Reposición de ${r.name}`}>
      <div className="drawer-head">
        <div className="grow">
          <h2 className="sheet-title">{r.name}</h2>
          <p className="sheet-sub">{r.account_name}{r.code && <> · {r.code}</>}</p>
        </div>
        <DrawerClose href={closeHref} />
      </div>
      <div className="drawer-body">
        <div className="section">
          <p className="rs-verdict" data-tone={REORDER_LEVEL[p.level].tone}>
            <span className="dot" data-tone={REORDER_LEVEL[p.level].tone} aria-hidden />
            {verdict(p, today)}
          </p>
          {hot && (
            <p className="rs-warn inv-surge-note">
              Se disparó: {rate(hot.pace)} u./día en los últimos 3 días ({baseText(hot.base)}). A este ritmo {runsOutText(r.stock, r.stock / hot.pace)}.
              {" "}Lo sugerido usa la venta de 7 y 14 días: si el salto sigue, hará falta más.
            </p>
          )}
          {p.gapDays !== null && p.gapDays > 0 && (
            <p className="rs-warn">Se agota {days(p.gapDays)} antes de que llegue lo pedido: conviene avisar a las tiendas que lo venden.</p>
          )}
          <dl className="kv">
            <dt>Existencia</dt>
            <dd>{u(r.stock)}{p.inTransit > 0 && <span className="muted"> + {u(p.inTransit)} en camino</span>}</dd>
            {r.exclusive > 0 && (
              <>
                <dt>Disponible</dt>
                <dd>{u(r.public_stock)} <span className="muted">· para todas las tiendas</span></dd>
                <dt>Privatizado</dt>
                <dd>{u(r.exclusive)} <span className="muted">· {r.exclusive_stores.length === 1 ? "a una tienda" : `a ${r.exclusive_stores.length} tiendas`}</span></dd>
              </>
            )}
            <dt>Vende por día</dt>
            <dd>{rate(p.demand)} <span className="muted">· 7 días: {rate(p.rate7)} · 14 días: {rate(p.rate14)}</span></dd>
            <dt>Tarda en llegar</dt>
            <dd>{days(p.lead)} <span className="muted">· {LEAD_SOURCE[p.leadSource]}{p.leadSamples > 0 && ` (${p.leadSamples} ${p.leadSamples === 1 ? "pedido llegó" : "pedidos llegaron"})`}</span></dd>
            {p.demand > 0 && (
              <>
                <dt>Colchón</dt>
                <dd>{u(p.safety)} <span className="muted">· por lo que varía la venta de un día a otro</span></dd>
                <dt>Punto de pedido</dt>
                <dd>{u(p.reorderPoint)} <span className="muted">· {rate(p.demand)} × {days(p.lead)} + colchón</span></dd>
                <dt>Se agota</dt>
                <dd>
                  {p.level === "out" ? "ya está agotado" : `${dayLabel(p.stockoutOn!, today)} si no llega nada`}
                  {hot && p.level !== "out" && <span className="muted"> · con la venta de 7 y 14 días</span>}
                </dd>
                <dt>Sugerido</dt>
                <dd>{u(p.qty)} <span className="muted">· cubre la reposición, el colchón y {REORDER.cover} días</span></dd>
              </>
            )}
            <dt>Últimos 30 días</dt>
            <dd><Spark days={r.daily} /></dd>
            <dt>Devoluciones</dt>
            <dd>{rr === null ? "—" : `${Math.round(rr * 100)}% en 30 días`}{rr !== null && rr >= INVENTORY_RULES.highReturns && <span className="muted"> · altas</span>}</dd>
          </dl>
        </div>

        {(r.exclusive_stores.length > 0 || r.exclusive_unknown.length > 0) && (
          <div className="section">
            <h3>Inventario privatizado</h3>
            <ul className="rs-orders inv-excl-list">
              {r.exclusive_stores.map((x) => {
                const cover = exclusiveCover(x);
                const name = storeName(x.seller_id, x.name);
                return (
                  <li key={x.seller_id}>
                    <div className="grow">
                      {storeLink ? <Link className="strong" href={storeLink(x.seller_id)}>{name}</Link> : <span className="strong">{name}</span>}
                      <div className="sub">
                        {x.out14 > 0 ? `despachó ${u(x.out14)} en 14 días · le alcanza ~${days(cover!)}` : "sin despachos de este inventario en 14 días"}
                        {x.at && <> · último movimiento {shortDate(x.at)}</>}
                      </div>
                    </div>
                    <span className="strong">{u(x.units)}</span>
                  </li>
                );
              })}
            </ul>
            {r.exclusive_unknown.length > 0 && (
              <p className="muted inv-excl-note">
                Drop también lo tiene privatizado a {r.exclusive_unknown.map((id) => storeName(id)).join(", ")}: sin movimientos guardados todavía,
                no se sabe cuántas unidades tiene{r.exclusive_unknown.length === 1 ? "" : "n"}.
              </p>
            )}
          </div>
        )}

        <div className="section">
          <h3>Pedir reposición</h3>
          {alert ? (
            <>
              <p className="muted">
                {alert === "low" ? "Este producto está «Por agotarse» en Solicitudes: confírmalo allá para que pase a solicitud." : "Este producto tiene una alerta de inventario abierta en Solicitudes: confírmala allá para que pase a solicitud."}
              </p>
              {canRequest && <p><Link className="btn btn-primary btn-sm" href={alert === "low" ? "/requests#por-agotarse" : "/requests#alertas"}>{alert === "low" ? "Ver el aviso en Solicitudes" : "Ver la alerta en Solicitudes"}</Link></p>}
            </>
          ) : (
            <>
              <p className="muted">La reposición se pide desde Solicitudes, para que todo quede en un solo lugar. Lo que ya anotaste aquí se sigue contando como en camino.</p>
              {canRequest
                ? <p><Link className="btn btn-primary btn-sm" href={`/requests?${new URLSearchParams({ producto: r.name, ...(p.qty > 0 ? { cantidad: String(p.qty) } : {}), ...(country ? { pais: country } : {}) })}#nueva`}>Pedir en Solicitudes{p.qty > 0 ? ` · ${u(p.qty)}` : ""}</Link></p>
                : <p className="sub">Quien lleva Solicitudes registra el pedido.</p>}
            </>
          )}
        </div>

        {p.open.length > 0 && (
          <div className="section">
            <h3>En camino</h3>
            <ul className="rs-orders">
              {p.open.map((o) => (
                <li key={o.id}>
                  <div className="grow">
                    <span className="strong">{u(o.units)}</span>
                    <span className="muted"> · pedido el {o.import ? shortDate(o.ordered_at) : fmtShort(o.ordered_at)}{o.eta && <> · llegada {dayLabel(o.eta, today)}</>}</span>
                    {o.status === "late" && <> <span className="pill" data-tone="warning">Atrasado</span></>}
                    {o.note && <div className="sub">{o.import ? "Importación " : ""}{o.note}</div>}
                  </div>
                  {o.import ? (
                    canImports ? <Link className="btn btn-sm" href={`/imports/${o.import.id}`}>Ver importación</Link> : <span className="tag">{o.import.code}</span>
                  ) : (
                    <CancelRestockForm action={cancelRestockOrder} orderId={o.id} />
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

        {arrived.length > 0 && (
          <div className="section">
            <h3>Llegaron</h3>
            <ul className="rs-orders">
              {arrived.map((o) => (
                <li key={o.id}>
                  <div className="grow">
                    <span className="strong">{u(o.arrived_units ?? o.units)}</span>
                    <span className="muted"> · el {o.import && o.arrived_at === o.import.declared_at ? shortDate(o.arrived_at!) : fmtShort(o.arrived_at)} · tardó {days(Math.max(0, Math.round((Date.parse(o.arrived_at!) - Date.parse(o.ordered_at)) / 86_400_000)))}{o.import && ` · ${o.import.code}`}</span>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="section">
          <h3>Tiempo de reposición</h3>
          <LeadTimeForm action={saveLeadTime} accountId={r.account_id} productId={r.external_id} current={p.lead} manual={p.leadSource === "manual"} />
        </div>
      </div>
    </Drawer>
  );
}

function Card({ r, p, hot, today, showAccount, open }: { r: InventoryRow; p: ReorderPlan; hot: SurgePace | null; today: string; showAccount: boolean; open: string }) {
  return (
    <li>
      <div className="top">
        <span className="strong">{r.name}</span>
        <span className="pill" data-tone={REORDER_LEVEL[p.level].tone}>{whenLabel(p, today)}</span>
      </div>
      {showAccount && <div className="sub">{r.account_name}</div>}
      <Spark days={r.daily} />
      {hot && <SurgeNote s={hot} />}
      <dl>
        <div><dt>Existencia</dt><dd>{u(r.stock)}{r.exclusive > 0 && <span className="sub inv-split"> {fmtInt(r.public_stock)} disp. · {fmtInt(r.exclusive)} priv.</span>}</dd></div>
        <div><dt>Vende por día</dt><dd>{p.demand > 0 ? rate(p.demand) : "0"}</dd></div>
        <div><dt>En camino</dt><dd>{p.inTransit ? u(p.inTransit) : "—"}</dd></div>
        <div><dt>Pedir</dt><dd>{p.needsOrder && p.qty > 0 ? u(p.qty) : "—"}</dd></div>
      </dl>
      <Link className={`btn btn-sm inv-card-btn${p.needsOrder ? " btn-primary" : ""}`} href={open} scroll={false}>
        {p.needsOrder ? "Pedir" : "Ver detalle"}
      </Link>
    </li>
  );
}

/** "se disparó · 92/día": la venta de los últimos 3 días contra la de antes. */
function SurgeNote({ s }: { s: SurgePace }) {
  return (
    <div className="sub inv-surge" title={`Últimos 3 días: ${rate(s.pace)}/día · 2 semanas antes: ${rate(s.base)}/día`}>
      se disparó · {rate(s.pace)}/día
    </div>
  );
}

/** Salida neta por día, 30 días (la última barra es hoy). */
function Spark({ days: series }: { days: number[] }) {
  const max = Math.max(1, ...series);
  const n = series.length || 1;
  return (
    <svg className="spark" viewBox={`0 0 ${n * 4} 24`} preserveAspectRatio="none" role="img" aria-label={`Unidades que salieron por día, últimos 30 días: ${series.join(", ")}`}>
      {series.map((v, i) => {
        const h = Math.max(v > 0 ? 2 : 1, (Math.max(0, v) / max) * 24);
        return <rect key={i} x={i * 4 + 0.5} y={24 - h} width={3} height={h} data-today={i === n - 1 || undefined} data-zero={v <= 0 || undefined} />;
      })}
    </svg>
  );
}
