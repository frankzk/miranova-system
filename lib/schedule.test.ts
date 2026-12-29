import assert from "node:assert/strict";
import { test } from "node:test";
import { addWorkdays, afterCutoff, countDue, countLight, fridayPickup, labLight, shipLight, tentative, workdaysBetween } from "./schedule.ts";

// 21 dic 2026 es lunes; 25, viernes; 27, domingo
test("días de trabajo: de lunes a sábado", () => {
  assert.equal(addWorkdays("2026-12-21", 3), "2026-12-24");
  assert.equal(addWorkdays("2026-12-24", 3), "2026-12-28");
  assert.equal(addWorkdays("2026-12-27", 0), "2026-12-28");
  assert.equal(workdaysBetween("2026-12-24", "2026-12-28"), 3);
  assert.equal(workdaysBetween("2026-12-24", "2026-12-24"), 0);
});

test("semáforo del laboratorio: verde hasta el tercer día, rojo desde el cuarto", () => {
  assert.deepEqual([0, 1, 2, 3].map((n) => labLight("2026-12-21", `2026-12-${21 + n}`).ok), [true, true, true, true]);
  assert.deepEqual(labLight("2026-12-21", "2026-12-25"), { ok: false, text: "Día 4: se pasó de los 3 días" });
  // el domingo no corre
  assert.equal(labLight("2026-12-24", "2026-12-27").text, "Día 2 de 3");
});

test("la bodega cuenta el mismo día; si llegó después de las 3 pm, al siguiente", () => {
  assert.equal(countDue("2026-12-22", false), "2026-12-22");
  assert.equal(countDue("2026-12-22", true), "2026-12-23");
  assert.equal(countDue("2026-12-26", true), "2026-12-28");
  // 21:30 UTC son las 3:30 pm en Guatemala
  assert.equal(afterCutoff("2026-12-22T21:30:00Z"), true);
  assert.equal(afterCutoff("2026-12-22T20:30:00Z"), false);
  const early = { dispatched_at: "2026-12-22", landed_at: "2026-12-22T16:00:00Z", late_arrival: false };
  assert.deepEqual(countLight(early, "2026-12-22"), { ok: true, text: "Se cuenta hoy" });
  assert.equal(countLight(early, "2026-12-23")!.ok, false);
  assert.equal(countLight({ ...early, late_arrival: true }, "2026-12-23")!.ok, true);
  // sin avisar que llegó: un día más desde que salió; si todavía no sale, no corre
  assert.equal(countLight({ dispatched_at: "2026-12-22" }, "2026-12-23")!.ok, true);
  assert.equal(countLight({ dispatched_at: "2026-12-22" }, "2026-12-24")!.ok, false);
  assert.equal(countLight({ dispatched_at: "2026-12-26" }, "2026-12-24"), null);
});

test("quien despacha: hasta que recoge la transportadora", () => {
  assert.equal(shipLight("2026-12-22", "2026-12-24")!.ok, true);
  assert.equal(shipLight("2026-12-22", "2026-12-25")!.ok, false);
  assert.equal(shipLight(null, "2026-12-25"), null);
});

test("fecha tentativa: a Honduras sale el viernes con Raulito; a El Salvador, por la bodega de Guatemala", () => {
  // listo el jueves: sale ese viernes; listo el viernes, ya no alcanza y sale el otro
  assert.equal(fridayPickup("2026-12-24"), "2026-12-25");
  assert.equal(fridayPickup("2026-12-25"), "2027-01-01");
  assert.deepEqual(tentative("HN", "2026-12-21"), { country: "HN", ready: "2026-12-24", leaves: "2026-12-25", from: "2026-12-28", to: "2027-01-01" });
  assert.deepEqual(tentative("SV", "2026-12-21"), { country: "SV", ready: "2026-12-24", leaves: "2026-12-25", from: "2026-12-25", to: "2026-12-28" });
  assert.deepEqual(tentative("GT", "2026-12-21"), { country: "GT", ready: "2026-12-24", leaves: null, from: "2026-12-24", to: "2026-12-25" });
  // con la fecha que prometió el laboratorio
  assert.equal(tentative("HN", "2026-12-21", "2026-12-30").leaves, "2027-01-01");
});
