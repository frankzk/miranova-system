import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanScopes, mixesSolo } from "./assistant-scopes.ts";
import { groupReply, groupSummary, matchGroup, NOT_FOUND, OPEN_CODES, orderNumber, ownOrders, type GroupContact, type GroupOrder, type SummaryOrder } from "./group-orders.ts";
import { GROUPS } from "./status.ts";

const matheus = { id: "c1", whatsapp_group_code: "F3gaU3OcRm4FZZHxPe3KBm", whatsapp_group_name: "Miranova / Matheus Sousa / Ofertas HN" };
const felipe = { id: "c2", whatsapp_group_code: "AbCdEfGhIjKlMnOpQrStUv", whatsapp_group_name: "Miranova / Felipe / Mundo Ofertas SV" };
const nameless = { id: "c3", whatsapp_group_code: "ZzZzZzZzZzZzZzZzZzZzZz", whatsapp_group_name: null };
const all: GroupContact[] = [matheus, felipe, nameless];
const id = (input: string, contacts = all) => {
  const r = matchGroup(input, contacts);
  return r.ok ? r.contact.id : r.reason;
};

test("el grupo se reconoce por su nombre completo o su enlace", () => {
  assert.equal(id("Miranova / Matheus Sousa / Ofertas HN"), "c1");
  assert.equal(id("  miranova/MATHEUS  SOUSA /ofertas hn\u200e "), "c1");
  assert.equal(id("https://chat.whatsapp.com/AbCdEfGhIjKlMnOpQrStUv?mode=x"), "c2");
});

test("con una parte del nombre, un grupo desconocido o repetido, no hay grupo", () => {
  for (const s of ["Matheus Sousa", "Ofertas HN", "Miranova", "", "   ", "null", "https://chat.whatsapp.com/abcdefghijklmnopqrstuv"]) assert.equal(id(s), "unknown", s);
  assert.equal(id("Miranova / Felipe / Mundo Ofertas SV", [...all, { ...felipe, id: "c4", whatsapp_group_code: null }]), "ambiguous");
});

test("el número, como lo escriben en el chat", () => {
  assert.equal(orderNumber(" #1797950295361 "), "1797950295361");
  assert.equal(orderNumber("fd49 123 148"), "FD49123148");
  for (const s of ["", "hola", "1,external_id.neq.0", "1)", "12", "a".repeat(50)]) assert.equal(orderNumber(s), null, s);
});

const order = (o: Partial<GroupOrder> = {}): GroupOrder => ({
  account_id: "hn", store_id: "s1", store_name: "Ofertas HN", country: "HN", external_id: "1797950295361", status: "En ruta a destino", status_code: "3",
  carrier: "Forza", tracking_number: "FD49123148", tracking_url: "https://tracking.example.com?shipment=FD49123148", ordered_at: "2026-12-22T14:38:15Z",
  timeline: [{ label: "En ruta a destino", status: "3", occurredAt: "2026-12-24T03:10:00Z" }, { label: "Recolectado", status: "2", occurredAt: "2026-12-22T23:29:06Z" }], ...o,
});

test("solo los pedidos de las tiendas del grupo, por cuenta e id y no por nombre", () => {
  const stores = [{ account_id: "hn", store_id: "s1" }, { account_id: "sv", store_id: "s2" }];
  const mine = [order(), order({ account_id: "sv", store_id: "s2" })];
  const others = [order({ store_id: "s9" }), order({ account_id: "gt" }), order({ store_id: "s2" })];
  assert.deepEqual(ownOrders([...others, ...mine], stores), mine);
  assert.deepEqual(ownOrders(others, stores), []);
  assert.deepEqual(ownOrders(mine, []), []);
});

test("de otra tienda o inexistente: la misma respuesta", () => {
  assert.deepEqual(groupReply([]), { encontrado: false, respuesta: NOT_FOUND, pedidos: [] });
  assert.doesNotMatch(NOT_FOUND, /otra tienda|existe/i);
});

test("la respuesta lleva estado, guía y fechas en el día del país, y nada más", () => {
  const raw = { ...order(), total: 899, vendor_amount: 210, customer_name: "Rosa Sosa", customer_phone: "50499887766", address: "Barrio El Centro", order_items: [{ product_name: "Magnesio" }] } as GroupOrder;
  const r = groupReply([raw]);
  assert.equal(r.respuesta, [
    "📦 Pedido 1797950295361 · Ofertas HN (Honduras)",
    "Estado: *En ruta a destino*, desde el 23 de diciembre",
    "📄 Guía: FD49123148 (Forza)",
    "🗓️ Creado el 22 de diciembre",
    "🔎 Seguimiento: https://tracking.example.com?shipment=FD49123148",
  ].join("\n"));
  assert.doesNotMatch(JSON.stringify(r), /899|210|Rosa|9988|Barrio|Magnesio/);
  assert.deepEqual(Object.keys(r.pedidos[0]), ["numero", "tienda", "pais", "estado", "en_ese_estado_desde", "creado", "paquetera", "guia", "seguimiento"]);
});

test("sin guía, sin historial o con un estado que no cuadra", () => {
  const r = groupReply([order({ tracking_number: null, tracking_url: "javascript:alert(1)", timeline: null, ordered_at: null })]);
  assert.equal(r.respuesta, "📦 Pedido 1797950295361 · Ofertas HN (Honduras)\nEstado: *En ruta a destino*\n📄 Todavía no tiene guía");
  // el último paso no es el estado actual: no se inventa la fecha
  assert.equal(groupReply([order({ status: "Entregado", status_code: "4" })]).pedidos[0].en_ese_estado_desde, null);
});

test("resumen del grupo: por país y tienda, con los que llevan más de 36 horas sin despachar", () => {
  const now = Date.parse("2026-12-31T15:00:00Z");
  const o = (n: number, status_code: string, ordered_at: string, sv = true): SummaryOrder =>
    ({ account_id: sv ? "sv" : "hn", store_id: sv ? "s2" : "s1", store_name: sv ? "DanielC" : "DC", country: sv ? "SV" : "HN", external_id: String(n), status_code, ordered_at });
  const r = groupSummary([
    o(3, "registered", "2026-12-30T20:00:00Z"), o(2, "registered", "2026-12-24T12:00:00Z"), o(1, "registered", "2026-12-22T14:00:00Z"),
    o(4, "2", "2026-12-20T14:00:00Z"), o(5, "4", "2026-12-20T14:00:00Z"), o(6, "cancelled", "2026-12-20T14:00:00Z"),
    o(7, "6", "2026-12-20T14:00:00Z", false), o(8, "fulfilled", "2026-12-20T14:00:00Z", false),
  ], now);
  assert.equal(r.respuesta, [
    "📍 *El Salvador* · DanielC",
    "⏳ Por despachar: 3 (2 con más de 36 horas, desde el 22 de diciembre)",
    "🚚 En camino: 1",
    "",
    "📍 *Honduras* · DC",
    "📄 Con guía, sin recolectar todavía: 1 (1 con más de 36 horas, desde el 20 de diciembre)",
    "⚠️ Con problemas en gestión: 1",
  ].join("\n"));
  assert.equal(r.avisar_al_equipo, true);
  assert.equal(r.con_retraso, 3);
  assert.deepEqual(r.tiendas.map((t) => t.pedidos_con_retraso), [["1", "2"], ["8"]]);
  // con guía desde hace días y nadie la recogió: no es "en camino"
  assert.equal(groupSummary([o(9, "1", "2026-12-15T21:45:42Z")], now).respuesta, "📍 *El Salvador* · DanielC\n📄 Con guía, sin recolectar todavía: 1 (1 con más de 36 horas, desde el 15 de diciembre)");
  assert.deepEqual(groupSummary([o(5, "4", "2026-12-20T14:00:00Z")], now), { respuesta: "No tienes pedidos abiertos en este momento 🙌", con_retraso: 0, avisar_al_equipo: false, tiendas: [] });
});

test("los códigos abiertos del panel tienen su paso", () => {
  const open = GROUPS.filter((g) => ["dispatch", "transit", "problem"].includes(g.id)).flatMap((g) => g.codes);
  assert.deepEqual([...OPEN_CODES].sort(), open.sort());
});

test("contestar en grupos va solo en su llave", () => {
  assert.deepEqual(cleanScopes(["avisos", "consultas", "pedidos"]), ["consultas"]);
  assert.deepEqual(cleanScopes(["despachos", "avisos"]), ["avisos", "despachos"]);
  assert.equal(mixesSolo(["avisos", "consultas"]), true);
  assert.equal(mixesSolo(["consultas"]), false);
  assert.equal(mixesSolo(["avisos", "pedidos"]), false);
});
