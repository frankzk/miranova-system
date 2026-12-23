"use client";

import { useActionState, useState } from "react";
import { removeEvidencePhoto, saveLabReceptions, startLabUpload } from "@/app/(app)/produccion/actions";
import { MAX_LAB_PHOTOS } from "@/lib/production";
import { IconCheck } from "./icons";
import { PhotoPicker } from "./photo-picker";
import { SubmitButton } from "./submit-button";

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Tegucigalpa" }).format(new Date());
const num = (v: string) => (/^\d[\d,\s]*$/.test(v.trim()) ? Number(v.replace(/[,\s]/g, "")) : null);
const fmt = (n: number) => n.toLocaleString("en-US");
const day = (d: string) => new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString("es-HN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).replace(/\./g, "");

/** Una entrega del laboratorio que viene a la bodega (o que ya se contó y se corrige). */
export type ReceptionRow = {
  id: string; code: string; number: number; product: string; image: string | null;
  qty: number; courtesy: number; boxes: number; lot: string; leaves: string; expires: string | null; note: string | null;
  /** Desde qué día se puede poner que llegó. */
  from: string;
  photos: { id: string; label: string }[];
  received: { qty: number; damaged: number; courtesy: number; at: string; note: string | null } | null;
};
type Count = { on: boolean; recv: string; gift: string; dmg: string };

/**
 * Contar lo que llegó del laboratorio, un producto o varios a la vez: arriba lo que dice el laboratorio, una fila por
 * producto; abajo lo que contó la bodega. La fecha, las fotos y el comentario son los mismos para todo lo que se marca.
 */
export function LabReceptionTable({ rows, first, checked, saved, correction }: {
  rows: ReceptionRow[];
  /** La entrega desde la que se abrió: a la carpeta de su orden van las fotos. */
  first: { delivery_id: string; order_id: string };
  checked: string[];
  saved: { id: string }[];
  correction: boolean;
}) {
  const [state, run] = useActionState(saveLabReceptions, null);
  const [count, setCount] = useState<Record<string, Count>>(() => Object.fromEntries(rows.map((r) => [r.id, {
    on: checked.includes(r.id), recv: r.received ? String(r.received.qty) : "", gift: r.received ? String(r.received.courtesy || "") : "", dmg: r.received?.damaged ? String(r.received.damaged) : "",
  }])));
  const [when, setWhen] = useState(rows[0]?.received?.at ?? today());
  const [photos, setPhotos] = useState(saved.length);
  const set = (id: string, patch: Partial<Count>) => setCount((c) => ({ ...c, [id]: { ...c[id], ...patch } }));
  const here = rows.filter((r) => count[r.id].on);
  const several = rows.length > 1;
  // la fecha vale para todo lo marcado: desde que salió lo último
  const from = here.map((r) => r.from).sort().at(-1) ?? today();
  const blank = here.find((r) => num(count[r.id].recv) === null);
  const missing = !here.length ? "Marca lo que llegó."
    : blank ? (several ? `Escribe cuántas llegaron de ${blank.product}.` : "Escribe cuántas unidades llegaron.")
    : photos < 0 ? "Espera a que terminen de subir las fotos."
    : photos === 0 ? "Sube al menos una foto de lo que recibiste."
    : null;
  const lack = (sent: number, v: string) => { const n = num(v); return n === null ? null : Math.max(0, sent - n); };
  const Lack = ({ n }: { n: number | null }) => <td className="r" data-l="Faltan">{n === null ? <span className="rc-none">—</span> : <b className={n ? "bd-bad" : undefined}>{fmt(n)}</b>}</td>;
  const sum = (f: (r: ReceptionRow) => number) => here.reduce((s, r) => s + f(r), 0);
  const cell = (id: string, k: "recv" | "gift" | "dmg", name: string, label: string, hint = "") => (
    <input className="input rc-in" name={`${name}_${id}`} inputMode="numeric" pattern="[0-9][0-9,]*" autoComplete="off" placeholder={hint} aria-label={label} required={k === "recv"} value={count[id][k]} onChange={(e) => set(id, { [k]: e.target.value })} />
  );

  return (
    <form action={run} className="bd-form">
      <input type="hidden" name="anchor" value={first.delivery_id} />
      {here.map((r) => <input key={r.id} type="hidden" name="delivery_id" value={r.id} />)}

      <section className="bd-step" aria-labelledby="rc-sent">
        <div className="bd-step-head">
          <h2 id="rc-sent"><span className="bd-n" aria-hidden>1</span> Lo que te envía el laboratorio</h2>
          {several && <span className="bd-hint">Marca lo que llegó</span>}
        </div>
        <div className="rc-scroll">
          <table className="rc-table">
            <thead>
              <tr>
                {several && <th><span className="sr-only">Llegó</span></th>}
                <th>Imagen</th><th>Producto</th><th className="r">Cantidad</th><th className="r">Cortesía</th><th className="r">Cajas</th><th>O. P.</th><th>Lote</th><th>Salió</th><th>Vence</th><th className="r">Total</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} data-on={count[r.id].on || undefined}>
                  {several && <td className="rc-check"><input type="checkbox" checked={count[r.id].on} onChange={(e) => set(r.id, { on: e.target.checked })} aria-label={`Llegó ${r.product}`} /></td>}
                  <td className="rc-img">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {r.image ? <img src={r.image} alt="" loading="lazy" /> : <span aria-hidden />}
                  </td>
                  <td className="rc-name">
                    <b>{r.product}</b>
                    {r.note && <span className="bd-hint">Nota del laboratorio: {r.note}</span>}
                    {r.photos.length > 0 && <span className="rc-links">{r.photos.map((p) => <a key={p.id} href={`/api/labs/doc/${p.id}`} target="_blank" rel="noreferrer">{p.label}</a>)}</span>}
                  </td>
                  <td className="r" data-l="Cantidad">{fmt(r.qty)}</td>
                  <td className="r" data-l="Cortesía">{fmt(r.courtesy)}</td>
                  <td className="r" data-l="Cajas">{fmt(r.boxes)}</td>
                  <td className="rc-code" data-l="O. P.">{r.code}<span className="bd-hint">entrega {r.number}</span></td>
                  <td className="rc-lot" data-l="Lote">{r.lot}</td>
                  <td className="nowrap" data-l={r.leaves > today() ? "Sale" : "Salió"}>{r.leaves > today() && <span className="rc-soon">sale </span>}{day(r.leaves)}</td>
                  <td className="nowrap" data-l="Vence">{r.expires ? day(r.expires) : <span className="rc-none">—</span>}</td>
                  <td className="r" data-l="Total"><b>{fmt(r.qty + r.courtesy)}</b></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="bd-step" aria-labelledby="rc-count">
        <div className="bd-step-head">
          <h2 id="rc-count"><span className="bd-n" aria-hidden>2</span> Cuenta lo que llegó</h2>
          {here.length > 0 && <button type="button" className="btn btn-sm" onClick={() => setCount((c) => ({ ...c, ...Object.fromEntries(here.map((r) => [r.id, { ...c[r.id], recv: String(r.qty), gift: r.courtesy ? String(r.courtesy) : "" }])) }))}>Llegó todo completo</button>}
        </div>
        {here.length === 0 ? <p className="bd-hint">Marca arriba lo que llegó.</p> : (
          <table className="rc-count">
            <thead><tr><th>Producto</th><th className="r">Enviadas</th><th className="r">Llegaron</th><th className="r">Dañadas</th><th className="r">Faltan</th></tr></thead>
            {here.map((r) => (
              <tbody key={r.id}>
                <tr>
                  <th scope="row">{r.product}</th>
                  <td className="r" data-l="Enviadas">{fmt(r.qty)}</td>
                  <td data-l="Llegaron">{cell(r.id, "recv", "received", `Llegaron de ${r.product}`)}</td>
                  <td data-l="Dañadas">{cell(r.id, "dmg", "damaged", `Dañadas de ${r.product}`, "0")}</td>
                  <Lack n={lack(r.qty, count[r.id].recv)} />
                </tr>
                <tr className="rc-gift">
                  <th scope="row">Cortesía</th>
                  <td className="r" data-l="Enviadas">{fmt(r.courtesy)}</td>
                  <td data-l="Llegaron">{cell(r.id, "gift", "courtesy", `Cortesía que llegó de ${r.product}`, "0")}</td>
                  <td className="r" data-l="Dañadas"><span className="rc-none">—</span></td>
                  <Lack n={!r.courtesy ? 0 : count[r.id].recv.trim() || count[r.id].gift.trim() ? lack(r.courtesy, count[r.id].gift || "0") : null} />
                </tr>
              </tbody>
            ))}
            {here.length > 1 && (
              <tfoot><tr>
                <th scope="row">Total con cortesía</th>
                <td className="r" data-l="Enviadas">{fmt(sum((r) => r.qty + r.courtesy))}</td>
                <td className="r" data-l="Llegaron">{fmt(sum((r) => (num(count[r.id].recv) ?? 0) + (num(count[r.id].gift) ?? 0)))}</td>
                <td className="r" data-l="Dañadas">{fmt(sum((r) => num(count[r.id].dmg) ?? 0))}</td>
                <td className="r" data-l="Faltan">{fmt(sum((r) => (lack(r.qty, count[r.id].recv) ?? 0) + (r.courtesy ? lack(r.courtesy, count[r.id].gift || "0") ?? 0 : 0)))}</td>
              </tr></tfoot>
            )}
          </table>
        )}
        <p className="bd-hint">Lo que cuentes es lo que vale. Lo que falte o llegue dañado, el laboratorio lo repone en su siguiente entrega.</p>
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
        <p className="bd-hint">De las cajas o del producto contado. {here.length > 1 ? "Las mismas fotos quedan como evidencia de todo lo que marcaste." : "Quedan guardadas como evidencia de tu conteo."}</p>
      </section>

      <section className="bd-step" aria-labelledby="rc-when">
        <div className="bd-step-head"><h2 id="rc-when"><span className="bd-n" aria-hidden>4</span> Cuándo llegó</h2></div>
        <div className="bd-when">
          <label className="field">
            <span>Llegó el</span>
            <input className="input" type="date" name="arrived_at" value={when} onChange={(e) => setWhen(e.target.value)} min={from} max={today()} required aria-describedby="rc-when-hint" />
          </label>
          <label className="field bd-note">
            <span>Comentario <span className="hint">opcional</span></span>
            <input className="input" name="note" maxLength={500} defaultValue={rows[0]?.received?.note ?? ""} placeholder="Algo que Miranova o el laboratorio deban saber" />
          </label>
        </div>
        <p className="bd-hint" id="rc-when-hint">
          Pon el día en que llegó, aunque lo cuentes después. {from === today() ? "Salió hoy del laboratorio: por ahora solo se puede poner hoy." : `Puede ser del ${day(from)}, cuando salió del laboratorio, a hoy.`}
        </p>
      </section>

      <div className="bd-submit">
        {state && !state.ok ? <p className="im-msg" data-ok="false" role="alert">{state.msg}</p> : missing && <p className="bd-hint">{missing}</p>}
        <SubmitButton className="btn btn-primary bd-save" pending="Guardando…" disabled={!!missing}>
          <IconCheck /> {correction ? "Guardar corrección" : here.length > 1 ? `Guardar recepción de ${here.length} productos` : "Guardar recepción"}
        </SubmitButton>
      </div>
    </form>
  );
}
