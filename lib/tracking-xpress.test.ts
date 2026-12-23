import { test } from "node:test";
import assert from "node:assert/strict";
import { isXpress, parseXpress, xpressToken } from "./tracking-xpress.ts";

const TOKEN = "21e3ba694c348a8e".repeat(4);
const at = (day: number, hour = 12) => `2026-12-${String(day).padStart(2, "0")}T${hour}:00:00.000Z`;
const reply = (status: string, logs: [string, string][], municipality = "Santa Tecla") => [{
  result: { data: { json: { valid: true, shipment: {
    trackingCode: "7917091", status, recipient: { name: "Tienda - drop", department: "La Libertad", municipality },
    statusLogs: logs.map(([s, createdAt]) => ({ status: s, createdAt, receivedBy: null })),
  } } } },
}];

test("el código de Xpress sale de la página de Boxful, con las comillas escapadas o no", () => {
  const url = `https://xpress.facilitoerp.com/public/tnt/track/${TOKEN}`;
  assert.equal(xpressToken(`x{\\"courierTrackingUrl\\":\\"${url}\\",\\"a\\":1}`), TOKEN);
  assert.equal(xpressToken(`{"courierTrackingUrl":"${url}"}`), TOKEN);
  assert.equal(xpressToken('{"courierTrackingUrl":null}'), null);
  assert.equal(xpressToken(`{"courierTrackingUrl":"https://otro.com/public/tnt/track/${TOKEN}"}`), null);
});

test("devuelta: el inicio del regreso y la entrega, aunque los pasos vengan desordenados", () => {
  const t = parseXpress(reply("RETURNED", [["RETURNED", at(7)], ["CREATED", at(1)], ["RETURN_REQUESTED", at(3)], ["IN_WAREHOUSE", at(4)]]));
  assert.deepEqual(t, { status: "RETURNED", status_at: at(7), return_requested_at: at(3), returned_at: at(7), return_place: "Santa Tecla" });
});

test("de regreso: sin fecha de devuelta, aunque pase por su bodega o tenga una marca anterior", () => {
  const t = parseXpress(reply("IN_WAREHOUSE", [["RETURNED", at(2)], ["RETURN_REQUESTED", at(3)], ["IN_WAREHOUSE", at(4)]]))!;
  assert.deepEqual([t.return_requested_at, t.returned_at, t.status_at], [at(3), null, at(4)]);
});

test("marca vieja sin regreso: no se guarda el municipio, que es el del cliente", () => {
  const t = parseXpress(reply("RETURNED", [["RETURNED", at(2)], ["RETURNED", at(5)]], "Sonsonate"))!;
  assert.deepEqual([t.return_requested_at, t.returned_at, t.return_place], [null, at(5), null]);
});

test("entregada al final: no hubo devolución", () => {
  const t = parseXpress(reply("DELIVERED", [["RETURN_REQUESTED", at(3)], ["DELIVERED", at(5)]]))!;
  assert.deepEqual([t.return_requested_at, t.returned_at, t.return_place], [null, null, null]);
});

test("código que Xpress no reconoce: null; una respuesta rara es un error, no un «sin rastreo»", () => {
  assert.equal(parseXpress([{ result: { data: { json: { valid: false } } } }]), null);
  assert.throws(() => parseXpress([{ error: { json: { message: "x" } } }]));
  assert.throws(() => parseXpress(null));
});

test("c807 Xpress es otra paquetera", () => {
  assert.equal(isXpress("Xpress "), true);
  assert.equal(isXpress("c807 Xpress"), false);
  assert.equal(isXpress(null), false);
});
