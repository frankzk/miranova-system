// Reporte de cobertura: cada producto de Drop en cada país, con lo que tiene, lo que vende, cuántos días le
// alcanza, lo que viene y si está en alerta. Y la lista de equivalencias dudosas entre países: productos de
// Honduras y El Salvador que se parecen a uno de Guatemala pero no se llaman igual. Puro, para probarlo.

import { demand } from "./inventory.ts";
import {
  alertAction, alertPoint, equivalenceKey, fedByHub, hubKeyOf, hubSurplus, newLeadDays, peakPace, STOCK_ALERT, stockAlerts, usableStock,
  type AlertInput, type HubStock, type StockAlert,
} from "./stock-alerts.ts";

export type CoverageState = "very_urgent" | "urgent" | "out" | "soon" | "low" | "ok" | "idle";
export const COVERAGE_STATE: Record<CoverageState, { label: string; tone: string; hint: string }> = {
  very_urgent: { label: "Alerta muy urgente", tone: "danger", hint: "Tiene una alerta de inventario y lo venden 2 tiendas o más" },
  urgent: { label: "Alerta urgente", tone: "warning", hint: "Tiene una alerta de inventario" },
  out: { label: "Agotado", tone: "danger", hint: `A las tiendas no les queda nada que vender. Avisa en Abastecimiento si vendía ${STOCK_ALERT.low.minPerDay} o más al día` },
  soon: { label: "Por agotarse", tone: "warning", hint: `A las tiendas les queda para ${STOCK_ALERT.low.days} días o menos; tiene su aviso en Abastecimiento` },
  low: { label: "Bajo el punto", tone: "warning", hint: "Lo que hay más lo que viene no alcanza mientras llega una reposición, pero todavía no se agota" },
  ok: { label: "Al día", tone: "success", hint: "Alcanza para esperar una reposición" },
  idle: { label: "Sin venta", tone: "neutral", hint: "No salió nada en los últimos 14 días" },
};
/** Los estados en los que falta producto, del más grave al menos. */
export const SHORT_STATES: readonly CoverageState[] = ["very_urgent", "urgent", "out", "soon", "low"];

export type CoverageInput = AlertInput & { bodega: string; exclusive: number };

export type CoverageRow = {
  account_id: string;
  account_name: string;
  external_id: string;
  code: string | null;
  name: string;
  country: string;
  bodega: string;
  stock: number;
  /** de la existencia, lo privatizado a tiendas */
  exclusive: number;
  /** de lo privatizado, lo que ninguna tienda usó en 14 días: no cuenta para los días que alcanza */
  idle: number;
  /** venta diaria (la mayor entre 7 y 14 días) */
  rate: number;
  /** días que alcanza lo que se puede vender, sin lo que viene (null si no vende) */
  daysLeft: number | null;
  incoming: number;
  refs: string[];
  /** días que alcanza contando lo que viene */
  coverDays: number | null;
  /** punto de alerta (u.) y los días con que se calculó */
  point: number | null;
  pointDays: number | null;
  state: CoverageState;
  /** lo que Guatemala puede mandar de este producto (solo Honduras y El Salvador) */
  hub: number;
  /** qué hacer, si tiene alerta */
  action: string | null;
};

const ORDER: Record<CoverageState, number> = { very_urgent: 0, urgent: 1, out: 2, soon: 3, low: 4, ok: 5, idle: 6 };

/** Una fila por producto y país, ordenadas por producto y, dentro, por lo que más urge. */
export function coverage(inputs: readonly CoverageInput[], hub: ReadonlyMap<string, HubStock>, today: string): CoverageRow[] {
  const alerts = new Map<string, StockAlert>(stockAlerts(inputs, hub, today).map((a) => [`${a.account_id}:${a.external_id}`, a]));
  const rows = inputs.map((i): CoverageRow => {
    const r = i.row;
    const alert = alerts.get(`${r.account_id}:${r.external_id}`) ?? null;
    const stock = Math.max(0, r.stock);
    const usable = usableStock(r);
    const incoming = Math.max(0, i.incoming);
    const rate = demand(r);
    const available = fedByHub(i.country) ? hubSurplus(hub.get(hubKeyOf(i))) : 0;
    const lead = available > 0 ? STOCK_ALERT.lead.transfer : newLeadDays(i.origin, i.manualLead);
    const point = rate > 0 ? alertPoint(rate, lead) : null;
    const state: CoverageState = alert
      ? alert.urgency !== "low" ? alert.urgency : usable <= 0 ? "out" : "soon"
      : stock <= 0 && (rate > 0 || (r.pending_orders ?? 0) > 0 || peakPace(r.daily) > 0) ? "out"
      : rate <= 0 ? "idle"
      : usable + incoming <= point! ? "low" : "ok";
    return {
      account_id: r.account_id, account_name: r.account_name, external_id: r.external_id, code: r.code ?? null, name: r.name, country: i.country.toUpperCase(), bodega: i.bodega,
      stock, exclusive: Math.max(0, i.exclusive), idle: stock - usable, rate, daysLeft: rate > 0 ? usable / rate : null, incoming, refs: [...(i.refs ?? [])],
      coverDays: rate > 0 ? (usable + incoming) / rate : null,
      point: alert ? alert.point : point, pointDays: alert ? alert.pointDays : point === null ? null : lead + STOCK_ALERT.cushion,
      state, hub: alert ? alert.hubAvailable : available, action: alert ? alertAction(alert) : null,
    };
  });
  return rows.sort((a, b) => a.name.localeCompare(b.name, "es") || ORDER[a.state] - ORDER[b.state] || a.country.localeCompare(b.country));
}

// ─── Equivalencias dudosas ───

export type CatalogItem = { account_id: string; external_id: string; name: string; sku: string | null; country: string };

// palabras que no distinguen un producto de otro
const FILLER = new Set(["de", "del", "la", "el", "los", "las", "con", "para", "por", "en", "y", "sin", "pack", "set", "ml", "gr", "g", "mg", "u", "und", "unidades", "capsulas", "piezas", "x"]);
const tokens = (name: string) => new Set(equivalenceKey(name).split(" ").filter((t) => t.length > 1 && !FILLER.has(t) && !/^\d+$/.test(t)));

/** Qué tanto se parecen dos nombres, de 0 a 1: palabras en común sobre el total, sin contar las de relleno ni los números. */
export function nameSimilarity(a: string, b: string): number {
  const x = tokens(a);
  const y = tokens(b);
  if (!x.size || !y.size) return 0;
  let both = 0;
  for (const t of x) if (y.has(t)) both++;
  return both / (x.size + y.size - both);
}

const cleanSku = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

export type EquivalenceOption = { external_id: string; name: string; score: number; reason: "sku" | "name" };
export type EquivalenceDoubt = { product: CatalogItem; options: EquivalenceOption[] };

/** Con este parecido (o el mismo SKU) se propone como posible equivalente. */
export const DOUBT_SCORE = 0.5;

/**
 * Productos de los países que reciben de Guatemala que no se unen solos con ninguno de Guatemala (no se llaman
 * igual) pero se parecen a alguno: por el mismo SKU o por el nombre. `decided`: los que alguien ya resolvió.
 */
export function equivalenceDoubts(products: readonly CatalogItem[], hub: readonly CatalogItem[], decided: ReadonlySet<string>): EquivalenceDoubt[] {
  const exact = new Set(hub.map((h) => equivalenceKey(h.name)));
  const out: EquivalenceDoubt[] = [];
  for (const p of products) {
    if (!fedByHub(p.country) || decided.has(`${p.account_id}:${p.external_id}`) || exact.has(equivalenceKey(p.name))) continue;
    const sku = cleanSku(p.sku);
    const options = hub
      .map((h): EquivalenceOption => {
        const same = Boolean(sku) && sku === cleanSku(h.sku);
        return { external_id: h.external_id, name: h.name, score: same ? 1 : nameSimilarity(p.name, h.name), reason: same ? "sku" : "name" };
      })
      .filter((o) => o.score >= DOUBT_SCORE)
      .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, "es"))
      .slice(0, 3);
    if (options.length) out.push({ product: p, options });
  }
  return out.sort((a, b) => b.options[0].score - a.options[0].score || a.product.name.localeCompare(b.product.name, "es"));
}

// ─── Filtros del reporte (los mismos en la pantalla y en el Excel) ───

export type CoverageFilters = { country?: string; all: boolean; q?: string };

export function parseCoverageFilters(sp: Record<string, string | string[] | undefined>): CoverageFilters {
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k]![0] : sp[k]) as string | undefined;
  const country = one("c")?.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 2);
  const q = one("q")?.trim().slice(0, 120);
  return { country: country || undefined, all: one("v") === "todo", q: q || undefined };
}

/** Por defecto, solo lo que falta (alertas, agotados y bajo el punto); "todo" muestra también lo que está al día. */
export function filterCoverage(rows: readonly CoverageRow[], f: CoverageFilters): CoverageRow[] {
  const q = f.q ? equivalenceKey(f.q) : "";
  return rows.filter((r) =>
    (!f.country || r.country === f.country)
    && (f.all || SHORT_STATES.includes(r.state))
    && (!q || equivalenceKey(`${r.name} ${r.code ?? ""} ${r.bodega}`).includes(q)));
}
