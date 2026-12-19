"use client";

import { useActionState } from "react";
import type { EntryFormState } from "@/app/(app)/imports/ingresos/actions";
import { SubmitButton } from "./submit-button";

/** "Comprobar ahora": compara de nuevo las recepciones pendientes con lo último que se leyó de Drop. */
export function CheckEntriesButton({ action }: { action: (prev: EntryFormState, form: FormData) => Promise<EntryFormState> }) {
  const [state, run] = useActionState(action, null);
  return (
    <form action={run} className="de-check">
      <SubmitButton className="btn" pending="Comprobando…">Comprobar ahora</SubmitButton>
      {state && <p className="im-msg" data-ok={state.ok} role={state.ok ? "status" : "alert"}>{state.msg}</p>}
    </form>
  );
}
