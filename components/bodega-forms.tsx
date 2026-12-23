"use client";

import { useActionState, useState } from "react";
import { registerEvidence, removeEvidence, saveReception, startEvidenceUpload } from "@/app/(app)/bodega/actions";
import { MAX_EVIDENCE_PHOTOS, type BodegaLine } from "@/lib/bodega";
import { importFileProblem } from "@/lib/imports";
import { IconCheck, IconClose, IconImage } from "./icons";
import { SubmitButton } from "./submit-button";
import { CourtesyTag } from "./units-breakdown";

// Formulario de la bodega para registrar lo que recibió de un traslado: conteo por producto, fotos de evidencia
// (obligatoria al menos una) y fecha. Pensado para llenarlo con el celular en la bodega, y también en computadora.

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Tegucigalpa" }).format(new Date());
const num = (v: string) => (v.trim() === "" ? null : Number(v.replace(/[,\s]/g, "")));

/** Sube un archivo al enlace firmado de Storage (mismo formato que los documentos de los traslados). */
async function put(url: string, file: File, type: string): Promise<void> {
  const body = new FormData();
  body.append("cacheControl", "3600");
  body.append("", file.type === type ? file : new File([file], file.name, { type }));
  const res = await fetch(url, { method: "PUT", body, headers: { "x-upsert": "false" } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
}

/**
 * Achica la foto del celular antes de subirla (lado mayor de 1,800 px, JPG): pasa de varios megas a unos
 * cientos de KB y sube rápido con datos móviles. Si el navegador no puede, se sube la original.
 */
async function shrink(file: File): Promise<File> {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 1800 / Math.max(bmp.width, bmp.height));
    if (scale === 1 && file.size < 900_000) return file;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", 0.82));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch {
    return file;
  }
}

export type EvidencePhoto = { id: string };

export function ReceptionForm({ transferId, destId, lines, arrivedAt, note, minDate, photos: initial, correction }: {
  transferId: string; destId: string; lines: BodegaLine[]; arrivedAt: string | null; note: string | null; minDate: string | null;
  photos: EvidencePhoto[]; correction: boolean;
}) {
  const [state, run] = useActionState(saveReception, null);
  const [v, setV] = useState(() =>
    Object.fromEntries(lines.map((l) => [l.id, { recv: l.received_qty === null ? "" : String(l.received_qty), dmg: l.damaged_qty ? String(l.damaged_qty) : "", note: l.received_note ?? "" }])),
  );
  const [day, setDay] = useState(arrivedAt ?? today());
  const [text, setText] = useState(note ?? "");
  const [photos, setPhotos] = useState<EvidencePhoto[]>(initial);
  const [busy, setBusy] = useState(0);
  const [photoMsg, setPhotoMsg] = useState<string | null>(null);

  const set = (id: string, k: "recv" | "dmg" | "note", val: string) => setV((cur) => ({ ...cur, [id]: { ...cur[id], [k]: val } }));
  const fillSent = () => setV((cur) => Object.fromEntries(lines.map((l) => [l.id, { ...cur[l.id], recv: String(l.qty) }])));

  async function addPhotos(files: File[]) {
    setPhotoMsg(null);
    const room = MAX_EVIDENCE_PHOTOS - photos.length;
    if (files.length > room) setPhotoMsg(`Máximo ${MAX_EVIDENCE_PHOTOS} fotos por recepción.`);
    for (const original of files.slice(0, Math.max(0, room))) {
      const problem = importFileProblem(original.type, original.name, original.size, true);
      if (problem) { setPhotoMsg(problem); continue; }
      setBusy((n) => n + 1);
      try {
        const f = await shrink(original);
        const start = await startEvidenceUpload(transferId, destId, f.name, f.type, f.size);
        if (!start.ok) { setPhotoMsg(start.msg); continue; }
        await put(start.url, f, start.type);
        const reg = await registerEvidence(transferId, destId, start.path, f.name);
        if (!reg.ok) { setPhotoMsg(reg.msg); continue; }
        setPhotos((cur) => [...cur, { id: reg.id }]);
      } catch {
        setPhotoMsg("No se pudo subir la foto. Revisa tu conexión e inténtalo de nuevo.");
      } finally {
        setBusy((n) => n - 1);
      }
    }
  }

  async function dropPhoto(id: string) {
    setPhotoMsg(null);
    const r = await removeEvidence(id);
    if (!r.ok) return setPhotoMsg(r.msg);
    setPhotos((cur) => cur.filter((p) => p.id !== id));
  }

  const counted = lines.every((l) => v[l.id].recv.trim() !== "");
  const ready = counted && photos.length > 0 && busy === 0;
  const missing = !counted ? "Escribe cuántas llegaron de cada producto." : photos.length === 0 ? "Sube al menos una foto de lo que recibiste." : busy ? "Espera a que terminen de subir las fotos." : null;

  return (
    <form action={run} className="bd-form">
      <input type="hidden" name="id" value={transferId} />
      <input type="hidden" name="dest_id" value={destId} />

      <section className="bd-step" aria-labelledby="bd-count">
        <div className="bd-step-head">
          <h2 id="bd-count"><span className="bd-n" aria-hidden>1</span> Cuenta lo que llegó</h2>
          <button type="button" className="btn btn-sm" onClick={fillSent}>Llegó todo completo</button>
        </div>
        <ul className="bd-lines">
          {lines.map((l) => {
            const r = v[l.id];
            const got = num(r.recv);
            const diff = got === null || Number.isNaN(got) ? null : got - l.qty;
            const label = l.variant ? `${l.name} · ${l.variant}` : l.name;
            return (
              <li key={l.id}>
                <div className="bd-line-name">
                  <b>{l.name}</b>
                  {l.variant && <span className="bd-variant">{l.variant}</span>}
                  <CourtesyTag name={l.name} qty={l.qty} courtesy={l.courtesy} />
                  <span className="bd-sent">
                    Te enviaron <strong>{l.qty.toLocaleString("en-US")}</strong>
                    {diff !== null && diff !== 0 && <em data-bad={diff < 0 || undefined}> · {diff < 0 ? `faltan ${(-diff).toLocaleString("en-US")}` : `sobran ${diff.toLocaleString("en-US")}`}</em>}
                    {diff === 0 && <em data-ok> · completo</em>}
                  </span>
                </div>
                <label className="field">
                  <span>Llegaron</span>
                  <input className="input" name={`recv_${l.id}`} inputMode="numeric" pattern="[0-9][0-9,]*" required value={r.recv} onChange={(e) => set(l.id, "recv", e.target.value)} aria-label={`Llegaron de ${label}`} />
                </label>
                <label className="field">
                  <span>Dañadas</span>
                  <input className="input" name={`dmg_${l.id}`} inputMode="numeric" pattern="[0-9][0-9,]*" value={r.dmg} onChange={(e) => set(l.id, "dmg", e.target.value)} placeholder="0" aria-label={`Dañadas de ${label}`} />
                </label>
                <label className="field bd-line-note">
                  <span>Nota <span className="hint">opcional</span></span>
                  <input className="input" name={`note_${l.id}`} maxLength={300} value={r.note} onChange={(e) => set(l.id, "note", e.target.value)} placeholder="Ej. una caja llegó abierta" aria-label={`Nota de ${label}`} />
                </label>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="bd-step" aria-labelledby="bd-photos">
        <div className="bd-step-head">
          <h2 id="bd-photos"><span className="bd-n" aria-hidden>2</span> Fotos de lo que recibiste</h2>
          <span className="bd-req">Obligatoria: al menos una</span>
        </div>
        <ul className="bd-photos">
          {photos.map((p, i) => (
            <li key={p.id}>
              <a href={`/api/bodega/doc/${p.id}`} target="_blank" rel="noreferrer" aria-label={`Ver la foto ${i + 1}`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/api/bodega/doc/${p.id}`} alt={`Foto de evidencia ${i + 1}`} loading="lazy" />
              </a>
              <button type="button" className="bd-photo-x" onClick={() => dropPhoto(p.id)} aria-label={`Quitar la foto ${i + 1}`}><IconClose /></button>
            </li>
          ))}
          {busy > 0 && <li className="bd-photo-busy" aria-live="polite"><span className="spinner" aria-hidden /> Subiendo…</li>}
          {photos.length < MAX_EVIDENCE_PHOTOS && (
            <li>
              <label className="bd-photo-add">
                <IconImage />
                <span>{photos.length ? "Agregar otra" : "Tomar o elegir foto"}</span>
                <input type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={(e) => { addPhotos(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
              </label>
            </li>
          )}
        </ul>
        {photoMsg && <p className="fu-msg" data-ok="false" role="alert">{photoMsg}</p>}
        <p className="bd-hint">Fotos de las cajas o del producto contado. Quedan guardadas como evidencia de tu conteo.</p>
      </section>

      <section className="bd-step" aria-labelledby="bd-when">
        <div className="bd-step-head">
          <h2 id="bd-when"><span className="bd-n" aria-hidden>3</span> Cuándo llegó</h2>
        </div>
        <div className="bd-when">
          <label className="field">
            <span>Llegó el</span>
            <input className="input" type="date" name="arrived_at" value={day} onChange={(e) => setDay(e.target.value)} min={minDate ?? undefined} max={today()} required />
          </label>
          <label className="field bd-note">
            <span>Comentario <span className="hint">opcional</span></span>
            <input className="input" name="note" maxLength={500} value={text} onChange={(e) => setText(e.target.value)} placeholder="Algo que Miranova deba saber de esta entrega" />
          </label>
        </div>
      </section>

      <div className="bd-submit">
        {state && !state.ok && <p className="fu-msg" data-ok="false" role="alert">{state.msg}</p>}
        {missing && !(state && !state.ok) && <p className="bd-hint">{missing}</p>}
        <SubmitButton className="btn btn-primary bd-save" pending="Guardando…" disabled={!ready}>
          <IconCheck /> {correction ? "Guardar corrección" : "Guardar recepción"}
        </SubmitButton>
      </div>
    </form>
  );
}
