"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { SubmitButton } from "./submit-button";

type State = { ok: boolean; msg: string } | null;
type Action = (prev: State, form: FormData) => Promise<State>;

function Msg({ state }: { state: State }) {
  if (!state) return null;
  return <p className="im-msg" data-ok={state.ok} role={state.ok ? "status" : "alert"}>{state.msg}</p>;
}

/** Confirmar la alerta: pasa a solicitud con la cantidad sugerida, que se puede cambiar antes. */
export function ConfirmAlertForm({ action, id, units, label }: { action: Action; id: string; units: number; label: string }) {
  const [state, run] = useActionState(action, null);
  return (
    <form action={run} className="sa-form">
      <input type="hidden" name="id" value={id} />
      <label className="sa-field">
        <span>Unidades a pedir</span>
        <input className="input num" name="units" type="number" inputMode="numeric" min={1} max={1000000} step={1} defaultValue={units} required aria-label={`Unidades a pedir de ${label}`} />
      </label>
      <SubmitButton className="btn btn-primary btn-sm" pending="Pasando…">Pasar a solicitud</SubmitButton>
      <Msg state={state} />
    </form>
  );
}

/** Descartar la alerta: pide el motivo (queda guardado con quién la descartó). */
export function DismissAlertForm({ action, id, label }: { action: Action; id: string; label: string }) {
  const [state, run] = useActionState(action, null);
  return (
    <form action={run} className="sa-form">
      <input type="hidden" name="id" value={id} />
      <label className="sa-field sa-grow">
        <span>Por qué se descarta</span>
        <input className="input" name="reason" maxLength={300} minLength={3} required placeholder="Ej.: ya no se va a reponer" aria-label={`Motivo para descartar la alerta de ${label}`} />
      </label>
      <SubmitButton className="btn btn-sm" pending="Descartando…">Descartar</SubmitButton>
      <Msg state={state} />
    </form>
  );
}

/** De dónde viene el producto y cuántos días tarda: al guardar, la alerta se recalcula. */
export function AlertSupplyForm({
  action, accountId, externalId, origin, known, leadDays, defaults,
}: {
  action: Action;
  accountId: string;
  externalId: string;
  origin: "lab" | "import";
  /** el origen ya está marcado (a mano o por su historial); si no, es el supuesto */
  known: boolean;
  /** días fijados a mano (vacío: los del origen) */
  leadDays: number | null;
  defaults: { lab: number; import: number };
}) {
  const [state, run] = useActionState(action, null);
  const saved = known ? origin : "";
  // solo para el ejemplo de días: el selector no es controlado, porque al guardar el formulario vuelve a su valor
  // inicial y uno controlado se quedaría mostrando otra cosa de la que se envía
  const [value, setValue] = useState<string>(saved);
  useEffect(() => setValue(saved), [saved]);
  return (
    <form action={run} className="sa-form" key={`${saved}:${leadDays ?? ""}`}>
      <input type="hidden" name="account_id" value={accountId} />
      <input type="hidden" name="external_id" value={externalId} />
      <label className="sa-field">
        <span>Viene de</span>
        <select className="input" name="origin" defaultValue={saved} onChange={(e) => setValue(e.currentTarget.value)}>
          <option value="">Sin marcar (se toma como laboratorio)</option>
          <option value="lab">Laboratorio · {defaults.lab} días</option>
          <option value="import">Importación · {defaults.import} días</option>
        </select>
      </label>
      <label className="sa-field">
        <span>Días para este producto</span>
        <input className="input num" name="lead_days" type="number" inputMode="numeric" min={1} max={180} step={1} defaultValue={leadDays ?? ""} placeholder={String(value === "import" ? defaults.import : defaults.lab)} />
      </label>
      <SubmitButton className="btn btn-sm" pending="Guardando…">Guardar</SubmitButton>
      <Msg state={state} />
    </form>
  );
}

/** Copia el mensaje de la alerta (o de toda la lista) para pegarlo en el grupo de WhatsApp. */
export function CopyAlertMessage({ text, label = "Copiar para WhatsApp" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return (
    <button
      type="button" className="btn btn-ghost btn-sm"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => setDone(false), 2500);
        } catch {
          window.prompt("Copia el mensaje:", text);
        }
      }}
    >
      {done ? "Copiado" : label}
      <span className="sr-only" role="status">{done ? "Mensaje copiado" : ""}</span>
    </button>
  );
}
