import "server-only";
import { listAccounts } from "./accounts";
import { listBodegaEntries } from "./bodega-data";
import { appUrl } from "./email";
import { DEFAULT_TZ } from "./format";
import { pendingReturns } from "./returns-data";
import { db } from "./supabase";
import type { TransferPoint } from "./transfers";
import { countSteps, pendingSteps, TRACKED_CODES, trackingMessage, type LateArrival, type StepRow, type TrackedOrder } from "./warehouse-tracking";

// Seguimiento de una bodega propia: lee lo sincronizado de Drop y sus traslados. No escribe nada.

const PAGE = 1000;

export type WarehouseTracking = {
  rows: StepRow[];
  count: ReturnType<typeof countSteps>;
  arrivals: LateArrival[];
  message: string;
  /** false si falta la función pending_returns: no se sabe qué devoluciones faltan. */
  returns_ready: boolean;
  /** La sincronización más vieja de sus cuentas; null si nunca se sincronizó. */
  synced_at: string | null;
};

async function trackedOrders(accountIds: string[]): Promise<TrackedOrder[]> {
  type Row = Omit<TrackedOrder, "timeline"> & { timeline?: unknown; raw?: { orderInfo?: { statusTimeline?: unknown } } };
  const out: TrackedOrder[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db()
      .from("orders")
      .select("id, external_id, carrier, tracking_number, status_code, ordered_at, timeline:raw->orderInfo->statusTimeline")
      .in("account_id", accountIds)
      .eq("warehouse", "vendor")
      .in("status_code", TRACKED_CODES)
      .order("id")
      .range(from, from + PAGE - 1);
    if (error) throw error;
    const page = (data ?? []) as unknown as Row[];
    for (const { raw, timeline, ...o } of page) out.push({ ...o, external_id: String(o.external_id), timeline: timeline ?? raw?.orderInfo?.statusTimeline ?? null });
    if (page.length < PAGE) return out;
  }
}

/** Lo que le falta a una bodega propia. `point` debe salir de trackablePoints (la única propia de su país). */
export async function warehouseTracking(point: Pick<TransferPoint, "id" | "name" | "country">, now = Date.now()): Promise<WarehouseTracking> {
  const accounts = (await listAccounts()).filter((a) => a.platform === "soydrop" && !a.catalog_only && a.enabled !== false && a.country === point.country);
  const ids = accounts.map((a) => a.id);
  const [orders, returns, entries] = await Promise.all([
    ids.length ? trackedOrders(ids) : [],
    Promise.all(ids.map((id) => pendingReturns(id))),
    listBodegaEntries([point.id]),
  ]);
  const mine = returns.flatMap((r) => r?.rows ?? []).filter((r) => r.warehouse === "vendor");
  const rows = pendingSteps(orders, mine, now);
  const count = countSteps(rows);
  const arrivals: LateArrival[] = entries
    .filter((e) => !e.arrival && e.late > 0)
    .map((e) => ({ transfer_id: e.transfer_id, code: e.code, units: e.totals.sent, shipped_at: e.shipped_at, days: e.late }));
  const synced = accounts.map((a) => a.last_sync_at);
  return {
    rows, count, arrivals,
    message: trackingMessage(point.name, count, arrivals, { now, tz: accounts[0]?.timezone ?? DEFAULT_TZ, url: `${appUrl().replace(/\/$/, "")}/pendientes` }),
    returns_ready: returns.every((r) => r !== null),
    synced_at: synced.length && synced.every(Boolean) ? (synced as string[]).sort()[0] : null,
  };
}
