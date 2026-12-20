"use client";

import { useActionState } from "react";
import { SubmitButton } from "./submit-button";

type State = { ok: boolean; msg: string } | null;
type Action = (prev: State, form: FormData) => Promise<State>;

/** Un botón que resuelve una equivalencia dudosa: "es el mismo que…" o "ninguno es el mismo". */
export function LinkProductForm({ action, accountId, externalId, hubExternalId, children, primary }: {
  action: Action; accountId: string; externalId: string; hubExternalId: string | null; children: React.ReactNode; primary?: boolean;
}) {
  const [state, run] = useActionState(action, null);
  return (
    <form action={run} className="cv-link">
      <input type="hidden" name="account_id" value={accountId} />
      <input type="hidden" name="external_id" value={externalId} />
      <input type="hidden" name="hub_external_id" value={hubExternalId ?? ""} />
      <SubmitButton className={`btn btn-sm${primary ? " btn-primary" : ""}`} pending="Guardando…">{children}</SubmitButton>
      {state && !state.ok && <span className="im-msg" data-ok="false" role="alert">{state.msg}</span>}
    </form>
  );
}
