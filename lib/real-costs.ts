// Costos reales de cada ficha: lo que de verdad costó la última importación de ese producto (compra
// + flete, impuestos y adicionales, por unidad buena) y lo que costó llevarlo a cada país en el último
// traslado, comparado con lo que dice la ficha escrita a mano. Sin base de datos ni Next. Todo en dólares.

import { costsByImport, orderedDay, type RCost, type RImport, type RItem } from "./import-reports.ts";
import { ARRIVED, type ImportStatus } from "./imports.ts";
import type { CurrencyRates } from "./money.ts";
import { costToUsd, type MarketAccount, type ProfitProduct } from "./profit.ts";
import { transferCostSummary, type TransferCost, type TransferFull } from "./transfers.ts";

/** Diferencia que vale la pena revisar: más de 2 centavos y más del 2% de lo que dice la ficha. */
export function differs(real: number, sheet: number | null): boolean {
  if (sheet === null) return true;
  const d = Math.abs(real - sheet);
  return d > 0.02 && d > Math.abs(sheet) * 0.02;
}

export type RealPurchase = {
  import_id: string;
  code: string;
  /** Día en que llegó o, si todavía no llega, en que se pidió. */
  day: string;
  arrived: boolean;
  /** Unidades buenas (o pedidas, si no se contó) sobre las que se calcula. */
  units: number;
  /** Compra por unidad. */
  unit_cost: number;
  /**
   * Flete + impuestos + adicionales por unidad; null mientras la importación no tenga cargados sus
   * impuestos de importación (el flete no los incluye): sin ellos el costo está incompleto y no se compara.
   */
  import_cost: number | null;
  /** Qué tipos de costo tiene cargados la importación. */
  has: { shipping: boolean; import: boolean; other: boolean };
};

export type RealTransfer = {
  transfer_id: string;
  code: string;
  day: string;
  account_id: string;
  /** Costo por unidad del traslado. */
  per_unit: number;
  /** Lo que dice la ficha para esa cuenta, en dólares (null = sin traslado cargado). */
  sheet: number | null;
  differs: boolean;
};

export type RealCost = {
  product_id: string;
  name: string;
  purchase: (RealPurchase & {
    /** Lo que dice la ficha, en dólares. */
    sheet_unit: number | null;
    sheet_import: number | null;
    differs: boolean;
  }) | null;
  transfers: RealTransfer[];
};

type TransferIn = Pick<TransferFull, "id" | "code" | "status" | "dest_country" | "shipped_at" | "created_at" | "items">;

export type RealCostInput = {
  products: readonly ProfitProduct[];
  accounts: readonly Pick<MarketAccount, "id" | "country">[];
  imports: RImport[];
  items: RItem[];
  costs: RCost[];
  transfers: readonly TransferIn[];
  transferCosts: readonly TransferCost[];
  rates: CurrencyRates;
};

const bought = (i: RImport) => i.status !== "quote" && i.status !== "cancelled";
const arrived = (i: RImport) => (ARRIVED as string[]).includes(i.status as ImportStatus);

/**
 * El costo real de cada ficha que tiene con qué calcularlo. Un producto de una importación o de un
 * traslado es de una ficha si está vinculado a ella (misma cuenta y producto de Drop). De las
 * importaciones se toma la última que ya llegó (si ninguna llegó, la última pedida); de los traslados,
 * el último con costo cargado hacia el país de cada cuenta de la ficha.
 */
export function realCosts(input: RealCostInput): RealCost[] {
  const ficha = new Map<string, string>();
  for (const p of input.products) for (const l of p.links) ficha.set(`${l.account_id}|${l.product_key}`, p.id);
  const fichaOf = (i: { account_id: string | null; product_external_id: string | null }) =>
    (i.account_id && i.product_external_id ? ficha.get(`${i.account_id}|${i.product_external_id}`) : undefined) ?? null;

  // importaciones: por ficha, la mejor (llegada y más reciente)
  const real = input.imports.filter(bought);
  const landed = costsByImport(real, input.items, input.costs);
  const kinds = new Map<string, Set<string>>();
  for (const c of input.costs) if (Number(c.amount) > 0) kinds.set(c.import_id, (kinds.get(c.import_id) ?? new Set()).add(c.kind));
  const purchases = new Map<string, RealPurchase>();
  // primero la que tiene sus impuestos cargados (sin ellos no hay costo real que comparar), después la
  // que ya llegó, y entre iguales la más reciente
  const rank = (p: RealPurchase) => `${p.import_cost !== null ? 1 : 0}${p.arrived ? 1 : 0}${p.day}${p.code}`;
  const better = (a: RealPurchase, b: RealPurchase | undefined) => !b || rank(a) > rank(b);
  for (const imp of real) {
    const lc = landed.get(imp.id);
    if (!lc) continue;
    const sums = new Map<string, { units: number; product: number; extra: number }>();
    for (const it of input.items) {
      if (it.import_id !== imp.id) continue;
      const id = fichaOf(it);
      const c = id && lc.items.find((x) => x.id === it.id);
      if (!id || !c) continue;
      const units = c.good > 0 ? c.good : c.qty;
      if (units <= 0) continue;
      const s = sums.get(id) ?? { units: 0, product: 0, extra: 0 };
      s.units += units;
      s.product += c.product;
      s.extra += c.shipping + c.import + c.other;
      sums.set(id, s);
    }
    const has = kinds.get(imp.id) ?? new Set<string>();
    for (const [id, s] of sums) {
      const p: RealPurchase = {
        import_id: imp.id, code: imp.code, day: (imp.arrived_at ?? orderedDay(imp)).slice(0, 10), arrived: arrived(imp), units: s.units,
        unit_cost: s.product / s.units, import_cost: has.has("import") ? s.extra / s.units : null,
        has: { shipping: has.has("shipping"), import: has.has("import"), other: has.has("other") },
      };
      if (better(p, purchases.get(id))) purchases.set(id, p);
    }
  }

  // traslados: por ficha y cuenta del país de destino, el más reciente con costo
  const costsBy = new Map<string, TransferCost[]>();
  for (const c of input.transferCosts) costsBy.set(c.transfer_id, [...(costsBy.get(c.transfer_id) ?? []), c]);
  const moves = new Map<string, Omit<RealTransfer, "sheet" | "differs">>();
  const byId = new Map(input.products.map((p) => [p.id, p]));
  for (const t of input.transfers) {
    if (t.status === "cancelled") continue;
    const per_unit = transferCostSummary(costsBy.get(t.id) ?? [], t.items, input.rates).per_unit;
    if (per_unit === null) continue;
    const day = (t.shipped_at ?? t.created_at).slice(0, 10);
    for (const id of new Set(t.items.map(fichaOf))) {
      const p = id ? byId.get(id) : undefined;
      if (!id || !p) continue;
      for (const a of input.accounts) {
        if (a.country !== t.dest_country) continue;
        if (!p.links.some((l) => l.account_id === a.id) && !p.markets.some((m) => m.account_id === a.id)) continue;
        const key = `${id}|${a.id}`;
        const cur = moves.get(key);
        if (!cur || day > cur.day || (day === cur.day && t.code > cur.code)) moves.set(key, { transfer_id: t.id, code: t.code, day, account_id: a.id, per_unit });
      }
    }
  }

  const out: RealCost[] = [];
  for (const p of input.products) {
    const buy = purchases.get(p.id);
    const sheet_unit = costToUsd(p, p.unit_cost);
    const sheet_import = costToUsd(p, p.import_cost ?? 0, p.import_currency ?? p.cost_currency);
    const transfers: RealTransfer[] = [];
    for (const [key, m] of moves) {
      if (!key.startsWith(`${p.id}|`)) continue;
      const market = p.markets.find((x) => x.account_id === m.account_id);
      const sheet = market && market.transfer_cost !== null ? costToUsd(p, market.transfer_cost, market.transfer_currency ?? p.cost_currency) : null;
      transfers.push({ ...m, sheet, differs: differs(m.per_unit, sheet) });
    }
    if (!buy && !transfers.length) continue;
    out.push({
      product_id: p.id,
      name: p.name,
      purchase: buy ? {
        ...buy, sheet_unit, sheet_import,
        // se compara el total (muchas fichas llevan todo junto en el costo); sin los impuestos cargados
        // la importación está incompleta y no se propone
        differs: buy.import_cost !== null && differs(buy.unit_cost + buy.import_cost, sheet_unit === null ? null : sheet_unit + (sheet_import ?? 0)),
      } : null,
      transfers,
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, "es"));
}

/** Importaciones que no se pueden comparar porque les faltan los impuestos de importación (sin repetir, por código). */
export function incompleteImports(list: readonly RealCost[]): { import_id: string; code: string }[] {
  const out = new Map<string, { import_id: string; code: string }>();
  for (const r of list) if (r.purchase && r.purchase.import_cost === null) out.set(r.purchase.import_id, { import_id: r.purchase.import_id, code: r.purchase.code });
  return [...out.values()].sort((a, b) => a.code.localeCompare(b.code));
}

/** Fichas con algo que se pudo comparar: una importación con sus impuestos cargados o un traslado con costo. */
export const comparable = (list: readonly RealCost[]) => list.filter((r) => (r.purchase && r.purchase.import_cost !== null) || r.transfers.length);

/** Solo lo que no coincide con la ficha (lo que hay que revisar). */
export function pendingRealCosts(list: readonly RealCost[]): RealCost[] {
  return list
    .map((r) => ({ ...r, purchase: r.purchase?.differs ? r.purchase : null, transfers: r.transfers.filter((t) => t.differs) }))
    .filter((r) => r.purchase || r.transfers.length);
}

/** Milésimas de dólar: suficiente para un costo por unidad y sin decimales de sobra en la ficha. */
const round3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Lo que hay que escribir en la ficha para usar el costo de la importación: compra e importación en
 * dólares. Si la ficha estaba en otra moneda, los demás costos (recolección, traslado y recolecta de
 * cada cuenta) conservan la suya de forma explícita, para que no cambien de valor.
 */
export function purchaseWrites(p: ProfitProduct, buy: { unit_cost: number; import_cost: number }) {
  const base = p.cost_currency;
  return {
    product: {
      cost_currency: "USD" as const,
      unit_cost: round3(buy.unit_cost),
      import_cost: round3(buy.import_cost),
      import_currency: "USD" as const,
      pickup_currency: p.pickup_currency ?? base,
    },
    markets: base === "USD" ? [] : p.markets
      .filter((m) => m.transfer_cost !== null || m.collection_cost != null)
      .map((m) => ({
        account_id: m.account_id,
        transfer_currency: m.transfer_currency ?? base,
        collection_currency: m.collection_currency ?? m.transfer_currency ?? base,
      })),
  };
}

/** Lo que hay que escribir en la cuenta de la ficha para usar el costo del traslado, sin mover la recolecta. */
export function transferWrites(p: ProfitProduct, accountId: string, perUnit: number) {
  const m = p.markets.find((x) => x.account_id === accountId);
  return {
    account_id: accountId,
    transfer_cost: round3(perUnit),
    transfer_currency: "USD" as const,
    // la recolecta, si no tenía moneda propia, usaba la del traslado: se le deja fija la que tenía
    ...(m && m.collection_cost != null ? { collection_currency: m.collection_currency ?? m.transfer_currency ?? p.cost_currency } : {}),
  };
}
