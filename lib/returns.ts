// Devoluciones pendientes: pedidos «No entregado» cuyo producto salió de la bodega y no ha vuelto (función
// pending_returns). Cada pendiente se mide contra lo que normalmente tardan las devoluciones de su cuenta y
// bodega: pasado ese plazo está atrasada y toca reclamarle a la paquetera. En las guías de Xpress manda su
// propio rastreo (lib/tracking-xpress.ts): si dice que ya la devolvió, falta que la bodega la registre en Drop;
// si viene de regreso, el plazo cuenta desde que salió de vuelta.

import { sortableDate } from "./order-export.ts";
import { isXpress, xpressStatusLabel } from "./tracking-xpress.ts";
import type { Cell } from "./xlsx.ts";

/** Lo que dice el rastreo de la paquetera (hoy, solo Xpress). `status` null: esa guía no tiene rastreo. */
export type ReturnTrack = {
  status: string | null;
  status_at: string | null;
  return_requested_at: string | null;
  returned_at: string | null;
  return_place: string | null;
  checked_at: string;
};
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
  /** null o ausente: aún no se revisa, o su paquetera no tiene rastreo que sirva */
  track?: ReturnTrack | null;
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
/** Lo que Xpress tarda, como mucho, desde que inicia el regreso (muestra de dic. 2026: 9 de cada 10 en 8 días, máximo 11). */
export const XPRESS_RETURN_DAYS = 11;

export type ReturnLimit = { days: number; from: "history" | "default"; p50: number | null };

/** Plazo normal de devolución de una cuenta y bodega: el percentil 90 de su historial, o el plazo por defecto. */
export function returnLimit(typical: readonly ReturnTypical[], account_id: string, warehouse: string | null): ReturnLimit {
  const t = typical.find((x) => x.account_id === account_id && (x.warehouse ?? null) === (warehouse ?? null));
  if (!t || t.n < MIN_HISTORY) return { days: DEFAULT_LIMIT_DAYS, from: "default", p50: null };
  return { days: Math.max(MIN_LIMIT_DAYS, Math.ceil(Number(t.p90))), from: "history", p50: Number(t.p50) };
}

export type ReturnState = "on_time" | "late" | "loss" | "unregistered";
export const RETURN_STATES: { id: ReturnState; label: string; tone: "info" | "warning" | "danger" | "accent"; hint: string }[] = [
  { id: "late", label: "Atrasadas", tone: "warning", hint: "Pasaron el plazo normal de devolución: reclamar a la paquetera" },
  { id: "loss", label: "Posible pérdida", tone: "danger", hint: `Más de ${LOSS_DAYS} días sin volver: pedir indemnización` },
  { id: "unregistered", label: "Sin registrar en Drop", tone: "accent", hint: "Xpress dice que ya las devolvió: confirmar con la bodega y registrarlas" },
  { id: "on_time", label: "En plazo", tone: "info", hint: "Aún dentro de lo que normalmente tarda en volver" },
];
export const isReturnState = (v: unknown): v is ReturnState => RETURN_STATES.some((s) => s.id === v);

/** Devuelta según la paquetera. Sin el inicio del regreso no cuenta: es una marca vieja que no prueba nada. */
export const carrierReturned = (t: ReturnTrack | null | undefined): boolean => !!t?.return_requested_at && !!t.returned_at;

export type ClassifiedReturn = PendingReturn & {
  /** desde «No entregado» */
  days: number;
  /** plazo que se le aplica: el de su bodega o, si viene de regreso, el de Xpress desde que salió de vuelta */
  limit: number;
  limit_from: "warehouse" | "carrier";
  state: ReturnState;
  units: number;
};

const daysSince = (iso: string, now: number) => Math.max(0, Math.floor((now - Date.parse(iso)) / DAY));

/** Días desde «No entregado», plazo y estado de cada pendiente; las más antiguas primero. */
export function classifyReturns(data: Pick<PendingReturns, "rows" | "typical">, now = Date.now()): ClassifiedReturn[] {
  return data.rows
    .map((r) => {
      const days = daysSince(r.failed_at, now);
      const back = r.track?.return_requested_at ?? null;
      const limit = back ? XPRESS_RETURN_DAYS : returnLimit(data.typical, r.account_id, r.warehouse).days;
      const late = (back ? daysSince(back, now) : days) > limit;
      const state: ReturnState = carrierReturned(r.track) ? "unregistered" : late && days > LOSS_DAYS ? "loss" : late ? "late" : "on_time";
      return { ...r, days, limit, limit_from: back ? "carrier" as const : "warehouse" as const, state, units: r.items.reduce((t, i) => t + Number(i.qty || 0), 0) };
    })
    .sort((a, b) => b.days - a.days || a.external_id.localeCompare(b.external_id));
}

export const countByState = (rows: readonly ClassifiedReturn[]): Record<ReturnState, number> => ({
  on_time: rows.filter((r) => r.state === "on_time").length,
  late: rows.filter((r) => r.state === "late").length,
  loss: rows.filter((r) => r.state === "loss").length,
  unregistered: rows.filter((r) => r.state === "unregistered").length,
});

/** Qué dice la paquetera de una pendiente, en una línea, y la fecha a la que se refiere. null: no hay qué decir. */
export function carrierNote(r: Pick<PendingReturn, "carrier" | "track">): { text: string; at: string | null } | null {
  const t = r.track;
  if (!t) return isXpress(r.carrier) ? { text: "Rastreo de Xpress sin revisar", at: null } : null;
  if (!t.status) return { text: "Xpress no tiene rastreo de esta guía", at: null };
  const place = t.return_place ? ` en ${t.return_place}` : "";
  if (carrierReturned(t)) return { text: `Xpress la devolvió${place}`, at: t.returned_at };
  if (t.return_requested_at) return { text: "Xpress la trae de regreso", at: t.return_requested_at };
  if (t.returned_at) return { text: "Xpress la marca devuelta, sin constancia del regreso", at: t.returned_at };
  return { text: `Xpress: ${xpressStatusLabel(t.status)}`, at: t.status_at };
}

/** Filas del Excel o CSV para reclamar: una por pedido, sin datos del cliente final. */
export function returnExportRows(
  rows: readonly ClassifiedReturn[],
  ctx: { account: (id: string) => { name: string; timezone: string } | null; bodega: (r: ClassifiedReturn) => string | null },
) {
  const columns = [
    { header: "Cuenta", width: 18 }, { header: "Bodega", width: 20 }, { header: "Paquetera", width: 16 }, { header: "Guía", width: 16 },
    { header: "Orden", width: 16 }, { header: "Tienda", width: 24 }, { header: "No entregado", width: 17 }, { header: "Días sin volver", width: 10 },
    { header: "Plazo normal (días)", width: 10 }, { header: "Estado", width: 16 }, { header: "Unidades", width: 9 }, { header: "Productos", width: 60 },
    { header: "Tracking", width: 34 }, { header: "Según la paquetera", width: 40 }, { header: "Fecha según la paquetera", width: 17 },
  ];
  const label = (s: ReturnState) => RETURN_STATES.find((x) => x.id === s)!.label;
  const out: Cell[][] = rows.map((r) => {
    const acc = ctx.account(r.account_id);
    const note = carrierNote(r);
    return [
      acc?.name ?? null, ctx.bodega(r), r.carrier, r.tracking_number, r.external_id, r.dropshipper, sortableDate(r.failed_at, acc?.timezone), r.days,
      r.limit, label(r.state), r.units, r.items.map((i) => `${i.qty} × ${i.name}`).join(" · "), r.tracking_url,
      note?.text ?? null, note?.at ? sortableDate(note.at, acc?.timezone) : null,
    ];
  });
  return { columns, rows: out };
}
