// Abastecimiento › Solicitudes: la lista con «a quién le toca». Las que les tocan a Miranova van primero; las que
// esperan a otros, de la más atrasada a la menos; y se puede ver solo lo de una persona. Sin base de datos ni Next:
// sirve en servidor, cliente y pruebas.

import { MIRANOVA, type Journey, type StepId } from "./request-steps.ts";
import type { StoreRequest } from "./store-requests.ts";

export type BoardRow<T extends StoreRequest = StoreRequest> = {
  request: T;
  journey: Pick<Journey, "steps" | "current" | "since" | "open_ended">;
  /** A quién le toca (vacío: terminó, está en espera o descartada). */
  who: string[];
  whoText: string;
  late: boolean;
};

const step = (r: BoardRow): StepId | null => r.journey.current;
/** ¿Le toca a Miranova? */
export const isOurs = (r: Pick<BoardRow, "who">) => r.who.includes(MIRANOVA);

export type Board<T extends StoreRequest> = {
  ours: BoardRow<T>[];
  others: BoardRow<T>[];
  /** Personas con algo pendiente, con cuántas: Miranova primero y las demás por nombre. */
  people: { name: string; count: number }[];
  /** La persona elegida, si de verdad tiene algo. */
  person: string | null;
};

/** Reparte las solicitudes en curso entre las que les tocan a ustedes y las que esperan a otros. */
export function boardOf<T extends StoreRequest>(rows: readonly BoardRow<T>[], person?: string | null): Board<T> {
  const open = rows.filter((r) => step(r) !== null)
    .sort((a, b) => Number(b.late) - Number(a.late) || (a.journey.since ?? "9999").localeCompare(b.journey.since ?? "9999") || a.request.requested_at.localeCompare(b.request.requested_at));
  const count = new Map<string, number>();
  for (const r of open) for (const w of r.who) count.set(w, (count.get(w) ?? 0) + 1);
  const people = [...count.entries()].map(([name, n]) => ({ name, count: n }))
    .sort((a, b) => Number(b.name === MIRANOVA) - Number(a.name === MIRANOVA) || a.name.localeCompare(b.name, "es"));
  const chosen = person && count.has(person) ? person : null;
  const mine = open.filter((r) => !chosen || r.who.includes(chosen));
  return { ours: mine.filter(isOurs), others: mine.filter((r) => !isOurs(r)), people, person: chosen };
}
