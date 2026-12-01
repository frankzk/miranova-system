import "server-only";
import { db } from "./supabase";
import { synced } from "./synced-cache";
import type { PendingReturns } from "./returns";

const missingFunction = (e: { code?: string }) => e.code === "PGRST202" || e.code === "42883";

async function pendingReturnsQuery(account?: string): Promise<PendingReturns | null> {
  const { data, error } = await db().rpc("pending_returns", { p_account: account ?? null });
  if (error) {
    if (missingFunction(error)) return null; // falta aplicar la migración pending_returns
    throw error;
  }
  const d = (data ?? {}) as Partial<PendingReturns>;
  return { rows: d.rows ?? [], typical: d.typical ?? [], unknown: d.unknown ?? {} };
}

/** No entregados que salieron de bodega y no han vuelto. Cambia solo al sincronizar. null: falta preparar la base. */
export const pendingReturns = synced("pending_returns", pendingReturnsQuery);
