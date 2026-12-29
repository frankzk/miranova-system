// Los tiempos acordados con el equipo: cuánto tiene cada quien para su parte (el semáforo, solo verde o rojo) y para
// cuándo llegaría un pedido. El laboratorio y las bodegas trabajan de lunes a sábado; Raulito recoge los suplementos
// solo los viernes, como a las 10 am; Castañeda recoge en la bodega de Guatemala el mismo día o al siguiente. Sin base
// de datos ni Next: sirve en servidor, cliente y pruebas.

import { addDays } from "./profit.ts";
import { DEFAULT_TRANSIT_DAYS, TRANSIT_DAYS } from "./transfers.ts";

/** Días de trabajo (lunes a sábado) que tiene el laboratorio para producir. */
export const LAB_DAYS = 3;
/** Días de trabajo en que Castañeda recoge lo que ya está listo en la bodega de Guatemala. */
export const PICKUP_DAYS = 2;
/** Lo que llega a la bodega antes de esta hora se cuenta el mismo día; después, al día siguiente. */
export const COUNT_CUTOFF_HOUR = 15;
const FRIDAY = 5;

const weekday = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();
const works = (day: string) => weekday(day) !== 0;

/** El día que cae `n` días de trabajo después (con 0, el mismo día o, si es domingo, el lunes). */
export function addWorkdays(day: string, n: number): string {
  let d = day;
  while (!works(d)) d = addDays(d, 1);
  for (let left = n; left > 0; ) {
    d = addDays(d, 1);
    if (works(d)) left--;
  }
  return d;
}

/** Días de trabajo que han pasado de un día a otro (el primero no cuenta). */
export function workdaysBetween(from: string, to: string): number {
  let n = 0;
  for (let d = addDays(from, 1); d <= to && n < 1000; d = addDays(d, 1)) if (works(d)) n++;
  return n;
}

/** Un semáforo: a tiempo (verde) o pasado (rojo), con lo que hay que decir. */
export type Light = { ok: boolean; text: string };
const days = (n: number) => `${n} ${n === 1 ? "día" : "días"}`;
const shortDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("es-HN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).replace(/[.,]/g, "");

/** El laboratorio: del 1.º al 3.er día, verde; desde el 4.º, rojo. */
export function labLight(start: string, today: string): Light {
  const n = workdaysBetween(start.slice(0, 10), today);
  return n <= LAB_DAYS ? { ok: true, text: n === 0 ? `Pedida hoy · tiene ${LAB_DAYS} días` : `Día ${n} de ${LAB_DAYS}` } : { ok: false, text: `Día ${n}: se pasó de los ${LAB_DAYS} días` };
}

type LightOrder = {
  requested_at: string; status: string;
  progress: { pending: number; to_replace: number; replace_next: number };
  deliveries: readonly { replace_mode?: string | null; replace_at?: string | null }[];
};
/**
 * El semáforo de una orden completa (con todos sus productos): desde que se pidió, mientras falte algo por producir; si
 * solo queda reposición urgente, desde que Miranova la pidió. null: no le corre tiempo.
 */
export function orderLight(orders: readonly LightOrder[], today: string): Light | null {
  const open = orders.filter((o) => o.status !== "cancelled");
  const fresh = open.filter((o) => o.progress.pending > o.progress.to_replace);
  if (fresh.length) return labLight(fresh.map((o) => o.requested_at).sort()[0], today);
  const urgent = open.filter((o) => o.progress.to_replace > o.progress.replace_next).flatMap((o) => o.deliveries).filter((d) => d.replace_mode === "now" && d.replace_at).map((d) => localDay(d.replace_at!)).sort();
  return urgent.length ? labLight(urgent[0], today) : null;
}

/** Hasta qué día tiene la bodega para contar lo que le llegó. */
export const countDue = (arrived: string, late: boolean) => (late ? addWorkdays(addDays(arrived, 1), 0) : addWorkdays(arrived, 0));

/** ¿Llegó después de la hora de corte? (hora de Guatemala) */
export const afterCutoff = (iso: string) => Number(new Date(iso).toLocaleString("en-US", { hour: "2-digit", hourCycle: "h23", timeZone: "America/Guatemala" })) >= COUNT_CUTOFF_HOUR;
export const localDay = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/Guatemala" });

/**
 * La bodega de Guatemala, con algo del laboratorio por contar. `landed`: cuándo avisó que ya llegó. Sin ese aviso se
 * cuenta desde el día en que salió, dando un día más por si llegó en la tarde. null: todavía no sale.
 */
export function countLight(d: { dispatched_at: string; landed_at?: string | null; late_arrival?: boolean }, today: string): Light | null {
  if (!d.landed_at && d.dispatched_at > today) return null;
  const due = d.landed_at ? countDue(localDay(d.landed_at), !!d.late_arrival) : countDue(d.dispatched_at, true);
  if (due >= today) return { ok: true, text: due === today ? "Se cuenta hoy" : `Se cuenta a más tardar el ${shortDay(due)}` };
  return { ok: false, text: `Debía contarse el ${shortDay(due)}` };
}

/** Quien despacha: lo que ya está listo sale cuando recoge la transportadora, el mismo día o al siguiente. */
export function shipLight(ready: string | null, today: string): Light | null {
  if (!ready) return null;
  const due = addWorkdays(ready.slice(0, 10), PICKUP_DAYS);
  return due >= today ? { ok: true, text: due === today ? "Sale hoy a más tardar" : `Sale a más tardar el ${shortDay(due)}` } : { ok: false, text: `Lista hace ${days(workdaysBetween(ready.slice(0, 10), today))}, sin salir` };
}

/** El viernes en que Raulito recoge lo que quedó listo un día: el laboratorio lo tiene que tener desde el día anterior. */
export function fridayPickup(ready: string): string {
  let d = addDays(ready, 1);
  while (weekday(d) !== FRIDAY) d = addDays(d, 1);
  return d;
}

export type Tentative = {
  country: string;
  /** Cuándo queda listo en el laboratorio. */
  ready: string;
  /** Cuándo sale de Guatemala (null: se queda ahí). */
  leaves: string | null;
  from: string;
  to: string;
};

/** Cómo se dice una fecha tentativa: cuándo llega y por qué. */
export function tentativeText(t: Tentative): { when: string; how: string } {
  if (t.country === "GT") return { when: `${shortDay(t.from)} o ${shortDay(t.to)}`, how: "Se queda en Drop Guate: se cuenta el mismo día o al siguiente" };
  const when = t.from === t.to ? shortDay(t.from) : `entre ${shortDay(t.from)} y ${shortDay(t.to)}`;
  return { when, how: t.country === "HN" ? `Directo del laboratorio: Raulito lo recoge el ${shortDay(t.leaves!)}` : `Pasa por Drop Guate: ${t.country === "SV" ? "Castañeda lo recoge" : "sale"} a más tardar el ${shortDay(t.leaves!)}` };
}

/**
 * Para cuándo llegaría a cada país lo que se pide al laboratorio un día: 3 días de trabajo para producir; a Honduras,
 * el viernes con Raulito; a los demás, por la bodega de Guatemala, donde lo recogen el mismo día o al siguiente.
 * `ready`: si ya se sabe para cuándo lo promete el laboratorio.
 */
export function tentative(country: string, requested: string, ready = addWorkdays(requested, LAB_DAYS)): Tentative {
  if (country === "GT") return { country, ready, leaves: null, from: ready, to: addWorkdays(ready, 1) };
  const t = TRANSIT_DAYS[country] ?? { min: DEFAULT_TRANSIT_DAYS, max: DEFAULT_TRANSIT_DAYS };
  if (country === "HN") {
    const leaves = fridayPickup(ready);
    return { country, ready, leaves, from: addDays(leaves, t.min), to: addDays(leaves, t.max) };
  }
  const first = addWorkdays(ready, 0), last = addWorkdays(ready, PICKUP_DAYS - 1);
  return { country, ready, leaves: last, from: addDays(first, t.min), to: addDays(last, t.max) };
}
