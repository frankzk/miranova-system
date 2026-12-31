import assert from "node:assert/strict";
import { test } from "node:test";
import { addressForMessage, checkAddress, goodExample, missingLabels } from "./address-check.ts";
import { ADDRESS_MAX, buildAddressNotices, type AddressOrder } from "./address-notices.ts";
import { customerHistory, type PastOrder } from "./address-history.ts";
import type { StoreGroup } from "./problem-notices.ts";

const check = (address: string | null, reference_point: string | null = null, city: string | null = "Danlí") => checkAddress({ address, reference_point, city });

test("rojas: cortas o sin ningún dato", () => {
  assert.deepEqual(check("Barrio El Centro"), { level: "red", missing: ["street", "directions"], words: 3, pickup: false });
  assert.deepEqual(check("Pulpería Rosita").missing, ["zone", "street", "directions"]);
  assert.equal(check(null).level, "red");
  assert.equal(check("   ").words, 0);
  assert.equal(check("En la casa de mi mamá la señora que vende flores").level, "red");
  // corta aunque traiga los tres datos: pide más detalle
  const short = check("Barrio Abajo #3 esquina");
  assert.equal(short.level, "red");
  assert.deepEqual(missingLabels(short, "HN"), ["más detalle"]);
});

test("amarillas y completas", () => {
  assert.deepEqual(check("Colonia Las Brisas casa verde de dos pisos"), { level: "yellow", missing: ["street", "directions"], words: 8, pickup: false });
  assert.deepEqual(check("Frente a la gasolinera Uno, portón negro").missing, ["zone", "street"]);
  assert.equal(check("Colonia Las Brisas, casa verde frente a la cancha").level, "ok");
  for (const c of ["HN", "SV", "GT", "CR"]) assert.equal(check(goodExample(c)).level, "ok", c);
});

test("la referencia cuenta solo si dice algo", () => {
  assert.equal(check("Colonia Las Brisas casa verde", "Frente a la cancha").level, "ok");
  for (const r of ["N/A", "Shopify order #1234", "sin referencia", "Llamar antes de llegar", "Colonia Las Brisas", "Danlí", "-"]) {
    assert.equal(check("Colonia Las Brisas casa verde", r).level, "yellow", r);
  }
});

test("un teléfono no es un número de casa, y retirar en agencia no se marca", () => {
  assert.ok(check("Colonia Las Brisas casa verde 9988-7766").missing.includes("street"));
  assert.ok(check("Colonia Las Brisas casa verde +504 9988 7766").missing.includes("street"));
  assert.ok(!check("Colonia Las Brisas casa No. 12 verde").missing.includes("street"));
  assert.ok(!check("6a 4-25 zona 1").missing.includes("street"));
  assert.equal(check("Retira en agencia").level, "ok");
});

test("la dirección del mensaje va sin teléfono, correo, enlace ni formato", () => {
  assert.equal(addressForMessage("*Barrio* El_Centro\n9988-7766 https://maps.app/x ana@correo.com"), "Barrio El Centro");
  assert.equal(addressForMessage("50499887766"), "(sin dirección)");
  assert.equal(addressForMessage(null), "(sin dirección)");
  assert.equal([...addressForMessage("á".repeat(300))].length, 110);
});

const NOW = Date.parse("2026-12-30T15:00:00Z");
const order = (o: Partial<AddressOrder>): AddressOrder => ({
  id: "o1", account_id: "hn", store_id: "s1", store_name: "Tienda Diego", country: "HN", external_id: "1793025184202", tracking_number: null,
  ordered_at: new Date(NOW - 3_600_000).toISOString(), city: "Danlí", address: "Barrio El Centro", reference_point: "N/A", ...o,
});
const diego: StoreGroup = { contact_id: "c1", group_url: "https://chat.whatsapp.com/AbC", group_code: "AbC", owner_name: "diego gómez" };
const build = (orders: AddressOrder[], notified: [string, string][] = [], contacts: [string, StoreGroup][] = [["hn|s1", diego], ["sv|s2", diego]]) =>
  buildAddressNotices({ orders, notified: new Map(notified), contacts: new Map(contacts), now: NOW });

test("el mensaje dice el país, lo que falta y un ejemplo", () => {
  const [g] = build([order({})]);
  assert.equal(g.message, [
    "¡Hola, Diego! Buen día, ¿cómo estás? 😊",
    "Este pedido tiene la *dirección incompleta*. Corrígela en tu pedido y súbela bien a Drop antes de que se despache la guía. 📦",
    "",
    "📍 *Honduras* · Tienda Diego",
    "📦 Pedido: 1793025184202",
    "Dice: Barrio El Centro",
    "❗ Falta: calle o número y cómo llegar",
    "",
    "✅ *Ejemplo completo:*",
    "Col. Las Brisas, bloque 4, casa 12. Una cuadra al sur de la pulpería Rosita. Casa verde, portón negro.",
    "",
    "¡Gracias! Así llegan más pedidos. 💙",
  ].join("\n"));
  // con guía, el mensaje es el mismo: no se ofrece recibir la dirección por el grupo
  assert.equal(build([order({ tracking_number: "FD1" })])[0].message, g.message);
});

test("un solo mensaje por dueño, con sus países", () => {
  const groups = build([order({}), order({ id: "o2", account_id: "sv", store_id: "s2", country: "SV", external_id: "2" })]);
  assert.equal(groups.length, 1);
  assert.match(groups[0].message!, /\*Honduras\*[\s\S]*\*El Salvador\*[\s\S]*Honduras: Col[\s\S]*El Salvador: Col/);
});

test("las amarillas y las ya avisadas no van en el mensaje", () => {
  const yellow = order({ id: "y", external_id: "9", address: "Colonia Las Brisas casa verde de dos pisos" });
  const [g] = build([order({}), yellow], [["o1", "2026-12-30T12:00:00Z"]]);
  assert.equal(g.message, null);
  assert.equal(g.red[0].notified_at, "2026-12-30T12:00:00Z");
  assert.equal(g.yellow.length, 1);
});

test("tope por mensaje, los más nuevos primero, y sin pedidos viejos", () => {
  const many = Array.from({ length: ADDRESS_MAX + 2 }, (_, i) => order({ id: `m${i}`, external_id: String(100 + i), ordered_at: new Date(NOW - (i + 1) * 3_600_000).toISOString() }));
  const [g] = build([...many, order({ id: "old", ordered_at: new Date(NOW - 40 * 86_400_000).toISOString() })]);
  assert.equal(g.pending.length, ADDRESS_MAX);
  assert.equal(g.more, 2);
  assert.equal(g.pending[0].id, "m0");
  assert.match(g.message!, /Hay 2 más: te los mandamos/);
  assert.equal(g.red.length, ADDRESS_MAX + 2);
});

const who = { customer_name: "María López", customer_phone: "504 99887766" };
const past = (o: Partial<PastOrder>): PastOrder => ({
  id: "p1", country: "HN", customer_phone: "504 99887766", customer_name: "Maria Lopez Cruz", city: "DANLÍ", address: "Barrio El Centro, 3 calle, frente a la farmacia",
  reference_point: "portón café", ordered_at: new Date(NOW - 30 * 86_400_000).toISOString(), delivered: true, ...o,
});
const previous = (p: Partial<PastOrder>, o: Partial<AddressOrder> = {}) => customerHistory([{ ...order(o), ...who }], [past(p)]).get("o1")?.previous ?? null;

test("la dirección anterior, solo si es la misma persona y es mejor", () => {
  assert.equal(previous({})?.text, "Barrio El Centro, 3 calle, frente a la farmacia. portón café");
  assert.equal(previous({ city: "Tegucigalpa" }), null);
  assert.equal(previous({ customer_name: "José Pérez" }), null);
  assert.equal(previous({ customer_name: "" }), null);
  assert.equal(previous({ customer_phone: "504 99887700" }), null);
  assert.equal(previous({ country: "SV" }), null);
  assert.equal(previous({ delivered: false }), null);
  assert.equal(previous({ address: "Barrio El Centro", reference_point: null }), null);
  assert.equal(previous({ address: "Retira en agencia de Forza, barrio El Centro", reference_point: null }), null);
  // de un pedido posterior no
  assert.equal(previous({ ordered_at: new Date(NOW).toISOString() }), null);
});

test("de varias, la más completa y luego la más nueva; y los que nunca recibieron", () => {
  const old = past({ id: "a", ordered_at: new Date(NOW - 60 * 86_400_000).toISOString() });
  const partial = past({ id: "b", address: "Barrio El Centro, 3 calle, casa blanca de esquinita", reference_point: null });
  const h = customerHistory([{ ...order({}), ...who }], [partial, old]).get("o1")!;
  assert.equal(h.delivered, 2);
  assert.match(h.previous!.text, /farmacia/);
  const f = customerHistory([{ ...order({}), ...who }], [past({ delivered: false })]).get("o1")!;
  assert.deepEqual(f, { delivered: 0, failed: 1, previous: null });
});

test("el mensaje lleva la dirección anterior sin la tienda, también en una amarilla", () => {
  const o = order({ address: "Colonia Las Brisas casa verde de dos pisos" });
  const history = customerHistory([{ ...o, ...who }], [past({ address: "Col. Las Brisas, bloque 4, casa 12, una cuadra al sur de la escuela, tel 9988-7766", reference_point: null })]);
  const [g] = buildAddressNotices({ orders: [o], history, notified: new Map(), contacts: new Map([["hn|s1", diego]]), now: NOW });
  assert.equal(g.pending.length, 1);
  assert.match(g.message!, /💡 Ya recibió antes en: Col\. Las Brisas, bloque 4, casa 12, una cuadra al sur de la escuela, tel\n/);
  assert.match(g.message!, /confirma con tu cliente/);
  assert.doesNotMatch(g.message!, /9988|López|Lopez/);
});
