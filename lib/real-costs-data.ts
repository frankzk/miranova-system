import "server-only";
import { currencyRates } from "./expenses-data";
import { reportData } from "./imports-data";
import type { MarketAccount, ProfitProduct } from "./profit";
import { realCosts, type RealCost } from "./real-costs";
import { listTransferCosts, listTransfers } from "./transfers-data";

/**
 * El costo real de cada ficha según sus importaciones y traslados. Lee montos de Compras: solo se
 * llama para quien tiene permiso de Dinero. Si Compras todavía no está preparado, no hay nada que comparar.
 */
export async function loadRealCosts(products: ProfitProduct[], accounts: MarketAccount[]): Promise<RealCost[]> {
  const missing = (e: unknown) => ["42P01", "PGRST205"].includes((e as { code?: string })?.code ?? "");
  const empty = { imports: [], items: [], costs: [], payments: [] };
  const [report, transfers, transferCosts] = await Promise.all([
    reportData().catch((e) => {
      if (missing(e)) return empty;
      throw e;
    }),
    listTransfers(),
    listTransferCosts(),
  ]);
  return realCosts({
    products, accounts, imports: report.imports, items: report.items, costs: report.costs, transfers, transferCosts, rates: currencyRates(accounts),
  });
}
