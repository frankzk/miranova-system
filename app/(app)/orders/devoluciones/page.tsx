import Link from "next/link";
import { AccountChips } from "@/components/account-chips";
import { GetForm } from "@/components/client";
import { FilterSelect } from "@/components/filter-select";
import { IconDownload } from "@/components/icons";
import { PageHead } from "@/components/ui";
import { listAccounts } from "@/lib/accounts";
import { requirePermission } from "@/lib/auth";
import { fmtInt, fmtShort } from "@/lib/format";
import { can } from "@/lib/permissions";
import { carrierNote, classifyReturns, countByState, isReturnState, LOSS_DAYS, RETURN_STATES, returnLimit, XPRESS_RETURN_DAYS } from "@/lib/returns";
import { pendingReturns } from "@/lib/returns-data";
import { getScope } from "@/lib/scope";
import { listPoints } from "@/lib/transfers-data";
import { isXpress } from "@/lib/tracking-xpress";
import { isWarehouse, warehouseLabel } from "@/lib/warehouses";
import "./devoluciones.css";

export const metadata = { title: "Devoluciones pendientes" };

const SHOWN = 200;
type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() || undefined;

/** No entregados que salieron de bodega y no han vuelto: la lista para reclamarle a la paquetera. */
export default async function PendingReturnsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const [user, accounts] = await Promise.all([requirePermission("orders"), listAccounts()]);
  const sp = await searchParams;
  const scope = await getScope(accounts);
  const [data, points] = await Promise.all([pendingReturns(scope.account), listPoints()]);

  const state = [one(sp.state)].find(isReturnState);
  const warehouse = [one(sp.warehouse)].find(isWarehouse);
  const carrier = one(sp.carrier);
  const accountOf = new Map(accounts.map((a) => [a.id, a]));
  const bodega = (r: { warehouse: string | null; account_id: string }) => warehouseLabel(points, r.warehouse, accountOf.get(r.account_id)?.country) ?? "—";

  const all = classifyReturns(data ?? { rows: [], typical: [] });
  const inScope = all.filter((r) => (!warehouse || r.warehouse === warehouse) && (!carrier || r.carrier === carrier));
  const counts = countByState(inScope);
  const rows = inScope.filter((r) => !state || r.state === state);
  const carriers = [...new Set(all.map((r) => r.carrier).filter((c): c is string => !!c))].sort();
  const xpress = all.filter((r) => isXpress(r.carrier));
  const unchecked = xpress.filter((r) => !r.track).length;
  const unknown = Object.values(data?.unknown ?? {}).reduce((t, n) => t + n, 0);

  // una línea por cuenta y bodega: cuántas hay y cuánto tarda normalmente en volver
  const groups = [...new Map(all.map((r) => [`${r.account_id}|${r.warehouse ?? ""}`, r])).values()].map((g) => {
    const mine = all.filter((r) => r.account_id === g.account_id && r.warehouse === g.warehouse);
    return { key: `${g.account_id}|${g.warehouse ?? ""}`, account: accountOf.get(g.account_id)?.name ?? "—", bodega: bodega(g), warehouse: g.warehouse, n: mine.length, c: countByState(mine), limit: returnLimit(data?.typical ?? [], g.account_id, g.warehouse) };
  }).sort((a, b) => b.c.late + b.c.loss - (a.c.late + a.c.loss));
  const manyWarehouses = new Set(all.map((r) => r.warehouse)).size > 1;

  const params = (patch: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ state, warehouse, carrier, ...patch })) if (v) p.set(k, v);
    return p.toString();
  };
  const url = (patch: Record<string, string | undefined>) => {
    const s = params(patch);
    return s ? `/orders/devoluciones?${s}` : "/orders/devoluciones";
  };
  const exportHref = (format: "xlsx" | "csv") => `/api/export/returns?${params({ format })}`;

  return (
    <div className="page">
      <p className="rt-back"><Link href="/orders?group=failed">← Órdenes no entregadas</Link></p>
      <PageHead
        title="Devoluciones pendientes"
        sub={data ? <>{fmtInt(all.length)} pedidos no entregados que salieron de bodega y no han vuelto · {scope.label}</> : "Falta activar las devoluciones en la base de datos."}
        actions={
          can(user, "export") && all.length > 0 && (
            <>
              <a className="btn" href={exportHref("xlsx")} download title="Lista para reclamar a la paquetera: una fila por guía, sin datos del cliente"><IconDownload /> Descargar Excel</a>
              <a className="btn btn-ghost" href={exportHref("csv")} download>CSV</a>
            </>
          )
        }
      />
      <AccountChips accounts={accounts} current={scope.account} next={url({})} />

      <p className="rt-help">
        Un pedido <b>No entregado</b> debe volver a la bodega que lo despachó. Aquí están los que tienen la salida en el inventario de Drop y aún no
        tienen la devolución. Cada uno se compara con lo que normalmente tarda en volver en su bodega: pasado ese plazo está <b>atrasada</b> y toca
        reclamarla a la paquetera; con más de {LOSS_DAYS} días es una <b>posible pérdida</b>.
      </p>
      {xpress.length > 0 && (
        <p className="rt-help">
          En las guías de <b>Xpress</b> también se revisa su rastreo. Si dice que ya devolvió el paquete, queda como <b>sin registrar en Drop</b>:
          confirma con la bodega que lo tiene y pídele que lo registre desde la orden. Si viene de regreso, el plazo es de {XPRESS_RETURN_DAYS} días desde
          que salió de vuelta. Las demás paqueteras no informan la devolución.
          {unchecked > 0 && <> Faltan por revisar {fmtInt(unchecked)} de {fmtInt(xpress.length)} guías de Xpress; se revisan solas en cada sincronización.</>}
        </p>
      )}

      <section className="metrics" aria-label="Resumen">
        {RETURN_STATES.map((s) => (
          <Link className="metric" key={s.id} href={url({ state: state === s.id ? undefined : s.id })} aria-current={state === s.id ? "true" : undefined} title={s.hint}>
            <span className="label"><span className="dot" data-tone={s.tone} aria-hidden />{s.label}</span>
            <span className="value">{fmtInt(counts[s.id])}</span>
            <span className="foot">{s.hint}</span>
          </Link>
        ))}
      </section>

      {groups.length > 0 && (
        <div className="table-wrap rt-groups">
          <div className="table-scroll">
            <table className="table">
              <thead><tr><th>Cuenta y bodega</th><th className="r">Pendientes</th><th className="r">Atrasadas</th><th className="r">Posible pérdida</th><th className="r">Sin registrar</th><th>Plazo normal de devolución</th></tr></thead>
              <tbody>
                {groups.map((g) => (
                  <tr key={g.key}>
                    <td><span className="strong">{g.account}</span> · {g.bodega}</td>
                    <td className="num">{fmtInt(g.n)}</td>
                    <td className="num">{fmtInt(g.c.late)}</td>
                    <td className="num">{fmtInt(g.c.loss)}</td>
                    <td className="num">{fmtInt(g.c.unregistered)}</td>
                    <td>{g.limit.days} días <span className="subtle">{g.limit.from === "history" ? `· la mitad vuelve en ${g.limit.p50! < 1.5 ? "1 día" : `${Math.round(g.limit.p50!)} días`}` : "· sin historial suficiente"}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <GetForm className="toolbar">
        {state && <input type="hidden" name="state" value={state} />}
        {manyWarehouses && (
          <FilterSelect name="warehouse" label="Bodega" value={warehouse} all="Todas las bodegas"
            options={[...new Set(all.map((r) => r.warehouse).filter(isWarehouse))].map((w) => ({ value: w, label: warehouseLabel(points, w, scope.current?.country) ?? w }))} />
        )}
        <FilterSelect name="carrier" label="Paquetera" value={carrier} all="Todas las paqueteras" options={carriers.map((c) => ({ value: c, label: c }))} />
        {(state || warehouse || carrier) && <Link className="btn btn-ghost" href="/orders/devoluciones">Limpiar</Link>}
      </GetForm>

      <div className="table-wrap">
        {rows.length === 0 ? (
          <div className="empty">
            <h3>{all.length ? "Nada con estos filtros" : "Sin devoluciones pendientes"}</h3>
            <p>{all.length ? "Quita algún filtro para ver las demás." : "Todo lo no entregado que salió de bodega ya tiene su devolución en el inventario."}</p>
          </div>
        ) : (
          <>
            <div className="table-scroll">
              <table className="table stack">
                <thead><tr><th>Orden</th><th>No entregado</th><th>Estado</th><th>Paquetera y guía</th><th className="hide-md">Bodega</th><th className="hide-lg">Productos</th><th className="hide-md">Tienda</th></tr></thead>
                <tbody>
                  {rows.slice(0, SHOWN).map((r) => {
                    const acc = accountOf.get(r.account_id);
                    const s = RETURN_STATES.find((x) => x.id === r.state)!;
                    const first = r.items[0];
                    const note = carrierNote(r);
                    return (
                      <tr key={r.id}>
                        <td data-slot="id"><Link className="order-no" href={`/orders/${r.id}`}>#{r.external_id}</Link>{acc && <div className="sub nowrap">{acc.name}</div>}</td>
                        <td><div className="strong nowrap">hace {r.days} {r.days === 1 ? "día" : "días"}</div><div className="sub nowrap">{fmtShort(r.failed_at, acc?.timezone)}</div></td>
                        <td data-slot="status"><span className="pill" data-tone={s.tone}>{s.label}</span>{r.state !== "unregistered" && <div className="sub nowrap">plazo: {r.limit} días{r.limit_from === "carrier" && " de regreso"}</div>}</td>
                        <td><div className="nowrap">{r.carrier ?? "—"}</div><div className="sub nowrap">{r.tracking_url && r.tracking_number ? <a href={r.tracking_url} target="_blank" rel="noreferrer">{r.tracking_number}</a> : r.tracking_number ?? "sin guía"}</div>{note && <div className="sub rt-note">{note.text}{note.at && <> · {fmtShort(note.at, acc?.timezone)}</>}</div>}</td>
                        <td className="hide-md hide-sm">{bodega(r)}</td>
                        <td className="hide-lg hide-sm">{first ? <><div className="clip" style={{ maxWidth: 260 }} title={first.name}>{first.qty} × {first.name}</div>{r.items.length > 1 && <div className="sub">+{r.items.length - 1} más</div>}</> : <span className="subtle">—</span>}</td>
                        <td className="hide-md hide-sm"><div className="clip" style={{ maxWidth: 160 }}>{r.dropshipper ?? "—"}</div></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {rows.length > SHOWN && <p className="panel-note subtle">Se muestran las {SHOWN} más antiguas de {fmtInt(rows.length)}. El Excel las trae todas.</p>}
          </>
        )}
      </div>

      {unknown > 0 && (
        <p className="rt-help subtle">
          Además hay {fmtInt(unknown)} no entregados sin ningún movimiento de inventario guardado (el historial de su producto empieza después del
          pedido): no se puede saber si volvieron, así que no se cuentan aquí.
        </p>
      )}
    </div>
  );
}
