// Cerrar una solicitud que ya entró a Drop sin haber pasado por el recorrido del panel (se pidió por fuera, o es de
// antes). La prueba son las entradas de mercadería que Drop registró: con eso la cierra cualquiera que lleve
// Solicitudes, sin ponerla a mano. Sin base de datos ni Next: sirve en servidor, cliente y pruebas.

import type { RequestLine } from "./store-requests.ts";

/** Una entrada de mercadería en Drop de un producto que puede ser el de la solicitud. */
export type DropEntry = { key: string; country: string; product: string; at: string; units: number; /** Otra solicitud que ya se cerró con esta entrada. */ used_by: string | null };

/** Lo que tiene que haber entrado: por país si la solicitud está repartida; si no, el total en cualquiera de los suyos. */
export type CloseNeed = { product: string; country: string | null; units: number };

/** El laboratorio a veces entrega unas pocas menos: con el 90% ya se da por entrada. */
export const CLOSE_RATIO = 0.9;
export const enough = (need: number, got: number) => got > 0 && got >= Math.floor(need * CLOSE_RATIO);

export const entryKey = (e: { account_id: string; external_id: string; at: string; units: number }) => `${e.account_id}|${e.external_id}|${e.at}|${e.units}`;

export function closeNeeds(lines: readonly Pick<RequestLine, "product" | "quantity" | "byCountry">[]): CloseNeed[] {
  return lines.flatMap((l): CloseNeed[] => {
    const split = Object.entries(l.byCountry).filter(([, n]) => n > 0);
    return split.reduce((s, [, n]) => s + n, 0) >= l.quantity ? split.map(([country, units]) => ({ product: l.product, country, units })) : [{ product: l.product, country: null, units: l.quantity }];
  });
}

export type CloseGroup = CloseNeed & { entries: DropEntry[] };

/** Las entradas que ya vienen marcadas: las libres, de la más vieja a la más nueva, hasta cubrir lo pedido. */
export function suggested(g: CloseGroup): string[] {
  const out: string[] = [];
  let got = 0;
  for (const e of [...g.entries].filter((x) => !x.used_by).sort((a, b) => a.at.localeCompare(b.at))) {
    if (enough(g.units, got)) break;
    out.push(e.key);
    got += e.units;
  }
  return enough(g.units, got) ? out : [];
}

const n = (v: number) => v.toLocaleString("en-US");
const day = (at: string) => new Date(at).toLocaleDateString("es-HN", { day: "numeric", month: "short", timeZone: "America/Tegucigalpa" }).replace(/\./g, "");

/** Revisa lo elegido contra lo que de verdad entró a Drop. `note` es lo que queda escrito en la solicitud. */
export function cleanClose(groups: readonly CloseGroup[], picked: readonly string[], countryName: (c: string) => string): { ok: true; keys: string[]; note: string } | { ok: false; msg: string } {
  const chosen = new Set(picked);
  const keys = new Set<string>();
  const parts: string[] = [];
  for (const g of groups) {
    const mine = g.entries.filter((e) => chosen.has(e.key));
    const where = g.country ? ` en ${countryName(g.country)}` : "";
    const taken = mine.find((e) => e.used_by);
    if (taken) return { ok: false, msg: `La entrada del ${day(taken.at)} ya se usó para cerrar la solicitud de ${taken.used_by}.` };
    const got = mine.reduce((s, e) => s + e.units, 0);
    if (!mine.length) return { ok: false, msg: `Elige la entrada de «${g.product}»${where}.` };
    if (!enough(g.units, got)) return { ok: false, msg: `De «${g.product}»${where} pidieron ${n(g.units)} u. y solo elegiste ${n(got)}. Si falta una parte, la solicitud sigue abierta.` };
    for (const e of mine) {
      keys.add(e.key);
      parts.push(`${n(e.units)} u. de «${e.product}» en ${countryName(e.country)} el ${day(e.at)}`);
    }
  }
  if (!keys.size) return { ok: false, msg: "Elige la entrada de Drop." };
  return { ok: true, keys: [...keys], note: `entró a Drop: ${parts.join("; ")}` };
}
