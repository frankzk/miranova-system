// Lo que ya se sabe del cliente de un pedido con la dirección incompleta, por sus pedidos anteriores en
// cualquier tienda: si recibió, si no, y la mejor dirección en la que recibió. Sin base de datos ni Next.
//   · El historial va por teléfono, en el mismo país.
//   · La dirección anterior se usa solo si es la misma persona: mismo teléfono, mismo municipio y un nombre o
//     apellido en común. Así no se manda la dirección de otro que usó ese teléfono.

import { checkAddress, fullAddress, plain, type AddressFields } from "./address-check.ts";

export type PastOrder = AddressFields & {
  id: string;
  country: string;
  customer_phone: string | null;
  customer_name: string | null;
  ordered_at: string | null;
  delivered: boolean;
};

export type CustomerHistory = {
  /** Pedidos anteriores del mismo teléfono, entregados y no entregados. */
  delivered: number;
  failed: number;
  /** La mejor dirección en la que ya recibió, si es mejor que la del pedido. */
  previous: { text: string; ordered_at: string } | null;
};

type Order = AddressFields & { id: string; country: string; ordered_at: string; customer_phone: string | null; customer_name: string | null };

/** Una dirección con esto de más cuenta como mejor aunque traiga los mismos datos. */
const MORE_WORDS = 4;

const names = (s: string | null) => new Set(plain(s ?? "").split(/[^a-z]+/).filter((w) => w.length >= 3 && !["del", "las", "los"].includes(w)));
const samePerson = (a: Order, b: PastOrder) => {
  const city = plain(a.city ?? "");
  if (!city || city !== plain(b.city ?? "")) return false;
  const mine = names(a.customer_name);
  return [...names(b.customer_name)].some((n) => mine.has(n));
};

/** Historial de cada pedido que tiene alguno (id → historial). */
export function customerHistory(orders: readonly Order[], past: readonly PastOrder[]): Map<string, CustomerHistory> {
  const byPhone = new Map<string, PastOrder[]>();
  for (const p of past) {
    if (!p.customer_phone) continue;
    const k = `${p.country}|${p.customer_phone}`;
    byPhone.set(k, [...(byPhone.get(k) ?? []), p]);
  }
  const out = new Map<string, CustomerHistory>();
  for (const o of orders) {
    const before = (byPhone.get(`${o.country}|${o.customer_phone}`) ?? []).filter((p) => p.id !== o.id && p.ordered_at && Date.parse(p.ordered_at) < Date.parse(o.ordered_at));
    if (!before.length) continue;
    const now = checkAddress(o);
    const better = before
      .filter((p) => p.delivered && samePerson(o, p))
      .map((p) => ({ p, check: checkAddress(p) }))
      .filter(({ check }) => !check.pickup && check.level !== "red" && check.missing.length <= now.missing.length)
      .filter(({ check }) => check.missing.length < now.missing.length || check.words >= now.words + MORE_WORDS)
      .sort((a, b) => a.check.missing.length - b.check.missing.length || Date.parse(b.p.ordered_at!) - Date.parse(a.p.ordered_at!))[0]?.p;
    out.set(o.id, {
      delivered: before.filter((p) => p.delivered).length,
      failed: before.filter((p) => !p.delivered).length,
      previous: better ? { text: fullAddress(better), ordered_at: better.ordered_at! } : null,
    });
  }
  return out;
}
