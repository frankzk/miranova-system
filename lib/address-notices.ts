// Avisos de direcciones incompletas a cada tienda por su grupo de WhatsApp, antes de que la paquetera recoja el
// pedido: qué pedidos van y el texto del mensaje. Sin base de datos ni Next, para probarlo.
//   · Por WhatsApp van las rojas (lib/address-check.ts) y las que tienen una dirección mejor de un pedido que el
//     mismo cliente ya recibió (lib/address-history.ts); las demás amarillas se ven en el panel.
//   · Esa dirección anterior puede ser de otra tienda: se manda sin decir de cuál.
//   · Cada pedido se avisa una sola vez. Si la tienda la corrige en Drop, sale de la lista con la sincronización.
// Las tiendas del mismo contacto comparten grupo: un solo mensaje, como en los avisos de Problemas en gestión.

import { addressForMessage, checkAddress, goodExample, missingLabels, type AddressCheck } from "./address-check.ts";
import type { CustomerHistory } from "./address-history.ts";
import { countryByCode } from "./countries.ts";
import { greetingName, webGroupUrl, type NoticeStore, type StoreGroup } from "./problem-notices.ts";

/** Pedidos creados en estos días: los más viejos sin despachar esperan por otra cosa. */
export const ADDRESS_DAYS = 30;
/** Máximo de pedidos por mensaje; los demás van en el siguiente. */
export const ADDRESS_MAX = 15;

export type AddressOrder = {
  id: string;
  account_id: string;
  store_id: string;
  store_name: string;
  country: string;
  external_id: string;
  tracking_number: string | null;
  ordered_at: string;
  city: string | null;
  address: string | null;
  reference_point: string | null;
};

export type AddressLine = AddressOrder & { check: AddressCheck; missing: string[]; notified_at: string | null; history: CustomerHistory | null };

export type AddressGroup = {
  /** "c:<contacto>" o "s:<cuenta>|<tienda>" si la tienda no tiene contacto. */
  key: string;
  contact_id: string | null;
  title: string;
  stores: NoticeStore[];
  owner_name: string | null;
  group_url: string | null;
  group_name: string | null;
  web_url: string | null;
  /** Rojas y amarillas, de la más nueva a la más vieja. */
  red: AddressLine[];
  yellow: AddressLine[];
  /** Las que van en el mensaje de ahora (sin avisar todavía). */
  pending: AddressLine[];
  /** Las que faltan por avisar y no caben en este mensaje. */
  more: number;
  /** null si no hay nada que avisar. */
  message: string | null;
};

const storeKey = (o: { account_id: string; store_id: string }) => `${o.account_id}|${o.store_id}`;
const countryName = (code: string) => countryByCode(code)?.name ?? code;
const listText = (items: string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} y ${items[items.length - 1]}`);

const byStore = (a: AddressLine, b: AddressLine) =>
  a.country.localeCompare(b.country) || a.store_name.localeCompare(b.store_name, "es") || b.ordered_at.localeCompare(a.ordered_at) || a.external_id.localeCompare(b.external_id);

export function addressMessage(g: { owner_name: string | null; pending: AddressLine[]; more: number }): string {
  const name = greetingName(g.owner_name);
  const one = g.pending.length === 1;
  const lines = [
    `¡Hola${name ? `, ${name}` : ""}! Buen día, ¿cómo estás? 😊`,
    one
      ? "Este pedido tiene la *dirección incompleta*. Corrígela en Drop hoy, antes de que salga a ruta. 📦"
      : "Estos pedidos tienen la *dirección incompleta*. Corrígelas en Drop hoy, antes de que salgan a ruta. 📦",
    "",
  ];
  let store = "";
  const countries: string[] = [];
  for (const o of [...g.pending].sort(byStore)) {
    if (storeKey(o) !== store) {
      store = storeKey(o);
      lines.push(`📍 *${countryName(o.country)}* · ${o.store_name}`);
      if (!countries.includes(o.country)) countries.push(o.country);
    }
    lines.push(`📦 Pedido: ${o.external_id}`, `Dice: ${addressForMessage(o.address)}`, `❗ Falta: ${listText(o.missing)}`);
    if (o.history?.previous) lines.push(`💡 Ya recibió antes en: ${addressForMessage(o.history.previous.text, 180)}`);
    lines.push("");
  }
  if (g.more) lines.push(`Hay ${g.more} más: te ${g.more === 1 ? "lo" : "los"} mandamos en el próximo aviso.`, "");
  if (g.pending.some((o) => o.history?.previous)) lines.push("Donde dice 💡, confirma con tu cliente que sigue ahí y pon esa dirección en Drop.", "");
  lines.push("✅ *Ejemplo completo:*", ...countries.map((c) => (countries.length > 1 ? `${countryName(c)}: ${goodExample(c)}` : goodExample(c))), "");
  if (g.pending.some((o) => o.tracking_number)) lines.push("Si Drop ya no te deja cambiarla, mándanos aquí la dirección correcta.", "");
  lines.push("¡Gracias! Así llegan más pedidos. 💙");
  return lines.join("\n");
}

/** Se avisa por WhatsApp: muy incompleta, o ya sabemos una dirección mejor del cliente. */
export const toNotify = (o: AddressLine) => o.check.level === "red" || Boolean(o.history?.previous);

/** Direcciones por corregir, una tarjeta por grupo: primero las que tienen algo que avisar. */
export function buildAddressNotices(input: {
  orders: readonly AddressOrder[];
  /** Cuándo se avisó cada pedido (id → ISO). */
  notified: ReadonlyMap<string, string>;
  /** Lo que se sabe del cliente de cada pedido (id → historial). */
  history?: ReadonlyMap<string, CustomerHistory>;
  /** Contacto por tienda ("cuenta|tienda"). */
  contacts: ReadonlyMap<string, StoreGroup>;
  now: number;
}): AddressGroup[] {
  const from = input.now - ADDRESS_DAYS * 86_400_000;
  const by = new Map<string, AddressGroup>();
  for (const o of input.orders) {
    const at = Date.parse(o.ordered_at);
    if (!Number.isFinite(at) || at < from) continue;
    const check = checkAddress(o);
    if (check.level === "ok") continue;
    const contact = input.contacts.get(storeKey(o)) ?? null;
    const key = contact ? `c:${contact.contact_id}` : `s:${storeKey(o)}`;
    let g = by.get(key);
    if (!g) {
      g = {
        key, contact_id: contact?.contact_id ?? null, title: "", stores: [], owner_name: contact?.owner_name ?? null, group_url: contact?.group_url ?? null,
        group_name: contact?.group_name?.trim() || null, web_url: webGroupUrl(contact?.group_code ?? null), red: [], yellow: [], pending: [], more: 0, message: null,
      };
      by.set(key, g);
    }
    if (!g.stores.some((s) => storeKey(s) === storeKey(o))) g.stores.push({ account_id: o.account_id, store_id: o.store_id, name: o.store_name, country: o.country });
    g[check.level].push({ ...o, check, missing: missingLabels(check, o.country), notified_at: input.notified.get(o.id) ?? null, history: input.history?.get(o.id) ?? null });
  }
  const newest = (a: AddressLine, b: AddressLine) => b.ordered_at.localeCompare(a.ordered_at) || a.external_id.localeCompare(b.external_id);
  const all = [...by.values()].map((g) => {
    g.red.sort(newest);
    g.yellow.sort(newest);
    g.stores.sort((a, b) => a.country.localeCompare(b.country) || a.name.localeCompare(b.name, "es"));
    g.title = g.stores.map((s) => s.name).filter((n, i, a) => a.indexOf(n) === i).join(" · ");
    const todo = [...g.red, ...g.yellow].filter((o) => toNotify(o) && !o.notified_at).sort(newest);
    g.pending = todo.slice(0, ADDRESS_MAX);
    g.more = todo.length - g.pending.length;
    if (g.pending.length) g.message = addressMessage(g);
    return g;
  });
  const todo = (g: AddressGroup) => g.pending.length + g.more;
  return all.sort((a, b) => todo(b) - todo(a) || b.red.length - a.red.length || b.yellow.length - a.yellow.length || a.title.localeCompare(b.title, "es"));
}
