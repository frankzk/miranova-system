"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect, useRef, useState } from "react";
import { registerDelivery, removeEvidencePhoto, saveLabReception, saveSpec, setViability, startLabUpload } from "@/app/(app)/produccion/actions";
import { putSigned, shrinkPhoto } from "@/lib/client-upload";
import { IMPORT_FILE_ACCEPT, importFileProblem } from "@/lib/imports";
import { MAX_LAB_PHOTOS, RAULITO, RAULITO_GTQ_PER_UNIT, VIABILITY, type DeliveryDest, type Viability } from "@/lib/production";
import { IconCheck, IconClose, IconImage, IconUpload } from "./icons";
import { useSheet } from "./side-sheet";
import { SubmitButton } from "./submit-button";

// Formularios de las órdenes de producción: la ficha técnica y la viabilidad (Compras), la entrega del
// laboratorio con lote, cajas y fotos, y la recepción de la bodega de Guatemala con su conteo y su evidencia.
// Pensados para llenarse con el celular en el laboratorio o en la bodega, y también en computadora.

type State = { ok: boolean; msg: string } | null;
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Tegucigalpa" }).format(new Date());
const num = (v: string) => (/^\d[\d,\s]*$/.test(v.trim()) ? Number(v.replace(/[,\s]/g, "")) : null);
const fmt = (n: number) => n.toLocaleString("en-US");

function Msg({ state }: { state: State }) {
  if (!state) return null;
  return <p className="fu-msg" data-ok={state.ok} role={state.ok ? "status" : "alert"}>{state.msg}</p>;
}

/** Sube un archivo de una orden a Storage y devuelve su ruta; registrarlo va con el formulario. */
async function upload(orderId: string, kind: "spec" | "boxes" | "evidence", original: File, deliveryId?: string): Promise<{ ok: true; path: string; name: string } | { ok: false; msg: string }> {
  const problem = importFileProblem(original.type, original.name, original.size, kind !== "spec");
  if (problem) return { ok: false, msg: `${original.name}: ${problem}` };
  try {
    const file = kind === "spec" ? original : await shrinkPhoto(original);
    const start = await startLabUpload(orderId, kind, file.name, file.type, file.size, deliveryId);
    if (!start.ok) return start;
    await putSigned(start.url, file, start.type);
    return { ok: true, path: start.path, name: file.name };
  } catch {
    return { ok: false, msg: `${original.name}: no se pudo subir. Revisa tu conexión e inténtalo de nuevo.` };
  }
}

type Picked = { path: string; name: string; preview: string };

/**
 * Fotos que van con un formulario (de las cajas o de la recepción): se suben al elegirlas y viajan como campos
 * ocultos `photo_path` y `photo_name`; se registran recién al guardar. `saved`: fotos ya guardadas (al corregir
 * una recepción), con su botón para quitarlas.
 */
function PhotoPicker({ orderId, kind, deliveryId, saved = [], onCount, empty }: {
  orderId: string; kind: "boxes" | "evidence"; deliveryId?: string; saved?: { id: string }[]; onCount: (n: number) => void; empty: string;
}) {
  const router = useRouter();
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
    const room = MAX_LAB_PHOTOS - total;
    if (files.length > room) setMsg(`Máximo ${MAX_LAB_PHOTOS} fotos.`);
    for (const f of files.slice(0, Math.max(0, room))) {
      setBusy((x) => x + 1);
      const r = await upload(orderId, kind, f, deliveryId);
      setBusy((x) => x - 1);
      if (!r.ok) { setMsg(r.msg); continue; }
      setPicked((cur) => [...cur, { path: r.path, name: r.name, preview: URL.createObjectURL(f) }]);
    }
  }

  async function dropSaved(id: string) {
    setMsg(null);
    const r = await removeEvidencePhoto(id).catch(() => ({ ok: false as const, msg: "No se pudo quitar. Inténtalo de nuevo." }));
    if (!r.ok) return setMsg(r.msg);
    setKept((cur) => cur.filter((p) => p.id !== id));
    router.refresh();
  }

  return (
    <>
      <ul className="bd-photos">
        {kept.map((p, i) => (
          <li key={p.id}>
            <a href={`/api/labs/doc/${p.id}`} target="_blank" rel="noreferrer" aria-label={`Ver la foto ${i + 1}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/api/labs/doc/${p.id}`} alt={`Foto ${i + 1}`} loading="lazy" />
            </a>
            <button type="button" className="bd-photo-x" onClick={() => dropSaved(p.id)} aria-label={`Quitar la foto ${i + 1}`}><IconClose /></button>
          </li>
        ))}
        {picked.map((p, i) => (
          <li key={p.path}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={p.preview} alt={`Foto ${kept.length + i + 1}`} />
            <input type="hidden" name="photo_path" value={p.path} />
            <input type="hidden" name="photo_name" value={p.name} />
            <button type="button" className="bd-photo-x" onClick={() => setPicked((cur) => cur.filter((x) => x.path !== p.path))} aria-label={`Quitar la foto ${kept.length + i + 1}`}><IconClose /></button>
          </li>
        ))}
        {busy > 0 && <li className="bd-photo-busy" aria-live="polite"><span className="spinner" aria-hidden /> Subiendo…</li>}
        {total < MAX_LAB_PHOTOS && (
          <li>
            <label className="bd-photo-add">
              <IconImage />
              <span>{total ? "Agregar otra" : empty}</span>
              <input type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={(e) => { add(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
            </label>
          </li>
        )}
      </ul>
      {msg && <p className="fu-msg" data-ok="false" role="alert">{msg}</p>}
    </>
  );
}

// ─── Compras: ficha técnica y viabilidad ───

/** Subir la ficha técnica de una orden (PDF, foto o Excel). Se guarda al elegir el archivo. */
export function SpecUpload({ orderId, first }: { orderId: string; first: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<State>(null);
  async function send(file: File) {
    setBusy(true);
    setMsg(null);
    const up = await upload(orderId, "spec", file);
    if (!up.ok) {
      setBusy(false);
      return setMsg(up);
    }
    const form = new FormData();
    form.set("id", orderId);
    form.set("doc_path", up.path);
    form.set("doc_name", file.name);
    const r = await saveSpec(null, form).catch(() => ({ ok: false, msg: "No se pudo guardar. Inténtalo de nuevo." }));
    setBusy(false);
    setMsg(r);
    if (r?.ok) router.refresh();
  }
  return (
    <div className="im-docup">
      <label className={first ? "btn btn-primary" : "btn"}>
        <IconUpload /> {busy ? "Subiendo…" : first ? "Subir la ficha técnica" : "Subir otra versión"}
        <input type="file" accept={IMPORT_FILE_ACCEPT} hidden disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; if (f) send(f); e.target.value = ""; }} />
      </label>
      <span className="hint">PDF, foto o Excel, hasta 25 MB</span>
      {msg && <p className="im-msg" data-ok={msg.ok} role={msg.ok ? "status" : "alert"}>{msg.msg}</p>}
    </div>
  );
}

/** Lo que respondió el laboratorio: si puede producirla, para cuándo la promete y cualquier nota. */
export function ViabilityForm({ orderId, viability, promisedAt, note, minDate }: { orderId: string; viability: Viability; promisedAt: string | null; note: string | null; minDate: string }) {
  const [state, run] = useActionState(setViability, null);
  const [v, setV] = useState<Viability>(viability);
  const sheet = useSheet();
  useEffect(() => {
    if (state?.ok) sheet?.close();
  }, [state, sheet]);
  return (
    <form action={run} className="im-form">
      <input type="hidden" name="id" value={orderId} />
      <fieldset className="pr-choice">
        <legend>Qué respondió el laboratorio</legend>
        {VIABILITY.map((o) => (
          <label key={o.id} data-on={v === o.id || undefined}>
            <input type="radio" name="viability" value={o.id} checked={v === o.id} onChange={() => setV(o.id)} />
            <span>{o.id === "pending" ? "Todavía no responde" : o.id === "yes" ? "Sí puede producirla" : "No puede producirla"}</span>
          </label>
        ))}
      </fieldset>
      {v === "yes" && (
        <label className="field">
          <span>Para cuándo la promete <span className="hint">opcional</span></span>
          <input className="input" type="date" name="promised_at" defaultValue={promisedAt ?? ""} min={minDate} />
        </label>
      )}
      <label className="field">
        <span>Nota <span className="hint">opcional</span></span>
        <input className="input" name="note" maxLength={500} defaultValue={note ?? ""} placeholder={v === "no" ? "Por qué no puede" : "Condiciones, mínimos, lo que dijo…"} />
      </label>
      <Msg state={state} />
      <SubmitButton className="btn btn-primary" pending="Guardando…">Guardar respuesta</SubmitButton>
    </form>
  );
}

// ─── Entrega del laboratorio ───

/**
 * Registrar una entrega (puede ser parcial): cuántas unidades van, la cortesía, el número de lote, en cuántas
 * cajas, fotos de las cajas, a dónde va y cuándo sale. El vencimiento es opcional. Directo a Honduras con
 * Raulito pide además la fecha estimada de llegada.
 */
export function DeliveryForm({ orderId, pending, dests }: { orderId: string; pending: number; dests: DeliveryDest[] }) {
  const [state, run] = useActionState(registerDelivery, null);
  const [qty, setQty] = useState(String(pending));
  const [courtesy, setCourtesy] = useState("");
  const [dest, setDest] = useState(dests[0]?.point_id ?? "");
  const [out, setOut] = useState(today());
  const [photos, setPhotos] = useState(0);
  const sheet = useSheet();
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state?.ok) sheet?.close();
  }, [state, sheet]);
  const chosen = dests.find((d) => d.point_id === dest);
  const units = num(qty);
  const extra = num(courtesy) ?? 0;
  const problem =
    units === null || units < 1 ? "Escribe cuántas unidades van."
    : units > pending ? `Solo faltan ${fmt(pending)} por entregar. Si van unidades de regalo, ponlas en cortesía.`
    : chosen?.direct && chosen.left !== null && units > chosen.left ? `A ${chosen.name} solo le faltan ${fmt(chosen.left)} unidades.`
    : !chosen ? "Elige a dónde va."
    : photos < 0 ? "Espera a que terminen de subir las fotos."
    : photos === 0 ? "Sube al menos una foto de las cajas."
    : null;

  return (
    <form action={run} ref={form} className="bd-form pr-form">
      <input type="hidden" name="id" value={orderId} />

      <section className="bd-step" aria-labelledby="pr-what">
        <div className="bd-step-head"><h2 id="pr-what"><span className="bd-n" aria-hidden>1</span> Qué va en esta entrega</h2></div>
        <div className="pr-grid">
          <label className="field">
            <span>Unidades <span className="hint">faltan {fmt(pending)}</span></span>
            <input className="input pr-num" name="qty" inputMode="numeric" pattern="[0-9][0-9,]*" required autoComplete="off" value={qty} onChange={(e) => setQty(e.target.value)} />
          </label>
          <label className="field">
            <span>Cortesía <span className="hint">de regalo, opcional</span></span>
            <input className="input pr-num" name="courtesy_qty" inputMode="numeric" pattern="[0-9][0-9,]*" autoComplete="off" placeholder="0" value={courtesy} onChange={(e) => setCourtesy(e.target.value)} />
          </label>
          <label className="field">
            <span>Número de lote</span>
            <input className="input" name="lot" maxLength={60} required autoComplete="off" spellCheck={false} placeholder="L-0000" />
          </label>
          <label className="field">
            <span>Número de cajas</span>
            <input className="input pr-num" name="boxes" inputMode="numeric" pattern="[0-9][0-9,]*" required autoComplete="off" />
          </label>
          <label className="field">
            <span>Vence el <span className="hint">opcional</span></span>
            <input className="input" type="date" name="expires_on" />
          </label>
        </div>
      </section>

      <section className="bd-step" aria-labelledby="pr-photos">
        <div className="bd-step-head">
          <h2 id="pr-photos"><span className="bd-n" aria-hidden>2</span> Fotos de las cajas</h2>
          <span className="bd-req">Obligatoria: al menos una</span>
        </div>
        <PhotoPicker orderId={orderId} kind="boxes" onCount={setPhotos} empty="Tomar o elegir foto" />
        <p className="bd-hint">Las cajas ya cerradas y rotuladas, listas para salir.</p>
      </section>

      <section className="bd-step" aria-labelledby="pr-where">
        <div className="bd-step-head"><h2 id="pr-where"><span className="bd-n" aria-hidden>3</span> A dónde va y cuándo sale</h2></div>
        {dests.length === 0 && <p className="fu-msg" data-ok="false" role="alert">No hay una bodega a donde entregar: avísale a Miranova.</p>}
        <fieldset className="pr-choice">
          <legend className="sr-only">A dónde va</legend>
          {dests.map((d) => (
            <label key={d.point_id} data-on={dest === d.point_id || undefined}>
              <input type="radio" name="dest_point_id" value={d.point_id} checked={dest === d.point_id} onChange={() => setDest(d.point_id)} />
              <span>
                <b>{d.name}</b>
                <small>{d.direct ? `Directo con ${RAULITO} · le faltan ${fmt(d.left ?? 0)} u.` : "La bodega de Guatemala: ahí la reciben y la cuentan"}</small>
              </span>
            </label>
          ))}
        </fieldset>
        <div className="pr-grid">
          <label className="field">
            <span>Sale el</span>
            <input className="input" type="date" name="dispatched_at" required value={out} max={today()} onChange={(e) => setOut(e.target.value)} />
          </label>
          {chosen?.direct && (
            <label className="field">
              <span>Llegada estimada</span>
              <input className="input" type="date" name="eta" required min={out || undefined} />
            </label>
          )}
          <label className="field pr-wide">
            <span>Nota <span className="hint">opcional</span></span>
            <input className="input" name="note" maxLength={500} placeholder="Algo que deban saber al recibirla" />
          </label>
        </div>
        {chosen?.direct && units !== null && (
          <p className="bd-hint">El flete de {RAULITO} se anota solo: Q{RAULITO_GTQ_PER_UNIT} por unidad × {fmt(units + extra)} = Q{fmt((units + extra) * RAULITO_GTQ_PER_UNIT)}.</p>
        )}
      </section>

      <div className="bd-submit">
        {state && !state.ok ? <Msg state={state} /> : problem && <p className="bd-hint">{problem}</p>}
        <SubmitButton className="btn btn-primary bd-save" pending="Guardando…" disabled={!!problem}>
          <IconCheck /> Registrar entrega{units && !problem ? ` de ${fmt(units)} u.` : ""}
        </SubmitButton>
      </div>
    </form>
  );
}

// ─── Recepción en la bodega de Guatemala ───

/**
 * Lo que la bodega contó al recibir una entrega del laboratorio: cuántas llegaron, cuántas de cortesía y
 * cuántas dañadas, con fotos de evidencia (obligatoria al menos una) y la fecha.
 */
export function LabReceptionForm({ orderId, deliveryId, qty, courtesy, received, minDate, photos: saved, correction }: {
  orderId: string; deliveryId: string; qty: number; courtesy: number;
  received: { qty: number; damaged: number; courtesy: number; at: string; note: string | null } | null;
  minDate: string; photos: { id: string }[]; correction: boolean;
}) {
  const [state, run] = useActionState(saveLabReception, null);
  const [recv, setRecv] = useState(received ? String(received.qty) : "");
  const [gift, setGift] = useState(received ? String(received.courtesy || "") : "");
  const [dmg, setDmg] = useState(received?.damaged ? String(received.damaged) : "");
  const [day, setDay] = useState(received?.at ?? today());
  const [text, setText] = useState(received?.note ?? "");
  const [photos, setPhotos] = useState(saved.length);
  const got = num(recv);
  const diff = got === null ? null : got - qty;
  const missing = recv.trim() === "" ? "Escribe cuántas unidades llegaron." : photos < 0 ? "Espera a que terminen de subir las fotos." : photos === 0 ? "Sube al menos una foto de lo que recibiste." : null;

  return (
    <form action={run} className="bd-form">
      <input type="hidden" name="delivery_id" value={deliveryId} />

      <section className="bd-step" aria-labelledby="pr-count">
        <div className="bd-step-head">
          <h2 id="pr-count"><span className="bd-n" aria-hidden>1</span> Cuenta lo que llegó</h2>
          <button type="button" className="btn btn-sm" onClick={() => { setRecv(String(qty)); if (courtesy) setGift(String(courtesy)); }}>Llegó todo completo</button>
        </div>
        <p className="bd-sent">
          El laboratorio dice que van <strong>{fmt(qty)}</strong> unidades{courtesy > 0 && <> y <strong>{fmt(courtesy)}</strong> de cortesía</>}
          {diff !== null && diff !== 0 && <em data-bad={diff < 0 || undefined}> · {diff < 0 ? `faltan ${fmt(-diff)}` : `sobran ${fmt(diff)}`}</em>}
          {diff === 0 && <em data-ok> · completo</em>}
        </p>
        <div className="pr-grid pr-grid-3">
          <label className="field">
            <span>Llegaron</span>
            <input className="input pr-num" name="received" inputMode="numeric" pattern="[0-9][0-9,]*" required autoComplete="off" value={recv} onChange={(e) => setRecv(e.target.value)} />
          </label>
          <label className="field">
            <span>Cortesía</span>
            <input className="input pr-num" name="courtesy" inputMode="numeric" pattern="[0-9][0-9,]*" autoComplete="off" placeholder="0" value={gift} onChange={(e) => setGift(e.target.value)} />
          </label>
          <label className="field">
            <span>Dañadas</span>
            <input className="input pr-num" name="damaged" inputMode="numeric" pattern="[0-9][0-9,]*" autoComplete="off" placeholder="0" value={dmg} onChange={(e) => setDmg(e.target.value)} />
          </label>
        </div>
        <p className="bd-hint">Lo que cuentes es lo que vale. Lo que falte o llegue dañado, el laboratorio lo repone en su siguiente entrega.</p>
      </section>

      <section className="bd-step" aria-labelledby="pr-evidence">
        <div className="bd-step-head">
          <h2 id="pr-evidence"><span className="bd-n" aria-hidden>2</span> Fotos de lo que recibiste</h2>
          <span className="bd-req">Obligatoria: al menos una</span>
        </div>
        <PhotoPicker orderId={orderId} kind="evidence" deliveryId={deliveryId} saved={saved} onCount={setPhotos} empty="Tomar o elegir foto" />
        <p className="bd-hint">Fotos de las cajas o del producto contado. Quedan guardadas como evidencia de tu conteo.</p>
      </section>

      <section className="bd-step" aria-labelledby="pr-when">
        <div className="bd-step-head"><h2 id="pr-when"><span className="bd-n" aria-hidden>3</span> Cuándo llegó</h2></div>
        <div className="bd-when">
          <label className="field">
            <span>Llegó el</span>
            <input className="input" type="date" name="arrived_at" value={day} onChange={(e) => setDay(e.target.value)} min={minDate} max={today()} required />
          </label>
          <label className="field bd-note">
            <span>Comentario <span className="hint">opcional</span></span>
            <input className="input" name="note" maxLength={500} value={text} onChange={(e) => setText(e.target.value)} placeholder="Algo que Miranova o el laboratorio deban saber" />
          </label>
        </div>
      </section>

      <div className="bd-submit">
        {state && !state.ok ? <Msg state={state} /> : missing && <p className="bd-hint">{missing}</p>}
        <SubmitButton className="btn btn-primary bd-save" pending="Guardando…" disabled={!!missing}>
          <IconCheck /> {correction ? "Guardar corrección" : "Guardar recepción"}
        </SubmitButton>
      </div>
    </form>
  );
}
