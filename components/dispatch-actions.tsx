"use client";

import { useActionState, useState } from "react";
import { IconCheck, IconCopy, IconDownload, IconExternal } from "./icons";
import { SubmitButton } from "./submit-button";

type State = { ok: boolean; msg: string } | null;
type Action = (prev: State, form: FormData) => Promise<State>;

function Msg({ state }: { state: State }) {
  if (!state) return null;
  return <p className="im-msg" data-ok={state.ok} role={state.ok ? "status" : "alert"}>{state.msg}</p>;
}

/** Copiar el mensaje de una bodega, bajar su Excel (los dos van al grupo), abrir el grupo y marcarlo enviado. */
export function DispatchActions({ bodega, message, groupUrl, excelHref, markAction }: {
  bodega: string; message: string; groupUrl: string | null; excelHref: string; markAction: Action;
}) {
  const [state, mark] = useActionState(markAction, null);
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt("Copia el mensaje:", message);
    }
  };
  return (
    <div className="nt-actions">
      <button type="button" className="btn btn-primary" onClick={copy}>{copied ? <><IconCheck /> Copiado</> : <><IconCopy /> Copiar mensaje</>}</button>
      <a className="btn" href={excelHref} download title="La lista con Orden, Fecha y Guía"><IconDownload /> Bajar Excel</a>
      {groupUrl && <a className="btn" href={groupUrl} target="_blank" rel="noreferrer"><IconExternal /> Abrir grupo</a>}
      <form action={mark}>
        <input type="hidden" name="key" value={bodega} />
        <SubmitButton className="btn" pending="Guardando…">Marcar enviado</SubmitButton>
      </form>
      <Msg state={state} />
    </div>
  );
}

/** Nombre, enlace y correo del grupo de la bodega (lo que usa el asistente para escribirle). */
export function BodegaGroupForm({ bodega, action, defaults }: {
  bodega: string; action: Action; defaults: { group_name: string | null; group_url: string | null; email: string | null };
}) {
  const [state, run] = useActionState(action, null);
  // campos controlados: React vacía el formulario tras cada envío y, si algo no pasa la validación,
  // no hay que volver a escribirlo todo
  const [name, setName] = useState(defaults.group_name ?? "");
  const [link, setLink] = useState(defaults.group_url ?? "");
  const [email, setEmail] = useState(defaults.email ?? "");
  return (
    <form action={run} className="ds-form">
      <input type="hidden" name="key" value={bodega} />
      <label className="field">
        <span>Nombre del grupo <span className="hint">tal cual se ve en WhatsApp</span></span>
        <input className="input" name="group_name" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} placeholder="Ej. Miranova × Bodega Drop Honduras" autoComplete="off" />
      </label>
      <label className="field">
        <span>Enlace del grupo <span className="hint">invitación</span></span>
        <input className="input" name="group" type="text" inputMode="url" spellCheck={false} value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://chat.whatsapp.com/…" autoComplete="off" />
      </label>
      <label className="field">
        <span>Correo del equipo <span className="hint">opcional</span></span>
        <input className="input" name="email" type="email" inputMode="email" spellCheck={false} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="operaciones@boxful.com" autoComplete="off" maxLength={200} />
      </label>
      <div className="nt-actions">
        <SubmitButton className="btn btn-primary" pending="Guardando…">Guardar grupo</SubmitButton>
        <Msg state={state} />
      </div>
    </form>
  );
}
