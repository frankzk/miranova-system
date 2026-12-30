"use client";

import { useActionState, useEffect, useState } from "react";
import { registerDeliveries, startLabUpload } from "@/app/(app)/produccion/actions";
import { deliveryGift, MAX_DAYS_AHEAD, MAX_LAB_PHOTOS, missingToPack, RAULITO, RAULITO_GTQ_PER_UNIT, type DeliveryPlan } from "@/lib/production";
import { fridayPickup } from "@/lib/schedule";
import { maxTransitDays } from "@/lib/transfers";
import { IconCheck } from "./icons";
import { PhotoPicker } from "./photo-picker";
import { useSheet } from "./side-sheet";
import { SubmitButton } from "./submit-button";
import { Thumb } from "./warehouse-ui";

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Tegucigalpa" }).format(new Date());
const plus = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const num = (v: string) => (v.trim() === "" ? 0 : /^\d[\d,\s]*$/.test(v.trim()) ? Number(v.replace(/[,\s]/g, "")) : null);
const fmt = (n: number) => n.toLocaleString("en-US");
const day = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("es-HN", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

/** Un producto que falta entregar, con lo que va a cada destino ya propuesto. */
export type LabDeliveryLine = {
  id: string; code: string; product: string; image: string | null; plan: DeliveryPlan; to_replace: number;
  /** Es de otra orden: lo que quedó por reponer, que se puede mandar junto con esta. */
  extra: boolean;
};
type V = { hub: string; through: string; direct: string; courtesy: string; lot: string; boxes: string; direct_boxes: string; expires: string };
const start = (l: LabDeliveryLine): V => {
  const n = (v: number) => (v > 0 && !l.extra ? String(v) : "");
  return { hub: n(l.plan.hub?.units ?? 0), through: n(l.plan.through), direct: n(l.plan.direct?.units ?? 0), courtesy: "", lot: "", boxes: "", direct_boxes: "", expires: "" };
};

/**
 * Registrar una entrega, una sola vez para todos los productos de la orden: cuántas unidades van a cada destino, la
 * cortesía, el lote, las cajas y el vencimiento de cada producto; y para todo, las dos fotos, cuándo sale y una nota. Si
 * va menos de lo pedido, avisa qué falta empacar y pide el motivo. `labels`: con el botón para imprimir los rótulos antes.
 */
export function LabDeliveryForm({ orderId, lines, labels = false }: { orderId: string; lines: LabDeliveryLine[]; labels?: boolean }) {
  const [state, run] = useActionState(registerDeliveries, null);
  const [v, setV] = useState<Record<string, V>>(() => Object.fromEntries(lines.map((l) => [l.id, start(l)])));
  const [out, setOut] = useState(today());
  // Raulito recoge los suplementos solo los viernes: se propone el que viene
  const [directOut, setDirectOut] = useState(() => fridayPickup(today()));
  const [eta, setEta] = useState(() => plus(fridayPickup(today()), maxTransitDays("HN")));
  const [etaTouched, setEtaTouched] = useState(false);
  const [reason, setReason] = useState("");
  const [open, setOpen] = useState(0);
  const [sealed, setSealed] = useState(0);
  const [photos, setPhotos] = useState(0);
  const sheet = useSheet();
  useEffect(() => {
    if (state?.ok) sheet?.close();
  }, [state, sheet]);
  const set = (id: string, k: keyof V) => (e: { target: { value: string } }) => setV((c) => ({ ...c, [id]: { ...c[id], [k]: e.target.value } }));
  const unitsOf = (l: LabDeliveryLine) => { const x = v[l.id]; const p = [num(x.hub), num(x.through), num(x.direct)]; return p.includes(null) ? null : p.reduce<number>((a, b) => a + b!, 0); };
  const several = lines.length > 1;
  const going = lines.filter((l) => (unitsOf(l) ?? 1) > 0);
  const toHonduras = going.filter((l) => (num(v[l.id].direct) ?? 0) > 0), toHub = going.filter((l) => (num(v[l.id].hub) ?? 0) + (num(v[l.id].through) ?? 0) > 0);
  const left = missingToPack(lines.map((l) => ({ product: l.product, expected: l.plan.expected, sent: unitsOf(l) ?? 0, extra: l.extra })));
  const total = going.reduce((s, l) => s + (unitsOf(l) ?? 0), 0);
  // la cortesía se reparte sola entre los países: cuántas van en las cajas de cada destino
  const giftOf = (l: LabDeliveryLine) => { const x = v[l.id]; return deliveryGift(l.plan.countries, num(x.courtesy) ?? 0, { hub: num(x.hub) ?? 0, through: num(x.through) ?? 0, direct: num(x.direct) ?? 0 }); };
  const freight = toHonduras.reduce((s, l) => s + (num(v[l.id].direct) ?? 0) + giftOf(l).direct, 0);

  const wrong = lines.find((l) => unitsOf(l) === null), much = going.find((l) => (unitsOf(l) ?? 0) > l.plan.pending);
  const tooFar = going.find((l) => (num(v[l.id].direct) ?? 0) > (l.plan.direct?.dest.left ?? 0));
  const noLot = going.find((l) => !v[l.id].lot.trim()), noBox = toHub.find((l) => !num(v[l.id].boxes)) ?? toHonduras.find((l) => !num(v[l.id].direct_boxes));
  const of = (l: LabDeliveryLine) => (several ? ` de ${l.product}` : "");
  const problem = !lines.length ? "Ya no falta nada por entregar."
    : wrong ? `Revisa las unidades${of(wrong)}.`
    : !going.length ? "Escribe cuántas unidades van."
    : much ? `Solo faltan ${fmt(much.plan.pending)} por entregar${of(much)}. Si salieron unidades de más, ponlas en cortesía.`
    : tooFar ? `A Honduras solo le faltan ${fmt(tooFar.plan.direct?.dest.left ?? 0)} unidades${of(tooFar)}.`
    : noLot ? `Escribe el número de lote${of(noLot)}.`
    : noBox ? `Escribe en cuántas cajas va lo${of(noBox) || " que mandas"}.`
    : left.length && reason.trim().length < 3 ? "Escribe por qué va incompleta."
    : photos < 0 || open < 0 || sealed < 0 ? "Espera a que terminen de subir las fotos."
    : !open ? "Falta la foto de la caja abierta."
    : !sealed ? "Falta la foto de la caja sellada con su rótulo."
    : null;
  const printable = going.length > 0 && !wrong && !noLot && !noBox;
  // lo que se va escribiendo viaja en el enlace: el rótulo se imprime antes de registrar
  const labelHref = `/produccion/${orderId}/rotulo?${new URLSearchParams({
    borrador: JSON.stringify(going.flatMap((l) => {
      const x = v[l.id], base = { o: l.id, l: x.lot.trim(), v: x.expires }, here = (num(x.hub) ?? 0) + (num(x.through) ?? 0), away = num(x.direct) ?? 0, gift = giftOf(l);
      return [
        ...(here ? [{ ...base, u: here + gift.hub, b: num(x.boxes) ?? 0, d: l.plan.hub?.dest.point_id ?? "", s: out }] : []),
        ...(away ? [{ ...base, u: away + gift.direct, b: num(x.direct_boxes) ?? 0, d: l.plan.direct?.dest.point_id ?? "", s: directOut }] : []),
      ];
    })),
  })}`;
  const cell = (l: LabDeliveryLine, k: keyof V, label: string, hint?: React.ReactNode, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="field" key={k}>
      <span>{label}{hint && <> <span className="hint">{hint}</span></>}</span>
      <input className={extra.type || k === "lot" ? "input" : "input pr-num"} name={`${k}_${l.id}`} value={v[l.id][k]} onChange={set(l.id, k)} autoComplete="off" {...(extra.type || k === "lot" ? {} : { inputMode: "numeric" as const, pattern: "[0-9][0-9,]*", placeholder: "0" })} {...extra} />
    </label>
  );

  return (
    <form action={run} className="bd-form pr-form">
      <input type="hidden" name="id" value={orderId} />

      <section className="bd-step" aria-labelledby="pr-what">
        <div className="bd-step-head">
          <h2 id="pr-what"><span className="bd-n" aria-hidden>1</span> Qué va en esta entrega</h2>
          {several && <span className="bd-hint">Lo que dejes en cero no va</span>}
        </div>
        {lines.map((l) => {
          const n = unitsOf(l), x = v[l.id], here = (num(x.hub) ?? 0) + (num(x.through) ?? 0) > 0, away = (num(x.direct) ?? 0) > 0, on = (n ?? 1) > 0, gift = giftOf(l);
          const gifts = [["Drop Guate", gift.hub - gift.through], ["Drop Guate / SV", gift.through], ["Honduras SPS", gift.direct]] as const;
          return (
            <fieldset className="ld-prod" key={l.id} data-off={!on || undefined}>
              <legend className="sr-only">{l.product}</legend>
              {on && <input type="hidden" name="order_id" value={l.id} />}
              <div className="ld-head">
                <Thumb src={l.image} name={l.product} />
                <div className="grow">
                  <b className="wh-name">{l.product}</b>
                  <span className="wh-sub">
                    {l.extra ? <span className="bd-bad">Quedaron {fmt(l.plan.pending)} por reponer de {l.code}: las puedes mandar aquí</span>
                      : l.to_replace >= l.plan.pending ? <span className="bd-bad">{fmt(l.to_replace)} por reponer</span>
                      : <>Faltan <b>{fmt(l.plan.pending)}</b> u.{l.to_replace > 0 && ` (${fmt(l.to_replace)} son reposición)`}</>}
                  </span>
                </div>
                <output className="ld-total" aria-label={`Unidades de ${l.product}`}>{n === null ? "—" : fmt(n)} <small>u.</small></output>
              </div>
              <div className="ld-dests">
                {l.plan.hub && cell(l, "hub", "Drop Guate", "se cuentan ahí")}
                {l.plan.through > 0 && cell(l, "through", "Drop Guate / SV", "siguen a El Salvador")}
                {l.plan.direct && cell(l, "direct", "Honduras SPS", `directo con ${RAULITO}`)}
                {cell(l, "courtesy", "Cortesía", "de regalo")}
              </div>
              {on && gifts.some(([, u]) => u > 0) && (
                <p className="ld-gift" role="status"><b>Pon la cortesía en estas cajas:</b> {gifts.filter(([, u]) => u > 0).map(([to, u]) => `${to} ${fmt(u)}`).join(" · ")}. Se reparte sola: al país con más unidades y, si empatan, por igual.</p>
              )}
              {on && (
                <div className="ld-data">
                  {cell(l, "lot", "Número de lote", null, { maxLength: 60, spellCheck: false, placeholder: "L-0000" })}
                  {(here || !away) && cell(l, "boxes", away ? "Cajas a Drop Guate" : "Número de cajas")}
                  {away && cell(l, "direct_boxes", here ? "Cajas a Honduras" : "Número de cajas")}
                  {cell(l, "expires", "El producto vence el", "opcional", { type: "date" })}
                </div>
              )}
            </fieldset>
          );
        })}
        {left.length > 0 && !wrong && (
          <div className="ld-left" role="status">
            <p><b>Te falta empacar {left.length === 1 ? "un producto" : `${left.length} productos`}:</b> {left.map((x) => `${fmt(x.units)} u. de ${x.product}`).join(" · ")}.</p>
            <label className="field">
              <span>¿Por qué va incompleta? <span className="hint">obligatorio para mandarla así</span></span>
              <input className="input" name="reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} autoComplete="off" placeholder="Ej.: falta el envase, sale el jueves" />
            </label>
            <p className="bd-hint">Lo ven Miranova y la bodega. Lo que falta queda pendiente en tu orden.</p>
          </div>
        )}
      </section>

      <section className="bd-step" aria-labelledby="pr-photos">
        <div className="bd-step-head">
          <h2 id="pr-photos"><span className="bd-n" aria-hidden>2</span> Fotos de las cajas</h2>
          <span className="bd-req">Obligatorias: las dos</span>
        </div>
        <div className="pr-shots">
          <div>
            <h3>1. Caja abierta</h3>
            <PhotoPicker field="open" max={Math.max(1, Math.min(6, lines.length))} start={(f) => startLabUpload(orderId, "box_open", f.name, f.type, f.size)} onCount={setOpen} />
            <p className="bd-hint">Que se vea cómo va empacado {several ? "cada producto: puedes subir una por producto." : "el producto."}</p>
          </div>
          <div>
            <h3>2. Caja sellada</h3>
            <PhotoPicker field="sealed" max={Math.max(1, Math.min(6, lines.length))} start={(f) => startLabUpload(orderId, "box_sealed", f.name, f.type, f.size)} onCount={setSealed} />
            <p className="bd-hint">Que se lea el rótulo pegado.</p>
          </div>
        </div>
        {labels && (
          <p className="pr-print">
            {printable ? <a className="btn btn-sm" href={labelHref} target="_blank" rel="noreferrer">Imprimir los rótulos</a> : <button type="button" className="btn btn-sm" disabled>Imprimir los rótulos</button>}
            <span className="bd-hint">{printable ? "Se abren aparte: imprímelos, pégalos y toma la segunda foto." : "Primero llena las unidades, el lote y el número de cajas."}</span>
          </p>
        )}
        <details className="pr-more">
          <summary>Agregar más fotos</summary>
          <PhotoPicker start={(f) => startLabUpload(orderId, "boxes", f.name, f.type, f.size)} onCount={setPhotos} max={MAX_LAB_PHOTOS - 4} />
        </details>
      </section>

      <section className="bd-step" aria-labelledby="pr-where">
        <div className="bd-step-head"><h2 id="pr-where"><span className="bd-n" aria-hidden>3</span> Cuándo sale</h2></div>
        {(toHub.length > 0 || !toHonduras.length) && (
          <div className="ld-leg">
            <p><b>{lines.find((l) => l.plan.hub)?.plan.hub?.dest.name ?? "Bodega de Guatemala"}</b><span className="wh-sub">Ahí lo reciben y lo cuentan; lo de El Salvador sigue de ahí.</span></p>
            <label className="field">
              <span>Sale el</span>
              <input className="input" type="date" name="dispatched_at" required value={out} max={plus(today(), MAX_DAYS_AHEAD)} onChange={(e) => setOut(e.target.value)} />
            </label>
          </div>
        )}
        {toHonduras.length > 0 && (
          <div className="ld-leg">
            <p><b>{toHonduras[0].plan.direct!.dest.name}</b><span className="wh-sub">Directo con {RAULITO}, que recoge los viernes como a las 10 am. Flete: Q{RAULITO_GTQ_PER_UNIT} × {fmt(freight)} u. = Q{fmt(freight * RAULITO_GTQ_PER_UNIT)}, se anota solo.</span></p>
            <label className="field">
              <span>Sale el</span>
              <input className="input" type="date" name="direct_at" required value={directOut} max={plus(today(), MAX_DAYS_AHEAD)} onChange={(e) => { const d = e.target.value; setDirectOut(d); if (!etaTouched && /^\d{4}-\d{2}-\d{2}$/.test(d)) setEta(plus(d, maxTransitDays("HN"))); }} />
            </label>
            <label className="field">
              <span>Llegada estimada</span>
              <input className="input" type="date" name="eta" required min={directOut || undefined} value={eta} onChange={(e) => { setEta(e.target.value); setEtaTouched(true); }} />
            </label>
          </div>
        )}
        {out > today() && toHub.length > 0 && <p className="bd-hint">Queda registrada como lista. A la bodega le sale que viene el {day(out)}.</p>}
        <label className="field">
          <span>Nota <span className="hint">opcional</span></span>
          <input className="input" name="note" maxLength={500} placeholder="Algo que deban saber al recibirla" />
        </label>
      </section>

      <div className="bd-submit">
        {state && !state.ok ? <p className="im-msg" data-ok="false" role="alert">{state.msg}</p> : problem && <p className="bd-hint">{problem}</p>}
        <SubmitButton className="btn btn-primary bd-save" pending="Guardando…" disabled={!!problem}>
          <IconCheck /> {left.length && !problem ? "Registrar entrega incompleta" : "Registrar entrega"}{!problem ? ` de ${fmt(total)} u.` : ""}
        </SubmitButton>
      </div>
    </form>
  );
}
