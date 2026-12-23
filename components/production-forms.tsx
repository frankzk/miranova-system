"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect, useRef, useState } from "react";
import { confirmOrder, movePromise, registerDelivery, saveSpec, startLabUpload } from "@/app/(app)/produccion/actions";
import { putSigned } from "@/lib/client-upload";
import { IMPORT_FILE_ACCEPT, importFileProblem } from "@/lib/imports";
import { MAX_DAYS_AHEAD, MAX_LAB_PHOTOS, RAULITO, RAULITO_GTQ_PER_UNIT, SPEC_REQUIRED, type DeliveryDest } from "@/lib/production";
import { IconCheck, IconUpload } from "./icons";
import { PhotoPicker } from "./photo-picker";
import { SideSheet, useSheet } from "./side-sheet";
import { SubmitButton } from "./submit-button";

// Formularios de las órdenes de producción: la ficha técnica (Compras), la entrega del
// laboratorio con lote, cajas y fotos, y la recepción de la bodega de Guatemala con su conteo y su evidencia.
// Pensados para llenarse con el celular en el laboratorio o en la bodega, y también en computadora.

type State = { ok: boolean; msg: string } | null;
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Tegucigalpa" }).format(new Date());
const ahead = (days: number) => new Date(Date.parse(`${today()}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const num = (v: string) => (/^\d[\d,\s]*$/.test(v.trim()) ? Number(v.replace(/[,\s]/g, "")) : null);
const fmt = (n: number) => n.toLocaleString("en-US");

function Msg({ state }: { state: State }) {
  if (!state) return null;
  return <p className="fu-msg" data-ok={state.ok} role={state.ok ? "status" : "alert"}>{state.msg}</p>;
}

/** Sube la ficha técnica de una orden a Storage y devuelve su ruta; registrarla va aparte. */
async function uploadSpec(orderId: string, file: File): Promise<{ ok: true; path: string } | { ok: false; msg: string }> {
  const problem = importFileProblem(file.type, file.name, file.size);
  if (problem) return { ok: false, msg: `${file.name}: ${problem}` };
  try {
    const start = await startLabUpload(orderId, "spec", file.name, file.type, file.size);
    if (!start.ok) return start;
    await putSigned(start.url, file, start.type);
    return { ok: true, path: start.path };
  } catch {
    return { ok: false, msg: `${file.name}: no se pudo subir. Revisa tu conexión e inténtalo de nuevo.` };
  }
}

// ─── Compras: ficha técnica ───

/** Sube la ficha técnica de una orden y la guarda. Sirve también al crear la orden desde una solicitud. */
async function sendSpec(orderId: string, file: File): Promise<{ ok: boolean; msg: string }> {
  const up = await uploadSpec(orderId, file);
  if (!up.ok) return up;
  const form = new FormData();
  form.set("id", orderId);
  form.set("doc_path", up.path);
  form.set("doc_name", file.name);
  return (await saveSpec(null, form).catch(() => null)) ?? { ok: false, msg: "No se pudo guardar. Inténtalo de nuevo." };
}

/** Subir la ficha técnica de una orden (PDF, foto o Excel). Se guarda al elegir el archivo. */
export function SpecUpload({ orderId, first }: { orderId: string; first: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<State>(null);
  async function send(file: File) {
    setBusy(true);
    setMsg(null);
    const r = await sendSpec(orderId, file);
    setBusy(false);
    setMsg(r);
    if (r.ok) router.refresh();
  }
  return (
    <div className="im-docup">
      <label className={first && SPEC_REQUIRED ? "btn btn-primary" : "btn"}>
        <IconUpload /> {busy ? "Subiendo…" : first ? "Subir la ficha técnica" : "Subir otra versión"}
        <input type="file" accept={IMPORT_FILE_ACCEPT} hidden disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; if (f) send(f); e.target.value = ""; }} />
      </label>
      <span className="hint">PDF, foto o Excel, hasta 25 MB</span>
      {msg && <p className="im-msg" data-ok={msg.ok} role={msg.ok ? "status" : "alert"}>{msg.msg}</p>}
    </div>
  );
}

// ─── Entrega del laboratorio ───

/** El laboratorio confirma la orden completa; Compras también puede, a su nombre. */
export function ConfirmOrderForm({ id, forLab = false }: { id: string; forLab?: boolean }) {
  const [state, run] = useActionState(confirmOrder, null);
  return (
    <form action={run} className="pr-confirm-form" onSubmit={(e) => { if (forLab && !window.confirm("¿Confirmarla a nombre del laboratorio? Después ya no se cambian el producto, las unidades ni el reparto.")) e.preventDefault(); }}>
      <input type="hidden" name="id" value={id} />
      <SubmitButton className={forLab ? "btn btn-sm" : "btn btn-primary bd-cta"} pending="Confirmando…">{forLab ? "Confirmar por el laboratorio" : "Confirmar la orden"}</SubmitButton>
      {state && !state.ok && <p className="im-msg" data-ok="false" role="alert">{state.msg}</p>}
    </form>
  );
}

/**
 * Registrar una entrega (puede ser parcial): cuántas unidades van, la cortesía, el número de lote, en cuántas
 * cajas, la foto de la caja abierta y la de la caja sellada con su rótulo, a dónde va y cuándo sale (hoy u otro día).
 * Con `labels` se puede imprimir el rótulo antes de registrarla, para que salga en la foto. El vencimiento es opcional. Directo a Honduras con
 * Raulito pide además la fecha estimada de llegada.
 */
export function DeliveryForm({ orderId, pending, dests, labels = false }: { orderId: string; pending: number; dests: DeliveryDest[]; labels?: boolean }) {
  const [state, run] = useActionState(registerDelivery, null);
  const [qty, setQty] = useState(String(pending));
  const [courtesy, setCourtesy] = useState("");
  const [dest, setDest] = useState(dests[0]?.point_id ?? "");
  const [out, setOut] = useState(today());
  const [lot, setLot] = useState("");
  const [boxes, setBoxes] = useState("");
  const [expires, setExpires] = useState("");
  const [open, setOpen] = useState(0);
  const [sealed, setSealed] = useState(0);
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
    : units > pending ? `Solo faltan ${fmt(pending)} por entregar. Si salieron unidades de más, ponlas en cortesía.`
    : chosen?.direct && chosen.left !== null && units > chosen.left ? `A ${chosen.name} solo le faltan ${fmt(chosen.left)} unidades.`
    : !chosen ? "Elige a dónde va."
    : photos < 0 || open < 0 || sealed < 0 ? "Espera a que terminen de subir las fotos."
    : !open ? "Falta la foto de la caja abierta."
    : !sealed ? "Falta la foto de la caja sellada con su rótulo."
    : null;
  const ready = !!lot.trim() && !!num(boxes) && !!units && !!dest;
  const label = `/produccion/${orderId}/rotulo?${new URLSearchParams({ borrador: "1", u: String(units ?? ""), c: String(extra || ""), l: lot.trim(), b: String(num(boxes) ?? ""), v: expires, d: dest, s: out })}`;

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
            <span>Cortesía <span className="hint">de regalo, si salieron de más</span></span>
            <input className="input pr-num" name="courtesy_qty" inputMode="numeric" pattern="[0-9][0-9,]*" autoComplete="off" placeholder="0" value={courtesy} onChange={(e) => setCourtesy(e.target.value)} />
          </label>
          <label className="field">
            <span>Número de lote</span>
            <input className="input" name="lot" maxLength={60} required autoComplete="off" spellCheck={false} placeholder="L-0000" value={lot} onChange={(e) => setLot(e.target.value)} />
          </label>
          <label className="field">
            <span>Número de cajas</span>
            <input className="input pr-num" name="boxes" inputMode="numeric" pattern="[0-9][0-9,]*" required autoComplete="off" value={boxes} onChange={(e) => setBoxes(e.target.value)} />
          </label>
          <label className="field">
            <span>El producto vence el <span className="hint">opcional</span></span>
            <input className="input" type="date" name="expires_on" value={expires} onChange={(e) => setExpires(e.target.value)} />
          </label>
        </div>
      </section>

      <section className="bd-step" aria-labelledby="pr-photos">
        <div className="bd-step-head">
          <h2 id="pr-photos"><span className="bd-n" aria-hidden>2</span> Fotos de las cajas</h2>
          <span className="bd-req">Obligatorias: las dos</span>
        </div>
        <div className="pr-shots">
          <div>
            <h3>1. Caja abierta</h3>
            <PhotoPicker field="open" max={1} start={(f) => startLabUpload(orderId, "box_open", f.name, f.type, f.size)} onCount={setOpen} />
            <p className="bd-hint">Que se vea cómo va empacado el producto.</p>
          </div>
          <div>
            <h3>2. Caja sellada</h3>
            <PhotoPicker field="sealed" max={1} start={(f) => startLabUpload(orderId, "box_sealed", f.name, f.type, f.size)} onCount={setSealed} />
            <p className="bd-hint">Que se lea el rótulo pegado.</p>
          </div>
        </div>
        {labels && (
          <p className="pr-print">
            {ready ? <a className="btn btn-sm" href={label} target="_blank" rel="noreferrer">Imprimir los rótulos</a> : <button type="button" className="btn btn-sm" disabled>Imprimir los rótulos</button>}
            <span className="bd-hint">{ready ? "Se abren aparte: imprímelos, pégalos y toma la segunda foto." : "Primero llena las unidades, el lote y el número de cajas."}</span>
          </p>
        )}
        <details className="pr-more">
          <summary>Agregar más fotos</summary>
          <PhotoPicker start={(f) => startLabUpload(orderId, "boxes", f.name, f.type, f.size)} onCount={setPhotos} max={MAX_LAB_PHOTOS - 2} />
        </details>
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
            <input className="input" type="date" name="dispatched_at" required value={out} max={ahead(MAX_DAYS_AHEAD)} onChange={(e) => setOut(e.target.value)} />
          </label>
          {chosen?.direct && (
            <label className="field">
              <span>Llegada estimada</span>
              <input className="input" type="date" name="eta" required min={out || undefined} />
            </label>
          )}
          {out > today() && <p className="bd-hint pr-wide">Queda registrada como lista. A la bodega le sale que viene ese día.</p>}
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

// ─── Entrega prometida ───

/** El laboratorio cambia para cuándo promete la entrega; si se atrasa, dice por qué. `several`: la orden lleva más productos. */
export function PromiseForm({ id, promised, several }: { id: string; promised: string | null; several: boolean }) {
  const [state, run] = useActionState(movePromise, null);
  const [day, setDay] = useState(promised && promised >= today() ? promised : "");
  const sheet = useSheet();
  useEffect(() => {
    if (state?.ok) sheet?.close();
  }, [state, sheet]);
  const later = !!promised && day > promised;
  return (
    <form action={run} className="pr-promise">
      <input type="hidden" name="id" value={id} />
      <label className="field">
        <span>Nueva fecha</span>
        <input className="input" type="date" name="promised_at" required min={today()} value={day} onChange={(e) => setDay(e.target.value)} />
      </label>
      <label className="field">
        <span>Por qué cambia {!later && <span className="hint">opcional</span>}</span>
        <input className="input" name="reason" maxLength={200} required={later} minLength={later ? 3 : undefined} autoComplete="off" placeholder="Ej.: falta el envase" />
      </label>
      {several && <label className="pr-check"><input type="checkbox" name="all" defaultChecked /> <span>También los demás productos de esta orden</span></label>}
      {state && !state.ok && <Msg state={state} />}
      <SubmitButton className="btn btn-primary" pending="Guardando…">Guardar la fecha</SubmitButton>
      <p className="bd-hint">Miranova ve la fecha nueva, la de antes y el motivo.</p>
    </form>
  );
}

/** El botón «Cambiar» al lado de la entrega prometida. */
export function PromiseButton(p: { id: string; promised: string | null; several: boolean }) {
  return (
    <SideSheet trigger={p.promised ? "Cambiar la fecha de entrega" : "Poner fecha de entrega"} triggerClass="btn btn-sm" title="Entrega prometida" sub="Para cuándo queda lista la orden">
      <PromiseForm {...p} />
    </SideSheet>
  );
}
