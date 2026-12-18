import "server-only";
import { importsDue, labShare, type CashInput, type CashPayment, type DropOpen, type DropPaid, type ImportDue } from "./cash-flow";
import { currencyRates, listExpenses } from "./expenses-data";
import { costsByImport } from "./import-reports";
import { reportData } from "./imports-data";
import { labTotals } from "./lab-purchases";
import { listLabPurchases } from "./lab-purchases-data";
import { toUsd } from "./money";
import { marketAccounts } from "./profit-data";
import { db } from "./supabase";
import { synced } from "./synced-cache";
import { listTransferCosts, listTransfers } from "./transfers-data";
import { walletBalances } from "./wallet-data";

// Flujo de caja: junta de cada sección lo que entró y salió de dinero. Todo se lee al momento salvo lo
// de Drop (pedidos), que queda en caché hasta la próxima sincronización.

const missing = (e: { code?: string } | null | undefined) => ["42P01", "PGRST205", "PGRST202", "42883"].includes(e?.code ?? "");
const num = (v: unknown) => Number(v) || 0;

type DropCash = { paid: DropPaid[]; open: DropOpen[] };

async function dropQuery(from: string): Promise<DropCash> {
  const { data, error } = await db().rpc("cash_flow_drop", { p_from: from });
  if (error) {
    if (missing(error)) return { paid: [], open: [] };
    throw error;
  }
  const d = (data ?? {}) as { paid?: DropPaid[]; open?: DropOpen[] };
  return {
    paid: (d.paid ?? []).map((r) => ({ d: r.d, a: r.a, n: num(r.n), v: num(r.v) })),
    open: (d.open ?? []).map((o) => ({
      a: o.a, unpaid: num(o.unpaid), unpaid_n: num(o.unpaid_n), flight: num(o.flight), flight_n: num(o.flight_n), stale: num(o.stale), stale_n: num(o.stale_n),
      delivered: num(o.delivered), failed: num(o.failed),
    })),
  };
}

/** Lo que pagó Drop por día y cuenta desde `from`, y lo que sigue abierto. Solo lee datos sincronizados. */
export const dropCash = synced("cash_flow_drop", dropQuery);

/** Retiros de las billeteras de Drop que todavía no llegan al banco (de Miranova), en dólares. */
async function pendingWithdrawals(rates: Map<string, number | null>): Promise<{ account_id: string | null; usd: number }[]> {
  const { data, error } = await db().from("settlements").select("account_id, currency, amount_cents, usd_amount_cents")
    .eq("company", "miranova").eq("source", "drop").eq("status", "pending");
  if (error) {
    if (missing(error)) return [];
    throw error;
  }
  return ((data ?? []) as { account_id: string | null; currency: string; amount_cents: number; usd_amount_cents: number | null }[]).map((s) => ({
    account_id: s.account_id,
    usd: s.usd_amount_cents !== null ? num(s.usd_amount_cents) / 100 : (num(s.amount_cents) / 100) * (s.currency === "USD" ? 1 : (s.account_id && rates.get(s.account_id)) || 0),
  }));
}

export type CashData = {
  input: CashInput;
  open: DropOpen[];
  wallets: { account_id: string; usd: number | null; at: string | null }[];
  withdrawals: { account_id: string | null; usd: number }[];
  imports: ImportDue[];
};

/** Todo lo que necesita el flujo de caja desde `from` (YYYY-MM-DD). */
export async function cashData(from: string): Promise<CashData> {
  const accounts = await marketAccounts();
  const rates = currencyRates(accounts);
  const accountRate = new Map(accounts.map((a) => [a.id, a.usd_rate]));
  const [drop, report, transfers, transferCosts, labs, expenses, wallets, withdrawals] = await Promise.all([
    dropCash(from),
    reportData().catch((e) => {
      if (missing(e)) return { imports: [], items: [], costs: [], payments: [] };
      throw e;
    }),
    listTransfers(),
    listTransferCosts(),
    listLabPurchases(),
    listExpenses(),
    walletBalances(),
    pendingWithdrawals(accountRate),
  ]);

  // importaciones: los pagos al proveedor y, aparte, los comprobantes de aduana con su monto
  const code = new Map(report.imports.map((i) => [i.id, i.code]));
  const cancelled = new Set(report.imports.filter((i) => i.status === "cancelled" || i.status === "quote").map((i) => i.id));
  const pay = (p: { import_id: string; paid_at: string; amount: number }): CashPayment => ({ day: p.paid_at.slice(0, 10), usd: p.amount, ref: code.get(p.import_id) ?? "" });
  const importPayments = report.payments.filter((p) => !p.document_id && !cancelled.has(p.import_id) && p.paid_at).map(pay);
  const customs = report.payments.filter((p) => p.document_id && !cancelled.has(p.import_id) && p.paid_at).map(pay);

  // traslados: el día en que salió (o, si no salió todavía, el día en que se cargó el costo)
  const shipped = new Map(transfers.map((t) => [t.id, { day: t.shipped_at, code: t.code, cancelled: t.status === "cancelled" }]));
  const transferPayments: CashPayment[] = [];
  for (const c of transferCosts) {
    const t = shipped.get(c.transfer_id);
    const usd = toUsd(c.amount, c.currency, rates);
    if (!t || t.cancelled || usd === null) continue;
    transferPayments.push({ day: t.day ?? c.created_at.slice(0, 10), usd, ref: t.code });
  }

  // laboratorios: lo solicitado (la parte de Miranova), el día en que se pidió
  const labPayments: CashPayment[] = [];
  for (const l of labs) {
    const usd = labTotals(l).amount_usd;
    // una orden cancelada no se paga
    if (usd === null || usd <= 0 || l.status === "cancelled") continue;
    labPayments.push({ day: l.requested_at, usd: usd * labShare(l.distribution), ref: l.product });
  }

  // saldo por pagar de cada importación comprada
  const landed = costsByImport(report.imports, report.items, report.costs);
  const paidBy = new Map<string, number>();
  for (const p of report.payments) paidBy.set(p.import_id, (paidBy.get(p.import_id) ?? 0) + p.amount);
  const imports = importsDue(report.imports.map((i) => ({
    import_id: i.id, code: i.code, status: i.status, total: landed.get(i.id)?.totals.total ?? 0, paid: paidBy.get(i.id) ?? 0,
  })));

  return {
    input: {
      accounts: accounts.map((a) => ({ id: a.id, name: a.name, usd_rate: a.usd_rate })),
      paid: drop.paid,
      imports: importPayments,
      customs,
      transfers: transferPayments,
      labs: labPayments,
      expenses,
      rates,
    },
    open: drop.open,
    wallets: wallets.map((w) => ({ account_id: w.account_id, usd: w.usd, at: w.at })),
    withdrawals,
    imports,
  };
}
