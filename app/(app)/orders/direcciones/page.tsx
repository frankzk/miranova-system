import Link from "next/link";
import { NoticeActions } from "@/components/notice-card";
import { PageHead } from "@/components/ui";
import { ADDRESS_DAYS, toNotify, type AddressLine } from "@/lib/address-notices";
import { addressesToday, type AddressCard } from "@/lib/address-notices-data";
import { requirePermission } from "@/lib/auth";
import { countryByCode } from "@/lib/countries";
import { fmtInt } from "@/lib/format";
import { storeHref } from "@/lib/store-links";
import { markAddressAction } from "./actions";
import "../avisos/avisos.css";
import "./direcciones.css";

export const metadata = { title: "Direcciones incompletas" };

const day = (iso: string) => new Date(iso).toLocaleDateString("es-HN", { day: "numeric", month: "short", timeZone: "America/Tegucigalpa" });
const countryName = (c: string) => countryByCode(c)?.name ?? c;
const capital = (s: string) => s.charAt(0).toLocaleUpperCase("es") + s.slice(1);

function Lines({ rows, stores }: { rows: AddressLine[]; stores: boolean }) {
  return (
    <div className="table-scroll">
      <table className="table stack ad-table">
        <thead><tr><th>Pedido</th><th>Dirección que llegó</th><th>Le falta</th><th>Aviso</th></tr></thead>
        <tbody>
          {rows.map((o) => (
            <tr key={o.id}>
              <td data-slot="id">
                <Link className="strong" href={`/orders?q=${encodeURIComponent(o.external_id)}`}>{o.external_id}</Link>
                <span className="sub">{[day(o.ordered_at), o.tracking_number ? "con guía" : "sin guía", stores && `${o.store_name} (${countryName(o.country)})`].filter(Boolean).join(" · ")}</span>
              </td>
              <td data-label="Dirección" className="ad-text">{o.address?.trim() || "Sin dirección"}{o.reference_point?.trim() && <span className="sub">Referencia: {o.reference_point.trim()}</span>}
                {o.history?.previous && <span className="ad-prev"><b>Ya recibió el {day(o.history.previous.ordered_at)} en:</b> {o.history.previous.text}</span>}
                {o.history && !o.history.delivered && <span className="ad-risk">{o.history.failed === 1 ? "Su único pedido anterior no se entregó" : `Sus ${fmtInt(o.history.failed)} pedidos anteriores no se entregaron`}: confirmar antes de enviar</span>}
              </td>
              <td data-label="Le falta" className="ad-text">{o.missing.map(capital).join(" · ")}</td>
              <td data-label="Aviso" className="nowrap">
                {!toNotify(o) ? <span className="sub">Solo en el panel</span>
                  : o.notified_at ? <span className="pill" data-tone="success">Avisado {day(o.notified_at)}</span>
                    : <span className="pill" data-tone="danger">Por avisar</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Card({ g }: { g: AddressCard }) {
  const countries = [...new Set(g.stores.map((s) => countryName(s.country)))].join(" · ");
  const first = g.stores[0];
  const many = g.stores.length > 1;
  const main = [...g.red, ...g.yellow.filter(toNotify)];
  const rest = g.yellow.filter((o) => !toNotify(o));
  return (
    <article className="panel nt-card">
      <div className="panel-head">
        <div>
          <h3>{g.title}</h3>
          <p className="sub">{[countries, g.owner_name].filter(Boolean).join(" · ")}</p>
        </div>
        <p className="nt-counts">
          {g.red.length > 0 && <span className="pill" data-tone="danger">{fmtInt(g.red.length)} {g.red.length === 1 ? "muy incompleta" : "muy incompletas"}</span>}
          {g.yellow.length > 0 && <span className="pill" data-tone="warning">{fmtInt(g.yellow.length)} {g.yellow.length === 1 ? "incompleta" : "incompletas"}</span>}
        </p>
      </div>
      {main.length > 0 && <Lines rows={main} stores={many} />}
      {g.message && (
        <div className="panel-body nt-body">
          <details className="ad-more">
            <summary>Ver el mensaje de WhatsApp ({fmtInt(g.pending.length)} {g.pending.length === 1 ? "pedido" : "pedidos"})</summary>
            <pre className="nt-message">{g.message}</pre>
          </details>
          {g.more > 0 && <p className="nt-help ad-note">Otros {fmtInt(g.more)} van en el siguiente mensaje, después de marcar este enviado.</p>}
          {g.batch_id && <NoticeActions key={g.batch_id} action={markAddressAction} batch={g.batch_id} message={g.message} groupUrl={g.group_url} storeLink={first ? storeHref(first.account_id, first.store_id) : null} />}
        </div>
      )}
      {rest.length > 0 && (
        <details className="ad-more ad-yellow">
          <summary>Ver {rest.length === 1 ? "la incompleta" : `las ${fmtInt(rest.length)} incompletas`} (solo en el panel)</summary>
          <Lines rows={rest} stores={many} />
        </details>
      )}
    </article>
  );
}

export default async function AddressesPage() {
  await requirePermission("orders");
  const { groups, ready } = await addressesToday();
  const red = groups.reduce((n, g) => n + g.red.length, 0);
  const yellow = groups.reduce((n, g) => n + g.yellow.length, 0);
  const todo = groups.reduce((n, g) => n + g.pending.length + g.more, 0);
  const first = (g: AddressCard) => g.red.length > 0 || g.message !== null;
  const withRed = groups.filter(first);
  const onlyYellow = groups.filter((g) => !first(g));
  return (
    <div className="page">
      <p className="nt-back"><Link href="/orders">← Órdenes</Link></p>
      <PageHead
        title="Direcciones incompletas"
        sub={
          red + yellow === 0 ? "Hoy no hay direcciones por corregir."
            : <>{fmtInt(red)} muy incompletas y {fmtInt(yellow)} incompletas ({fmtInt(todo)} por avisar), de {fmtInt(groups.length)} {groups.length === 1 ? "tienda" : "tiendas"}</>
        }
      />
      <p className="nt-help">
        Pedidos de los últimos {ADDRESS_DAYS} días que la paquetera todavía no recoge. Una dirección necesita tres datos: <b>zona</b>, <b>calle o número</b> y <b>cómo llegar</b>.
        Es <b>muy incompleta</b> si no trae ninguno o tiene 4 palabras o menos, y se avisa a la tienda una sola vez. Es <b>incompleta</b> si trae solo uno, y se avisa si el
        mismo cliente ya recibió antes con una dirección mejor: va en el mensaje, sin decir de qué tienda era.
        Cuando la tienda la corrige en Drop, el pedido sale de esta lista con la siguiente sincronización.
      </p>
      {!ready && <p className="form-error" role="alert">Falta activar los avisos en la base de datos: por ahora la lista se ve, pero no se puede marcar lo enviado.</p>}

      <section className="ad-list" aria-label="Tiendas con direcciones muy incompletas">
        {withRed.map((g) => <Card key={g.key} g={g} />)}
      </section>
      {onlyYellow.length > 0 && (
        <section className="nt-section" aria-labelledby="ad-yellow">
          <h2 id="ad-yellow">Solo incompletas <span className="sub">{fmtInt(onlyYellow.length)}</span></h2>
          <div className="ad-list">{onlyYellow.map((g) => <Card key={g.key} g={g} />)}</div>
        </section>
      )}
    </div>
  );
}
