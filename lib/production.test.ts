import assert from "node:assert/strict";
import { test } from "node:test";
import {
  arrivalFloor, boxLabels, cleanDeliveries, cleanPromise, countText, deliveryPlan, handCount, handSent, owedNow, splitCount, cleanLabReception, countryAllocation, courtesyByCountry, courtesySplit, deliveryDestinations, deliveryGift, hubCourtesy, hubGift, orderGift, hubReception, movedPromise, nextOrderCode, orderCourtesy, orderProgress, progressText, raulitoCost,
  receptionText, replaceLines, replaceNotice, specMissing, statusAfter, visibleToLab, withCourtesy,
  type DeliveryView,
} from "./production.ts";
import type { TransferPoint } from "./transfers.ts";

const P = (code: string, country: string, extra: Partial<TransferPoint> = {}): TransferPoint => ({
  id: code, code, name: code, country, city: null, goods: "both", is_origin: false, is_destination: true, accounts: [], active: true, position: 0, ...extra,
});
const POINTS: TransferPoint[] = [
  P("boxful_gt", "GT", { is_origin: true, accounts: ["miranova_gt"], position: 10 }),
  P("altamira", "GT", { is_origin: true, goods: "maquila", position: 20 }),
  P("tgu", "HN", { accounts: ["mireva_hn"], position: 30 }),
  P("sps", "HN", { accounts: ["miranova_hn"], position: 40 }),
  P("alex_sv", "SV", { accounts: ["miranova_sv"], position: 50 }),
];
const d = (qty: number, reception: DeliveryView["reception"] = null, courtesy_qty = 0) => ({ qty, courtesy_qty, reception });

test("avance de la orden: lo que falta o llega dañado queda por reponer en la siguiente entrega", () => {
  const order = { qty_requested: 1000, qty_courtesy: 50 };
  assert.equal(progressText(orderProgress(order, [])), "Faltan 1,000 por entregar");
  // primera entrega en camino: cuenta por lo que dijo el laboratorio
  const one = orderProgress(order, [d(600, null, 30)]);
  assert.deepEqual([one.dispatched, one.in_transit, one.good, one.pending, one.to_replace, one.complete], [600, 600, 0, 400, 0, false]);
  assert.equal(progressText(one), "Faltan 400 por entregar · 600 en camino");
  // la bodega contó 580 y 10 dañadas: 570 buenas; faltan 430, de las que 30 son reposición
  const counted = orderProgress(order, [d(600, { arrived_at: "2026-12-10", received: 580, damaged: 10, courtesy: 30 }, 30)]);
  assert.deepEqual([counted.good, counted.shortage, counted.damaged, counted.pending, counted.to_replace, counted.courtesy_received], [570, 20, 10, 430, 30, 30]);
  assert.equal(progressText(counted), "Faltan 430 por entregar (30 son reposición)");
  // segunda entrega con las 430 y recibida completa: orden completa
  const done = orderProgress(order, [
    d(600, { arrived_at: "2026-12-10", received: 580, damaged: 10, courtesy: 30 }, 30),
    d(430, { arrived_at: "2026-12-15", received: 430, damaged: 0, courtesy: 20 }, 20),
  ]);
  assert.deepEqual([done.pending, done.in_transit, done.complete, done.courtesy_received], [0, 0, true, 50]);
  assert.equal(progressText(done), "Completa");
  // estado que le toca
  assert.equal(statusAfter({ status: "requested" }, orderProgress(order, [])), "requested");
  // sin entregas se queda como la dejó Miranova; si se quita la única entrega, vuelve a "En proceso"
  assert.equal(statusAfter({ status: "in_progress" }, orderProgress(order, [])), "in_progress");
  assert.equal(statusAfter({ status: "transit" }, orderProgress(order, [])), "in_progress");
  assert.equal(statusAfter({ status: "requested" }, one), "transit");
  assert.equal(statusAfter({ status: "transit" }, counted), "in_progress");
  assert.equal(statusAfter({ status: "transit" }, done), "arrived");
  assert.equal(statusAfter({ status: "cancelled" }, done), "cancelled");
});

test("lo que ve el laboratorio: reparto por país y las órdenes sin cancelar, con o sin ficha técnica", () => {
  assert.deepEqual(countryAllocation({ miranova_gt: 400, dropi_gt: 100, miranova_hn: 300, mireva_hn: 100, miranova_sv: 100 }), [
    { country: "GT", qty: 500 }, { country: "HN", qty: 400 }, { country: "SV", qty: 100 },
  ]);
  assert.equal(visibleToLab({ status: "requested" }, true), true);
  // la ficha técnica es opcional (SPEC_REQUIRED); si vuelve a ser obligatoria, sin ella no la ve
  assert.equal(visibleToLab({ status: "requested" }, false), true);
  assert.equal(visibleToLab({ status: "cancelled" }, false), false);
  assert.equal(visibleToLab({ status: "requested" }, false, true), false);
  assert.equal(visibleToLab({ status: "requested" }, true, true), true);
  assert.equal(specMissing(false), false);
  assert.equal(specMissing(false, true), true);
  assert.equal(visibleToLab({ status: "cancelled" }, true), false);
  assert.equal(nextOrderCode(2026, ["OP-2026-001", "OP-2026-007", null, "OP-2025-040"]), "OP-2026-008");
  assert.equal(nextOrderCode(2027, []), "OP-2027-001");
});

test("destinos de una entrega: la bodega de Guatemala y, directo con Raulito, las de Honduras a las que les falta", () => {
  const order = { id: "o1", lab_point_id: "altamira", distribution: { miranova_gt: 400, miranova_hn: 300, mireva_hn: 100, miranova_sv: 200 } };
  const dests = deliveryDestinations(order, POINTS, new Map([["lab:o1:miranova_hn", 100], ["lab:o1:mireva_hn", 100]]));
  // El Salvador no va directo (se junta en Guatemala); a Tegucigalpa ya se le mandó todo
  assert.deepEqual(dests.map((x) => [x.point_id, x.direct, x.account, x.left]), [["boxful_gt", false, null, null], ["sps", true, "miranova_hn", 200]]);

});

const DESTS = [
  { point_id: "boxful_gt", name: "boxful_gt", country: "GT", direct: false, account: null, left: null },
  { point_id: "sps", name: "sps", country: "HN", direct: true, account: "miranova_hn" as const, left: 100 },
];
const DIST = { miranova_gt: 200, miranova_hn: 100, miranova_sv: 200 };
const orderOf = (deliveries: Partial<DeliveryView>[] = []) => {
  const list = deliveries.map((x) => ({ courtesy_qty: 0, reception: null, transfer_id: null, ...x })) as DeliveryView[];
  return { distribution: DIST, deliveries: list, progress: orderProgress({ qty_requested: 500, qty_courtesy: 0 }, list) };
};

test("plan de una entrega: lo que cuenta la bodega de Guatemala, lo que sigue a El Salvador y lo directo a Honduras", () => {
  const plan = deliveryPlan(orderOf(), DESTS);
  assert.deepEqual([plan.pending, plan.hub?.units, plan.through, plan.direct?.units], [500, 200, 200, 100]);
  // lo de El Salvador ya salió en la primera; falta reponer 50 de lo que se contó
  const counted = { qty: 400, through_qty: 200, reception: { arrived_at: "2026-12-20", received: 370, damaged: 20, courtesy: 0 } };
  const sent = { qty: 100, transfer_id: "t1" };
  const again = deliveryPlan(orderOf([counted, sent]), DESTS.map((d) => ({ ...d, left: d.direct ? 0 : null })));
  assert.deepEqual([again.pending, again.expected, again.hub?.units, again.through, again.direct?.units], [50, 50, 50, 0, 0]);
  // si va en la siguiente orden, no se espera en esta
  assert.equal(deliveryPlan(orderOf([{ ...counted, replace_mode: "next" }, sent]), []).expected, 0);
});

test("una entrega con varios productos se registra una sola vez y se parte por destino", () => {
  const A = { id: "a", product: "Hepatex", requested_at: "2026-12-15", plan: deliveryPlan(orderOf(), DESTS) };
  const B = { id: "b", product: "Digescan", requested_at: "2026-12-15", plan: deliveryPlan(orderOf(), DESTS) };
  const ctx = { orders: [A, B], today: "2026-12-18" };
  const line = { hub: "200", through: "200", direct: "100", courtesy: "50", lot: " L-1 ", boxes: "4", direct_boxes: "1" };
  const base = { lines: { a: line, b: { ...line, courtesy: "", lot: "L-2" } }, dispatched_at: "2026-12-18", direct_at: "2026-12-25", eta: "2026-12-30", open: 1, sealed: 1 };
  const ok = cleanDeliveries(base, ctx);
  assert.ok(ok.ok);
  assert.deepEqual(ok.ok && ok.rows.map((r) => [r.order.id, r.dest.point_id, r.row.qty, r.row.through_qty, r.row.courtesy_qty, r.row.lot, r.row.boxes, r.row.dispatched_at, r.row.eta, r.row.carrier]), [
    ["a", "boxful_gt", 400, 200, 50, "L-1", 4, "2026-12-18", null, null], ["a", "sps", 100, 0, 0, "L-1", 1, "2026-12-25", "2026-12-30", "Raulito"],
    ["b", "boxful_gt", 400, 200, 0, "L-2", 4, "2026-12-18", null, null], ["b", "sps", 100, 0, 0, "L-2", 1, "2026-12-25", "2026-12-30", "Raulito"],
  ]);
  // Raulito cobra Q5 por unidad que lleva, también las de cortesía
  assert.equal(raulitoCost({ qty: 200, courtesy_qty: 10 }), 1050);

  const msg = (over: Record<string, unknown> = {}, a: Record<string, unknown> = {}) => { const r = cleanDeliveries({ ...base, ...over, lines: { ...base.lines, a: { ...line, ...a }, ...(over.lines as object) } } as never, ctx); return r.ok ? "ok" : r.msg; };
  assert.equal(msg(), "ok");
  assert.equal(msg({}, { lot: " " }), "Escribe el número de lote de Hepatex.");
  assert.equal(msg({}, { boxes: "" }), "Escribe en cuántas cajas va lo de Hepatex para la bodega de Guatemala.");
  assert.equal(msg({}, { direct_boxes: "" }), "Escribe en cuántas cajas va lo de Hepatex para Honduras.");
  assert.equal(msg({}, { hub: "300" }), "Solo faltan 500 unidades por entregar de Hepatex. Si van unidades de regalo, ponlas en cortesía.");
  assert.equal(msg({}, { hub: "100", direct: "200" }), "A sps solo le faltan 100 unidades de Hepatex.");
  assert.equal(msg({ eta: "" }), "Escribe la fecha estimada de llegada a sps.");
  assert.match(msg({ open: 0 }), /^Falta la foto de la caja abierta/);
  assert.match(msg({ sealed: 0 }), /^Falta la foto de la caja sellada/);
  assert.equal(msg({ photos: 11 }), "Máximo 12 fotos por entrega.");
  // lista hoy y sale otro día: se puede hasta 30 días después
  assert.equal(msg({ dispatched_at: "2027-01-18" }), "La fecha de salida puede ser hasta 30 días después de hoy.");
  assert.equal(msg({}, { expires: "2026-12-01" }), "La fecha de vencimiento de Hepatex ya pasó: revísala.");
  // si falta empacar algo hay que decir por qué, y el motivo queda en lo que sí va
  assert.equal(msg({ lines: { b: {} } }), "Falta empacar 500 u. de Digescan. Si lo mandas así, escribe el motivo.");
  assert.equal(msg({}, { hub: "150" }), "Falta empacar 50 u. de Hepatex. Si lo mandas así, escribe el motivo.");
  const part = cleanDeliveries({ ...base, lines: { a: line }, reason: "  falta   el envase " }, ctx);
  assert.deepEqual(part.ok && [part.rows.length, part.rows[0].row.partial_reason, part.incomplete], [2, "falta el envase", [{ product: "Digescan", units: 500, none: true }]]);
  assert.equal(msg({ lines: { a: {}, b: {} } }), "Escribe cuántas unidades van en esta entrega.");
});

test("recepción en la bodega de Guatemala: el total que llegó, las dañadas, cuándo llegó y cuándo se contó", () => {
  // 500 pedidas y 50 de cortesía, de las que 200 siguen a El Salvador sin contarse: se cuentan 350
  const delivery = { qty: 500, courtesy_qty: 50, through_qty: 200 };
  const ctx = { from: "2026-12-16", today: "2026-12-18", delivery };
  assert.equal(handSent(delivery), 350);
  const ok = cleanLabReception({ received: "320", damaged: "20", arrived_at: "2026-12-17", counted_on: "2026-12-18", late: true, note: " Una caja abierta ", photos: 1 }, ctx);
  assert.deepEqual(ok, { ok: true, row: { received_at: "2026-12-17", received_qty: 470, damaged_qty: 20, courtesy_received: 50, received_note: "Una caja abierta", counted_on: "2026-12-18", late_arrival: true } });
  // lo que ve quien cuenta: 30 faltan y 20 dañadas, 50 por reponer
  const seen = { ...delivery, reception: { arrived_at: "2026-12-17", received: 470, damaged: 20, courtesy: 50 } };
  assert.deepEqual(handCount(seen), { sent: 350, through: 200, received: 320, damaged: 20, missing: 30, extra: 0, good: 300, replace: 50 });
  assert.equal(countText(seen), "320 de 350 u. · faltan 30 · 20 dañadas");
  assert.equal(orderProgress({ qty_requested: 500, qty_courtesy: 50 }, [seen]).to_replace, 50);
  const msg = (over: Record<string, unknown>) => { const r = cleanLabReception({ received: "350", arrived_at: "2026-12-17", photos: 1, ...over } as never, ctx); return r.ok ? "ok" : r.msg; };
  assert.equal(msg({ received: "" }), "Escribe cuántas unidades llegaron (0 si no llegó ninguna).");
  assert.equal(msg({ received: "0" }), "ok");
  assert.equal(msg({ damaged: "500" }), "No pueden ser más dañadas que recibidas.");
  assert.equal(msg({ photos: 0 }), "Sube al menos una foto de lo que recibiste.");
  assert.equal(msg({ arrived_at: "2026-12-15" }), "Revisa la fecha en que llegó: la orden se pidió después (16 dic 2026).");
  assert.equal(msg({ arrived_at: "2026-12-19" }), "La fecha de llegada no puede ser futura.");
  assert.equal(msg({ counted_on: "2026-12-16" }), "No se pudo contar antes de que llegara: revisa las fechas.");
  assert.equal(msg({ counted_on: "2026-12-19" }), "La fecha del conteo no puede ser futura.");
  // si todo sigue a El Salvador no hay nada que contar
  const pass = cleanLabReception({ arrived_at: "2026-12-17", photos: 1 }, { ...ctx, delivery: { qty: 200, courtesy_qty: 0, through_qty: 200 } });
  assert.equal(pass.ok && pass.row.received_qty, 200);
  // la cortesía se da por completa; si no llegó ni eso, es lo único que hay
  assert.deepEqual(splitCount(30, 0, { qty: 500, courtesy_qty: 50 }), { received_qty: 0, courtesy_received: 30 });
  assert.deepEqual(splitCount(560, 0, { qty: 500, courtesy_qty: 50 }), { received_qty: 510, courtesy_received: 50 });

  const view = { qty: 500, reception: hubReception({ received_at: "2026-12-17", received_qty: 480, damaged_qty: 5, courtesy_received: 10 }) };
  assert.equal(receptionText(view), "480 de 500 u. · faltan 20 · 5 dañadas · 10 de cortesía");
  assert.equal(receptionText({ qty: 500, reception: { arrived_at: "2026-12-17", received: 500, damaged: 0, courtesy: 0 } }), "500 de 500 u. · completo");
  assert.equal(receptionText({ qty: 500, reception: null }), "Sin recibir");
  assert.equal(hubReception({ received_at: null, received_qty: null, damaged_qty: 0, courtesy_received: 0 }), null);
  assert.deepEqual(boxLabels({ boxes: 3 }), [{ n: 1, of: 3 }, { n: 2, of: 3 }, { n: 3, of: 3 }]);
});

test("cortesía: va al destino con más unidades solicitadas y, si empatan, se reparte por igual", () => {
  // uno solo arriba: se la lleva toda
  assert.deepEqual(courtesySplit({ miranova_gt: 250, miranova_hn: 250, miranova_sv: 500 }, 40), { miranova_sv: 40 });
  // empate en el primer lugar: mitad y mitad; la unidad que sobra, al primero del reparto
  assert.deepEqual(courtesySplit({ miranova_gt: 500, miranova_sv: 500, miranova_hn: 100 }, 40), { miranova_gt: 20, miranova_sv: 20 });
  assert.deepEqual(courtesySplit({ miranova_gt: 500, miranova_sv: 500 }, 5), { miranova_gt: 3, miranova_sv: 2 });
  assert.deepEqual(courtesySplit({ miranova_gt: 300, miranova_hn: 300, miranova_sv: 300 }, 2), { miranova_gt: 1, miranova_hn: 1 });
  // sin cortesía o sin reparto no hay nada que asignar
  assert.deepEqual(courtesySplit({ miranova_sv: 500 }, 0), {});
  assert.deepEqual(courtesySplit({}, 30), {});
  assert.deepEqual(withCourtesy({ miranova_gt: 250, miranova_sv: 500 }, { miranova_sv: 40 }), { miranova_gt: 250, miranova_sv: 540 });
  // lo que cuenta: lo que dijo el laboratorio hasta que la bodega la cuenta; lo de una entrega directa no se reparte
  const deliveries = [
    { courtesy_qty: 30, reception: null, transfer_id: null },
    { courtesy_qty: 20, reception: { arrived_at: "2026-12-15", received: 400, damaged: 0, courtesy: 18 }, transfer_id: null },
    { courtesy_qty: 10, reception: null, transfer_id: "t1" },
  ];
  assert.equal(orderCourtesy(deliveries), 58);
  assert.equal(hubCourtesy(deliveries), 48);
});

test("cortesía: cada país lleva la suya desde que se registra la entrega", () => {
  const dests = [
    { point_id: "boxful_gt", name: "Drop Guate", country: "GT", direct: false, account: null, left: null },
    { point_id: "sps", name: "SPS", country: "HN", direct: true, account: "miranova_hn" as const, left: 600 },
  ];
  // los dos casos de la prueba OP-2026-004: pidieron lo mismo los tres países
  for (const [each, gift, gt, hn, sv] of [[100, 20, 107, 107, 106], [200, 30, 210, 210, 210]]) {
    const distribution = { miranova_gt: each, miranova_hn: each, miranova_sv: each };
    const plan = deliveryPlan({ distribution, progress: { pending: each * 3, replace_next: 0 }, deliveries: [] }, dests);
    const r = cleanDeliveries({
      lines: { a: { hub: `${each}`, through: `${each}`, direct: `${each}`, courtesy: `${gift}`, lot: "L1", boxes: "2", direct_boxes: "1" } },
      dispatched_at: "2026-12-30", direct_at: "2027-01-01", eta: "2027-01-08", open: 1, sealed: 1,
    }, { orders: [{ id: "a", product: "Producto", requested_at: "2026-12-26", plan }], today: "2026-12-30" });
    assert.ok(r.ok);
    if (!r.ok) return;
    const [hub, direct] = r.rows.map((x) => x.row);
    assert.equal(handSent(hub), gt, "lo que cuenta Guatemala");
    assert.equal(hub.through_qty + hub.through_courtesy, sv, "lo que sigue a El Salvador");
    assert.equal(direct.qty + direct.courtesy_qty, hn, "lo que recibe Honduras");
    assert.equal(hub.courtesy_qty + direct.courtesy_qty, gift);
    // lo que queda por enviar desde Guatemala: solo lo de El Salvador; Honduras ya tiene lo suyo
    const left = hubGift(distribution, hub.courtesy_qty, direct.courtesy_qty);
    assert.deepEqual([left.miranova_gt, left.miranova_hn, left.miranova_sv], [gt - each, undefined, sv - each]);
    const seen = [{ courtesy_qty: hub.courtesy_qty, reception: null, transfer_id: null }, { courtesy_qty: direct.courtesy_qty, reception: null, transfer_id: "t1" }];
    assert.deepEqual(orderGift(distribution, seen), { miranova_gt: gt - each, miranova_hn: hn - each, miranova_sv: sv - each });
    // Guatemala cuenta 5 menos y 2 dañadas: falta de lo pedido, la cortesía queda completa
    const c = splitCount(gt - 5, 2, hub);
    assert.deepEqual(c, { received_qty: each * 2 - 5, courtesy_received: hub.courtesy_qty });
    const count = handCount({ ...hub, reception: { arrived_at: "2026-12-30", received: c.received_qty, damaged: 2, courtesy: c.courtesy_received } })!;
    assert.deepEqual([count.sent, count.through, count.received, count.missing, count.good, count.replace], [gt, sv, gt - 5, 5, gt - 7, 7]);
  }
});

test("cortesía: al país con más unidades, y qué pasa si algo no va en la entrega", () => {
  const same = [{ country: "GT", qty: 100 }, { country: "HN", qty: 100 }, { country: "SV", qty: 100 }];
  assert.deepEqual(courtesyByCountry([{ country: "GT", qty: 150 }, { country: "HN", qty: 200 }, { country: "SV", qty: 150 }], 15), { HN: 15 });
  // cuenta el país completo, no cada cuenta por separado
  assert.deepEqual(courtesySplit({ miranova_gt: 300, miranova_hn: 200, mireva_hn: 250 }, 10), { mireva_hn: 10 });
  // Honduras no va en esta entrega: su parte queda en Guatemala y sale después
  assert.deepEqual(deliveryGift(same, 20, { hub: 100, through: 100, direct: 0 }), { hub: 20, through: 6, direct: 0 });
  assert.deepEqual(hubGift({ miranova_gt: 100, miranova_hn: 100, miranova_sv: 100 }, 20, 0), { miranova_gt: 7, miranova_hn: 7, miranova_sv: 6 });
  // si todo va directo, la cortesía va con eso, y lo que después llegue a Guatemala es de los demás
  assert.deepEqual(deliveryGift(same, 20, { hub: 0, through: 0, direct: 100 }), { hub: 0, through: 0, direct: 20 });
  assert.deepEqual(hubGift({ miranova_gt: 100, miranova_hn: 100, miranova_sv: 100 }, 10, 20), { miranova_gt: 5, miranova_sv: 5 });
  assert.deepEqual(deliveryGift(same, 0, { hub: 1, through: 1, direct: 1 }), { hub: 0, through: 0, direct: 0 });
});

test("aviso de reposición: qué faltó o llegó dañado en cada entrega y cuánto hay que reponer", () => {
  const deliveries = [
    { number: 1, qty: 600, lot: "L-2291", courtesy_qty: 0, reception: { arrived_at: "2026-12-10", received: 580, damaged: 10, courtesy: 0 } },
    { number: 2, qty: 200, lot: "L-2292", courtesy_qty: 0, reception: { arrived_at: "2026-12-14", received: 200, damaged: 1, courtesy: 0 } },
    { number: 3, qty: 100, lot: "L-2293", courtesy_qty: 0, reception: null },
  ];
  assert.deepEqual(replaceLines(deliveries), ["entrega 1: faltaron 20 y 10 llegaron dañadas", "entrega 2: 1 llegó dañada"]);
  const p = orderProgress({ qty_requested: 1000, qty_courtesy: 0 }, deliveries);
  assert.equal(p.to_replace, 31);
  assert.equal(replaceNotice({ code: "OP-2026-001", product: "Drenaje" }, deliveries, p), [
    "Aviso de Miranova · OP-2026-001 Drenaje",
    "Entrega 1 (lote L-2291), contada por la bodega el 10 dic 2026: llegaron 580 de 600 u.; faltaron 20 y 10 llegaron dañadas.",
    "Entrega 2 (lote L-2292), contada por la bodega el 14 dic 2026: llegaron 200 de 200 u.; 1 llegó dañada.",
    "Por reponer cuanto antes: 31 u.",
  ].join("\n"));
  assert.equal(replaceNotice({ code: "OP-2026-002", product: "Drenaje" }, [], { to_replace: 0, replace_next: 0 }), null);
});

test("reposición: ya, en la siguiente orden o no se cobra", () => {
  const order = { qty_requested: 500, qty_courtesy: 0 };
  const one = (replace_mode: DeliveryView["replace_mode"], more: Parameters<typeof orderProgress>[1] = []) =>
    orderProgress(order, [{ qty: 500, courtesy_qty: 0, reception: { arrived_at: "2026-12-10", received: 480, damaged: 20, courtesy: 0 }, replace_mode }, ...more]);
  const pick = (p: ReturnType<typeof orderProgress>) => [p.pending, p.to_replace, p.replace_next, p.replace_open, p.waived, p.complete];
  assert.deepEqual(pick(one(null)), [40, 40, 0, 40, 0, false]);
  assert.deepEqual(pick(one("now")), [40, 40, 0, 0, 0, false]);
  assert.deepEqual(pick(one("next")), [40, 40, 40, 0, 0, false]);
  assert.equal(owedNow(one("next")), 0);
  // no se cobra ni se produce: la orden queda completa con 460 buenas
  assert.deepEqual(pick(one("waived")), [0, 0, 0, 0, 40, true]);
  assert.equal(one("waived").good, 460);
  // la reposición ya va en camino
  assert.deepEqual(pick(one("now", [d(40)])), [0, 0, 0, 0, 0, false]);
});

test("entrega prometida: el laboratorio la mueve, dice por qué si se atrasa y queda la primera fecha", () => {
  const order = { promised_at: "2026-12-22", promised_first: null };
  const move = (input: { promised_at?: string; reason?: string }, o = order as { promised_at: string | null; promised_first: string | null }) => cleanPromise(input, { today: "2026-12-20", order: o });
  assert.deepEqual(move({ promised_at: "2026-12-28", reason: "  falta   envase " }), { ok: true, row: { promised_at: "2026-12-28", promised_first: "2026-12-22", promised_reason: "falta envase" } });
  const msg = (r: ReturnType<typeof move>) => (r.ok ? "ok" : r.msg);
  assert.equal(msg(move({ promised_at: "2026-12-28" })), "Escribe por qué se atrasa: Miranova lo ve.");
  assert.equal(msg(move({ promised_at: "2026-12-21" })), "ok");
  assert.equal(msg(move({ promised_at: "2026-12-19", reason: "x" })), "La entrega prometida no puede ser una fecha pasada.");
  assert.equal(msg(move({ promised_at: "2026-12-22" })), "Es la misma fecha que ya tiene.");
  // la segunda vez sigue la fecha original de Miranova; sin fecha antes, no hay nada que comparar
  const again = move({ promised_at: "2026-12-30", reason: "otra vez" }, { promised_at: "2026-12-28", promised_first: "2026-12-22" });
  assert.equal(again.ok && again.row.promised_first, "2026-12-22");
  assert.equal(msg(move({ promised_at: "2026-12-30" }, { promised_at: null, promised_first: null })), "ok");
  assert.equal(movedPromise({ promised_at: "2026-12-28", promised_first: "2026-12-22", promised_reason: "falta envase" }), "antes 22 dic 2026: falta envase");
  assert.equal(movedPromise({ promised_at: "2026-12-22", promised_first: "2026-12-22" }), null);
});

test("llegada: hasta una semana antes de la salida que dijo el laboratorio, sin pasar de cuando se pidió", () => {
  assert.equal(arrivalFloor({ dispatched_at: "2026-12-22" }, "2026-12-01"), "2026-12-15");
  assert.equal(arrivalFloor({ dispatched_at: "2026-12-22" }, "2026-12-20"), "2026-12-20");
});
