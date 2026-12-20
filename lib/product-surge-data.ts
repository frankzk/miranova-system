import "server-only";
import { listAccounts } from "./accounts";
import { todayHN } from "./format";
import { inventoryStatus, inventorySupply } from "./inventory-data";
import { detectSurges, isSurge, storesByProduct, surgePace, type RecentOrder, type Surge } from "./product-surge";
import { db } from "./supabase";
import { synced } from "./synced-cache";
import { pendingTransferLines } from "./transfers-data";

const DAY = 86_400_000;
/** Para ver qué tiendas lo empujan: los pedidos de los últimos 3 días (los de la ventana del salto). */
const STORE_DAYS = 3;
const PAGE = 1000;

/** Pedidos de los últimos días de unas cuentas, con sus productos (solo datos de Drop: se guarda hasta la próxima sincronización). */
async function recentOrdersQuery(accountIds: string[], days: number = STORE_DAYS): Promise<RecentOrder[]> {
  if (!accountIds.length) return [];
  const since = new Date(Date.now() - days * DAY).toISOString();
  const out: RecentOrder[] = [];
  for (let start = 0; start < 20 * PAGE; start += PAGE) {
    const { data, error } = await db()
      .from("orders")
      .select("account_id, dropshipper, order_items(product_external_id, product_name)")
      .in("account_id", accountIds)
      .gte("ordered_at", since)
      .order("ordered_at", { ascending: false })
      .order("id")
      .range(start, start + PAGE - 1);
    if (error) throw error;
    type Row = { account_id: string; dropshipper: string | null; order_items: { product_external_id: string | null; product_name: string | null }[] | null };
    for (const o of (data ?? []) as Row[]) out.push({ account_id: o.account_id, dropshipper: o.dropshipper, items: o.order_items ?? [] });
    if ((data?.length ?? 0) < PAGE) break;
  }
  return out;
}
/** Con caché hasta la próxima sincronización. `days`: cuántos días hacia atrás (3 para los saltos, 7 para las alertas de inventario). */
export const recentOrders = synced("surge_recent_orders", recentOrdersQuery);

/**
 * Productos que se dispararon en los últimos días (de una cuenta o de todas), con lo que viene en camino y
 * las tiendas que los empujan. Lo que se edita en el panel (pedidos de reposición, importaciones, traslados)
 * se lee al momento; solo se consulta si algún producto se disparó.
 */
export async function productSurges(account?: string): Promise<Surge[]> {
  const rows = await inventoryStatus(account);
  const hot = rows.filter((r) => isSurge(surgePace(r.daily)));
  if (!hot.length) return [];
  const ids = [...new Set(hot.map((r) => r.account_id))].sort();
  const [supply, transfers, orders, accounts] = await Promise.all([inventorySupply(account), pendingTransferLines(), recentOrders(ids), listAccounts()]);
  const country = new Map(accounts.map((a) => [a.id, a.country]));
  return detectSurges(hot, { supply, transfers, stores: storesByProduct(orders), countryOf: (id) => country.get(id) ?? "", today: todayHN() });
}
