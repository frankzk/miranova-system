"use client";

import { useActionState, useState } from "react";
import { markLanded, removeEvidencePhoto, saveLabReceptions, startLabUpload } from "@/app/(app)/produccion/actions";
import { MAX_LAB_PHOTOS } from "@/lib/production";
import { countDue } from "@/lib/schedule";
import { IconCheck } from "./icons";
import { PhotoPicker } from "./photo-picker";
import { SubmitButton } from "./submit-button";
import { Thumb } from "./warehouse-ui";

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Tegucigalpa" }).format(new Date());
const num = (v: string) => (/^\d[\d,\s]*$/.test(v.trim()) ? Number(v.replace(/[,\s]/g, "")) : null);
const fmt = (n: number) => n.toLocaleString("en-US");
const day = (d: string) => new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString("es-HN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).replace(/\./g, "");

/** Una entrega del laboratorio que viene a la bodega (o que ya se contó y se corrige). Solo el total: sin decir de cortesía. */
export type ReceptionRow = {
  id: string; code: string; number: number; product: string; image: string | null;
  /** Lo que se cuenta aquí, y lo que sigue a El Salvador sin contarse. */
  units: number; through: number;
  boxes: number; lot: string; leaves: string; expires: string | null; note: string | null;
  /** Desde qué día se puede poner que llegó. */
  from: string;
  photos: { id: string; label: string }[];
  /** Cuándo avisó la bodega que ya le llegó, antes de contar. */
  landed: { at: string; late: boolean } | null;
  received: { total: number; damaged: number; at: string; counted_on: string; late: boolean; note: string | null } | null;
};
type Count = { on: boolean; recv: string; dmg: string };

/** «Ya llegó»: la bodega avisa que le llegó, antes de contarlo. Desde ahí le corre el tiempo. */
export function LandedButton({ ids }: { ids: string[] }) {
  const [state, run] = useActionState(markLanded, null);
  return (
    <form action={run} className="wh-landed">
      {ids.map((id) => <input key={id} type="hidden" name="delivery_id" value={id} />)}
      <SubmitButton className="btn" pending="Guardando…">Ya llegó, lo cuento después</SubmitButton>
      {state && <p className="im-msg" data-ok={state.ok} role={state.ok ? "status" : "alert"}>{state.msg}</p>}
    </form>
  );
}

/**
 * Contar lo que llegó del laboratorio, un producto o varios a la vez: arriba lo que dice el laboratorio, una fila por
 * producto; abajo lo que contó la bodega, con lo dañado y lo que falta. Cuándo llegó, cuándo se contó, las fotos y el
 * comentario son los mismos para todo lo que se marca.
 */
export function LabReceptionTable({ rows, first, checked, saved, correction, lab, at }: {
  rows: ReceptionRow[];
  /** La entrega desde la que se abrió: a la carpeta de su orden van las fotos. */
  first: { delivery_id: string; order_id: string };
  checked: string[];
  saved: { id: string }[];
  correction: boolean;
  /** Cómo se dice quién lo manda y a dónde llega: «Altamira», «Drop Guate». */
  lab: string;
  at: string;
}) {
  const [state, run] = useActionState(saveLabReceptions, null);
  const [count, setCount] = useState<Record<string, Count>>(() => Object.fromEntries(rows.map((r) => [r.id, {
    on: checked.includes(r.id), recv: r.received ? String(r.received.total) : "", dmg: r.received?.damaged ? String(r.received.damaged) : "",
  }])));
  const told = rows.find((r) => checked.includes(r.id) && (r.received || r.landed));
  const [when, setWhen] = useState(told?.received?.at ?? told?.landed?.at ?? today());
  const [late, setLate] = useState(told?.received?.late ?? told?.landed?.late ?? false);
  const [counted, setCounted] = useState(told?.received?.counted_on ?? today());
  const [photos, setPhotos] = useState(saved.length);
  const set = (id: string, patch: Partial<Count>) => setCount((c) => ({ ...c, [id]: { ...c[id], ...patch } }));
  const here = rows.filter((r) => count[r.id].on);
  const several = rows.length > 1, passes = rows.some((r) => r.through > 0);
  const from = here.map((r) => r.from).sort().at(-1) ?? today();
  const isDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d);
  const due = isDay(when) ? countDue(when, late) : null;
  const value = (r: ReceptionRow) => (r.units === 0 ? 0 : num(count[r.id].recv));
  const blank = here.find((r) => value(r) === null);
  const broken = here.find((r) => (num(count[r.id].dmg) ?? 0) > (value(r) ?? 0));
  const missing = !here.length ? "Marca lo que llegó."
    : blank ? (here.length > 1 ? `Escribe cuántas llegaron de ${blank.product}.` : "Escribe cuántas unidades llegaron.")
    : broken ? `No pueden ser más dañadas que las que llegaron${here.length > 1 ? ` de ${broken.product}` : ""}.`
    : isDay(when) && isDay(counted) && counted < when ? "El conteo no puede ser antes de que llegara."
    : photos < 0 ? "Espera a que terminen de subir las fotos."
    : photos === 0 ? "Sube al menos una foto de lo que recibiste."
    : null;
  const lack = (r: ReceptionRow) => { const n = value(r); return n === null ? null : Math.max(0, r.units - n); };
  const bad = (r: ReceptionRow) => { const l = lack(r); return l === null ? null : l + (num(count[r.id].dmg) ?? 0); };
  const Box = ({ n, label }: { n: number | null; label: string }) => <td data-l={label}><output className="input rc-in rc-box" data-bad={n ? true : undefined} aria-label={label}>{n === null ? "—" : fmt(n)}</output></td>;
  const sum = (f: (r: ReceptionRow) => number) => here.reduce((s, r) => s + f(r), 0);
  const cell = (r: ReceptionRow, k: "recv" | "dmg", name: string, label: string, hint = "") => (
    <input className="input rc-in" name={`${name}_${r.id}`} inputMode="numeric" pattern="[0-9][0-9,]*" autoComplete="off" placeholder={hint} aria-label={label} required={k === "recv"} value={count[r.id][k]} onChange={(e) => set(r.id, { [k]: e.target.value })} />
  );
  const H = { sent: `Enviadas por ${lab}`, got: `Llegaron a ${at}`, dmg: "Dañadas", lack: "Cantidad faltante", rep: "Por reponer" };

  return (
    <form action={run} className="bd-form">
      <input type="hidden" name="anchor" value={first.delivery_id} />
      {here.map((r) => <input key={r.id} type="hidden" name="delivery_id" value={r.id} />)}

      <section className="bd-step" aria-labelledby="rc-sent">
        <div className="bd-step-head">
          <h2 id="rc-sent"><span className="bd-n" aria-hidden>1</span> Lo que te envía {lab}</h2>
          {several && <span className="bd-hint">Marca lo que llegó</span>}
        </div>
        <div className="rc-scroll">
          <table className="rc-table">
            <thead>
              <tr>
                {several && <th><span className="sr-only">Llegó</span></th>}
                <th>Imagen</th><th>Producto</th><th className="r">Para contar</th>{passes && <th className="r">Siguen a SV</th>}<th className="r">Cajas</th><th>O. P.</th><th>Lote</th><th>Salió</th><th>Vence</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} data-on={count[r.id].on || undefined}>
                  {several && <td className="rc-check"><input type="checkbox" checked={count[r.id].on} onChange={(e) => set(r.id, { on: e.target.checked })} aria-label={`Llegó ${r.product}`} /></td>}
                  <td className="rc-img"><Thumb src={r.image} name={r.product} /></td>
                  <td className="rc-name">
                    <b className="wh-name">{r.product}</b>
                    {r.note && <span className="bd-hint">Nota de {lab}: {r.note}</span>}
                    {r.photos.length > 0 && <span className="rc-links">{r.photos.map((p) => <a key={p.id} href={`/api/labs/doc/${p.id}`} target="_blank" rel="noreferrer">{p.label}</a>)}</span>}
                  </td>
                  <td className="r" data-l="Para contar"><b>{fmt(r.units)}</b></td>
                  {passes && <td className="r" data-l="Siguen a SV">{r.through ? fmt(r.through) : <span className="rc-none">—</span>}</td>}
                  <td className="r" data-l="Cajas">{fmt(r.boxes)}</td>
                  <td className="rc-code" data-l="O. P.">{r.code}<span className="bd-hint">entrega {r.number}</span></td>
                  <td className="rc-lot" data-l="Lote">{r.lot}</td>
                  <td className="nowrap" data-l={r.leaves > today() ? "Sale" : "Salió"}>{r.leaves > today() && <span className="rc-soon">sale </span>}{day(r.leaves)}</td>
                  <td className="nowrap" data-l="Vence">{r.expires ? day(r.expires) : <span className="rc-none">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {passes && <p className="bd-hint">Lo que sigue a El Salvador no se cuenta aquí: sale con Castañeda y lo cuenta la bodega de allá.</p>}
      </section>

      <section className="bd-step" aria-labelledby="rc-count">
        <div className="bd-step-head">
          <h2 id="rc-count"><span className="bd-n" aria-hidden>2</span> Cuenta lo que llegó</h2>
          {here.length > 0 && <button type="button" className="btn btn-sm" onClick={() => setCount((c) => ({ ...c, ...Object.fromEntries(here.map((r) => [r.id, { ...c[r.id], recv: String(r.units), dmg: "" }])) }))}>Llegó todo completo</button>}
        </div>
        {here.length === 0 ? <p className="bd-hint">Marca arriba lo que llegó.</p> : (
          <table className="rc-count">
            <thead><tr><th>Producto</th><th className="r">{H.sent}</th><th className="r">{H.got}</th><th className="r">{H.dmg}</th><th className="r">{H.lack}</th><th className="r">{H.rep}</th></tr></thead>
            <tbody>
              {here.map((r) => (
                <tr key={r.id}>
                  <th scope="row"><span className="rc-who"><Thumb src={r.image} name={r.product} /><b className="wh-name">{r.product}</b></span></th>
                  {r.units === 0 ? <td colSpan={5} className="bd-hint">No se cuenta aquí: todo sigue a El Salvador.<input type="hidden" name={`received_${r.id}`} value="0" /></td> : (
                    <>
                      <td className="r" data-l={H.sent}>{fmt(r.units)}</td>
                      <td data-l={H.got}>{cell(r, "recv", "received", `Llegaron de ${r.product}`)}</td>
                      <td data-l={H.dmg}>{cell(r, "dmg", "damaged", `Dañadas de ${r.product}`, "0")}</td>
                      <Box n={lack(r)} label={H.lack} />
                      <Box n={bad(r)} label={H.rep} />
                    </>
                  )}
                </tr>
              ))}
            </tbody>
            {here.length > 1 && (
              <tfoot><tr>
                <th scope="row">Total</th>
                <td className="r" data-l={H.sent}>{fmt(sum((r) => r.units))}</td>
                <td className="r" data-l={H.got}>{fmt(sum((r) => value(r) ?? 0))}</td>
                <td className="r" data-l={H.dmg}>{fmt(sum((r) => num(count[r.id].dmg) ?? 0))}</td>
                <td className="r" data-l={H.lack}>{fmt(sum((r) => lack(r) ?? 0))}</td>
                <td className="r" data-l={H.rep}>{fmt(sum((r) => bad(r) ?? 0))}</td>
              </tr></tfoot>
            )}
          </table>
        )}
        <p className="bd-hint">Cuenta el total de unidades. Lo que falta se calcula solo; lo dañado más lo que falta es lo que {lab} tiene que reponer.</p>
      </section>

      <section className="bd-step" aria-labelledby="rc-photos">
        <div className="bd-step-head">
          <h2 id="rc-photos"><span className="bd-n" aria-hidden>3</span> Fotos de lo que recibiste</h2>
          <span className="bd-req">Obligatoria: al menos una</span>
        </div>
        <PhotoPicker
          start={(f) => startLabUpload(first.order_id, "evidence", f.name, f.type, f.size, first.delivery_id)} saved={saved} viewUrl={(id) => `/api/labs/doc/${id}`}
          removeSaved={removeEvidencePhoto} onCount={setPhotos} max={MAX_LAB_PHOTOS}
        />
        <p className="bd-hint">De las cajas o del producto contado{sum((r) => num(count[r.id].dmg) ?? 0) > 0 && ". Que se vea lo que llegó dañado"}. {here.length > 1 ? "Las mismas fotos quedan como evidencia de todo lo que marcaste." : "Quedan guardadas como evidencia de tu conteo."}</p>
      </section>

      <section className="bd-step" aria-labelledby="rc-when">
        <div className="bd-step-head"><h2 id="rc-when"><span className="bd-n" aria-hidden>4</span> Cuándo llegó y cuándo lo contaste</h2></div>
        <div className="rc-dates">
          <label className="field">
            <span>Fecha de recepción</span>
            <input className="input" type="date" name="arrived_at" value={when} onChange={(e) => { setWhen(e.target.value); if (isDay(e.target.value) && counted < e.target.value) setCounted(today()); }} min={from} max={today()} required />
          </label>
          <fieldset className="field rc-hour">
            <legend>¿A qué hora llegó?</legend>
            <label data-on={!late || undefined}><input type="radio" className="sr-only" name="late" value="0" checked={!late} onChange={() => setLate(false)} />Antes de las 3 pm</label>
            <label data-on={late || undefined}><input type="radio" className="sr-only" name="late" value="1" checked={late} onChange={() => setLate(true)} />Después de las 3 pm</label>
          </fieldset>
          <label className="field">
            <span>Fecha de conteo</span>
            <input className="input" type="date" name="counted_on" value={counted} onChange={(e) => setCounted(e.target.value)} min={isDay(when) ? when : from} max={today()} required />
          </label>
        </div>
        {due && <p className={isDay(counted) && counted > due ? "bd-hint bd-bad" : "bd-hint"}>{late ? "Llegó después de las 3 pm: se cuenta al día siguiente" : "Llegó antes de las 3 pm: se cuenta el mismo día"}, el {day(due)}.{isDay(counted) && counted > due && " Este conteo queda con atraso."}</p>}
        <label className="field">
          <span>Comentario <span className="hint">opcional</span></span>
          <input className="input" name="note" maxLength={500} defaultValue={told?.received?.note ?? ""} placeholder={`Algo que Miranova o ${lab} deban saber`} />
        </label>
      </section>

      <div className="bd-submit">
        {state && !state.ok ? <p className="im-msg" data-ok="false" role="alert">{state.msg}</p> : missing && <p className="bd-hint">{missing}</p>}
        <SubmitButton className="btn btn-primary bd-save" pending="Guardando…" disabled={!!missing}>
          <IconCheck /> {correction ? "Guardar corrección" : here.length > 1 ? `Guardar conteo de ${here.length} productos` : "Guardar conteo"}
        </SubmitButton>
      </div>
    </form>
  );
}
