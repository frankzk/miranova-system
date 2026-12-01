// Devoluciones pendientes: pedidos «No entregado» cuyo producto salió de la bodega y no ha vuelto (función
// pending_returns). Cada pendiente se mide contra lo que normalmente tardan las devoluciones de su cuenta y
// bodega: pasado ese plazo está atrasada y toca reclamarle a la paquetera.

import { sortableDate } from "./order-export.ts";
import type { Cell } from "./xlsx.ts";

export type PendingReturn = {
  id: string;
  account_id: string;
  external_id: string;
  dropshipper: string | null;
  carrier: string | null;
  tracking_number: string | null;
  tracking_url: string | null;
  warehouse: string | null;
  ordered_at: string | null;
  /** cuándo se marcó «No entregado» */
  failed_at: string;
  items: { name: string; qty: number }[];
};
/** Lo que tardaron en volver las devoluciones de una cuenta y bodega en los últimos 90 días (días). */
export type ReturnTypical = { account_id: string; warehouse: string | null; n: number; p50: number; p90: number };
export type PendingReturns = { rows: PendingReturn[]; typical: ReturnTypical[]; unknown: Record<string, number> };

const DAY = 86_400_000;
/** Con menos devoluciones que estas no hay historial fiable: se usa el plazo por defecto. */
export const MIN_HISTORY = 20;
export const DEFAULT_LIMIT_DAYS = 15;
/** Ningún plazo baja de una semana, aunque la bodega suela recibir antes. */
export const MIN_LIMIT_DAYS = 7;
/** Pasado este tiempo sin volver, se trata como posible pérdida. */
export const LOSS_DAYS = 45;

export type ReturnLimit = { days: number; from: "history" | "default"; p50: number | null };

/** Plazo normal de devolución de una cuenta y bodega: el percentil 90 de su historial, o el plazo por defecto. */
export function returnLimit(typical: readonly ReturnTypical[], account_id: string, warehouse: string | null): ReturnLimit {
  const t = typical.find((x) => x.account_id === account_id && (x.warehouse ?? null) === (warehouse ?? null));
  if (!t || t.n < MIN_HISTORY) return { days: DEFAULT_LIMIT_DAYS, from: "default", p50: null };
  return { days: Math.max(MIN_LIMIT_DAYS, Math.ceil(Number(t.p90))), from: "history", p50: Number(t.p50) };
}

export type ReturnState = "on_time" | "late" | "loss";
export const RETURN_STATES: { id: ReturnState; label: string; tone: "info" | "warning" | "danger"; hint: string }[] = [
  { id: "late", label: "Atrasadas", tone: "warning", hint: "Pasaron el plazo normal de devolución: reclamar a la paquetera" },
  { id: "loss", label: "Posible pérdida", tone: "danger", hint: `Más de ${LOSS_DAYS} días sin volver: pedir indemnización` },
  { id: "on_time", label: "En plazo", tone: "info", hint: "Aún dentro de lo que normalmente tarda en volver" },
];
export const isReturnState = (v: unknown): v is ReturnState => RETURN_STATES.some((s) => s.id === v);

export type ClassifiedReturn = PendingReturn & { days: number; limit: number; state: ReturnState; units: number };

/** Días desde «No entregado», plazo de su bodega y estado de cada pendiente; las más antiguas primero. */
export function classifyReturns(data: Pick<PendingReturns, "rows" | "typical">, now = Date.now()): ClassifiedReturn[] {
  return data.rows
    .map((r) => {
      const days = Math.max(0, Math.floor((now - Date.parse(r.failed_at)) / DAY));
      const limit = returnLimit(data.typical, r.account_id, r.warehouse).days;
      const state: ReturnState = days > Math.max(LOSS_DAYS, limit) ? "loss" : days > limit ? "late" : "on_time";
      return { ...r, days, limit, state, units: r.items.reduce((t, i) => t + Number(i.qty || 0), 0) };
    })
    .sort((a, b) => b.days - a.days || a.external_id.localeCompare(b.external_id));
}

export const countByState = (rows: readonly ClassifiedReturn[]): Record<ReturnState, number> => ({
  on_time: rows.filter((r) => r.state === "on_time").length,
  late: rows.filter((r) => r.state === "late").length,
  loss: rows.filter((r) => r.state === "loss").length,
});

/** Filas del Excel o CSV para reclamar: una por pedido, sin datos del cliente final. */
export function returnExportRows(
  rows: readonly ClassifiedReturn[],
  ctx: { account: (id: string) => { name: string; timezone: string } | null; bodega: (r: ClassifiedReturn) => string | null },
) {
  const columns = [
    { header: "Cuenta", width: 18 }, { header: "Bodega", width: 20 }, { header: "Paquetera", width: 16 }, { header: "Guía", width: 16 },
    { header: "Orden", width: 16 }, { header: "Tienda", width: 24 }, { header: "No entregado", width: 17 }, { header: "Días sin volver", width: 10 },
    { header: "Plazo normal (días)", width: 10 }, { header: "Estado", width: 16 }, { header: "Unidades", width: 9 }, { header: "Productos", width: 60 },
    { header: "Tracking", width: 34 },
  ];
  const label = (s: ReturnState) => RETURN_STATES.find((x) => x.id === s)!.label;
  const out: Cell[][] = rows.map((r) => {
    const acc = ctx.account(r.account_id);
    return [
      acc?.name ?? null, ctx.bodega(r), r.carrier, r.tracking_number, r.external_id, r.dropshipper, sortableDate(r.failed_at, acc?.timezone), r.days,
      r.limit, label(r.state), r.units, r.items.map((i) => `${i.qty} × ${i.name}`).join(" · "), r.tracking_url,
    ];
  });
  return { columns, rows: out };
}
