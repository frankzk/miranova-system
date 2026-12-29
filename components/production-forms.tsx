"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect, useState } from "react";
import { confirmOrder, decideReplacement, movePromise, saveSpec, startLabUpload } from "@/app/(app)/produccion/actions";
import { putSigned } from "@/lib/client-upload";
import { IMPORT_FILE_ACCEPT, importFileProblem } from "@/lib/imports";
import { REPLACE_MODES, SPEC_REQUIRED, type ReplaceMode } from "@/lib/production";
import { IconUpload } from "./icons";
import { SideSheet, useSheet } from "./side-sheet";
import { SubmitButton } from "./submit-button";

// Formularios de las órdenes de producción: la ficha técnica (Compras), la entrega del
// laboratorio con lote, cajas y fotos, y la recepción de la bodega de Guatemala con su conteo y su evidencia.
// Pensados para llenarse con el celular en el laboratorio o en la bodega, y también en computadora.

type State = { ok: boolean; msg: string } | null;
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Tegucigalpa" }).format(new Date());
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

// el formulario de la entrega está en lab-delivery.tsx

// ─── Reposición ───

/** Miranova decide qué se hace con lo que faltó o llegó dañado de una entrega. Se puede cambiar. */
export function ReplaceForm({ orderId, deliveryId, units, mode }: { orderId: string; deliveryId: string; units: number; mode: ReplaceMode | null }) {
  const [state, run] = useActionState(decideReplacement, null);
  return (
    <form action={run} className="rp-form">
      <input type="hidden" name="id" value={orderId} />
      <input type="hidden" name="delivery_id" value={deliveryId} />
      <p>{mode ? <>Las <b>{fmt(units)}</b> que faltaron o llegaron dañadas:</> : <><b>¿Qué se hace con las {fmt(units)} que faltaron o llegaron dañadas?</b></>}</p>
      <div className="rp-modes" role="group" aria-label="Reposición">
        {REPLACE_MODES.map((m) => <button key={m.id} type="submit" name="mode" value={m.id} className="btn btn-sm" aria-pressed={mode === m.id}>{m.label}</button>)}
      </div>
      {state && !state.ok && <Msg state={state} />}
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
