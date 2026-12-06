import "server-only";
import { isExpenseCategory, isExpenseCurrency, type CurrencyRates, type Expense } from "./income-statement";
import type { MarketAccount } from "./profit";
import { db } from "./supabase";

// tabla que todavía no existe (migración de gastos sin aplicar): la sección se ve vacía en vez de fallar
const missingTable = (e: { code?: string }) => e.code === "42P01" || e.code === "PGRST205";

export type ExpenseRow = Expense & { created_by_name: string | null };

/** Todos los gastos, del más reciente al más viejo, con el nombre de quien lo cargó. */
export async function listExpenses(): Promise<ExpenseRow[]> {
  const [{ data, error }, users] = await Promise.all([
    db().from("expenses").select("*").order("spent_on", { ascending: false }).limit(10000),
    db().from("app_users").select("id, name"),
  ]);
  if (error) {
    if (missingTable(error)) return [];
    throw error;
  }
  const names = new Map(((users.data ?? []) as { id: string; name: string }[]).map((u) => [u.id, u.name]));
  return ((data ?? []) as Expense[])
    .map((r) => ({
      ...r,
      category: isExpenseCategory(r.category) ? r.category : ("other" as const),
      currency: isExpenseCurrency(r.currency) ? r.currency : ("USD" as const),
      amount: Number(r.amount),
      country: r.country ?? null,
      recurring: !!r.recurring,
      ends_on: r.ends_on ?? null,
      notes: r.notes ?? null,
      created_by_name: r.created_by ? names.get(r.created_by) ?? null : null,
    }))
    .sort((a, b) => b.spent_on.localeCompare(a.spent_on) || b.created_at.localeCompare(a.created_at));
}

/** Dólares por unidad de cada moneda, con el tipo de cambio de la plataforma (el de la primera cuenta que lo tenga). */
export function currencyRates(accounts: Pick<MarketAccount, "currency" | "usd_rate">[]): CurrencyRates {
  const out: CurrencyRates = { USD: 1 };
  for (const a of accounts) if (a.usd_rate && !out[a.currency]) out[a.currency] = a.usd_rate;
  return out;
}
