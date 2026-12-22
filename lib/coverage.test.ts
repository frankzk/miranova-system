import assert from "node:assert/strict";
import { test } from "node:test";
import { coverage, equivalenceDoubts, nameSimilarity, type CatalogItem, type CoverageInput } from "./coverage.ts";
import { equivalenceKey, type HubStock } from "./stock-alerts.ts";

const TODAY = "2026-12-20";
const input = (name: string, rate: number, stock: number, p: Partial<CoverageInput> = {}): CoverageInput => ({
  row: { account_id: "hn", account_name: "Drop Honduras", external_id: name, code: null, name, stock, out14: rate * 14, ret14: 0, daily: [...Array(29).fill(rate), 1], pending_orders: 0 },
  country: "HN", incoming: 0, stores: 1, bodega: "Bodega Drop Honduras", exclusive: 0, ...p,
});

test("cobertura: cada producto con su estado, del que alerta al que no vende", () => {
  const rows = coverage([
    input("Alerta", 30, 100, { stores: 3 }),
    input("Bajo", 10, 100),
    input("Bien", 10, 500),
    input("Quieto", 0, 80),
    input("Vacio", 5, 0),
  ], new Map(), TODAY);
  const state = Object.fromEntries(rows.map((r) => [r.name, r.state]));
  assert.deepEqual(state, { Alerta: "very_urgent", Bajo: "low", Bien: "ok", Quieto: "idle", Vacio: "out" });
  const alerta = rows.find((r) => r.name === "Alerta")!;
  assert.equal(alerta.point, 540);
  assert.equal(alerta.pointDays, 18);
  assert.match(alerta.action!, /^pedir al laboratorio/);
  const bajo = rows.find((r) => r.name === "Bajo")!;
  // 10 al día por 18 días: punto de 180; con 100 no alcanza, pero no alerta porque vende menos de 25
  assert.equal(bajo.point, 180);
  assert.equal(bajo.daysLeft, 10);
  assert.equal(bajo.action, null);
  assert.equal(rows.find((r) => r.name === "Quieto")!.daysLeft, null);
});

test("cobertura: por agotarse, y lo privatizado sin uso no alarga los días", () => {
  const quiet = input("Quieta", 5, 60, { exclusive: 50 });
  quiet.row = { ...quiet.row, exclusive_stores: [{ name: "Vital Market", units: 50, out14: 0 }] };
  const [r] = coverage([quiet], new Map(), TODAY);
  assert.equal(r.state, "soon");
  assert.equal(r.stock, 60);
  assert.equal(r.idle, 50);
  assert.equal(r.daysLeft, 2);
  assert.match(r.action!, /^ver si se liberan 50 u\. de Vital Market/);
  // todo lo que queda está quieto: para las tiendas está agotado
  quiet.row = { ...quiet.row, stock: 50 };
  assert.equal(coverage([quiet], new Map(), TODAY)[0].state, "out");
});

test("cobertura: lo que viene alarga los días, y con producto en Guatemala el punto es el del traslado", () => {
  const hub = new Map<string, HubStock>([[equivalenceKey("Cinturón"), { stock: 900, rate: 0 }]]);
  const [r] = coverage([input("Cinturón", 10, 90, { incoming: 60, refs: ["TR-2026-030"] })], hub, TODAY);
  assert.equal(r.hub, 900);
  assert.equal(r.point, 80);
  assert.equal(r.pointDays, 8);
  assert.equal(r.state, "ok");
  assert.equal(r.daysLeft, 9);
  assert.equal(r.coverDays, 15);
  assert.deepEqual(r.refs, ["TR-2026-030"]);
  // Costa Rica no recibe de Guatemala
  const [cr] = coverage([input("Cinturón", 10, 90, { country: "CR" })], hub, TODAY);
  assert.equal(cr.hub, 0);
  assert.equal(cr.pointDays, 18);
});

test("cobertura: una equivalencia confirmada a mano manda sobre el nombre", () => {
  const hub = new Map<string, HubStock>([[equivalenceKey("Faja Reductora GT"), { stock: 400, rate: 0 }]]);
  const [byName] = coverage([input("Faja reductora", 10, 50)], hub, TODAY);
  assert.equal(byName.hub, 0);
  const [linked] = coverage([input("Faja reductora", 10, 50, { hubKey: equivalenceKey("Faja Reductora GT") })], hub, TODAY);
  assert.equal(linked.hub, 400);
  // marcado como "no tiene equivalente": no se une aunque se llame igual
  const same = new Map<string, HubStock>([[equivalenceKey("Faja reductora"), { stock: 400, rate: 0 }]]);
  const [none] = coverage([input("Faja reductora", 10, 50, { hubKey: "" })], same, TODAY);
  assert.equal(none.hub, 0);
});

test("parecido de nombres: palabras en común sin contar relleno ni números", () => {
  assert.equal(nameSimilarity("Cinturón sin Hebilla Pack de 5", "Cinturon sin hebilla pack de 3"), 1);
  assert.ok(nameSimilarity("VOLUMAX Crema Voluminizante 100 ml", "VOLUMAX Crema Voluminizante 30 ml") === 1);
  assert.ok(nameSimilarity("Pulsera Magnética de Cobre Con Cristales Verdes", "Pulsera Magnética de Cobre Saludable Cooper") >= 0.4);
  assert.equal(nameSimilarity("Auto Wash Water Gun", "Crema Tópica con Biotina"), 0);
});

const item = (country: string, id: string, name: string, sku: string | null = null): CatalogItem => ({ account_id: country.toLowerCase(), external_id: id, name, sku, country });

test("equivalencias dudosas: se parecen a uno de Guatemala pero no se llaman igual", () => {
  const hub = [item("GT", "g1", "Cinturón sin Hebilla Pack de 5", "CINTURON"), item("GT", "g2", "Drenaje linfático Maya Verra", "MAYA.VERRA"), item("GT", "g3", "Auto Wash Water Gun")];
  const products = [
    item("HN", "h1", "Cinturón sin Hebilla Pack de 5"),          // se llama igual: se une solo
    item("HN", "h2", "Cinturon sin hebilla (pack x3)"),          // se parece
    item("SV", "s1", "Gotas de drenaje", "maya.verra"),           // mismo SKU
    item("SV", "s2", "Crema Tópica con Biotina 10 en 1"),         // no se parece a nada
    item("CR", "c1", "Cinturon sin hebilla (pack x3)"),          // Costa Rica no recibe de Guatemala
  ];
  const doubts = equivalenceDoubts(products, hub, new Set());
  assert.deepEqual(doubts.map((d) => d.product.external_id).sort(), ["h2", "s1"]);
  assert.deepEqual(doubts.find((d) => d.product.external_id === "s1")!.options[0], { external_id: "g2", name: "Drenaje linfático Maya Verra", score: 1, reason: "sku" });
  assert.equal(doubts.find((d) => d.product.external_id === "h2")!.options[0].external_id, "g1");
  // lo que alguien ya resolvió no vuelve a salir
  assert.deepEqual(equivalenceDoubts(products, hub, new Set(["hn:h2"])).map((d) => d.product.external_id), ["s1"]);
});
