"use client";

import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { decideSupply } from "@/app/(app)/requests/[id]/actions";
import { createOrder } from "@/app/(app)/requests/[id]/order-actions";
import { destinationLabel, draftTotals, MAIN_DESTINATIONS, units } from "@/lib/order-draft";
import { hasLabSpecs, specsText, type ProductState } from "@/lib/product-specs";
import type { Candidate, OtherLine } from "@/lib/request-page-data";
import { addWorkdays, LAB_DAYS, tentative, tentativeText } from "@/lib/schedule";
import { REQUEST_TYPES, type RequestType } from "@/lib/store-requests";
import { IconPlus } from "./icons";
import { SpecEditor } from "./product-step";
import { SideSheet } from "./side-sheet";

const fmt = (v: number) => v.toLocaleString("en-US");
const shortDay = (d: string) => new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString("es-HN", { day: "numeric", month: "short", timeZone: "UTC" }).replace(/\./g, "");

/** Un producto por decidir de esta solicitud. */
export type DecideLine = {
  product: string;
  units: number;
  byCountry: Record<string, number>;
  /** Lo que va a otros países, ya dicho: "250 u. a Honduras y 150 u. a El Salvador". */
  away: string;
  /** Lo que aparece en Drop Guatemala y lo que propuso el aviso de inventario. */
  inHub: number | null;
  suggested: number | null;
  orders: Candidate[];
  imports: Candidate[];
  what: ProductState;
};

export type BuilderProps = {
  id: string;
  lines: DecideLine[];
  others: OtherLine[];
  /** Laboratorios a los que se les puede pedir; el primero es el que se propone. */
  labs: { id: string; name: string }[];
  countries: { code: string; name: string }[];
  /** Nombres para completar al agregar un producto que no está en una solicitud. */
  products: string[];
  requestType: RequestType;
  me: string;
  money: boolean;
  today: string;
};

type Card = {
  key: string; request_id: string; product: string; from: string | null; asked: Record<string, number>;
  units: Record<string, string>; hub: string; store: string; price: string; notes: string;
  /** Agregado a mano: no está en ninguna solicitud y se suma a esta. */
  added: boolean;
  what: ProductState | null; line: DecideLine | null;
};

/** Las características que va a ver el laboratorio, y el botón para completarlas o corregirlas. */
function Specs({ product, what }: { product: string; what: ProductState }) {
  const filled = hasLabSpecs(what.specs) || !!what.photo;
  return (
    <div className="ob-specs">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {what.photo ? <img src={what.photo} alt={`Foto de ${product}`} /> : null}
      <div className="grow">
        <h4>Características del producto</h4>
        <p>{filled ? specsText(what.specs) || "Solo tiene la foto." : "Ya existe y no tiene características guardadas. Se puede pedir así."}</p>
        {what.specs.notes && <p className="sub">{what.specs.notes}</p>}
      </div>
      <SideSheet trigger={filled ? "Editar" : "Agregar"} triggerClass="btn btn-sm" title={product} sub="Lo ve el laboratorio en su orden y queda guardado para la próxima vez">
        <SpecEditor name={product} kind={what.source === "new" ? "lab" : null} specs={what.specs} photo={what.photo} />
      </SideSheet>
    </div>
  );
}

/** Ya hay una orden abierta de este producto con unidades libres: se puede sumar a esa en vez de pedir otra. */
function JoinBox({ requestId, line, hub }: { requestId: string; line: DecideLine; hub: number }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const lack = Math.max(0, line.units - hub);
  const fits = line.orders.filter((o) => o.free >= lack);
  if (!fits.length || !lack) return null;
  const join = (o: Candidate) => start(async () => {
    const form = new FormData();
    for (const [k, v] of Object.entries({ id: requestId, product: line.product, mode: "lab", hub_units: String(hub), join: o.id })) form.set(k, v);
    const r = await decideSupply(form).catch(() => null);
    if (r?.ok) router.refresh();
    else setErr(r?.msg ?? "No se pudo guardar. Revisa tu conexión e inténtalo de nuevo.");
  });
  return (
    <div className="ob-join">
      {fits.slice(0, 3).map((o) => (
        <div key={o.id}>
          <p><b>Ya hay una orden abierta: {o.code}.</b> {o.product !== line.product && `Es de «${o.product}». `}Le quedan {fmt(o.free)} de {fmt(o.total)} u. sin solicitud{o.date ? ` y está prometida para el ${shortDay(o.date)}` : ""}.</p>
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => join(o)}>{busy ? "Un momento…" : `Sumarla a ${o.code}`}</button>
        </div>
      ))}
      {err && <p className="im-msg" data-ok="false" role="alert">{err}</p>}
    </div>
  );
}

/**
 * La orden para el laboratorio: una sola, con los productos de esta solicitud y los que se agreguen. Cada producto
 * lleva sus características y sus unidades por destino; si Drop Guatemala tiene, se puede usar y solo se produce lo que falta.
 */
export function OrderBuilder(p: BuilderProps) {
  const router = useRouter();
  const uid = useId();
  const countryName = (c: string) => p.countries.find((x) => x.code === c)?.name ?? c;
  const cardOf = (l: { product: string; byCountry: Record<string, number>; what: ProductState }, from: string | null, requestId: string, line: DecideLine | null): Card => ({
    key: `${requestId}|${l.product}`, request_id: requestId, product: l.product, from, asked: l.byCountry, units: Object.fromEntries(Object.entries(l.byCountry).map(([c, n]) => [c, fmt(n)])),
    hub: fmt(Math.max(0, Math.min(line?.suggested ?? 0, (line?.units ?? 1) - 1))), store: "", price: "", notes: "", added: false, what: l.what, line,
  });
  // lo que se definió para importar no entra en la orden, salvo que se agregue a mano
  const [cards, setCards] = useState<Card[]>(() => {
    const lab = p.lines.filter((l) => l.what.kind !== "import");
    return (lab.length ? lab : p.lines).map((l) => cardOf(l, null, p.id, l));
  });
  const [head, setHead] = useState({ request_type: p.requestType as string, lab_point_id: p.labs[0]?.id ?? "", requested_by: p.me, requested_at: p.today, promised_at: addWorkdays(p.today, LAB_DAYS) });
  const [confirm, setConfirm] = useState(false);
  const [adding, setAdding] = useState(false);
  const [state, setState] = useState<{ ok: boolean; msg: string } | null>(null);
  const [busy, start] = useTransition();
  const edit = (key: string, patch: Partial<Card>) => { setState(null); setCards((all) => all.map((c) => (c.key === key ? { ...c, ...patch } : c))); };
  const h = (k: keyof typeof head) => (e: { target: { value: string } }) => { setState(null); setHead((x) => ({ ...x, [k]: e.target.value })); };

  // siempre como está ahora: si se corrigen las características, la página se actualiza y la tarjeta también
  const whatOf = (c: Card) => (c.added ? null : (c.request_id === p.id ? p.lines.find((l) => l.product === c.product) : p.others.find((o) => o.request_id === c.request_id && o.product === c.product))?.what ?? c.what);
  const has = (requestId: string, product: string) => cards.some((c) => c.request_id === requestId && c.product === product && !c.added);
  const mine = p.lines.filter((l) => !has(p.id, l.product));
  const rest = p.others.filter((o) => !has(o.request_id, o.product));
  const usedCountries = [...new Set([...MAIN_DESTINATIONS, ...cards.flatMap((c) => Object.keys(c.asked))])];
  // los que ya tienen unidades: para cuándo llegaría a cada uno
  const dates = usedCountries.filter((c) => cards.some((x) => (units(x.units[c]) ?? 0) > 0)).map((c) => ({ c, ...tentativeText(tentative(c, p.today, /^\d{4}-\d{2}-\d{2}$/.test(head.promised_at) ? head.promised_at : undefined)) }));
  const totals = usedCountries.map((c) => ({ c, n: cards.reduce((s, x) => s + (units(x.units[c]) ?? 0), 0) }));
  const produce = cards.reduce((s, c) => s + draftTotals(c).produce, 0);
  const lab = p.labs.find((l) => l.id === head.lab_point_id)?.name ?? "el laboratorio";

  function add(v: string) {
    if (!v) return;
    setAdding(false);
    setState(null);
    if (v === "new") {
      setCards((all) => [...all, { key: `new|${Date.now()}`, request_id: p.id, product: "", from: null, asked: {}, units: {}, hub: "0", store: "", price: "", notes: "", added: true, what: null, line: null }]);
      return;
    }
    const [where, i] = v.split(":");
    if (where === "mine") setCards((all) => [...all, cardOf(mine[Number(i)], null, p.id, mine[Number(i)])]);
    else setCards((all) => [...all, cardOf(rest[Number(i)], rest[Number(i)].store, rest[Number(i)].request_id, null)]);
  }
  const submit = () => start(async () => {
    const r = await createOrder({
      request_id: p.id, ...head, confirm,
      lines: cards.map((c) => ({ request_id: c.request_id, product: c.product, units: c.units, hub: c.hub, store: c.store, price: c.price, notes: c.notes, added: c.added })),
    }).catch(() => ({ ok: false, msg: "No se pudo guardar. Revisa tu conexión e inténtalo de nuevo." }));
    setState(r);
    if (r.ok) router.refresh();
  });

  return (
    <div className="ob">
      <div className="ob-head">
        <label className="field"><span>Tipo de solicitud</span>
          <select className="select" value={head.request_type} onChange={h("request_type")}>{REQUEST_TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</select></label>
        <label className="field"><span>Laboratorio</span>
          <select className="select" value={head.lab_point_id} onChange={h("lab_point_id")}>{p.labs.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
        <label className="field"><span>Solicitado por</span><input className="input" value={head.requested_by} onChange={h("requested_by")} maxLength={120} autoComplete="off" /></label>
        <label className="field"><span>Fecha de solicitud</span><input className="input" type="date" value={head.requested_at} max={p.today} onChange={h("requested_at")} /></label>
        <label className="field"><span>Entrega prometida</span><input className="input" type="date" value={head.promised_at} min={p.today} onChange={h("promised_at")} /></label>
      </div>

      {cards.map((c, i) => {
        const t = draftTotals(c);
        const cols = [...new Set([...MAIN_DESTINATIONS, ...Object.keys(c.asked)])];
        const short = cols.find((k) => (units(c.units[k]) ?? 0) < (c.asked[k] ?? 0));
        const hub = units(c.hub), what = whatOf(c), inHub = c.line?.inHub ?? 0;
        return (
          <section className="ob-card" key={c.key} data-n={(i % 6) + 1} data-even={i % 2 === 1 || undefined} aria-label={`Producto ${i + 1}`}>
            <header>
              <h3><span className="pn" data-n={(i % 6) + 1} aria-hidden>{i + 1}</span> {c.product || `Producto ${i + 1}`}{c.from && <span className="sub"> · de {c.from}</span>}</h3>
              {cards.length > 1 && <button type="button" className="btn btn-sm" onClick={() => { setState(null); setCards((all) => all.filter((x) => x.key !== c.key)); }}>Quitar</button>}
            </header>
            {c.line && <JoinBox requestId={p.id} line={c.line} hub={hub ?? 0} />}
            <div className="ob-row">
              {c.added && (
                <label className="field ob-wide"><span>Producto</span>
                  <input className="input" value={c.product} onChange={(e) => edit(c.key, { product: e.target.value })} list={`${uid}-products`} maxLength={160} autoComplete="off" placeholder="Uno que ya existe en Drop" /></label>
              )}
              <label className="field"><span>Tienda, si es exclusivo</span>
                <input className="input" value={c.store} onChange={(e) => edit(c.key, { store: e.target.value })} maxLength={120} autoComplete="off" placeholder="Vacío si es para todas" /></label>
              {p.money && (
                <label className="field"><span>Costo por unidad (Q)</span>
                  <input className="input" value={c.price} onChange={(e) => edit(c.key, { price: e.target.value })} inputMode="decimal" autoComplete="off" placeholder="12.50" /></label>
              )}
            </div>
            {what && <Specs product={c.product} what={what} />}
            <label className="field"><span>Observaciones <span className="hint">opcional</span></span>
              <input className="input" value={c.notes} onChange={(e) => edit(c.key, { notes: e.target.value })} maxLength={1000} autoComplete="off" placeholder={`Algo más que ${lab} deba saber en esta orden`} /></label>
            <fieldset className="ob-units">
              <legend>Unidades por destino</legend>
              <div className="ob-row">
                {cols.map((k) => (
                  <label className="field" key={k}><span>{destinationLabel(k, countryName(k))}</span>
                    <input className="input" inputMode="numeric" value={c.units[k] ?? ""} placeholder="0" autoComplete="off" onChange={(e) => edit(c.key, { units: { ...c.units, [k]: e.target.value } })} /></label>
                ))}
              </div>
              {(inHub > 0 || (hub ?? 0) > 0) && (
                <div className="ob-stock">
                  <label>
                    <input type="checkbox" checked={hub !== 0} onChange={(e) => edit(c.key, { hub: e.target.checked ? fmt(Math.max(1, Math.min(inHub || (c.line?.suggested ?? 1), (c.line?.units ?? 2) - 1))) : "0" })} />
                    <span><b>{inHub > 0 ? `Drop Guatemala tiene ${fmt(inHub)} u. disponibles.` : "Hay unidades en Guatemala."}</b> Usarlas y producir solo lo que falta.{c.line?.suggested != null && ` El aviso de inventario propuso usar ${fmt(c.line.suggested)}.`}</span>
                  </label>
                  {hub !== 0 && <label className="field"><span>Se usan</span><input className="input" inputMode="numeric" value={c.hub} autoComplete="off" onChange={(e) => edit(c.key, { hub: e.target.value })} /></label>}
                </div>
              )}
              <p className="ob-sum">
                Se piden <b>{fmt(t.asked)}</b> y se producen <b>{fmt(t.produce)}</b> unidades.
                {(hub ?? 0) > 0 && " Se juntan en Guatemala y sale un solo traslado."}
              </p>
              {short && <p className="rs-warn">La solicitud pide {fmt(c.asked[short])} para {countryName(short)}. Si son menos, cámbialo primero en «Editar».</p>}
            </fieldset>
          </section>
        );
      })}

      {adding ? (
        <div className="ob-add">
          <label className="field"><span>¿Qué producto agregas?</span>
            <select className="select" defaultValue="" onChange={(e) => add(e.target.value)} autoFocus>
              <option value="" disabled>Elige…</option>
              {mine.length > 0 && <optgroup label="De esta solicitud">{mine.map((l, i) => <option key={l.product} value={`mine:${i}`}>{l.product} · {fmt(l.units)} u.</option>)}</optgroup>}
              {rest.length > 0 && <optgroup label="De otras solicitudes por decidir">{rest.map((o, i) => <option key={`${o.request_id}${o.product}`} value={`rest:${i}`}>{o.product} · {o.store} · {fmt(o.quantity)} u.</option>)}</optgroup>}
              <option value="new">Otro producto que ya existe…</option>
            </select></label>
          <button type="button" className="btn btn-ghost" onClick={() => setAdding(false)}>Cancelar</button>
        </div>
      ) : <button type="button" className="btn ob-more" onClick={() => setAdding(true)}><IconPlus /> Agregar otro producto</button>}
      <datalist id={`${uid}-products`}>{p.products.map((x) => <option key={x} value={x} />)}</datalist>

      <div>
        <h3 className="ob-h">Total de la orden</h3>
        <dl className="ob-total">
          {totals.map((t) => <div key={t.c}><dt>{destinationLabel(t.c, countryName(t.c))}</dt><dd>{fmt(t.n)}</dd></div>)}
          <div data-total><dt>Por producir</dt><dd>{fmt(produce)}</dd></div>
        </dl>
      </div>
      {dates.length > 0 && (
        <div>
          <h3 className="ob-h">Llegada tentativa</h3>
          <dl className="ob-dates">{dates.map((d) => <div key={d.c}><dt>{countryName(d.c)}</dt><dd><b>{d.when}</b><span>{d.how}</span></dd></div>)}</dl>
          <p className="ob-sum">Se calcula sola con la entrega prometida: {lab} tiene {LAB_DAYS} días de trabajo, de lunes a sábado.</p>
        </div>
      )}
      <label className="ob-confirm">
        <input type="checkbox" checked={confirm} onChange={(e) => { setConfirm(e.target.checked); setState(null); }} />
        <span>Confirmo productos, presentaciones, cantidades y destinos. Cuando {lab} confirme la orden, cualquier cambio se pide como una orden nueva.</span>
      </label>
      {state && <p className="im-msg" data-ok={state.ok} role={state.ok ? "status" : "alert"}>{state.msg}</p>}
      <button type="button" className="btn btn-primary" disabled={busy} aria-busy={busy || undefined} onClick={submit}>{busy ? "Creando la orden…" : "Crear la orden"}</button>
    </div>
  );
}
