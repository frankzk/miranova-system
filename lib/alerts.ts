// "Atención del dueño": convierte las alertas que calcula la base (owner_alerts)
// en una línea legible con su enlace. Los umbrales viven en la migración 0009.

import { fmtInt, fmtMoney, fmtShort } from "./format.ts";
import { baseText, incomingText, rateText, runsOutText, storesText, type SurgeStore } from "./product-surge.ts";

export type AlertKind =
  | "account_stalled" | "account_drop" | "account_growth"
  | "store_inactive" | "store_drop"
  | "product_growth" | "stock_rejections" | "product_delivery"
  | "stuck_orders" | "carrier_delivery" | "unpaid_late"
  // calculadas en el panel (lib/exclusive-idle.ts y lib/product-surge.ts), no en owner_alerts
  | "exclusive_idle" | "product_surge";

export type OwnerAlert = {
  kind: AlertKind;
  /** 1 = hoy, 2 = esta semana, 3 = oportunidad */
  severity: 1 | 2 | 3;
  account_id: string;
  account: string;
  country: string;
  currency: string;
  data: Record<string, unknown>;
};

export type OwnerAlerts = { total: number; alerts: OwnerAlert[] };

export type AlertView = {
  tone: "danger" | "warning" | "info";
  /** texto visible junto al color, para no depender solo de él */
  tag: string;
  title: string;
  detail: string;
  /** "" = sin enlace (el usuario no tiene acceso a la sección de destino) */
  href: string;
};

/** Qué secciones puede ver quien mira las alertas: decide montos y enlaces. */
export type AlertAccess = { money: boolean; orders: boolean; products: boolean; stores: boolean };
const ALL: AlertAccess = { money: true, orders: true, products: true, stores: true };

/**
 * Deja solo las alertas que el usuario puede ver: sin Dinero no ve "sin liquidar" y sin Tiendas no
 * ve lo privatizado sin pautar.
 * El total se recalcula para que "X de Y hallazgos" no delate las ocultas.
 */
export function visibleAlerts(data: OwnerAlerts, access: AlertAccess): OwnerAlerts {
  if (access.money && access.stores) return data;
  const hidden = (a: OwnerAlert) => (!access.money && a.kind === "unpaid_late") || (!access.stores && a.kind === "exclusive_idle");
  const alerts = data.alerts.filter((a) => !hidden(a));
  return { total: Math.max(alerts.length, data.total - (data.alerts.length - alerts.length)), alerts };
}

/**
 * Junta las alertas de la base con las que se calculan en el panel, de la más grave a la menos grave. Un
 * producto que se disparó ya no repite su "producto en alza" (14 días) de la misma cuenta.
 */
export function mergeAlerts(data: OwnerAlerts, extra: readonly OwnerAlert[]): OwnerAlerts {
  if (!extra.length) return data;
  const surged = new Set(extra.filter((a) => a.kind === "product_surge").map((a) => `${a.account_id}:${String(a.data.product ?? "")}`));
  const kept = data.alerts.filter((a) => !(a.kind === "product_growth" && surged.has(`${a.account_id}:${String(a.data.product ?? "")}`)));
  return {
    total: data.total - (data.alerts.length - kept.length) + extra.length,
    alerts: [...kept, ...extra].sort((a, b) => a.severity - b.severity),
  };
}

const TONE = { 1: "danger", 2: "warning", 3: "info" } as const;
const TAG = { 1: "Hoy", 2: "Esta semana", 3: "Oportunidad" } as const;

const num = (v: unknown) => (typeof v === "number" ? v : Number(v ?? 0)) || 0;
const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const pctChange = (cur: number, prev: number) => (prev > 0 ? Math.round(((cur - prev) / prev) * 100) : null);
// espacios no separables: "61 %" o "L 21,480.50" no deben partirse en dos líneas
const NBSP = "\u00a0";
const signed = (p: number) => `${p > 0 ? "+" : "−"}${Math.abs(p)}${NBSP}%`;
const pct = (r: number) => `${Math.round(r * 100)}${NBSP}%`;
const money = (n: number, currency: string) => fmtMoney(n, currency).replace(" ", NBSP);

/** Cambia la cuenta activa del panel y abre `next` (como los chips de cuenta). */
const inAccount = (account: string, next: string) => `/api/scope?${new URLSearchParams({ account, next })}`;

export function describeAlert(a: OwnerAlert, tz?: string, access: AlertAccess = ALL): AlertView {
  const d = a.data;
  // enlaces solo a secciones permitidas; si no, la alerta queda como texto
  const orders = (href: string) => (access.orders ? href : "");
  const products = (href: string) => (access.products ? href : "");
  const cur = num(d.cur);
  const prev = num(d.prev);
  const change = pctChange(cur, prev);
  const base = { tone: TONE[a.severity], tag: TAG[a.severity] };

  switch (a.kind) {
    case "account_stalled":
      return {
        ...base,
        title: `${a.account}: 0 pedidos en 7 días`,
        detail: `La semana anterior tuvo ${fmtInt(prev)}. Último pedido: ${fmtShort(str(d.last_order), tz)}.`,
        href: access.orders ? inAccount(a.account_id, "/orders") : inAccount(a.account_id, "/"),
      };
    case "account_drop":
    case "account_growth":
      return {
        ...base,
        title: `${a.account}: pedidos ${change === null ? "en alza" : signed(change)} esta semana`,
        detail: `${fmtInt(cur)} pedidos en 7 días frente a ${fmtInt(prev)} la semana anterior.`,
        href: inAccount(a.account_id, "/"),
      };
    case "store_inactive":
      return {
        ...base,
        title: `${str(d.store)} dejó de pedir`,
        detail: `${a.account} · sin pedidos desde el ${fmtShort(str(d.last_order), tz)}; hacía unos ${fmtInt(num(d.weekly))} por semana.`,
        href: orders(`/orders?dropshipper=${encodeURIComponent(str(d.store))}`),
      };
    case "store_drop":
      return {
        ...base,
        title: `${str(d.store)}: ${change === null ? "cayó" : signed(change)} en 14 días`,
        detail: `${a.account} · ${fmtInt(cur)} pedidos frente a ${fmtInt(prev)} en las 2 semanas anteriores.`,
        href: orders(`/orders?dropshipper=${encodeURIComponent(str(d.store))}`),
      };
    case "product_growth":
      return {
        ...base,
        title: `${str(d.product)}: ${change === null ? "producto nuevo en alza" : `${signed(change)} en 14 días`}`,
        detail: `${a.account} · ${fmtInt(cur)} unidades frente a ${fmtInt(prev)} en las 2 semanas anteriores.`,
        href: products(`/products?q=${encodeURIComponent(str(d.product))}`),
      };
    case "stock_rejections":
      return {
        ...base,
        title: `${str(d.product)}: ${fmtInt(num(d.orders))} pedidos rechazados por falta de stock`,
        detail: `${a.account} · últimos 7 días. Cada rechazo es una venta en riesgo.`,
        href: products(`/products?q=${encodeURIComponent(str(d.product))}`),
      };
    case "product_delivery":
      return {
        ...base,
        title: `${str(d.product)}: ${pct(num(d.rate))} de entrega`,
        detail: `${a.account} · promedio de la cuenta ${pct(num(d.avg))}; ${fmtInt(num(d.failed))} no entregados en 60 días.`,
        href: products(`/products?q=${encodeURIComponent(str(d.product))}`),
      };
    case "stuck_orders": {
      const transit = num(d.transit);
      const problem = num(d.problem);
      return {
        ...base,
        title: `${a.account}: ${fmtInt(num(d.orders))} pedidos sin moverse hace más de 5 días`,
        detail: `${fmtInt(transit)} en tránsito · ${fmtInt(problem)} con problemas${access.money ? ` · ${money(num(d.amount), a.currency)} en juego` : ""}.`,
        href: orders(inAccount(a.account_id, `/orders?group=${problem > transit ? "problem" : "transit"}`)),
      };
    }
    case "carrier_delivery":
      return {
        ...base,
        title: `${str(d.carrier)}: ${pct(num(d.rate))} de entrega en ${a.account}`,
        detail: `Promedio de la cuenta ${pct(num(d.avg))}; ${fmtInt(num(d.failed))} no entregados de ${fmtInt(num(d.closed))} en 60 días.`,
        href: orders(inAccount(a.account_id, `/orders?carrier=${encodeURIComponent(str(d.carrier))}`)),
      };
    case "unpaid_late":
      // liquidaciones: visibleAlerts() la quita a quien no tiene Dinero
      if (!access.money) return { ...base, title: `${a.account}: pedidos entregados sin liquidar`, detail: "", href: "" };
      return {
        ...base,
        title: `${a.account}: ${money(num(d.amount), a.currency)} entregados sin liquidar`,
        detail: `${fmtInt(num(d.orders))} pedidos entregados hace más de 3 días que la plataforma aún no paga.`,
        href: inAccount(a.account_id, "/money"),
      };
    case "product_surge": {
      const stock = num(d.stock);
      const refs = Array.isArray(d.refs) ? d.refs.map(str).filter(Boolean) : [];
      const stores = Array.isArray(d.stores) ? (d.stores as SurgeStore[]).filter((s) => s && typeof s.name === "string") : [];
      const who = storesText(stores.map((s) => ({ name: s.name, orders: num(s.orders) })), num(d.store_orders));
      return {
        ...base,
        title: `${str(d.product)}: se disparó a ${rateText(num(d.pace))}${NBSP}u./día y ${runsOutText(stock, num(d.days_left))}`,
        detail: [a.account, baseText(num(d.base)), `${fmtInt(stock)}${NBSP}u. en existencia`, incomingText(num(d.incoming), refs), who].filter(Boolean).join(" · ") + ".",
        // abre el producto en Inventario, en su cuenta
        href: products(inAccount(a.account_id, `/products/inventory?p=${encodeURIComponent(str(d.key))}`)),
      };
    }
    case "exclusive_idle": {
      const stores = num(d.stores);
      const stopped = num(d.stopped);
      const names = Array.isArray(d.names) ? d.names.map(str).filter(Boolean) : [];
      const more = stores - names.length;
      const tiendas = (n: number) => `${fmtInt(n)} ${n === 1 ? "tienda" : "tiendas"}`;
      return {
        ...base,
        title: stopped
          ? `${a.account}: ${tiendas(stopped)} ${stopped === 1 ? "dejó" : "dejaron"} de pautar su producto privatizado`
          : `${a.account}: ${tiendas(stores)} con su producto privatizado durmiendo`,
        detail: `${fmtInt(num(d.units))} u. privatizadas sin pedidos en ${tiendas(stores)}${names.length ? `: ${names.join(", ")}${more > 0 ? ` y ${fmtInt(more)} más` : ""}` : ""}.`,
        href: access.stores ? inAccount(a.account_id, "/stores?px=1") : "",
      };
    }
  }
}
