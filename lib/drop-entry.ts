// Entrada del inventario en Drop. Cuando una bodega cuenta lo que recibió (un traslado o una entrega del
// laboratorio), Miranova ingresa esas unidades en la cuenta de Drop del país. Aquí se decide a qué cuenta entra
// cada recepción, se empareja con las entradas de mercadería que registra Drop (sus movimientos de stock) y se
// arma el aviso de las 2 horas: recibido y Drop todavía no lo muestra. Puro: sin base de datos ni Next, para
// usarlo en servidor, en el navegador y en pruebas.

import { DROP_MATCH_SHARE } from "./imports.ts";
import { productKey, type Restock } from "./inventory.ts";
import { suppliesDrop } from "./product-surge.ts";
import type { TransferItem, TransferPoint } from "./transfers.ts";

/** Horas desde que la bodega registró su conteo hasta que se avisa que Drop no muestra la entrada. */
export const DROP_ENTRY_HOURS = 2;
/** Una entrada cuenta para una recepción desde que salió el traslado hasta estos días después de recibido. */
export const DROP_ENTRY_WINDOW_DAYS = 15;
/** Las recepciones más viejas que esto ya no avisan: se cierran a mano. */
export const DROP_ENTRY_RECENT_DAYS = 30;
/** Entradas del mismo producto con menos de esto entre una y otra son un solo ingreso (una por variante). */
const BURST_MS = 2 * 3_600_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Una cuenta de Drop que recibe inventario (activa, no solo de catálogo). */
export type DropAccount = { id: string; name: string; country: string };

/**
 * La cuenta de Drop a la que entra lo que recibe una bodega: la de su país, si la bodega abastece a Drop (las
 * de Miranova). Lo que recibe una bodega de Mireva no entra a Drop: null.
 */
export function dropAccountFor(point: Pick<TransferPoint, "accounts" | "country">, accounts: readonly DropAccount[]): DropAccount | null {
  if (!suppliesDrop(point.accounts, point.country)) return null;
  return accounts.find((a) => a.country === point.country) ?? null;
}

export type CatalogProduct = { external_id: string; name: string; sku: string | null; code?: string | null };

const norm = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * Los productos de la cuenta de destino que corresponden a una línea: el mismo si salió de ese catálogo; si
 * salió del de otro país (o se escribió a mano), el que tiene el mismo nombre y, si no, el mismo SKU. Van
 * también sus duplicados: en Drop a veces el mismo producto se crea dos veces con el mismo nombre y el
 * inventario se ingresa en el nuevo (pasó con los bóxers en El Salvador), así que una entrada en cualquiera
 * de los dos cuenta. Vacío: ese producto todavía no está en Drop de ese país.
 */
export function destProducts(
  line: Pick<TransferItem, "name" | "sku" | "account_id" | "product_external_id"> & { variant?: string | null },
  account: Pick<DropAccount, "id">,
  catalog: readonly CatalogProduct[],
): string[] {
  const named = (name: string) => (name.length >= 4 ? catalog.filter((p) => norm(p.name) === name).map((p) => p.external_id).sort() : []);
  // un producto del catálogo con todos los que se llaman igual
  const family = (id: string) => {
    const p = catalog.find((x) => x.external_id === id);
    const same = p ? named(norm(p.name)) : [];
    return same.length ? same : [id];
  };
  if (line.account_id === account.id && line.product_external_id) return family(line.product_external_id);
  const byName = named(norm(line.name));
  if (byName.length) return byName;
  // el SKU de una variante ("Negro-XL") no es el del producto: solo sirve el de una línea sin variante
  const sku = line.variant ? "" : line.sku?.trim().toLowerCase() ?? "";
  if (!sku) return [];
  const bySku = catalog.filter((p) => [p.sku, p.code].some((v) => v && v.trim().toLowerCase() === sku));
  return bySku.length === 1 ? family(bySku[0].external_id) : [];
}

/** Un producto de una recepción: lo que hay que ingresar en Drop (sus variantes sumadas). */
export type EntryLine = {
  name: string;
  /** El producto en la cuenta de Drop del destino (y sus duplicados con el mismo nombre); vacío: todavía no está en ese catálogo. */
  products: string[];
  /** Unidades buenas que contó la bodega. */
  units: number;
  /** Por variante ("L", "XL"…), si las tiene. */
  variants: { label: string; units: number }[];
};

type CountedItem = Pick<TransferItem, "name" | "sku" | "account_id" | "product_external_id" | "received_qty" | "damaged_qty"> & { variant?: string | null };

/**
 * Lo que hay que ingresar en Drop de lo que recibió una bodega: las unidades buenas (recibidas menos dañadas)
 * de cada producto, con sus variantes sumadas. Lo que no llegó o llegó todo dañado no cuenta.
 */
export function entryLines(items: readonly CountedItem[], account: Pick<DropAccount, "id">, catalog: readonly CatalogProduct[]): EntryLine[] {
  const out = new Map<string, EntryLine>();
  for (const i of items) {
    const units = i.received_qty === null ? 0 : Math.max(0, i.received_qty - i.damaged_qty);
    if (units <= 0) continue;
    const products = destProducts(i, account, catalog);
    const key = products.length ? products.join("|") : `name:${norm(i.name)}`;
    const line = out.get(key) ?? { name: i.name, products, units: 0, variants: [] };
    line.units += units;
    if (i.variant) line.variants.push({ label: i.variant, units });
    out.set(key, line);
  }
  return [...out.values()];
}

/**
 * De las unidades buenas que la bodega de Guatemala recibió de una entrega del laboratorio, cuántas entran a
 * Drop de Guatemala: lo repartido a esa cuenta que no entró ya con entregas anteriores. Lo demás sigue viaje a
 * otros países y entra a Drop allá.
 */
export function hubEntryUnits(allocated: number, earlier: readonly number[], good: number): number {
  const left = Math.max(0, allocated - earlier.reduce((a, b) => a + b, 0));
  return Math.max(0, Math.min(good, left));
}

/** Una recepción que debe entrar a Drop. */
export type EntryReception = {
  /** "tr:<traslado>:<bodega>" o "lab:<entrega>". */
  key: string;
  kind: "transfer" | "lab";
  /** TR-2026-018 u OP-2026-001. */
  code: string;
  href: string;
  /** La bodega que recibió. */
  place: string;
  country: string;
  /** La cuenta de Drop que debe registrar la entrada; null: lo de esa bodega no entra a Drop. */
  account_id: string | null;
  account: string | null;
  /** Desde cuándo cuenta una entrada: la salida del traslado (ISO). */
  since: string;
  /** Cuándo registró la bodega su conteo (ISO). */
  received_at: string;
  /** Marcada como ingresada en Drop (a mano o sola). */
  stocked_at: string | null;
  /** Cuándo registró Drop la entrada, si el panel ya la vio, y de cuántas unidades. */
  seen_at: string | null;
  seen_units: number | null;
  lines: EntryLine[];
};

/** Unidades buenas que deben entrar a Drop. */
export const entryUnits = (r: Pick<EntryReception, "lines">) => r.lines.reduce((t, l) => t + l.units, 0);

/** ¿Hay algo que ingresar? La bodega abastece a Drop y recibió unidades buenas. */
export const needsEntry = (r: Pick<EntryReception, "account_id" | "lines">) => !!r.account_id && entryUnits(r) > 0;

/** ¿Sigue esperando su entrada? Hay algo que ingresar, nadie la marcó y Drop todavía no la muestra. */
export const awaitsEntry = (r: Pick<EntryReception, "account_id" | "lines" | "stocked_at" | "seen_at">) => needsEntry(r) && !r.stocked_at && !r.seen_at;

/** Un ingreso en Drop: una entrada o varias seguidas del mismo producto (una por variante). */
export type Burst = { first: string; at: string; units: number };

/** Junta las entradas seguidas de un producto en ingresos, del más viejo al más nuevo. */
export function entryBursts(entries: readonly Restock[]): Burst[] {
  const out: Burst[] = [];
  for (const e of [...entries].filter((x) => x.units > 0).sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
    const last = out.at(-1);
    if (last && Date.parse(e.at) - Date.parse(last.at) <= BURST_MS) {
      last.at = e.at;
      last.units += e.units;
    } else out.push({ first: e.at, at: e.at, units: e.units });
  }
  return out;
}

/** Cómo va un producto frente a Drop. */
export type LineState =
  | { kind: "in"; units: number; at: string } // Drop registró la entrada (de cuántas y cuándo)
  | { kind: "missing" } // Drop todavía no la muestra
  | { kind: "unlinked" }; // el producto todavía no está en Drop de ese país

export type EntryCheck = {
  lines: (EntryLine & { state: LineState })[];
  /** Unidades buenas que deben entrar. */
  expected: number;
  /** Unidades que Drop registró (de los productos que ya entraron). */
  seen: number;
  /** La última entrada. */
  at: string | null;
  /** Productos que faltan: sin entrada, o que todavía no están en Drop. */
  pending: number;
  /** Unidades buenas de esos productos: lo que falta ingresar. */
  pending_units: number;
  /** Todos los productos entraron. */
  done: boolean;
};

/**
 * Empareja cada recepción con los ingresos que registró Drop (clave `cuenta:producto` → entradas). Un ingreso
 * cierra una sola recepción, la más vieja a la que le sirve: debe ser de después de que salió el traslado, de
 * no más de 15 días después de recibido, y traer al menos la mitad de lo que contó la bodega (los ajustes
 * chicos de stock no cuentan).
 */
export function checkEntries(receptions: readonly EntryReception[], entries: ReadonlyMap<string, readonly Restock[]>): Map<string, EntryCheck> {
  const states = new Map<string, LineState>();
  const id = (r: EntryReception, n: number) => `${r.key}#${n}`;
  // por producto, las recepciones de la más vieja a la más nueva
  const byProduct = new Map<string, { r: EntryReception; n: number; line: EntryLine }[]>();
  for (const r of receptions) {
    r.lines.forEach((line, n) => {
      if (!r.account_id || !line.products.length) return void states.set(id(r, n), { kind: "unlinked" });
      const key = `${r.account_id}:${line.products.join("|")}`;
      byProduct.set(key, [...(byProduct.get(key) ?? []), { r, n, line }]);
    });
  }
  for (const list of byProduct.values()) {
    // las entradas del producto y de sus duplicados, juntas
    const { r: first, line: head } = list[0];
    const bursts = entryBursts(head.products.flatMap((p) => entries.get(productKey(first.account_id!, p)) ?? []));
    const used = new Set<number>();
    list.sort((a, b) => Date.parse(a.r.since) - Date.parse(b.r.since) || Date.parse(a.r.received_at) - Date.parse(b.r.received_at) || a.r.key.localeCompare(b.r.key));
    for (const { r, n, line } of list) {
      const from = Date.parse(r.since);
      const until = Date.parse(r.received_at) + DROP_ENTRY_WINDOW_DAYS * DAY;
      const min = Math.max(1, Math.ceil(line.units * DROP_MATCH_SHARE));
      const k = bursts.findIndex((b, i) => !used.has(i) && Date.parse(b.first) >= from && Date.parse(b.first) <= until && b.units >= min);
      if (k < 0) {
        states.set(id(r, n), { kind: "missing" });
        continue;
      }
      used.add(k);
      states.set(id(r, n), { kind: "in", units: bursts[k].units, at: bursts[k].at });
    }
  }
  const out = new Map<string, EntryCheck>();
  for (const r of receptions) {
    const lines = r.lines.map((line, n) => ({ ...line, state: states.get(id(r, n)) ?? ({ kind: "missing" } as LineState) }));
    const ins = lines.flatMap((l) => (l.state.kind === "in" ? [l.state] : []));
    out.set(r.key, {
      lines,
      expected: entryUnits(r),
      seen: ins.reduce((t, s) => t + s.units, 0),
      at: ins.map((s) => s.at).sort().at(-1) ?? null,
      pending: lines.length - ins.length,
      pending_units: lines.filter((l) => l.state.kind !== "in").reduce((t, l) => t + l.units, 0),
      done: lines.length > 0 && ins.length === lines.length,
    });
  }
  return out;
}

/** "hace 40 min", "hace 3 h" o "hace 2 días". */
export function agoText(from: string, now: number): string {
  const ms = Math.max(0, now - Date.parse(from));
  if (ms < HOUR) return `hace ${Math.max(1, Math.round(ms / 60_000))} min`;
  if (ms < 2 * DAY) return `hace ${Math.floor(ms / HOUR)} h`;
  const days = Math.floor(ms / DAY);
  return `hace ${days} días`;
}

/** Pasaron las 2 horas desde que se recibió. */
export const entryOverdue = (receivedAt: string, now: number) => now - Date.parse(receivedAt) >= DROP_ENTRY_HOURS * HOUR;

/** Todavía se avisa: se recibió hace menos de 30 días. */
export const entryRecent = (receivedAt: string, now: number) => now - Date.parse(receivedAt) <= DROP_ENTRY_RECENT_DAYS * DAY;

/** En qué va una recepción frente a Drop, para la lista y las páginas. */
export type EntryStatus = "none" | "stocked" | "seen" | "late" | "waiting";

/**
 * - none: nada que ingresar (esa bodega no abastece a Drop, o no llegó nada bueno).
 * - stocked: marcada como ingresada en Drop.
 * - seen: Drop registró la entrada y después se quitó la marca (para que la bodega corrija su conteo).
 * - late: recibida hace más de 2 horas y Drop no la muestra.
 * - waiting: recibida hace menos de 2 horas.
 */
export function entryStatus(r: Pick<EntryReception, "account_id" | "lines" | "stocked_at" | "seen_at" | "received_at">, now: number): EntryStatus {
  if (!needsEntry(r)) return "none";
  if (r.stocked_at) return "stocked";
  if (r.seen_at) return "seen";
  return entryOverdue(r.received_at, now) ? "late" : "waiting";
}

const n = (v: number) => v.toLocaleString("en-US");

/** "+25 u. de más" o "4 u. de menos" frente a lo que contó la bodega; null si coincide. */
export function diffText(seen: number, expected: number): string | null {
  if (seen === expected) return null;
  return seen > expected ? `${n(seen - expected)} u. de más` : `${n(expected - seen)} u. de menos`;
}

/** Para el historial: "Drop registró la entrada de 200 u. en Bodega Alex El Salvador (la bodega contó 204)". */
export function entryNote(place: string, check: Pick<EntryCheck, "seen" | "expected">): string {
  return `Drop registró la entrada de ${n(check.seen)} u. en ${place}${check.seen === check.expected ? "" : ` (la bodega contó ${n(check.expected)})`}`;
}

/** Una recepción que lleva más de 2 horas sin entrar a Drop, lista para el aviso de Inicio y los correos. */
export type LateEntry = {
  key: string;
  kind: "transfer" | "lab" | "import";
  code: string;
  href: string;
  place: string;
  country: string;
  /** La cuenta de Drop donde hay que ingresarlo. */
  account: string | null;
  units: number;
  received_at: string;
};

/** Las que ya pasaron las 2 horas (y no son de hace más de 30 días), de la que más lleva esperando a la que menos. */
export function lateEntries(list: readonly LateEntry[], now: number): LateEntry[] {
  return list
    .filter((l) => entryOverdue(l.received_at, now) && entryRecent(l.received_at, now))
    .sort((a, b) => Date.parse(a.received_at) - Date.parse(b.received_at) || a.code.localeCompare(b.code));
}

/** "TR-2026-018: 204 u. recibidas hace 3 h sin entrar a Drop". */
export const lateEntryTitle = (l: Pick<LateEntry, "code" | "units" | "received_at">, now: number) =>
  `${l.code}: ${n(l.units)} u. recibidas ${agoText(l.received_at, now)} sin entrar a Drop`;

/**
 * Países donde la bodega que abastece a Drop es de Drop y no propia: Honduras (San Pedro Sula, con Mario) y
 * Guatemala (con Dannis). Ahí, después de ingresar el inventario, Drop tiene que aprobarlo, y hay que llamar
 * para que lo hagan: sin la llamada pueden tardar días en habilitar el stock.
 */
export const DROP_APPROVAL_COUNTRIES: readonly string[] = ["HN", "GT"];

/** ¿Ese inventario necesita que Drop lo apruebe? Entra a Drop y la bodega es de Drop. */
export const needsDropApproval = (r: { country: string; account_id?: string | null; account?: string | null }) =>
  DROP_APPROVAL_COUNTRIES.includes(r.country) && !!(r.account_id ?? r.account);

/** ¿Lo que recibe esa bodega lo tiene que aprobar Drop? La bodega abastece a Drop y es de Drop (Honduras, Guatemala). */
export const pointNeedsDropApproval = (point: Pick<TransferPoint, "accounts" | "country">) =>
  DROP_APPROVAL_COUNTRIES.includes(point.country) && suppliesDrop(point.accounts, point.country);

/** Lo que se le dice a quien recibe en una bodega de Drop: Miranova ingresa el inventario y lo llama para que lo apruebe. */
export const DROP_APPROVAL_FOR_BODEGA = "Miranova ingresa este inventario en Drop y te llama para que lo apruebes. Apruébalo en cuanto te llamen: mientras no lo apruebes, ese stock no se puede vender.";

/** El paso que no se ve en Drop: llamar para que lo aprueben. */
export const DROP_APPROVAL_NOTE = "Después de ingresarlo, llama a Drop para que lo aprueben: sin la llamada pueden tardar días en habilitar el stock";

/** Qué hacer: ingresarlas en Drop (y, donde la bodega es de Drop, llamar para que lo aprueben); si ya se hizo, el panel lo marca solo (o se marca a mano). */
export function lateEntryAction(l: Pick<LateEntry, "kind" | "place" | "account" | "country">): string {
  const where = l.account ? ` en ${l.account}` : " en Drop";
  const call = needsDropApproval(l) ? `. ${DROP_APPROVAL_NOTE}` : "";
  if (l.kind === "import") return `${l.place} ya la contó. Ingrésala${where}; cuando Drop registre la entrada de todos sus productos se marca sola, o márcala tú como "Ingresado en Drop"${call}`;
  return `${l.place} ya contó. Ingresa esas unidades${where}; cuando Drop registre la entrada se marca sola, o márcala tú si ya está${call}`;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * El correo de las 2 horas: las recepciones que acaban de pasar el plazo sin entrar a Drop. Se manda una sola
 * vez por recepción; después siguen en Inicio y en el correo de la mañana hasta que entren.
 */
export function lateEntryEmail(list: readonly LateEntry[], link: string, now: number): { subject: string; html: string; text: string } {
  const url = `${link.replace(/\/$/, "")}/imports/ingresos`;
  const one = list[0];
  const subject = list.length === 1
    ? `Falta ingresar en Drop · ${one.code} (${one.place})`
    : `Falta ingresar en Drop · ${list.length} recepciones`;
  const items = list.map((l) => ({
    name: `${l.code} · ${l.place}`,
    act: `${n(l.units)} u. recibidas ${agoText(l.received_at, now)}`,
    meta: `${lateEntryAction(l)}.`,
  }));
  const html = `<!doctype html><html lang="es"><body style="margin:0;padding:0;background:#f6f8fa;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0a2540">
<div style="max-width:640px;margin:0 auto;padding:24px 16px">
<p style="margin:0 0 4px;font-size:13px;color:#5f6b7a">Miranova · Abastecimiento · Entrada a Drop</p>
<h1 style="margin:0 0 6px;font-size:22px;line-height:1.3">Falta ingresar en Drop</h1>
<p style="margin:0 0 20px;font-size:14px;color:#425466">${list.length === 1 ? "Una bodega registró su conteo" : `${list.length} bodegas registraron su conteo`} hace más de ${DROP_ENTRY_HOURS} horas y Drop todavía no muestra la entrada.</p>
<div style="background:#ffffff;border:1px solid #e3e8ee;border-radius:10px;margin:0 0 16px;overflow:hidden">
${items.map((it, i) => `<div style="padding:12px 16px;${i ? "border-top:1px solid #eef1f4;" : ""}">
<p style="margin:0;font-size:14px;font-weight:600">${esc(it.name)}</p>
<p style="margin:2px 0 0;font-size:14px;color:#0a2540"><strong>${esc(it.act)}</strong></p>
<p style="margin:2px 0 0;font-size:13px;color:#5f6b7a">${esc(it.meta)}</p>
</div>`).join("\n")}
</div>
<p style="margin:20px 0 8px"><a href="${esc(url)}" style="display:inline-block;background:#635bff;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;padding:10px 16px;border-radius:8px">Ver qué falta ingresar</a></p>
<p style="margin:16px 0 0;font-size:12px;color:#8792a2">Este aviso llega una sola vez por recepción. Mientras no entre a Drop, sigue en Inicio y en el correo de la mañana.</p>
</div></body></html>`;
  const text = [
    "Falta ingresar en Drop",
    `${list.length === 1 ? "Una bodega registró su conteo" : `${list.length} bodegas registraron su conteo`} hace más de ${DROP_ENTRY_HOURS} horas y Drop todavía no muestra la entrada.`,
    "",
    ...items.map((it) => `- ${it.name}: ${it.act}. ${it.meta}`),
    "",
    `Ver qué falta ingresar: ${url}`,
  ].join("\n");
  return { subject, html, text };
}
