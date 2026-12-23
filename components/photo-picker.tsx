"use client";

import { useEffect, useState } from "react";
import { putSigned, shrinkPhoto } from "@/lib/client-upload";
import { importFileProblem } from "@/lib/imports";
import { IconClose, IconImage } from "./icons";

/** Prepara la subida de una foto en el servidor: devuelve el enlace firmado de Storage y la ruta que le toca. */
export type StartUpload = (file: { name: string; type: string; size: number }) => Promise<{ ok: true; path: string; url: string; type: string } | { ok: false; msg: string }>;

type Picked = { path: string; name: string; preview: string };

/**
 * Fotos que van con un formulario (de las cajas, de la recepción…): se achican y se suben al elegirlas, y viajan
 * como campos ocultos `photo_path` y `photo_name`; el servidor las registra recién al guardar. `saved`: fotos ya
 * guardadas (al corregir), que se ven por `viewUrl` y, con `removeSaved`, se pueden quitar. `onCount` recibe
 * cuántas hay en total, o -1 mientras alguna sube.
 */
export function PhotoPicker({ start, saved = [], viewUrl, removeSaved, onCount, empty = "Tomar o elegir foto", max = 12, field = "photo" }: {
  start: StartUpload;
  saved?: { id: string }[];
  viewUrl?: (id: string) => string;
  removeSaved?: (id: string) => Promise<{ ok: boolean; msg?: string }>;
  onCount: (n: number) => void;
  empty?: string;
  max?: number;
  /** Nombre de los campos ocultos: `<field>_path` y `<field>_name`. */
  field?: string;
}) {
  const [picked, setPicked] = useState<Picked[]>([]);
  const [kept, setKept] = useState(saved);
  const [busy, setBusy] = useState(0);
  const [msg, setMsg] = useState<string | null>(null);
  const total = kept.length + picked.length;
  useEffect(() => {
    onCount(busy ? -1 : total);
  }, [total, busy, onCount]);

  async function add(files: File[]) {
    setMsg(null);
    const room = max - total;
    if (files.length > room) setMsg(`Máximo ${max} fotos.`);
    for (const original of files.slice(0, Math.max(0, room))) {
      const problem = importFileProblem(original.type, original.name, original.size, true);
      if (problem) { setMsg(`${original.name}: ${problem}`); continue; }
      setBusy((x) => x + 1);
      try {
        const file = await shrinkPhoto(original);
        const s = await start({ name: file.name, type: file.type, size: file.size });
        if (!s.ok) { setMsg(s.msg); continue; }
        await putSigned(s.url, file, s.type);
        setPicked((cur) => [...cur, { path: s.path, name: file.name, preview: URL.createObjectURL(original) }]);
      } catch {
        setMsg(`${original.name}: no se pudo subir. Revisa tu conexión e inténtalo de nuevo.`);
      } finally {
        setBusy((x) => x - 1);
      }
    }
  }

  async function dropSaved(id: string) {
    if (!removeSaved) return;
    setMsg(null);
    const r = await removeSaved(id).catch(() => ({ ok: false, msg: "No se pudo quitar. Inténtalo de nuevo." }));
    if (!r.ok) return setMsg(r.msg ?? "No se pudo quitar.");
    setKept((cur) => cur.filter((p) => p.id !== id));
  }

  return (
    <>
      <ul className="bd-photos">
        {kept.map((p, i) => (
          <li key={p.id}>
            {viewUrl && (
              <a href={viewUrl(p.id)} target="_blank" rel="noreferrer" aria-label={`Ver la foto ${i + 1}`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={viewUrl(p.id)} alt={`Foto ${i + 1}`} loading="lazy" />
              </a>
            )}
            {removeSaved && <button type="button" className="bd-photo-x" onClick={() => dropSaved(p.id)} aria-label={`Quitar la foto ${i + 1}`}><IconClose /></button>}
          </li>
        ))}
        {picked.map((p, i) => (
          <li key={p.path}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={p.preview} alt={`Foto ${kept.length + i + 1}`} />
            <input type="hidden" name={`${field}_path`} value={p.path} />
            <input type="hidden" name={`${field}_name`} value={p.name} />
            <button type="button" className="bd-photo-x" onClick={() => setPicked((cur) => cur.filter((x) => x.path !== p.path))} aria-label={`Quitar la foto ${kept.length + i + 1}`}><IconClose /></button>
          </li>
        ))}
        {busy > 0 && <li className="bd-photo-busy" aria-live="polite"><span className="spinner" aria-hidden /> Subiendo…</li>}
        {total < max && (
          <li>
            <label className="bd-photo-add">
              <IconImage />
              <span>{total ? "Agregar otra" : empty}</span>
              <input type="file" accept="image/jpeg,image/png,image/webp" multiple={max > 1} hidden onChange={(e) => { add(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
            </label>
          </li>
        )}
      </ul>
      {msg && <p className="fu-msg" data-ok="false" role="alert">{msg}</p>}
    </>
  );
}
