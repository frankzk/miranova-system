import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanOrder, destinationLabel, draftTotals, lockedChange, units, type OrderDraft } from "./order-draft.ts";
import { orderBase, sameOrder } from "./lab-purchases.ts";
import { nextOrderCode } from "./production.ts";

const LINES: { product: string; quantity: number; byCountry: Record<string, number> }[] = [
  { product: "Magnesio", quantity: 2300, byCountry: { HN: 500, SV: 1500, GT: 300 } },
  { product: "Gotas de biotina", quantity: 600, byCountry: { HN: 200, SV: 300, GT: 100 } },
  { product: "Sin repartir", quantity: 100, byCountry: {} },
];
const ctx: Parameters<typeof cleanOrder>[1] = {
  today: "2026-12-22", money: true, labs: ["altamira"], countryName: (c) => ({ HN: "Honduras", SV: "El Salvador", GT: "Guatemala" })[c] ?? c,
  line: (id, p) => (id === "r1" ? LINES.find((l) => l.product === p) ?? null : null),
  problem: () => null,
};
const line = (product: string, u: Record<string, string>, hub = "0", more = {}) => ({ request_id: "r1", product, units: u, hub, ...more });
const draft = (patch: Partial<OrderDraft> = {}): OrderDraft => ({
  request_type: "product", lab_point_id: "altamira", requested_by: "Miriam", requested_at: "2026-12-22", promised_at: "2026-12-26", confirm: true,
  lines: [line("Magnesio", { HN: "500", SV: "1,500", GT: "300" }, "0", { price: "Q12.5", store: " ZONAHN ", notes: "Con sello" }), line("Gotas de biotina", { HN: "200", SV: "300", GT: "100" })], ...patch,
});
const msg = (patch: Partial<OrderDraft>, c = ctx) => {
  const r = cleanOrder(draft(patch), c);
  return r.ok ? r.lines : r.msg;
};

test("una orden con varios productos: cada uno con su reparto y su costo", () => {
  const r = cleanOrder(draft(), ctx);
  assert.ok(r.ok);
  assert.deepEqual(r.order, { request_type: "product", lab_point_id: "altamira", requested_by: "Miriam", requested_at: "2026-12-22", promised_at: "2026-12-26" });
  assert.deepEqual(r.lines.map((l) => [l.product, l.produce, l.units, l.hub_units, l.distribution]), [
    ["Magnesio", 2300, 2300, 0, { miranova_hn: 500, miranova_sv: 1500, miranova_gt: 300 }],
    ["Gotas de biotina", 600, 600, 0, { miranova_hn: 200, miranova_sv: 300, miranova_gt: 100 }],
  ]);
  assert.deepEqual([r.lines[0].unit_price_gtq, r.lines[0].store_name, r.lines[0].notes, r.lines[1].unit_price_gtq], [12.5, "ZONAHN", "Con sello", null]);
  // sin permiso de Dinero el costo no se guarda
  const poor = cleanOrder(draft(), { ...ctx, money: false });
  assert.ok(poor.ok && poor.lines[0].unit_price_gtq === null);
});

test("solo se produce lo que falta, y lo que se pide de más va a su país", () => {
  // 300 que ya hay en Guatemala cubren las de Guatemala
  let r = msg({ lines: [line("Magnesio", { HN: "500", SV: "1500", GT: "300" }, "300")] });
  assert.ok(typeof r !== "string");
  assert.deepEqual([r[0].produce, r[0].units, r[0].distribution], [2000, 2000, { miranova_hn: 500, miranova_sv: 1500 }]);
  // 200 de más para Honduras: se producen, pero no son de la solicitud
  r = msg({ lines: [line("Magnesio", { HN: "700", SV: "1500", GT: "300" }, "300")] });
  assert.ok(typeof r !== "string");
  assert.deepEqual([r[0].produce, r[0].units, r[0].distribution], [2200, 2000, { miranova_hn: 700, miranova_sv: 1500 }]);
  assert.deepEqual(draftTotals({ units: { HN: "500", SV: "1,500", GT: "300" }, hub: "300" }), { asked: 2300, produce: 2000 });
  assert.deepEqual([units("1,500"), units(""), units("12.5"), units("-3")], [1500, 0, null, null]);
});

test("lo que no se deja pasar", () => {
  assert.match(msg({ lines: [line("Magnesio", { HN: "400", SV: "1500", GT: "300" })] }) as string, /la solicitud pide 500 u\. para Honduras/);
  assert.match(msg({ lines: [line("Magnesio", { HN: "500", SV: "1500", GT: "300" }, "2300")] }) as string, /elige «Ya está todo en Guatemala»/);
  assert.match(msg({ lines: [line("Sin repartir", { HN: "100" })] }) as string, /^Primero reparte por país/);
  assert.match(msg({ lines: [line("Otro", {})] }) as string, /ya no está por decidir/);
  assert.match(msg({ lines: [draft().lines[0], draft().lines[0]] }) as string, /está dos veces/);
  assert.equal(msg({ lines: [] }), "La orden necesita al menos un producto.");
  assert.equal(msg({}, { ...ctx, problem: (p) => (p === "Magnesio" ? "Primero define «Magnesio»." : null) }), "Primero define «Magnesio».");
  assert.equal(msg({ promised_at: "" }), "Pon la fecha de entrega prometida.");
  assert.match(msg({ promised_at: "2026-12-01" }) as string, /fecha pasada/);
  assert.match(msg({ lab_point_id: "x" }) as string, /laboratorio/);
  assert.match(msg({ requested_by: " " }) as string, /quién la solicita/);
  assert.match(msg({ confirm: false }) as string, /^Marca la casilla/);
});

test("códigos: los productos de una orden comparten el número", () => {
  assert.equal(nextOrderCode(2026, ["OP-2026-002", "OP-2026-003-1", "OP-2026-003-2"]), "OP-2026-004");
  assert.deepEqual([orderBase("OP-2026-003-2"), orderBase("OP-2026-003"), orderBase(null)], ["OP-2026-003", "OP-2026-003", null]);
  const rows = [{ id: "b", group_id: "g", line: 2 }, { id: "a", group_id: "g", line: 1 }, { id: "c", group_id: null, line: 1 }];
  assert.deepEqual([sameOrder(rows, rows[0]).map((r) => r.id), sameOrder(rows, rows[2]).map((r) => r.id)], [["a", "b"], ["c"]]);
  assert.deepEqual([destinationLabel("HN", "Honduras"), destinationLabel("SV", "El Salvador"), destinationLabel("GT", "Guatemala"), destinationLabel("CR", "Costa Rica")], ["Honduras SPS", "Drop Guate / SV", "Drop Guate", "Drop Guate / Costa Rica"]);
});

test("confirmada por el laboratorio, ya no se cambian productos ni cantidades", () => {
  const o = { product: "Magnesio", qty_requested: 100, distribution: { miranova_hn: 100 }, confirmed_at: "2026-12-22T00:00:00Z" };
  assert.equal(lockedChange(o, { ...o }), false);
  assert.equal(lockedChange(o, { ...o, qty_requested: 120 }), true);
  assert.equal(lockedChange(o, { ...o, distribution: { miranova_sv: 100 } }), true);
  assert.equal(lockedChange({ ...o, confirmed_at: null }, { ...o, qty_requested: 120 }), false);
});
