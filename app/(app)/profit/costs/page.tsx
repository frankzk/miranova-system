import Link from "next/link";
import { IconPlus, IconSearch } from "@/components/icons";
import { ApplyRealCostForm, DeleteProfitForm, ProfitForm } from "@/components/profit-forms";
import { ProfitSubnav } from "@/components/profit-subnav";
import { SideSheet } from "@/components/side-sheet";
import { PageHead } from "@/components/ui";
import { requirePermission } from "@/lib/auth";
import { fmtInt, todayIn } from "@/lib/format";
import { can, importsAccess, permissionFlags, transfersAccess } from "@/lib/permissions";
import { costProduct, type CostProduct } from "@/lib/profit-access";
import {
  automaticCostFx, carrierLabel, costSymbol, costFx, dayLabel, FULFILLMENT_USD, normName, profitPeriod, unitCosts, windowStart,
  type Carrier, type MarketAccount, type ProfitProduct,
} from "@/lib/profit";
import { listProfitProducts, marketAccounts, profitCatalog, profitDelivered } from "@/lib/profit-data";
import { comparable, incompleteImports, pendingRealCosts } from "@/lib/real-costs";
import { loadRealCosts } from "@/lib/real-costs-data";
import { applyRealCost, deleteProfitProduct, saveProfitProduct } from "../actions";
import "../../imports/imports.css";
import "../profit.css";

export const metadata = { title: "Costos por producto" };

type SP = Record<string, string | string[] | undefined>;
const one = (sp: SP, k: string) => {
  const v = sp[k];
  return (Array.isArray(v) ? v[0] : v)?.trim() || undefined;
};

const usd = (n: number | null) =>
  n === null ? "—" : `${n < 0 ? "−" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const money = (n: number | null, c: ProfitProduct["cost_currency"]) => (n === null ? null : `${costSymbol(c)}${n.toLocaleString("en-US", { maximumFractionDigits: 4 })}`);

export default async function ProfitCostsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const [user, sp] = await Promise.all([requirePermission("product_costs"), searchParams]);
  const today = todayIn();
  const [accounts, full, catalog] = await Promise.all([
    marketAccounts(),
    listProfitProducts(),
    // Keep historical products available for linking. Only catalog names/keys reach the form.
    profitDelivered(windowStart(today, profitPeriod("mes", today)), "delivered").then(profitCatalog),
  ]);
  const products = full.map(costProduct);
  // costo real según importaciones y traslados: son montos de Compras, solo con Dinero
  const real = can(user, "money") ? await loadRealCosts(full, accounts).catch((e) => (console.error("costos reales", e), [])) : [];
  const review = pendingRealCosts(real);
  const compared = comparable(real).length;
  const incomplete = incompleteImports(real);
  const seeImports = importsAccess(user) !== null;
  const seeTransfers = transfersAccess(user) !== null;
  // Also retain older links outside the historical window so editing cannot silently clear them.
  const catalogKeys = new Set(catalog.map((c) => `${c.account_id}|${c.product_key}`));
  for (const p of products) for (const l of p.links) {
    const key = `${l.account_id}|${l.product_key}`;
    if (!catalogKeys.has(key)) { catalog.push({ ...l, name: p.name }); catalogKeys.add(key); }
  }
  const taken: Record<string, string> = {};
  for (const p of products) for (const l of p.links) taken[`${l.account_id}|${l.product_key}`] = p.id;
  // transportista más usado en cada país, para proponerlo en las cuentas nuevas
  const country = new Map(accounts.map((a) => [a.id, a.country ?? ""]));
  const votes = new Map<string, Map<Carrier, number>>();
  for (const p of products) for (const m of p.markets) if (m.carrier) {
    const c = country.get(m.account_id) ?? "";
    const v = votes.get(c) ?? new Map<Carrier, number>();
    v.set(m.carrier, (v.get(m.carrier) ?? 0) + 1);
    votes.set(c, v);
  }
  const carrierDefaults = Object.fromEntries([...votes].map(([c, v]) => [c, [...v].sort((a, b) => b[1] - a[1])[0][0]])) as Record<string, Carrier>;
  const names = [...new Set([...products.map((p) => p.name), ...catalog.map((c) => c.name)])].sort((a, b) => a.localeCompare(b, "es"));

  const q = one(sp, "q")?.slice(0, 120);
  const needle = q ? normName(q) : "";
  const rows = needle ? products.filter((p) => normName(p.name).includes(needle)) : products;

  // "Crear ficha" desde Entregados sin ficha: viene con el producto de la plataforma elegido
  const nuevo = one(sp, "nuevo");
  const seed = nuevo ? catalog.find((c) => `${c.account_id}|${c.product_key}` === nuevo && !taken[nuevo]) : undefined;
  const hnlFx = automaticCostFx(accounts, "HNL"), fx = automaticCostFx(accounts, "GTQ");
  const form = (v?: Partial<CostProduct>) => (
    <ProfitForm
      action={saveProfitProduct} v={v} accounts={accounts} catalog={catalog} taken={taken}
      carrierDefaults={carrierDefaults} defaultFx={fx} defaultHnlFx={hnlFx} names={names}
    />
  );

  const accountOf = (id: string): MarketAccount | undefined => accounts.find((a) => a.id === id);
  const missingCost = products.filter((p) => p.unit_cost === null).length;

  return (
    <div className="page pf-page">
      <PageHead
        title="Costos por producto"
        sub={<>
          {fmtInt(products.length)} {products.length === 1 ? "ficha" : "fichas"}
          {missingCost > 0 && <> · {fmtInt(missingCost)} sin costo</>}
          {" "}· costos, traslado y recolecta por cuenta
        </>}
        actions={
          <SideSheet
            trigger={<><IconPlus /> Nueva ficha</>} triggerClass="btn btn-primary" hash="nueva"
            title="Nueva ficha de costos" sub="Costos del producto y, en cada cuenta, traslado y cantidad ingresada"
          >
            {form(seed ? { name: seed.name, links: [{ account_id: seed.account_id, product_key: seed.product_key }] } : undefined)}
          </SideSheet>
        }
      />
      <ProfitSubnav sheets={products.length} perms={permissionFlags(user)} />

      <div className="pf-toolbar">
        <form className="rq-search pf-search" action="/profit/costs" role="search">
          <label className="input-icon">
            <IconSearch />
            <input className="input" type="search" name="q" defaultValue={q} placeholder="Buscar producto" aria-label="Buscar ficha" />
          </label>
        </form>
        {q && <Link className="btn btn-ghost btn-sm" href="/profit/costs">Ver todas</Link>}
      </div>

      {review.length > 0 && (
        <section className="table-wrap pf-block" aria-labelledby="rc-h">
          <div className="panel-head st-head">
            <h2 id="rc-h">Costos reales por revisar</h2>
            <span className="aside">{fmtInt(review.length)} {review.length === 1 ? "ficha no coincide" : "fichas no coinciden"} con su última importación o traslado</span>
          </div>
          <div className="table-scroll">
            <table className="table pf-table rc-table">
              <thead>
                <tr>
                  <th>Producto · costo</th>
                  <th>Según</th>
                  <th className="r">Costo real<span className="th-sub">por unidad</span></th>
                  <th className="r">En la ficha</th>
                  <th className="r">Diferencia</th>
                  <th><span className="sr-only">Acciones</span></th>
                </tr>
              </thead>
              {review.map((r) => {
                // por revisar solo llegan importaciones con sus costos cargados
                const b = r.purchase && r.purchase.import_cost !== null ? { ...r.purchase, import_cost: r.purchase.import_cost } : null;
                const realBuy = b ? b.unit_cost + b.import_cost : 0;
                const sheetBuy = b ? (b.sheet_unit === null ? null : b.sheet_unit + (b.sheet_import ?? 0)) : null;
                const diff = (real: number, sheet: number | null) => sheet === null
                  ? <span className="subtle">—</span>
                  : <span className="rc-diff" data-tone={real > sheet ? "up" : "down"} title={real > sheet ? "Cuesta más de lo que dice la ficha" : "Cuesta menos de lo que dice la ficha"}>{real > sheet ? "+" : "−"}{usd(Math.abs(real - sheet))}</span>;
                return (
                  <tbody key={r.product_id} className="pf-group">
                    {b && (
                      <tr>
                        <td>
                          <span className="strong">{r.name}</span>
                          <div className="sub">Compra e importación</div>
                        </td>
                        <td>
                          {seeImports ? <Link className="pf-name strong" href={`/imports/${b.import_id}`}>{b.code}</Link> : <span className="strong">{b.code}</span>}
                          <div className="sub">
                            {b.arrived ? `llegó el ${dayLabel(b.day)}` : `pedida el ${dayLabel(b.day)} · todavía no llega`}
                          </div>
                          {(!b.has.import || !b.has.shipping) && (
                            <div className="sub"><span className="im-warn-text">{!b.has.import ? "Sin impuestos cargados" : "Sin flete cargado"}:</span> si faltan, el costo real es mayor</div>
                          )}
                        </td>
                        <td className="num">
                          <b>{usd(realBuy)}</b>
                          <div className="sub">{usd(b.unit_cost)} + {usd(b.import_cost)}</div>
                        </td>
                        <td className="num">
                          {sheetBuy === null ? <span className="pill" data-tone="warning">Falta el costo</span> : usd(sheetBuy)}
                          {sheetBuy !== null && (b.sheet_import ?? 0) > 0 && <div className="sub">{usd(b.sheet_unit)} + {usd(b.sheet_import)}</div>}
                        </td>
                        <td className="num">{diff(realBuy, sheetBuy)}</td>
                        <td className="pf-actions-cell">
                          <ApplyRealCostForm
                            action={applyRealCost} id={r.product_id} what="purchase" code={b.code}
                            confirmText={`¿Usar en la ficha de ${r.name} el costo de ${b.code}: ${usd(b.unit_cost)} + ${usd(b.import_cost)} de importación?${!b.has.import ? " Esa importación no tiene impuestos cargados." : ""} Reemplaza lo escrito a mano.`}
                          />
                        </td>
                      </tr>
                    )}
                    {r.transfers.map((t) => (
                      <tr key={t.account_id}>
                        <td>
                          <span className="strong">{r.name}</span>
                          <div className="sub">Traslado a {accountOf(t.account_id)?.name ?? "la cuenta"}</div>
                        </td>
                        <td>
                          {seeTransfers ? <Link className="pf-name strong" href={`/imports/transfers/${t.transfer_id}`}>{t.code}</Link> : <span className="strong">{t.code}</span>}
                          <div className="sub">salió el {dayLabel(t.day)}</div>
                        </td>
                        <td className="num"><b>{usd(t.per_unit)}</b></td>
                        <td className="num">{t.sheet === null ? <span className="subtle">Sin traslado</span> : usd(t.sheet)}</td>
                        <td className="num">{diff(t.per_unit, t.sheet)}</td>
                        <td className="pf-actions-cell">
                          <ApplyRealCostForm
                            action={applyRealCost} id={r.product_id} what="transfer" code={t.code} accountId={t.account_id}
                            confirmText={`¿Usar ${usd(t.per_unit)} por unidad como traslado de ${r.name} a ${accountOf(t.account_id)?.name ?? "esa cuenta"}, según ${t.code}?`}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                );
              })}
            </table>
          </div>
          <p className="pf-help">
            El costo real sale de lo cargado en Compras: la compra, el flete y los impuestos de la última importación que llegó, y lo que costó el último
            traslado a cada país, repartido entre las unidades buenas. “Usar en la ficha” lo deja en dólares; los demás costos de la ficha no cambian.
          </p>
        </section>
      )}
      {review.length === 0 && compared > 0 && (
        <p className="pf-cover">
          Los costos de {compared === 1 ? "la ficha que tiene" : `las ${fmtInt(compared)} fichas que tienen`} importaciones o traslados con sus costos cargados coinciden con lo real.
        </p>
      )}
      {incomplete.length > 0 && (
        <p className="pf-cover">
          {incomplete.length === 1 ? "A una importación le faltan" : `A ${fmtInt(incomplete.length)} importaciones les faltan`} el flete y los impuestos, así que todavía no se
          {incomplete.length === 1 ? " puede" : " pueden"} comparar con su ficha: <b>{incomplete.join(", ")}</b>. Se cargan en Compras, en “Costos” de cada importación.
        </p>
      )}

      <div className="table-wrap">
        {rows.length === 0 ? (
          <div className="empty">
            <h3>{products.length ? "Ninguna ficha con ese nombre" : "Aún no hay fichas de costos"}</h3>
            <p>
              {products.length
                ? "Prueba con otra palabra."
                : "Crea una ficha por producto: costo, importación (si aplica), recolección en Guatemala y, por cuenta, traslado y recolecta. Los precios se cargan por separado en Precios comerciales."}
            </p>
          </div>
        ) : (
          <div className="table-scroll">
            <table className="table pf-table pf-costs">
              <thead>
                <tr>
                  <th>Producto · cuenta</th>
                  <th className="r">Costo total</th>
                  <th className="r">Recolección GT</th>
                  <th className="r">Traslado</th>
                  <th className="r">Recolecta</th>
                  <th className="r" title={`Costo total + recolección GT + traslado + recolecta + fulfillment (${usd(FULFILLMENT_USD)} por pedido, fijo)`}>
                    Costo final<span className="th-sub">con fulfillment {usd(FULFILLMENT_USD)}</span>
                  </th>
                  <th className="r">Cant. ingresada</th>
                  <th><span className="sr-only">Acciones</span></th>
                </tr>
              </thead>
              {rows.map((p) => {
                const c = unitCosts(p);
                const ms = [...p.markets].sort((a, b) => (accountOf(a.account_id)?.name ?? "").localeCompare(accountOf(b.account_id)?.name ?? ""));
                const linkedOnly = p.links.filter((l) => !p.markets.some((m) => m.account_id === l.account_id));
                const qty = p.markets.reduce((t, m) => t + (m.qty_in ?? 0), 0);
                return (
                  <tbody key={p.id} className="pf-group">
                    <tr className="pf-product">
                      <td>
                        <span className="strong">{p.name}</span>
                        <div className="sub">
                          {p.unit_cost === null ? <span className="pill" data-tone="warning">Falta el costo</span> : (
                            <>
                              {money(p.unit_cost, p.cost_currency)}
                              {p.import_cost ? <> + {money(p.import_cost, p.import_currency ?? p.cost_currency)} importación</> : null}
                              {p.cost_currency !== "USD" && costFx(p) && <> · {costSymbol(p.cost_currency)}{costFx(p)} por USD</>}
                            </>
                          )}
                          {p.links.length === 0 && <> · sin producto de Drop vinculado</>}
                        </div>
                      </td>
                      <td className="num strong">{usd(c.cost_total)}</td>
                      <td className="num">{p.pickup_cost === null ? <span className="subtle">—</span> : usd(c.pickup)}</td>
                      <td colSpan={3} />
                      <td className="num">{qty > 0 ? fmtInt(qty) : null}</td>
                      <td className="r nowrap">
                        <SideSheet trigger="Editar" triggerClass="btn btn-ghost btn-sm" title={p.name} sub="Ficha de costos">
                          {form(p)}
                          <div className="section im-recv-photos">
                            {can(user, "product_prices") && <DeleteProfitForm action={deleteProfitProduct} id={p.id} label={p.name} />}
                          </div>
                        </SideSheet>
                      </td>
                    </tr>
                    {ms.map((m) => {
                      const a = accountOf(m.account_id);
                      if (!a) return null;
                      const e = unitCosts(p, m);
                      const linked = p.links.some((l) => l.account_id === m.account_id);
                      return (
                        <tr key={m.account_id} className="pf-market-row">
                          <td>
                            <span className="pf-acc">{a.name}</span>
                            <div className="sub">
                              {carrierLabel(m.carrier) ?? (a.country === "GT" ? "Sin traslado" : "Transportista sin indicar")}
                              {!linked && <> · <span className="im-warn-text">sin producto de Drop</span></>}
                            </div>
                          </td>
                          <td />
                          <td />
                          <td className="num">{m.transfer_cost === null ? <span className="subtle">—</span> : usd(e.transfer)}</td>
                          <td className="num">{m.collection_cost == null ? <span className="subtle">—</span> : usd(e.collection)}</td>
                          <td className="num strong">{usd(e.landed === null ? null : e.landed + FULFILLMENT_USD)}</td>
                          <td className="num">
                            {m.qty_in === null ? <span className="subtle">—</span> : fmtInt(m.qty_in)}
                          </td>
                          <td />
                        </tr>
                      );
                    })}
                    {linkedOnly.map((l) => {
                      const a = accountOf(l.account_id);
                      return a ? (
                        <tr key={`l-${l.account_id}`} className="pf-market-row">
                          <td>
                            <span className="pf-acc">{a.name}</span>
                            <div className="sub">Vinculado, sin traslado</div>
                          </td>
                          <td />
                          <td />
                          <td className="num"><span className="subtle">—</span></td>
                          <td className="num"><span className="subtle">—</span></td>
                          <td className="num strong">{usd(c.landed === null ? null : c.landed + FULFILLMENT_USD)}</td>
                          <td colSpan={2} />
                        </tr>
                      ) : null;
                    })}
                  </tbody>
                );
              })}
            </table>
          </div>
        )}
      </div>
      <p className="footnote">
        Costo total = costo + importación. Costo final = costo total + recolección en Guatemala + traslado al país + recolecta por cuenta + fulfillment
        ({usd(1.2)} por pedido, fijo). Los costos en lempiras usan automáticamente el tipo de cambio actual sincronizado de Drop, también en Rentabilidad y Excel. Los quetzales también usan la tasa sincronizada. Cada costo tiene su propia moneda.
      </p>
    </div>
  );
}
