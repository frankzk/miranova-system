// Productos que "se dispararon": la venta de los últimos 3 días saltó muy por encima de lo normal
// (una tienda empezó a pautarlo fuerte). El cálculo de reposición promedia 7 y 14 días, así que tarda
// en ver un salto de un día para otro: INSTINTO pasó de 0 a 90 u./día y con 300 u. se acababa en 3
// días. Este aviso sale enseguida en Inicio, Inventario y el correo de qué pedir, con cuánto alcanza
// la existencia al ritmo nuevo, qué viene en camino (pedidos, importaciones y traslados) y qué tiendas
// lo empujan. Puro (sin base de datos), para probarlo.

import type { OwnerAlert } from "./alerts.ts";
import { productKey, reorderPlan, type InventoryRow, type Supply } from "./inventory.ts";

export const SURGE = {
  /** días completos que se miran (sin hoy, que va a medias) */
  window: 3,
  /** días de antes con los que se comparan */
  base: 14,
  /** venta mínima por día para avisar (menos es ruido) */
  minPerDay: 15,
  /** cuántas veces la venta de antes */
  factor: 3,
  /** venta de antes mínima supuesta (u./día): un producto nuevo necesita al menos 3 × 2 = 6 u./día y la mínima de arriba */
  baseFloor: 2,
  /** días de la ventana con ventas: un solo día grande (un pedido mayorista) no es un salto */
  minActiveDays: 2,
  /** alcanza para menos de estos días al ritmo nuevo: "Hoy" si no viene nada, si no "Esta semana" */
  urgentDays: 3,
  /** menos de estos días: "Esta semana"; más: "Oportunidad" (hay con qué vender) */
  soonDays: 7,
  /** en Inicio, como máximo estos avisos (los más urgentes) */
  maxAlerts: 4,
};

const sum = (xs: readonly number[]) => xs.reduce((t, v) => t + v, 0);

export type SurgePace = {
  /** venta neta por día de los últimos 3 días completos */
  pace: number;
  /** venta neta por día de las 2 semanas anteriores */
  base: number;
  /** días de la ventana con ventas */
  active: number;
};

/** Ritmo nuevo y el de antes, de la salida neta por día de inventory_status (30 días; el último es hoy). */
export function surgePace(daily: readonly number[] | null | undefined): SurgePace {
  const done = (daily ?? []).slice(0, -1);
  const win = done.slice(-SURGE.window);
  const before = done.slice(-(SURGE.window + SURGE.base), -SURGE.window);
  return {
    pace: Math.max(0, sum(win)) / SURGE.window,
    base: Math.max(0, sum(before)) / SURGE.base,
    active: win.filter((v) => v > 0).length,
  };
}

/** ¿Se disparó? Al menos 15 u./día, el triple de antes (o de 2 u./día si casi no se vendía) y en 2 de los 3 días. */
export const isSurge = (p: SurgePace) =>
  p.active >= SURGE.minActiveDays && p.pace >= SURGE.minPerDay && p.pace >= SURGE.factor * Math.max(p.base, SURGE.baseFloor);

/** Una línea de traslado que todavía no llega a su bodega (traslado preparándose o en ruta). */
export type IncomingLine = {
  code: string;
  dest_country: string;
  /** a qué repartos abastece la bodega de destino (miranova_hn, mireva_hn…) */
  dest_accounts: readonly string[];
  account_id: string | null;
  product_external_id: string | null;
  name: string;
  qty: number;
  /** desde cuándo va (salió o, si todavía se prepara, se creó): para no contar los que nadie cerró */
  since?: string | null;
};

const normName = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** La bodega abastece el inventario de Drop de ese país (las de Miranova), no el de Mireva. */
export const suppliesDrop = (accounts: readonly string[], country: string) => accounts.includes(`miranova_${country.toLowerCase()}`);

/**
 * Lo que viene en traslados para un producto de Drop: va a una bodega que abastece a Drop en su país y es el
 * mismo producto (elegido de ese catálogo) o tiene el mismo nombre (elegido del catálogo de otro país).
 */
export function incomingFor(r: Pick<InventoryRow, "account_id" | "external_id" | "name">, country: string, lines: readonly IncomingLine[]): IncomingLine[] {
  const name = normName(r.name);
  return lines.filter(
    (l) => l.dest_country === country && suppliesDrop(l.dest_accounts, country)
      && ((l.account_id === r.account_id && l.product_external_id === r.external_id) || normName(l.name) === name),
  );
}

export type SurgeStore = { name: string; orders: number };

/** Pedidos recientes con sus productos (para ver qué tiendas empujan cada producto). */
export type RecentOrder = { account_id: string; dropshipper: string | null; items: { product_external_id: string | null; product_name: string | null }[] };

/** Clave por nombre de `storesByProduct`, para los pedidos que no traen el id del producto. */
export const nameKey = (accountId: string, name: string) => `${accountId}:name:${normName(name)}`;

/**
 * Pedidos por tienda de cada producto (clave cuenta:producto y, por si el pedido no trae el id, cuenta:nombre),
 * de la que más pidió a la que menos. Un pedido cuenta una vez por producto aunque lleve varias variantes.
 */
export function storesByProduct(orders: readonly RecentOrder[]): Map<string, SurgeStore[]> {
  const tally = new Map<string, Map<string, number>>();
  const add = (key: string, store: string) => {
    const m = tally.get(key) ?? new Map<string, number>();
    m.set(store, (m.get(store) ?? 0) + 1);
    tally.set(key, m);
  };
  for (const o of orders) {
    const store = o.dropshipper?.trim() || "Tienda sin nombre";
    const keys = new Set<string>();
    for (const i of o.items) {
      if (i.product_external_id) keys.add(productKey(o.account_id, i.product_external_id));
      if (i.product_name) keys.add(nameKey(o.account_id, i.product_name));
    }
    for (const k of keys) add(k, store);
  }
  return new Map([...tally].map(([k, m]) => [k, [...m].map(([name, n]) => ({ name, orders: n })).sort((a, b) => b.orders - a.orders || a.name.localeCompare(b.name))]));
}

export type Surge = {
  key: string;
  account_id: string;
  account_name: string;
  external_id: string;
  name: string;
  pace: number;
  base: number;
  stock: number;
  /** días que alcanza la existencia al ritmo nuevo */
  daysLeft: number;
  /** unidades en camino: pedidos de reposición, importaciones y traslados */
  incoming: number;
  /** de dónde vienen ("TR-2026-005", "IMP-2026-003", "reposición pedida") */
  refs: string[];
  /** las tiendas que más lo pidieron en los últimos días */
  stores: SurgeStore[];
  storeOrders: number;
  severity: 1 | 2 | 3;
};

/** 1 = se acaba en menos de 3 días y no viene nada; 2 = en menos de 3 con algo en camino, o en menos de 7; 3 = hay para más. */
export function surgeSeverity(daysLeft: number, incoming: number): 1 | 2 | 3 {
  if (daysLeft < SURGE.urgentDays) return incoming > 0 ? 2 : 1;
  return daysLeft < SURGE.soonDays ? 2 : 3;
}

/** Productos que se dispararon, del más urgente al menos. */
export function detectSurges(
  rows: readonly InventoryRow[],
  ctx: { supply: Supply; transfers: readonly IncomingLine[]; stores: Map<string, SurgeStore[]>; countryOf: (accountId: string) => string; today: string },
): Surge[] {
  const out: Surge[] = [];
  for (const r of rows) {
    const p = surgePace(r.daily);
    if (!isSurge(p)) continue;
    const plan = reorderPlan(r, ctx.supply, ctx.today);
    const lines = incomingFor(r, ctx.countryOf(r.account_id), ctx.transfers);
    const incoming = plan.inTransit + sum(lines.map((l) => l.qty));
    const refs = [...new Set([...plan.open.map((o) => o.import?.code ?? "reposición pedida"), ...lines.map((l) => l.code)])];
    const key = productKey(r.account_id, r.external_id);
    const stores = ctx.stores.get(key) ?? ctx.stores.get(nameKey(r.account_id, r.name)) ?? [];
    const stock = Math.max(0, r.stock);
    const daysLeft = stock / p.pace;
    out.push({
      key, account_id: r.account_id, account_name: r.account_name, external_id: r.external_id, name: r.name,
      pace: p.pace, base: p.base, stock, daysLeft, incoming, refs,
      stores: stores.slice(0, 3), storeOrders: sum(stores.map((s) => s.orders)),
      severity: surgeSeverity(daysLeft, incoming),
    });
  }
  return out.sort((a, b) => a.severity - b.severity || a.daysLeft - b.daysLeft || b.pace - a.pace);
}

/** Un aviso por producto para "Atención del dueño" (los más urgentes). */
export function surgeAlerts(surges: readonly Surge[], accounts: readonly { id: string; name: string; country: string; currency: string }[]): OwnerAlert[] {
  const byId = new Map(accounts.map((a) => [a.id, a]));
  return surges.slice(0, SURGE.maxAlerts).flatMap((s): OwnerAlert[] => {
    const acc = byId.get(s.account_id);
    if (!acc) return [];
    return [{
      kind: "product_surge", severity: s.severity, account_id: acc.id, account: acc.name, country: acc.country, currency: acc.currency,
      data: {
        product: s.name, key: s.key, pace: s.pace, base: s.base, stock: s.stock, days_left: s.daysLeft,
        incoming: s.incoming, refs: s.refs, stores: s.stores, store_orders: s.storeOrders,
      },
    }];
  });
}

// --- textos (los usan Inicio, Inventario y el correo) ---

const NBSP = " ";
const int = (n: number) => Math.round(n).toLocaleString("en-US");
/** "92", "4.5": la venta por día. */
export const rateText = (n: number) => (n >= 10 ? int(n) : n.toFixed(1));

/** "se acaba hoy", "se acaba mañana", "alcanza para ~4 días" o "ya se agotó", al ritmo nuevo. */
export function runsOutText(stock: number, daysLeft: number): string {
  if (stock <= 0) return "ya se agotó";
  if (daysLeft < 1) return "se acaba hoy";
  if (daysLeft < 2) return "se acaba mañana";
  return `alcanza para ~${Math.floor(daysLeft)} días`;
}

/** "vienen 100 u. (TR-2026-005)" o "nada en camino". */
export function incomingText(incoming: number, refs: readonly string[]): string {
  if (incoming <= 0) return "nada en camino";
  return `vienen ${int(incoming)}${NBSP}u.${refs.length ? ` (${refs.slice(0, 2).join(", ")}${refs.length > 2 ? "…" : ""})` : ""}`;
}

/** "lo empuja Ofertas HN (82 %)" o "lo empujan Ofertas HN (60 %) y ZONAHN (30 %)"; "" sin datos. */
export function storesText(stores: readonly SurgeStore[], total: number): string {
  const top = stores.slice(0, 2).filter((s) => s.orders > 0);
  if (!top.length || total <= 0) return "";
  const share = (s: SurgeStore) => `${s.name} (${Math.round((s.orders / total) * 100)}${NBSP}%)`;
  // si la segunda pesa poco, basta la primera
  const named = top.length > 1 && top[1].orders / total >= 0.15 ? top : top.slice(0, 1);
  return `${named.length > 1 ? "lo empujan" : "lo empuja"} ${named.map(share).join(" y ")}`;
}

/** "antes 4.5 u./día" o "antes casi no se vendía". */
export const baseText = (base: number) => (base < 1 ? "antes casi no se vendía" : `antes ${rateText(base)}${NBSP}u./día`);
