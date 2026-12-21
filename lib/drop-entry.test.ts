import assert from "node:assert/strict";
import { test } from "node:test";
import { describeAlert, dropEntryAlert, visibleAlerts } from "./alerts.ts";
import {
  agoText, awaitsEntry, checkEntries, destProducts, diffText, dropAccountFor, entryBursts, entryLines, entryNote, entryStatus, hubEntryUnits, lateEntries, lateEntryTitle,
  needsEntry, type DropAccount, type EntryReception, type LateEntry,
} from "./drop-entry.ts";
import type { Restock } from "./inventory.ts";

const HN: DropAccount = { id: "drop-hn", name: "Drop Honduras", country: "HN" };
const SV: DropAccount = { id: "drop-sv", name: "Drop El Salvador", country: "SV" };
const CR: DropAccount = { id: "drop-cr", name: "Drop Costa Rica", country: "CR" };
const ACCOUNTS = [HN, SV, CR];

const item = (over: Partial<Parameters<typeof entryLines>[0][number]>) => ({
  name: "Producto", sku: null, account_id: null, product_external_id: null, received_qty: 10, damaged_qty: 0, variant: null, ...over,
});

const rec = (over: Partial<EntryReception>): EntryReception => ({
  key: "tr:t1:sps", kind: "transfer", code: "TR-2026-017", href: "/imports/transfers/t1", place: "Miranova · San Pedro Sula", country: "HN",
  account_id: HN.id, account: HN.name, since: "2026-12-12T00:00:00Z", received_at: "2026-12-18T21:13:12Z", stocked_at: null, seen_at: null, seen_units: null,
  lines: [{ name: "Pack de 4 Bóxers", products: ["boxers"], units: 225, variants: [] }],
  ...over,
});
const entry = (at: string, units: number, reason = "STOCK_REQUEST"): Restock => ({ at, units, reason });
const NOW = Date.parse("2026-12-19T03:00:00Z");

test("la cuenta de Drop de una bodega: la de su país si abastece a Drop", () => {
  assert.equal(dropAccountFor({ accounts: ["miranova_hn"], country: "HN" }, ACCOUNTS)?.name, "Drop Honduras");
  assert.equal(dropAccountFor({ accounts: ["miranova_cr", "mireva_cr", "dropi_cr"], country: "CR" }, ACCOUNTS)?.name, "Drop Costa Rica");
  // lo de Mireva no entra a Drop
  assert.equal(dropAccountFor({ accounts: ["mireva_hn"], country: "HN" }, ACCOUNTS), null);
  // abastece a Drop pero ese país no tiene cuenta activa
  assert.equal(dropAccountFor({ accounts: ["miranova_gt"], country: "GT" }, ACCOUNTS), null);
});

test("el producto en la cuenta de destino: el mismo, o el del mismo nombre si salió de otro país", () => {
  const catalog = [
    { external_id: "p1", name: "Brasier Corrector de Postura", sku: "BRA.CORREC" },
    { external_id: "p2", name: "AutoGrip 360", sku: "72532677", code: "AG360" },
    { external_id: "p3", name: "Pack de 4 Bóxers", sku: "PACK.BOX" },
    { external_id: "p4", name: "Pack de 4 Boxers", sku: "PACK.BOX" },
  ];
  // salió del catálogo de esa misma cuenta (aunque ya no esté en el catálogo leído)
  assert.deepEqual(destProducts(item({ account_id: HN.id, product_external_id: "x9" }), HN, catalog), ["x9"]);
  // salió del de Guatemala: por nombre (sin tildes ni mayúsculas)
  assert.deepEqual(destProducts(item({ name: "BRASIER corrector de postura", account_id: "drop-gt", product_external_id: "g1", sku: "Beige-L", variant: "Beige / L" }), HN, catalog), ["p1"]);
  // sin nombre igual: por SKU o código, solo si la línea no es una variante
  assert.deepEqual(destProducts(item({ name: "Soporte de auto", sku: "ag360" }), HN, catalog), ["p2"]);
  assert.deepEqual(destProducts(item({ name: "Soporte de auto", sku: "72532677", variant: "Negro" }), HN, catalog), []);
  // el mismo producto creado dos veces en Drop: una entrada en cualquiera de los dos cuenta
  assert.deepEqual(destProducts(item({ account_id: HN.id, product_external_id: "p3" }), HN, catalog), ["p3", "p4"]);
  assert.deepEqual(destProducts(item({ name: "Pack de 4 Bóxers", account_id: "drop-gt", product_external_id: "g9" }), HN, catalog), ["p3", "p4"]);
  // todavía no está en Drop de ese país
  assert.deepEqual(destProducts(item({ name: "Moringa Rosabella" }), HN, catalog), []);
});

test("lo que hay que ingresar: unidades buenas por producto, con las variantes sumadas", () => {
  const lines = entryLines([
    item({ name: "Bóxers", account_id: SV.id, product_external_id: "bx", variant: "L", received_qty: 31 }),
    item({ name: "Bóxers", account_id: SV.id, product_external_id: "bx", variant: "XL", received_qty: 78, damaged_qty: 2 }),
    item({ name: "DIGESCAN", account_id: SV.id, product_external_id: "dg", received_qty: 100 }),
    item({ name: "Roto", account_id: SV.id, product_external_id: "rt", received_qty: 5, damaged_qty: 5 }),
    item({ name: "Sin contar", account_id: SV.id, product_external_id: "sc", received_qty: null }),
    item({ name: "Moringa Rosabella", received_qty: 40 }),
  ], SV, []);
  assert.deepEqual(lines, [
    { name: "Bóxers", products: ["bx"], units: 107, variants: [{ label: "L", units: 31 }, { label: "XL", units: 76 }] },
    { name: "DIGESCAN", products: ["dg"], units: 100, variants: [] },
    { name: "Moringa Rosabella", products: [], units: 40, variants: [] },
  ]);
});

test("de una entrega recibida en Guatemala entra a Drop solo lo repartido a Guatemala", () => {
  assert.equal(hubEntryUnits(300, [], 580), 300);
  assert.equal(hubEntryUnits(300, [200], 580), 100);
  assert.equal(hubEntryUnits(300, [300], 580), 0);
  assert.equal(hubEntryUnits(300, [], 120), 120);
  assert.equal(hubEntryUnits(0, [], 580), 0);
});

test("las entradas seguidas de un producto (una por variante) son un solo ingreso", () => {
  const bursts = entryBursts([
    entry("2026-12-18T19:43:49Z", 38), entry("2026-12-18T19:42:16Z", 6), entry("2026-12-18T19:43:00Z", 25), entry("2026-12-18T19:43:28Z", 81), entry("2026-12-18T19:43:39Z", 100),
    entry("2026-12-20T15:00:00Z", 2, "MANUAL"), entry("2026-12-20T15:10:00Z", 0),
  ]);
  assert.deepEqual(bursts, [
    { first: "2026-12-18T19:42:16Z", at: "2026-12-18T19:43:49Z", units: 250 },
    { first: "2026-12-20T15:00:00Z", at: "2026-12-20T15:00:00Z", units: 2 },
  ]);
});

test("Honduras: la entrada de antes de registrar el conteo cuenta, y se ve la diferencia con lo contado", () => {
  const r = rec({});
  const entries = new Map([["drop-hn:boxers", [entry("2026-12-18T19:42:16Z", 6), entry("2026-12-18T19:43:00Z", 25), entry("2026-12-18T19:43:28Z", 81), entry("2026-12-18T19:43:39Z", 100), entry("2026-12-18T19:43:49Z", 38)]]]);
  const c = checkEntries([r], entries).get(r.key)!;
  assert.equal(c.done, true);
  assert.equal(c.expected, 225);
  assert.equal(c.seen, 250);
  assert.equal(c.at, "2026-12-18T19:43:49Z");
  assert.equal(diffText(c.seen, c.expected), "25 u. de más");
  assert.equal(entryNote(r.place, c), "Drop registró la entrada de 250 u. en Miranova · San Pedro Sula (la bodega contó 225)");
});

test("El Salvador: si se ingresó lo enviado y no lo contado, entra igual y avisa la diferencia", () => {
  const r = rec({
    key: "tr:t2:alex", code: "TR-2026-018", place: "Bodega Alex El Salvador", country: "SV", account_id: SV.id, account: SV.name, received_at: "2026-12-16T22:39:29Z",
    lines: [
      { name: "Bóxers", products: ["bx"], units: 204, variants: [] },
      { name: "DIGESCAN", products: ["dg"], units: 100, variants: [] },
    ],
  });
  const at = "2026-12-18T20:39:47Z";
  const boxers = [5, 30, 80, 65, 20].map((u) => entry(at, u, "INITIAL_STOCK"));
  // antes de que entren los bóxers: falta un producto
  const before = checkEntries([r], new Map([["drop-sv:dg", [entry("2026-12-16T22:23:23Z", 100, "INITIAL_STOCK")]]])).get(r.key)!;
  assert.equal(before.done, false);
  assert.equal(before.pending, 1);
  assert.deepEqual(before.lines.map((l) => l.state.kind), ["missing", "in"]);
  const after = checkEntries([r], new Map([["drop-sv:dg", [entry("2026-12-16T22:23:23Z", 100, "INITIAL_STOCK")]], ["drop-sv:bx", boxers]])).get(r.key)!;
  assert.equal(after.done, true);
  assert.equal(after.seen, 300);
  assert.equal(after.at, at);
  assert.equal(diffText(after.seen, after.expected), "4 u. de menos");
  assert.equal(diffText(304, 304), null);
});

test("un ajuste chico de stock no cuenta como entrada; un ingreso grande, sí", () => {
  const r = rec({ lines: [{ name: "Cinturón", products: ["cin"], units: 250, variants: [] }] });
  const small = checkEntries([r], new Map([["drop-hn:cin", [entry("2026-12-18T22:00:00Z", 2, "MANUAL"), entry("2026-12-19T15:00:00Z", 1, "MANUAL")]]])).get(r.key)!;
  assert.equal(small.done, false);
  const big = checkEntries([r], new Map([["drop-hn:cin", [entry("2026-12-18T22:00:00Z", 2, "MANUAL"), entry("2026-12-19T15:00:00Z", 400)]]])).get(r.key)!;
  assert.equal(big.done, true);
  assert.equal(big.seen, 400);
});

test("un ingreso cierra una sola recepción: la más vieja", () => {
  const a = rec({ key: "tr:a:sps", code: "TR-A", since: "2026-12-01T00:00:00Z", received_at: "2026-12-05T15:00:00Z", lines: [{ name: "Cinturón", products: ["cin"], units: 400, variants: [] }] });
  const b = rec({ key: "tr:b:sps", code: "TR-B", since: "2026-12-08T00:00:00Z", received_at: "2026-12-12T15:00:00Z", lines: [{ name: "Cinturón", products: ["cin"], units: 400, variants: [] }] });
  const one = checkEntries([b, a], new Map([["drop-hn:cin", [entry("2026-12-12T18:00:00Z", 400)]]]));
  assert.equal(one.get(a.key)!.done, true);
  assert.equal(one.get(b.key)!.done, false);
  const two = checkEntries([b, a], new Map([["drop-hn:cin", [entry("2026-12-05T18:00:00Z", 400), entry("2026-12-12T18:00:00Z", 400)]]]));
  assert.equal(two.get(a.key)!.at, "2026-12-05T18:00:00Z");
  assert.equal(two.get(b.key)!.at, "2026-12-12T18:00:00Z");
});

test("no cuentan las entradas de antes de salir el traslado ni las de más de 15 días después de recibido", () => {
  const r = rec({ since: "2026-12-12T00:00:00Z", received_at: "2026-12-18T21:00:00Z" });
  const early = checkEntries([r], new Map([["drop-hn:boxers", [entry("2026-12-10T10:00:00Z", 225)]]])).get(r.key)!;
  assert.equal(early.done, false);
  const lateOne = checkEntries([r], new Map([["drop-hn:boxers", [entry("2027-01-04T10:00:00Z", 225)]]])).get(r.key)!;
  assert.equal(lateOne.done, false);
  const inTime = checkEntries([r], new Map([["drop-hn:boxers", [entry("2026-12-30T10:00:00Z", 225)]]])).get(r.key)!;
  assert.equal(inTime.done, true);
});

test("un producto que todavía no está en Drop del país deja la recepción sin cerrar", () => {
  const r = rec({ lines: [{ name: "Bóxers", products: ["boxers"], units: 225, variants: [] }, { name: "Moringa Rosabella", products: [], units: 40, variants: [] }] });
  const c = checkEntries([r], new Map([["drop-hn:boxers", [entry("2026-12-18T19:43:49Z", 225)]]])).get(r.key)!;
  assert.deepEqual(c.lines.map((l) => l.state.kind), ["in", "unlinked"]);
  assert.equal(c.done, false);
  assert.equal(c.pending, 1);
});

test("en qué va una recepción frente a Drop", () => {
  const base = rec({ received_at: "2026-12-19T02:00:00Z" });
  assert.equal(entryStatus(base, NOW), "waiting");
  assert.equal(entryStatus(rec({}), NOW), "late");
  assert.equal(entryStatus(rec({ stocked_at: "2026-12-18T23:00:00Z" }), NOW), "stocked");
  assert.equal(entryStatus(rec({ seen_at: "2026-12-18T19:43:49Z" }), NOW), "seen");
  // una bodega de Mireva, o nada bueno que ingresar
  assert.equal(entryStatus(rec({ account_id: null, account: null }), NOW), "none");
  assert.equal(entryStatus(rec({ lines: [] }), NOW), "none");
  assert.equal(needsEntry(rec({})), true);
  assert.equal(awaitsEntry(rec({})), true);
  assert.equal(awaitsEntry(rec({ seen_at: "2026-12-18T19:43:49Z" })), false);
  assert.equal(awaitsEntry(rec({ account_id: null })), false);
});

const late = (over: Partial<LateEntry>): LateEntry => ({
  key: "tr:t2:alex", kind: "transfer", code: "TR-2026-018", href: "/imports/transfers/t2", place: "Bodega Alex El Salvador", country: "SV", account: "Drop El Salvador", units: 204,
  received_at: "2026-12-18T23:30:00Z", ...over,
});

test("avisan las que pasaron 2 horas y no son de hace más de 30 días, de la más vieja a la más nueva", () => {
  const list = [
    late({ key: "a", code: "TR-A", received_at: "2026-12-19T01:30:00Z" }), // 1 h 30: todavía no
    late({ key: "b", code: "TR-B", received_at: "2026-12-19T00:59:00Z" }), // 2 h 01
    late({ key: "c", code: "TR-C", received_at: "2026-12-16T22:39:29Z" }),
    late({ key: "d", code: "TR-D", received_at: "2026-11-13T16:43:20Z" }), // más de 30 días: se cierra a mano
  ];
  assert.deepEqual(lateEntries(list, NOW).map((l) => l.code), ["TR-C", "TR-B"]);
});

test("textos: hace cuánto se recibió", () => {
  assert.equal(agoText("2026-12-19T02:20:00Z", NOW), "hace 40 min");
  assert.equal(agoText("2026-12-18T23:30:00Z", NOW), "hace 3 h");
  assert.equal(agoText("2026-12-17T08:00:00Z", NOW), "hace 43 h");
  assert.equal(agoText("2026-12-16T22:39:29Z", NOW), "hace 2 días");
  assert.equal(lateEntryTitle(late({}), NOW), "TR-2026-018: 204 u. recibidas hace 3 h sin entrar a Drop");
});

test("aviso de Inicio: una sola recepción, o varias en un solo aviso", () => {
  const [one] = dropEntryAlert([late({})], NOW);
  const v = describeAlert(one);
  assert.equal(v.tone, "danger");
  assert.equal(v.title, "TR-2026-018: 204 u. recibidas hace 3 h sin entrar a Drop");
  assert.match(v.detail, /Bodega Alex El Salvador ya contó\. Ingresa esas unidades en Drop El Salvador/);
  assert.equal(v.href, "/imports/ingresos");

  const [many] = dropEntryAlert([late({}), late({ key: "x", code: "OP-2026-001", kind: "lab", place: "Bodega Drop Guatemala", account: "Drop Guatemala", units: 300 })], NOW);
  const m = describeAlert(many);
  assert.equal(m.title, "2 recepciones sin entrar a Drop");
  assert.match(m.detail, /TR-2026-018 en Bodega Alex El Salvador \(204\u00a0u\., hace 3 h\), OP-2026-001 en Bodega Drop Guatemala/);

  assert.deepEqual(dropEntryAlert([], NOW), []);
});

test("sin acceso a Compras no se ve el aviso de entrada a Drop", () => {
  const data = { total: 1, alerts: dropEntryAlert([late({})], NOW) };
  const access = { money: true, orders: true, products: true, stores: true, profit: true };
  assert.equal(visibleAlerts(data, { ...access, imports: false }).alerts.length, 0);
  assert.equal(visibleAlerts(data, { ...access, imports: true }).alerts.length, 1);
  assert.equal(describeAlert(data.alerts[0], undefined, { ...access, imports: false }).href, "");
});

test("correo de las 2 horas: asunto, lista y enlace a la lista de Compras", async () => {
  const { lateEntryEmail } = await import("./drop-entry.ts");
  const one = lateEntryEmail([late({})], "https://panel.example/", NOW);
  assert.equal(one.subject, "Falta ingresar en Drop · TR-2026-018 (Bodega Alex El Salvador)");
  assert.match(one.text, /Una bodega registró su conteo hace más de 2 horas y Drop todavía no muestra la entrada\./);
  assert.match(one.text, /- TR-2026-018 · Bodega Alex El Salvador: 204 u\. recibidas hace 3 h\. Bodega Alex El Salvador ya contó\./);
  assert.match(one.text, /Ver qué falta ingresar: https:\/\/panel\.example\/imports\/ingresos/);
  assert.match(one.html, /href="https:\/\/panel\.example\/imports\/ingresos"/);
  const two = lateEntryEmail([late({}), late({ key: "i", kind: "import", code: "IMP-2026-012", place: "Bodega Drop Guatemala <b>", account: "Drop Guatemala", units: 240 })], "https://panel.example", NOW);
  assert.equal(two.subject, "Falta ingresar en Drop · 2 recepciones");
  assert.match(two.text, /IMP-2026-012 · Bodega Drop Guatemala <b>: 240 u\. recibidas hace 3 h\. Bodega Drop Guatemala <b> ya la contó\. Ingrésala en Drop Guatemala/);
  // el nombre de la bodega va escapado en el HTML
  assert.match(two.html, /Bodega Drop Guatemala &lt;b&gt;/);
  assert.doesNotMatch(two.html, /Guatemala <b>/);
});

test("producto duplicado en Drop: la entrada hecha en el producto nuevo cierra la recepción enlazada al viejo", () => {
  // El Salvador, bóxers: el traslado quedó enlazado al producto creado el 10 dic (sin stock) y el inventario se
  // ingresó el 18 dic en otro producto con el mismo nombre
  const catalog = [{ external_id: "old", name: "Pack de 4 Bóxers para Hombre", sku: "PACK.BOX" }, { external_id: "new", name: "Pack de 4 Bóxers para Hombre", sku: "PACK.BOX" }];
  const lines = entryLines([
    item({ name: "Pack de 4 Bóxers para Hombre", account_id: SV.id, product_external_id: "old", variant: "L", received_qty: 31 }),
    item({ name: "Pack de 4 Bóxers para Hombre", account_id: SV.id, product_external_id: "old", variant: "XL", received_qty: 78 }),
  ], SV, catalog);
  assert.deepEqual(lines.map((l) => [l.products, l.units]), [[["new", "old"], 109]]);
  const r = rec({ key: "tr:t2:alex", place: "Bodega Alex El Salvador", country: "SV", account_id: SV.id, account: SV.name, received_at: "2026-12-16T22:39:29Z", lines });
  const c = checkEntries([r], new Map([["drop-sv:new", [entry("2026-12-18T20:39:47Z", 30, "INITIAL_STOCK"), entry("2026-12-18T20:39:47Z", 80, "INITIAL_STOCK")]]])).get(r.key)!;
  assert.equal(c.done, true);
  assert.equal(c.seen, 110);
});
