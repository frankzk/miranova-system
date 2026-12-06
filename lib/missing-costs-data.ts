import "server-only";
import { addDays, missingCosts, profitPeriod, realize, windowStart, type MarketAccount, type MissingCost } from "./profit";
import { listProfitProducts, marketAccounts, profitDelivered, ratesOf } from "./profit-data";

/**
 * Cuentas donde parte de lo entregado en los últimos 30 días no tiene costo cargado. Usa la misma
 * consulta de lo entregado que Rentabilidad (queda en caché entre sincronizaciones).
 */
export async function recentMissingCosts(account: string | undefined, today: string): Promise<{ list: MissingCost[]; accounts: MarketAccount[] }> {
  const [accounts, products, data] = await Promise.all([
    marketAccounts(),
    listProfitProducts(),
    profitDelivered(windowStart(today, profitPeriod("mes", today)), "delivered"),
  ]);
  const r = realize(data, products, ratesOf(accounts), { from: addDays(today, -29), to: today, account });
  return { list: missingCosts(r), accounts };
}
