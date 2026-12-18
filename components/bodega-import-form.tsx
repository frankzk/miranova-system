"use client";

import { useActionState, useState } from "react";
import { saveImportReception, startImportEvidence } from "@/app/(app)/bodega/import-actions";
import type { HubImportLine } from "@/lib/bodega-imports";
import { IconCheck } from "./icons";
import { PhotoPicker } from "./photo-picker";
import { SubmitButton } from "./submit-button";

// La bodega de Guatemala cuenta una importación que le llegó: recibidas y dañadas por producto, fotos de
// evidencia (obligatoria al menos una) y la fecha. Mismo recorrido de tres pasos que la recepción de un traslado.

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Tegucigalpa" }).format(new Date());
const num = (v: string) => (v.trim() === "" ? null : Number(v.replace(/[,\s]/g, "")));

export function ImportReceptionForm({ importId, lines, arrivedAt, photos: saved, correction }: {
  importId: string; lines: HubImportLine[]; arrivedAt: string | null; photos: { id: string }[]; correction: boolean;
}) {
  const [state, run] = useActionState(saveImportReception, null);
  const [v, setV] = useState(() =>
    Object.fromEntries(lines.map((l) => [l.id, { recv: l.received_qty === null ? "" : String(l.received_qty), dmg: l.damaged_qty ? String(l.damaged_qty) : "", note: l.received_note ?? "" }])),
  );
  const [day, setDay] = useState(arrivedAt ?? today());
  const [photos, setPhotos] = useState(saved.length);
  const set = (id: string, k: "recv" | "dmg" | "note", val: string) => setV((cur) => ({ ...cur, [id]: { ...cur[id], [k]: val } }));
  const counted = lines.every((l) => v[l.id].recv.trim() !== "");
  const missing = !counted ? "Escribe cuántas llegaron de cada producto." : photos < 0 ? "Espera a que terminen de subir las fotos." : photos === 0 ? "Sube al menos una foto de lo que recibiste." : null;

  return (
    <form action={run} className="bd-form">
      <input type="hidden" name="id" value={importId} />

      <section className="bd-step" aria-labelledby="bi-count">
        <div className="bd-step-head">
          <h2 id="bi-count"><span className="bd-n" aria-hidden>1</span> Cuenta lo que llegó</h2>
          <button type="button" className="btn btn-sm" onClick={() => setV((cur) => Object.fromEntries(lines.map((l) => [l.id, { ...cur[l.id], recv: String(l.qty) }])))}>Llegó todo completo</button>
        </div>
        <ul className="bd-lines">
          {lines.map((l) => {
            const r = v[l.id];
            const got = num(r.recv);
            const diff = got === null || Number.isNaN(got) ? null : got - l.qty;
            return (
              <li key={l.id}>
                <div className="bd-line-name">
                  <b>{l.name}</b>
                  <span className="bd-sent">
                    Vienen <strong>{l.qty.toLocaleString("en-US")}</strong>
                    {diff !== null && diff !== 0 && <em data-bad={diff < 0 || undefined}> · {diff < 0 ? `faltan ${(-diff).toLocaleString("en-US")}` : `sobran ${diff.toLocaleString("en-US")}`}</em>}
                    {diff === 0 && <em data-ok> · completo</em>}
                  </span>
                </div>
                <label className="field">
                  <span>Llegaron</span>
                  <input className="input" name={`recv_${l.id}`} inputMode="numeric" pattern="[0-9][0-9,]*" required value={r.recv} onChange={(e) => set(l.id, "recv", e.target.value)} aria-label={`Llegaron de ${l.name}`} />
                </label>
                <label className="field">
                  <span>Dañadas</span>
                  <input className="input" name={`dmg_${l.id}`} inputMode="numeric" pattern="[0-9][0-9,]*" value={r.dmg} onChange={(e) => set(l.id, "dmg", e.target.value)} placeholder="0" aria-label={`Dañadas de ${l.name}`} />
                </label>
                <label className="field bd-line-note">
                  <span>Nota <span className="hint">opcional</span></span>
                  <input className="input" name={`note_${l.id}`} maxLength={300} value={r.note} onChange={(e) => set(l.id, "note", e.target.value)} placeholder="Ej. una caja llegó abierta" aria-label={`Nota de ${l.name}`} />
                </label>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="bd-step" aria-labelledby="bi-photos">
        <div className="bd-step-head">
          <h2 id="bi-photos"><span className="bd-n" aria-hidden>2</span> Fotos de lo que recibiste</h2>
          <span className="bd-req">Obligatoria: al menos una</span>
        </div>
        <PhotoPicker start={(f) => startImportEvidence(importId, f.name, f.type, f.size)} saved={saved} viewUrl={(id) => `/api/bodega/import-doc/${id}`} onCount={setPhotos} />
        <p className="bd-hint">Fotos de las cajas o del producto contado. Quedan guardadas como evidencia de tu conteo.</p>
      </section>

      <section className="bd-step" aria-labelledby="bi-when">
        <div className="bd-step-head"><h2 id="bi-when"><span className="bd-n" aria-hidden>3</span> Cuándo llegó</h2></div>
        <div className="bd-when">
          <label className="field">
            <span>Llegó el</span>
            <input className="input" type="date" name="arrived_at" value={day} onChange={(e) => setDay(e.target.value)} max={today()} required />
          </label>
        </div>
      </section>

      <div className="bd-submit">
        {state && !state.ok ? <p className="fu-msg" data-ok="false" role="alert">{state.msg}</p> : missing && <p className="bd-hint">{missing}</p>}
        <SubmitButton className="btn btn-primary bd-save" pending="Guardando…" disabled={!!missing}>
          <IconCheck /> {correction ? "Guardar corrección" : "Guardar recepción"}
        </SubmitButton>
      </div>
    </form>
  );
}
