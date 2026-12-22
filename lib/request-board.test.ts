import assert from "node:assert/strict";
import { test } from "node:test";
import { boardOf, type BoardRow } from "./request-board.ts";
import { stepLate, whoDoes, whoList, type StepId, type StepPerson } from "./request-steps.ts";
import { dropReason, type StoreRequest } from "./store-requests.ts";

const row = (id: string, step: StepId | null, who: string[], since: string | null, late = false): BoardRow => ({
  request: { id, requested_at: since ?? "2026-12-01" } as StoreRequest, journey: { steps: [], current: step, since, open_ended: false }, who, whoText: who.join(" y "), late,
});
const ROWS = [
  row("envio", "transfer", ["Elsa"], "2026-12-20"),
  row("reciente", "decide", ["Miranova"], "2026-12-21"),
  row("vieja", "decide", ["Miranova"], "2026-11-06", true),
  row("terminada", null, [], null),
  row("llegada", "arrival", ["Mario", "Alex"], "2026-12-18"),
  row("tarde", "hub", ["Dannis"], "2026-12-19", true),
];
const ids = (rows: BoardRow[]) => rows.map((r) => r.request.id);

test("la lista: primero lo de ustedes y, de lo que espera a otros, lo más atrasado", () => {
  const b = boardOf(ROWS);
  assert.deepEqual(ids(b.ours), ["vieja", "reciente"]);
  // la que va tarde sube aunque otra lleve más días esperando dentro de su plazo
  assert.deepEqual(ids(b.others), ["tarde", "llegada", "envio"]);
  assert.deepEqual(b.people, [{ name: "Miranova", count: 2 }, { name: "Alex", count: 1 }, { name: "Dannis", count: 1 }, { name: "Elsa", count: 1 }, { name: "Mario", count: 1 }]);
  assert.equal(b.person, null);
});

test("la lista de una persona: también lo que comparte con otra; si no tiene nada, se ve todo", () => {
  const alex = boardOf(ROWS, "Alex");
  assert.deepEqual([ids(alex.ours), ids(alex.others), alex.person], [[], ["llegada"], "Alex"]);
  // los contadores de las personas no cambian al elegir una
  assert.equal(alex.people.length, 5);
  assert.deepEqual([boardOf(ROWS, "Tarek").person, boardOf(ROWS, "Tarek").others.length], [null, 3]);
});

test("atraso: por la fecha prometida si la hay; si no, por los días que lleva en ese paso", () => {
  const today = "2026-12-22";
  assert.equal(stepLate("production", "2026-11-01", "2026-12-28", today), false);
  assert.equal(stepLate("production", "2026-12-20", "2026-12-21", today), true);
  assert.equal(stepLate("arrival", "2026-12-10", null, today), true);
  assert.equal(stepLate("arrival", "2026-12-10", "2026-12-22", today), false);
  assert.equal(stepLate("decide", "2026-12-19", null, today), false);
  assert.equal(stepLate("decide", "2026-12-18", null, today), true);
  // la fecha de la orden no apura a quien tiene que decidir ni a la bodega
  assert.equal(stepLate("hub", "2026-12-21", "2026-12-01", today), false);
  assert.equal(stepLate("decide", null, null, today), false);
});

test("a quién le toca: si son muchas bodegas, en la frase se dice en general y en el filtro sale cada una", () => {
  const places = { hub: null, lab: null, dests: ["A", "B", "C", "D"].map((x) => ({ id: x, name: `Bodega ${x}` })) };
  const users: StepPerson[] = [{ name: "Mario Bodega", permissions: ["bodega"], point_ids: ["A", "B"], is_owner: false, active: true }, { name: "Frank", permissions: [], is_owner: true, active: true }];
  assert.deepEqual(whoList("bodega", users, places), ["Mario", "Bodega C", "Bodega D"]);
  assert.equal(whoDoes("bodega", users, places), "Mario, Bodega C y Bodega D");
  assert.equal(whoDoes("bodega", [], places), "Las bodegas de destino");
  assert.deepEqual(whoList("customs", users, places), ["Aduana"]);
});

test("el motivo de una descartada sale de sus notas", () => {
  assert.equal(dropReason({ notes: "Urgente\n[22 dic 2026 · Frank] Descartada: ya no la quieren" }), "ya no la quieren");
  assert.equal(dropReason({ notes: "Urgente" }), null);
  assert.equal(dropReason({ notes: null }), null);
});
