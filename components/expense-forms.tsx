"use client";

import { useActionState, useEffect, useState } from "react";
import { useSheet } from "./side-sheet";
import { StickyForm } from "./sticky-form";
import { SubmitButton } from "./submit-button";
import { EXPENSE_CATEGORIES, EXPENSE_CURRENCIES, type Expense } from "@/lib/income-statement";

type State = { ok: boolean; msg: string } | null;
type Action = (prev: State, form: FormData) => Promise<State>;

export type ExpenseValues = Partial<Pick<Expense, "id" | "spent_on" | "category" | "description" | "amount" | "currency" | "country" | "recurring" | "ends_on" | "notes">>;

function Msg({ state }: { state: State }) {
  if (!state) return null;
  return <p className="im-msg" data-ok={state.ok} role={state.ok ? "status" : "alert"}>{state.msg}</p>;
}

/**
 * Gasto nuevo o editado: en qué se gastó, categoría, monto con su moneda, fecha, país y si se
 * repite cada mes (un sueldo, un alquiler). Al guardar se cierra el panel.
 */
export function ExpenseForm({
  action, v = {}, countries, today,
}: {
  action: Action;
  v?: ExpenseValues;
  countries: { code: string; name: string }[];
  /** Hoy (YYYY-MM-DD): fecha por defecto. */
  today: string;
}) {
  const [state, run] = useActionState(action, null);
  const sheet = useSheet();
  const [recurring, setRecurring] = useState(!!v.recurring);
  const [category, setCategory] = useState<string>(v.category ?? "");
  useEffect(() => {
    if (state?.ok) sheet?.close();
  }, [state, sheet]);
  const hint = EXPENSE_CATEGORIES.find((c) => c.id === category)?.hint;

  return (
    <StickyForm state={state} action={run} className="im-form ex-form">
      {v.id && <input type="hidden" name="id" value={v.id} />}
      <div className="im-grid">
        <label className="field wide">
          <span>En qué se gastó</span>
          <input className="input" name="description" defaultValue={v.description ?? ""} maxLength={160} required autoComplete="off" placeholder="Ej.: Sueldo de bodega, Meta Ads, alquiler de oficina" />
        </label>
        <label className="field wide">
          <span>Categoría</span>
          <select className="select" name="category" value={category} onChange={(e) => setCategory(e.currentTarget.value)} required>
            <option value="" disabled>Elige una…</option>
            {EXPENSE_CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
          {hint && <span className="hint ex-hint">{hint}</span>}
        </label>
        <label className="field">
          <span>Monto</span>
          <input className="input" name="amount" defaultValue={v.amount ?? ""} inputMode="decimal" required autoComplete="off" placeholder="0.00" />
        </label>
        <label className="field">
          <span>Moneda</span>
          <select className="select" name="currency" defaultValue={v.currency ?? "USD"}>
            {EXPENSE_CURRENCIES.map((c) => <option key={c.id} value={c.id}>{c.label} ({c.symbol})</option>)}
          </select>
        </label>
        <label className="field">
          <span>{recurring ? "Desde" : "Fecha"}</span>
          <input className="input" type="date" name="spent_on" defaultValue={v.spent_on ?? today} required />
        </label>
        <label className="field">
          <span>País</span>
          <select className="select" name="country" defaultValue={v.country ?? ""}>
            <option value="">General (todo el negocio)</option>
            {countries.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
          </select>
        </label>
        <label className="ex-check wide">
          <input type="checkbox" name="recurring" checked={recurring} onChange={(e) => setRecurring(e.currentTarget.checked)} />
          <span>
            Se repite cada mes
            <span className="hint">Un sueldo, un alquiler, una suscripción: se registra una vez y cuenta todos los meses</span>
          </span>
        </label>
        {/* oculto si no se repite, pero se conserva lo escrito por si se vuelve a marcar */}
        <label className="field wide" hidden={!recurring}>
          <span>Hasta <span className="hint">opcional · déjalo vacío si sigue</span></span>
          <input className="input" type="date" name="ends_on" defaultValue={v.ends_on ?? ""} />
        </label>
        <label className="field wide">
          <span>Notas <span className="hint">opcional</span></span>
          <textarea className="input" name="notes" rows={2} defaultValue={v.notes ?? ""} maxLength={1000} placeholder="N.º de factura, a quién se pagó…" />
        </label>
      </div>
      <p className="ex-warn">
        No registres aquí lo que ya está en la ficha de costos de un producto (compra, importación, traslado): se contaría dos veces.
      </p>
      <Msg state={state} />
      <SubmitButton className="btn btn-primary" pending="Guardando…">{v.id ? "Guardar" : "Registrar gasto"}</SubmitButton>
    </StickyForm>
  );
}

export function DeleteExpenseForm({ action, id, label }: { action: Action; id: string; label: string }) {
  const [state, run] = useActionState(action, null);
  const sheet = useSheet();
  useEffect(() => {
    if (state?.ok) sheet?.close();
  }, [state, sheet]);
  return (
    <StickyForm state={state} action={run} className="im-inline" onSubmit={(e) => { if (!window.confirm(`¿Borrar el gasto “${label}”? Deja de contar en todos los meses.`)) e.preventDefault(); }}>
      <input type="hidden" name="id" value={id} />
      <SubmitButton className="btn btn-ghost btn-sm btn-danger" pending="Borrando…">Borrar gasto</SubmitButton>
      <Msg state={state} />
    </StickyForm>
  );
}
