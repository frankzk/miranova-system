// Consultas de un grupo de WhatsApp de tiendas: qué grupo es y qué se le puede contestar de un pedido.
// El pedido solo sale si es de una tienda del contacto de ese grupo; si es de otra tienda o no existe, la
// respuesta es la misma, para no revelar nada. Sin base de datos ni Next, para probarlo.

import { countryByCode } from "./countries.ts";
import { LATE_DISPATCH_HOURS, lateDispatchCutoff } from "./status.ts";
import { parseWhatsappGroup } from "./store-contacts.ts";

export type GroupContact = { id: string; whatsapp_group_code: string | null; whatsapp_group_name?: string | null };

/** Nombre de un grupo para compararlo: sin tildes, mayúsculas, marcas invisibles ni espacios de más. */
export const groupNameKey = (s: string | null | undefined) =>
  (s ?? "").normalize("NFKD").replace(/[\p{M}\p{Cf}]/gu, "").toLocaleLowerCase("es").replace(/\s*\/\s*/g, "/").replace(/\s+/g, " ").trim();

export type GroupMatch<T> = { ok: true; contact: T } | { ok: false; reason: "unknown" | "ambiguous" };

/**
 * El contacto dueño de un grupo, por su enlace de invitación o por su nombre completo tal cual se ve en
 * WhatsApp. Nunca por una parte del nombre: con la duda, no hay grupo.
 */
export function matchGroup<T extends GroupContact>(input: string, contacts: readonly T[]): GroupMatch<T> {
  const link = parseWhatsappGroup(input);
  const name = groupNameKey(input);
  const found = link
    ? contacts.filter((c) => c.whatsapp_group_code === link.code)
    : name ? contacts.filter((c) => groupNameKey(c.whatsapp_group_name) === name) : [];
  if (found.length === 1) return { ok: true, contact: found[0] };
  return { ok: false, reason: found.length ? "ambiguous" : "unknown" };
}

/** Número de pedido, de Shopify o de guía tal cual lo escriben en el chat ("#1024", "fd49 123 148"), o null. */
export function orderNumber(input: string): string | null {
  const q = input.trim().replace(/^#/, "").replace(/[\s.]+/g, "").toUpperCase();
  return /^[A-Z0-9-]{3,40}$/.test(q) && /\d/.test(q) ? q : null;
}

export type GroupOrder = {
  account_id: string;
  store_id: string;
  store_name: string;
  country: string;
  external_id: string;
  status: string | null;
  status_code?: string | null;
  carrier: string | null;
  tracking_number: string | null;
  tracking_url: string | null;
  ordered_at: string | null;
  timeline?: unknown;
};

const key = (o: { account_id: string; store_id: string }) => `${o.account_id}|${o.store_id}`;

/** Solo los pedidos de las tiendas del grupo (cuenta + tienda, no el nombre: puede repetirse). */
export function ownOrders<T extends { account_id: string; store_id: string }>(orders: readonly T[], stores: readonly { account_id: string; store_id: string }[]): T[] {
  const mine = new Set(stores.map(key));
  return orders.filter((o) => mine.has(key(o)));
}

export const NOT_FOUND = "No encuentro ese pedido en tus tiendas. ¿Me confirmas el número? 🙏";

/** Desde cuándo está en su estado: el último paso de la línea de tiempo de Drop, si es ese estado. */
function stateSince(o: GroupOrder): string | null {
  let last: { at: number; same: boolean } | null = null;
  for (const e of Array.isArray(o.timeline) ? (o.timeline as { status?: unknown; label?: unknown; occurredAt?: unknown }[]) : []) {
    const at = Date.parse(String(e?.occurredAt ?? ""));
    if (!Number.isFinite(at) || (last && at < last.at)) continue;
    last = { at, same: (!!o.status_code && String(e.status ?? "") === o.status_code) || String(e.label ?? "") === o.status };
  }
  return last?.same ? new Date(last.at).toISOString() : null;
}

/** "30 de diciembre", en el día del país de la tienda. */
function dayText(iso: string | null, country: string): string | null {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return null;
  return new Intl.DateTimeFormat("es", { day: "numeric", month: "long", timeZone: countryByCode(country)?.timezone ?? "America/Tegucigalpa" }).format(t);
}

const httpUrl = (u: string | null) => (u && /^https:\/\/[^\s]+$/.test(u) ? u : null);

/** Lo único que sale de un pedido: ni monto, ni costo, ni productos, ni datos del cliente final. */
export function orderAnswer(o: GroupOrder) {
  const pais = countryByCode(o.country)?.name ?? o.country;
  const since = dayText(stateSince(o), o.country);
  const created = dayText(o.ordered_at, o.country);
  const url = httpUrl(o.tracking_url);
  const lines = [
    `📦 Pedido ${o.external_id} · ${o.store_name} (${pais})`,
    `Estado: *${o.status ?? "Sin estado"}*${since ? `, desde el ${since}` : ""}`,
    o.tracking_number ? `📄 Guía: ${o.tracking_number}${o.carrier ? ` (${o.carrier})` : ""}` : "📄 Todavía no tiene guía",
  ];
  if (created) lines.push(`🗓️ Creado el ${created}`);
  if (url) lines.push(`🔎 Seguimiento: ${url}`);
  return {
    data: { numero: o.external_id, tienda: o.store_name, pais, estado: o.status, en_ese_estado_desde: since, creado: created, paquetera: o.carrier, guia: o.tracking_number, seguimiento: url },
    text: lines.join("\n"),
  };
}

/** Respuesta para pegar en el grupo, con los pedidos ya filtrados por sus tiendas. */
export function groupReply(orders: readonly GroupOrder[]) {
  const answers = orders.map(orderAnswer);
  return { encontrado: answers.length > 0, respuesta: answers.length ? answers.map((a) => a.text).join("\n\n") : NOT_FOUND, pedidos: answers.map((a) => a.data) };
}

/** Días de pedidos que entran en el resumen de un grupo: los más viejos sin cerrar no son la pregunta del día. */
export const SUMMARY_DAYS = 60;
/** Números de pedidos con retraso que se dan por tienda; el resto se cuenta. */
export const LATE_LIST = 20;

export type SummaryOrder = Pick<GroupOrder, "account_id" | "store_id" | "store_name" | "country" | "external_id" | "ordered_at"> & { status_code: string | null };

type Step = "por_despachar" | "sin_recolectar" | "en_camino" | "con_problemas" | "por_verificar";

/**
 * Paso de un pedido abierto, dicho a la tienda. Con guía pero sin recolectar va aparte de "en camino": el panel
 * los junta en En tránsito, pero a la tienda no se le puede decir que va en camino lo que nadie ha recogido.
 */
const STEP: Record<string, Step> = {
  registered: "por_despachar", pending: "por_despachar",
  fulfilled: "sin_recolectar", "-1": "sin_recolectar", "1": "sin_recolectar",
  "2": "en_camino", "3": "en_camino", "12": "en_camino",
  "6": "con_problemas", pending_correction: "por_verificar",
};
export const OPEN_CODES = Object.keys(STEP);

/**
 * Cómo van los pedidos abiertos de un grupo, por país y tienda, con los que siguen sin salir (sin despachar o
 * con guía sin recolectar) pasadas las 36 horas. El motivo no sale de aquí: lo contesta una persona del equipo.
 */
export function groupSummary(orders: readonly SummaryOrder[], now = Date.now()) {
  const cutoff = lateDispatchCutoff(now).getTime();
  const stores = new Map<string, { tienda: string; pais: string; country: string; count: Record<Step, number>; late: { step: Step; id: string; at: number }[] }>();
  for (const o of orders) {
    const step = STEP[o.status_code ?? ""];
    if (!step) continue;
    let s = stores.get(key(o));
    if (!s) {
      s = { tienda: o.store_name, pais: countryByCode(o.country)?.name ?? o.country, country: o.country, count: { por_despachar: 0, sin_recolectar: 0, en_camino: 0, con_problemas: 0, por_verificar: 0 }, late: [] };
      stores.set(key(o), s);
    }
    s.count[step]++;
    const at = Date.parse(o.ordered_at ?? "");
    if ((step === "por_despachar" || step === "sin_recolectar") && at < cutoff) s.late.push({ step, id: o.external_id, at });
  }
  const rows = [...stores.values()].sort((a, b) => a.pais.localeCompare(b.pais, "es") || a.tienda.localeCompare(b.tienda, "es"));
  const blocks = rows.map(({ tienda, pais, country, count, late }) => {
    late.sort((a, b) => a.at - b.at);
    const delay = (step: Step) => {
      const l = late.filter((x) => x.step === step);
      return l.length ? ` (${l.length} con más de ${LATE_DISPATCH_HOURS} horas, desde el ${dayText(new Date(l[0].at).toISOString(), country)})` : "";
    };
    const lines = [
      `📍 *${pais}* · ${tienda}`,
      count.por_despachar && `⏳ Por despachar: ${count.por_despachar}${delay("por_despachar")}`,
      count.sin_recolectar && `📄 Con guía, sin recolectar todavía: ${count.sin_recolectar}${delay("sin_recolectar")}`,
      count.en_camino && `🚚 En camino: ${count.en_camino}`,
      count.con_problemas && `⚠️ Con problemas en gestión: ${count.con_problemas}`,
      count.por_verificar && `🔎 Por verificar: ${count.por_verificar}`,
    ];
    return {
      text: lines.filter(Boolean).join("\n"),
      data: { tienda, pais, ...count, con_retraso: late.length, pedidos_con_retraso: late.slice(0, LATE_LIST).map((x) => x.id) },
    };
  });
  const late = blocks.reduce((n, b) => n + b.data.con_retraso, 0);
  return {
    respuesta: blocks.length ? blocks.map((b) => b.text).join("\n\n") : "No tienes pedidos abiertos en este momento 🙌",
    con_retraso: late, avisar_al_equipo: late > 0, tiendas: blocks.map((b) => b.data),
  };
}
