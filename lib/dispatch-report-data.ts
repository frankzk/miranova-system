import "server-only";
import { listAccounts } from "./accounts";
import { buildDispatchReport, type DispatchGroup, type DispatchOrder } from "./dispatch-report";
import { groupById } from "./status";
import { db } from "./supabase";
import { listPoints } from "./transfers-data";

// Datos de Órdenes › Despachos a bodegas: las órdenes por despachar de las cuentas activas (o de la cuenta
// elegida), agrupadas por bodega en lib/dispatch-report.ts.

const PAGE = 1000;
const CODES = groupById("dispatch")!.codes;

export type DispatchReport = {
  groups: DispatchGroup[];
  /** Sincronización más vieja de las cuentas incluidas: los datos de Drop son de esa hora o más nuevos. */
  synced_at: string | null;
  now: number;
};

export async function dispatchReport(account?: string, now = Date.now()): Promise<DispatchReport> {
  const accounts = (await listAccounts()).filter((a) => !a.catalog_only && a.enabled !== false && (!account || a.id === account));
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const drop = accounts.filter((a) => a.platform === "soydrop");

  const rows: { external_id: string; ordered_at: string | null; tracking_number: string | null; status_code: string | null; warehouse: string | null; account_id: string }[] = [];
  if (accounts.length) {
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await db()
        .from("orders")
        .select("external_id, ordered_at, tracking_number, status_code, warehouse, account_id")
        .in("account_id", accounts.map((a) => a.id))
        .in("status_code", CODES)
        .order("ordered_at", { ascending: false })
        .order("id")
        .range(from, from + PAGE - 1);
      if (error) throw error;
      rows.push(...(data ?? []));
      if (!data || data.length < PAGE) break;
    }
  }

  const orders: DispatchOrder[] = rows.flatMap((o) => {
    const a = byId.get(o.account_id);
    return a ? [{ ...o, external_id: String(o.external_id), country: a.country, timezone: a.timezone }] : [];
  });
  const points = await listPoints();
  const groups = buildDispatchReport(orders, { countries: [...new Set(drop.map((a) => a.country))], points, now });
  const synced = drop.map((a) => a.last_sync_at).filter((s): s is string => Boolean(s)).sort();
  return { groups, synced_at: synced[0] ?? null, now };
}
