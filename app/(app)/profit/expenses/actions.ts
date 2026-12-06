"use server";

import { revalidatePath } from "next/cache";
import { authorizeAction } from "@/lib/auth";
import { todayIn } from "@/lib/format";
import { cleanExpense } from "@/lib/income-statement";
import { requestCountries } from "@/lib/store-requests-data";
import { db } from "@/lib/supabase";

// Gastos del negocio (sueldos, publicidad, bodega…): registrar, editar y borrar. Alimentan el estado de resultados.

export type ExpenseFormState = { ok: boolean; msg: string } | null;

const field = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail = (msg: string): ExpenseFormState => ({ ok: false, msg });
const GONE = "Ese gasto ya no existe.";
const NO_TABLE = "Falta preparar la base de datos para los gastos. Avísale al administrador.";
const missingTable = (e: { code?: string }) => e.code === "42P01" || e.code === "PGRST205";

function refresh() {
  revalidatePath("/profit/expenses");
  revalidatePath("/profit/statement");
}

/** Gasto nuevo o editado. */
export async function saveExpense(_prev: ExpenseFormState, form: FormData): Promise<ExpenseFormState> {
  const auth = await authorizeAction("statement");
  if (!auth.ok) return auth;
  const id = field(form, "id");
  if (id && !UUID.test(id)) return fail(GONE);
  const countries = (await requestCountries()).map((c) => c.code);
  const c = cleanExpense(
    {
      description: field(form, "description"),
      category: field(form, "category"),
      amount: field(form, "amount"),
      currency: field(form, "currency"),
      spent_on: field(form, "spent_on"),
      country: field(form, "country"),
      recurring: form.get("recurring") === "on",
      ends_on: field(form, "ends_on"),
      notes: field(form, "notes"),
    },
    countries,
    todayIn(),
  );
  if (!c.ok) return fail(c.msg);
  const now = new Date().toISOString();
  if (id) {
    const { data, error } = await db().from("expenses").update({ ...c.row, updated_at: now }).eq("id", id).select("id");
    if (error) return fail(missingTable(error) ? NO_TABLE : `No se pudo guardar: ${error.message}`);
    if (!data?.length) return fail(GONE);
  } else {
    const { error } = await db().from("expenses").insert({ ...c.row, created_by: auth.user.id, created_at: now, updated_at: now });
    if (error) return fail(missingTable(error) ? NO_TABLE : `No se pudo guardar: ${error.message}`);
  }
  refresh();
  return { ok: true, msg: id ? "Guardado." : `Gasto “${c.row.description}” registrado.` };
}

export async function deleteExpense(_prev: ExpenseFormState, form: FormData): Promise<ExpenseFormState> {
  const auth = await authorizeAction("statement");
  if (!auth.ok) return auth;
  const id = field(form, "id");
  if (!UUID.test(id)) return fail(GONE);
  const { error } = await db().from("expenses").delete().eq("id", id);
  if (error) return fail(missingTable(error) ? NO_TABLE : `No se pudo borrar: ${error.message}`);
  refresh();
  return { ok: true, msg: "Gasto borrado." };
}
