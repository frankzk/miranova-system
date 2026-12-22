import assert from "node:assert/strict";
import { test } from "node:test";
import {
  alertAction, alertDetail, alertMessage, alertPoint, alertUrgency, dueNotices, equivalenceKey, hubSurplus, idleStock, isStale, lowMessage, lowStock, newLeadDays, paceBefore, peakPace, reconcileAlerts, stockAlert, stockAlerts, toOrder, urgentAlertEmail,
  usableStock, type AlertInput, type HubStock, type StoredAlert,
} from "./stock-alerts.ts";

const TODAY = "2026-12-20";
/** Un producto que vende `rate` u./día parejo (hoy va a medias). */
const input = (rate: number, stock: number, p: Partial<AlertInput> = {}, name = "Gotas de magnesio"): AlertInput => ({
  row: { account_id: "hn", account_name: "Drop Honduras", external_id: "p1", code: "GM-01", name, stock, out14: rate * 14, ret14: 0, daily: [...Array(29).fill(rate), 2] },
  country: "HN", incoming: 0, stores: 1, ...p,
});
const hub = (stock: number, rate = 0, p: Partial<HubStock> = {}): HubStock => ({ stock, rate, ...p });

test("punto de alerta: venta diaria por los días de abastecimiento más 3 de colchón", () => {
  // el ejemplo de Miranova: 25 al día y 15 días → 375, más 3 días de colchón → 450
  assert.equal(alertPoint(25, 15), 450);
  assert.equal(alertPoint(25, 30), 825);
  assert.equal(alertPoint(25, 5), 200);
});

test("días de abastecimiento: laboratorio 15, importación 30, y lo fijado a mano manda", () => {
  assert.equal(newLeadDays("lab", null), 15);
  assert.equal(newLeadDays("import", null), 30);
  assert.equal(newLeadDays(null, null), 15);
  assert.equal(newLeadDays("import", 20), 20);
  assert.equal(newLeadDays("lab", 0), 15);
});

test("solo alertan los productos que venden 15 al día o más", () => {
  assert.equal(stockAlert(input(14, 10, { country: "CR" }), 0, TODAY), null);
  assert.ok(stockAlert(input(15, 10, { country: "CR" }), 0, TODAY));
});

test("cuenta el mayor entre 7 y 14 días: un producto que subió esta semana ya alerta", () => {
  // 14 días promedian 20, pero la última semana va a 30
  const i = input(0, 100, { country: "CR" });
  i.row.out14 = 280;
  i.row.daily = [...Array(22).fill(10), ...Array(7).fill(30), 5];
  const a = stockAlert(i, 0, TODAY)!;
  assert.equal(a.rate, 30);
  assert.equal(a.rate14, 20);
});

test("Costa Rica: recibe del proveedor; alerta al cruzar el punto y no antes", () => {
  assert.equal(stockAlert(input(25, 451, { country: "CR" }), 0, TODAY), null);
  const a = stockAlert(input(25, 450, { country: "CR" }), 0, TODAY)!;
  assert.equal(a.point, 450);
  assert.equal(a.pointDays, 18);
  assert.equal(a.transfer, 0);
  // en el punto de alerta, lo que se pide alcanza para 60 días al llegar
  assert.equal(a.order, 1500);
  assert.equal(alertAction(a), "pedir al laboratorio 1,500 u.");
});

test("un producto importado usa 30 días: alerta antes y pide lo mismo en el punto", () => {
  const a = stockAlert(input(25, 800, { country: "CR", origin: "import" }), 0, TODAY)!;
  assert.equal(a.point, 825);
  assert.equal(a.origin, "import");
  assert.ok(a.originKnown);
  assert.match(alertAction(a), /^importar /);
  assert.equal(stockAlert(input(25, 800, { country: "CR", origin: "lab" }), 0, TODAY), null);
});

test("lo que viene en camino cuenta como existencia: si alcanza, no hay alerta", () => {
  assert.equal(stockAlert(input(25, 375, { country: "CR", incoming: 1000 }), 0, TODAY), null);
  const a = stockAlert(input(25, 375, { country: "CR", incoming: 50 }), 0, TODAY)!;
  assert.equal(a.incoming, 50);
});

test("lo que viene llega después de agotarse: avisa para apurarlo", () => {
  // 100 u. a 25 al día se acaban el 24; lo que viene llega el 29
  const a = stockAlert(input(25, 100, { country: "CR", incoming: 2000, nextEta: "2026-12-29" }), 0, TODAY)!;
  assert.equal(a.order, 0);
  assert.equal(a.gapDays, 5);
  assert.equal(alertAction(a), "apurar lo que viene: llega 5 días después de agotarse");
  // si llega antes de agotarse, no hay nada que avisar
  assert.equal(stockAlert(input(25, 100, { country: "CR", incoming: 2000, nextEta: "2026-12-23" }), 0, TODAY), null);
});

test("Honduras con producto en Guatemala: sugiere el traslado y usa 5 + 3 días", () => {
  // con 800 en Guatemala no hace falta producto nuevo; el traslado se pide al quedar 200 (25 × 8)
  assert.equal(stockAlert(input(25, 300), 800, TODAY), null);
  const a = stockAlert(input(25, 200), 5000, TODAY)!;
  assert.equal(a.point, 200);
  assert.equal(a.pointDays, 8);
  assert.equal(a.order, 0);
  // al llegar quedan 75; hacen falta 1,575 para 63 días
  assert.equal(a.transfer, 1500);
  assert.equal(alertAction(a), "trasladar 1,500 u. desde Guatemala");
});

test("Honduras sin producto en Guatemala: pide producto nuevo con 15 + 3 días", () => {
  const a = stockAlert(input(25, 450), 0, TODAY)!;
  assert.equal(a.transfer, 0);
  assert.equal(a.point, 450);
  assert.equal(a.order, 1500);
});

test("Guatemala alcanza solo en parte: traslada lo que hay y pide el resto", () => {
  const a = stockAlert(input(25, 100), 150, TODAY)!;
  assert.equal(a.transfer, 150);
  assert.ok(a.order > 0);
  assert.equal(alertAction(a), `trasladar 150 u. desde Guatemala y pedir al laboratorio ${a.order.toLocaleString("en-US")} u.`);
});

test("Costa Rica y Guatemala no reciben traslado aunque Guatemala tenga", () => {
  const cr = stockAlert(input(25, 200, { country: "CR" }), 5000, TODAY)!;
  assert.equal(cr.transfer, 0);
  assert.equal(cr.hubAvailable, 0);
  assert.ok(cr.order > 0);
  const gt = stockAlert(input(25, 200, { country: "GT" }), 5000, TODAY)!;
  assert.equal(gt.transfer, 0);
});

test("a Guatemala solo le sobra lo que no necesita para su propia venta", () => {
  assert.equal(hubSurplus(hub(800)), 800);
  // vende 20 al día y tarda 15 + 3 días en reponerse: se queda con 360
  assert.equal(hubSurplus(hub(800, 20)), 440);
  assert.equal(hubSurplus(hub(300, 20)), 0);
  assert.equal(hubSurplus(hub(2000, 20, { origin: "import" })), 2000 - 660);
  assert.equal(hubSurplus(null), 0);
});

test("urgencia: muy urgente con 2 tiendas o más, urgente con una", () => {
  assert.equal(alertUrgency(2), "very_urgent");
  assert.equal(alertUrgency(1), "urgent");
  assert.equal(alertUrgency(0), "urgent");
  assert.equal(stockAlert(input(25, 100, { country: "CR", stores: 3 }), 0, TODAY)!.urgency, "very_urgent");
});

test("cuánto pedir: 60 días al llegar, descontando lo que quede de lo que hay", () => {
  assert.equal(toOrder(25, 450, 15), 1500);
  // sin nada, pide los 60 días y el colchón
  assert.equal(toOrder(25, 0, 15), 1575);
  assert.equal(toOrder(25, 5000, 15), 0);
});

test("lo que sobra en Guatemala se reparte una sola vez, primero al que menos días le quedan", () => {
  const hn = input(25, 100);
  const sv = input(30, 60, { country: "SV" });
  sv.row = { ...sv.row, account_id: "sv", account_name: "Drop El Salvador" };
  const list = stockAlerts([hn, sv], new Map([[equivalenceKey("Gotas de Magnesio"), hub(1000)]]), TODAY);
  const bySv = list.find((a) => a.country === "SV")!;
  const byHn = list.find((a) => a.country === "HN")!;
  // El Salvador tiene para 2 días y va primero: se lleva los 1,000
  assert.equal(bySv.transfer, 1000);
  assert.equal(byHn.transfer, 0);
  assert.ok(byHn.order > 0);
});

test("la lista sale con las muy urgentes primero", () => {
  const a = input(25, 300, { country: "CR", stores: 1 });
  const b = input(40, 600, { country: "CR", stores: 4 }, "Colágeno");
  b.row = { ...b.row, external_id: "p2" };
  const list = stockAlerts([a, b], new Map(), TODAY);
  assert.deepEqual(list.map((x) => x.name), ["Colágeno", "Gotas de magnesio"]);
});

test("equivalencia entre países: el mismo nombre sin tildes, mayúsculas ni signos", () => {
  assert.equal(equivalenceKey("Colágeno  Hidrolizado (300 g)"), equivalenceKey("COLAGENO HIDROLIZADO 300 G"));
  assert.notEqual(equivalenceKey("Colágeno"), equivalenceKey("Colágeno Plus"));
});

test("el detalle dice lo que hay, a qué ritmo se vende y el punto que se cruzó", () => {
  const a = stockAlert(input(25, 200, { country: "CR", incoming: 100 }), 0, TODAY)!;
  assert.equal(alertDetail(a), "200 u. para 8 días · 25 u./día · vienen 100 u. · punto de alerta 450 u. (18 días)");
});

test("un producto agotado con pedidos esperando alerta con el ritmo de antes de agotarse", () => {
  // vendía 40 al día; se agotó hace 10 días y el promedio ya bajó de 15
  const i = input(0, 0, { country: "CR" });
  i.row = { ...i.row, out14: 120, pending_orders: 12, daily: [...Array(11).fill(0), ...Array(8).fill(40), ...Array(11).fill(0)] };
  assert.equal(Math.round(peakPace(i.row.daily)), 40);
  const a = stockAlert(i, 0, TODAY)!;
  assert.ok(a.soldOut);
  assert.equal(Math.round(a.rate), 40);
  assert.match(alertDetail(a), /^Agotado, 12 pedidos esperando · vendía 40 u\.\/día/);
  // sin pedidos esperando, o si nunca llegó a 15 al día, no alerta
  assert.equal(stockAlert({ ...i, row: { ...i.row, pending_orders: 0 } }, 0, TODAY), null);
  const slow = input(0, 0, { country: "CR" });
  slow.row = { ...slow.row, out14: 100, pending_orders: 3, daily: [...Array(20).fill(10), ...Array(10).fill(0)] };
  assert.equal(stockAlert(slow, 0, TODAY), null);
});

test("un traslado con más de 15 días sin llegada ya no cuenta como en camino", () => {
  assert.equal(isStale("2026-11-03", TODAY), true);
  assert.equal(isStale("2026-12-04T10:00:00+00:00", TODAY), true);
  assert.equal(isStale("2026-12-05", TODAY), false);
  assert.equal(isStale("2026-12-16", TODAY), false);
  assert.equal(isStale(null, TODAY), false);
});

const stored = (p: Partial<StoredAlert>): StoredAlert => ({
  id: "s1", account_id: "hn", product_external_id: "p1", product_name: "Gotas de magnesio", country: "HN", status: "open", urgency: "urgent",
  data: stockAlert(input(25, 100, { country: "CR" }), 0, TODAY)!, first_seen_at: "2026-12-18T10:00:00+00:00", last_seen_at: "2026-12-18T10:00:00+00:00",
  notified_at: null, reminded_at: null, request_id: null, closed_at: null, closed_by: null, dismiss_reason: null, ...p,
});
const NONE = { restocks: () => [], openRequests: new Set<string>() };

test("guardar: una alerta nueva se abre, una abierta se actualiza y la que ya no hace falta se resuelve", () => {
  const today = [stockAlert(input(25, 100, { country: "CR" }), 0, TODAY)!];
  assert.deepEqual(reconcileAlerts(today, [], NONE), { open: today, update: [], resolve: [] });
  assert.deepEqual(reconcileAlerts(today, [stored({})], NONE), { open: [], update: [{ id: "s1", alert: today[0] }], resolve: [] });
  assert.deepEqual(reconcileAlerts([], [stored({})], NONE), { open: [], update: [], resolve: ["s1"] });
});

test("guardar: confirmada no vuelve a salir mientras su solicitud siga abierta", () => {
  const today = [stockAlert(input(25, 100, { country: "CR" }), 0, TODAY)!];
  const done = stored({ status: "confirmed", request_id: "r1", closed_at: "2026-12-19T10:00:00+00:00" });
  assert.equal(reconcileAlerts(today, [done], { ...NONE, openRequests: new Set(["r1"]) }).open.length, 0);
  // la solicitud ya terminó (o se borró) y el producto sigue corto: vuelve a alertar
  assert.equal(reconcileAlerts(today, [done], NONE).open.length, 1);
});

test("guardar: descartada no vuelve hasta que el producto reciba inventario", () => {
  const today = [stockAlert(input(25, 100, { country: "CR" }), 0, TODAY)!];
  const gone = stored({ status: "dismissed", closed_at: "2026-12-19T10:00:00+00:00", dismiss_reason: "Ya no se repone" });
  assert.equal(reconcileAlerts(today, [gone], NONE).open.length, 0);
  // un ajuste chico de stock no cuenta; una entrada de mercadería posterior sí
  const small = { ...NONE, restocks: () => [{ at: "2026-12-19T15:00:00+00:00", units: 3, reason: "MANUAL" }] };
  assert.equal(reconcileAlerts(today, [gone], small).open.length, 0);
  const before = { ...NONE, restocks: () => [{ at: "2026-12-10T15:00:00+00:00", units: 500, reason: "STOCK_REQUEST" }] };
  assert.equal(reconcileAlerts(today, [gone], before).open.length, 0);
  const after = { ...NONE, restocks: () => [{ at: "2026-12-19T15:00:00+00:00", units: 500, reason: "STOCK_REQUEST" }] };
  assert.equal(reconcileAlerts(today, [gone], after).open.length, 1);
});

test("el mensaje para WhatsApp dice la urgencia, el país, lo que hay y qué hacer", () => {
  const a = stockAlert(input(25, 200, { country: "HN", stores: 2, storeNames: ["DC", "Valenza"] }), 0, TODAY)!;
  const msg = alertMessage(a, () => "Honduras");
  assert.match(msg, /^🔴 MUY URGENTE · Honduras\nGotas de magnesio\n200 u\. para 8 días/);
  assert.match(msg, /Lo venden 2 tiendas: DC, Valenza\./);
  assert.match(msg, /Qué hacer: pedir al laboratorio 1,580 u\.$/);
});

test("avisos: correo al pasar a muy urgente y repetición a las 24 horas sin respuesta", () => {
  const now = Date.parse("2026-12-20T18:00:00+00:00");
  const very = (p: Partial<StoredAlert>) => stored({ urgency: "very_urgent", ...p });
  const list = [
    very({ id: "nueva" }),
    very({ id: "avisada-hace-poco", notified_at: "2026-12-20T10:00:00+00:00" }),
    very({ id: "avisada-ayer", notified_at: "2026-12-19T17:00:00+00:00" }),
    very({ id: "repetida-hace-poco", notified_at: "2026-12-18T17:00:00+00:00", reminded_at: "2026-12-20T09:00:00+00:00" }),
    very({ id: "repetida-ayer", notified_at: "2026-12-17T17:00:00+00:00", reminded_at: "2026-12-19T17:30:00+00:00" }),
    stored({ id: "solo-urgente" }),
    very({ id: "ya-confirmada", status: "confirmed" }),
  ];
  const due = dueNotices(list, now);
  assert.deepEqual(due.fresh.map((a) => a.id), ["nueva"]);
  assert.deepEqual(due.remind.map((a) => a.id), ["avisada-ayer", "repetida-ayer"]);
});

test("el correo de las muy urgentes dice qué hacer, enlaza a las alertas y trae el texto para WhatsApp", () => {
  const a = stockAlert(input(25, 200, { country: "HN", stores: 2, storeNames: ["DC", "Valenza <hn>"] }), 0, TODAY)!;
  const mail = urgentAlertEmail([a], "new", "https://panel.example/", () => "Honduras");
  assert.equal(mail.subject, "Inventario muy urgente · Gotas de magnesio (Honduras)");
  assert.match(mail.html, /href="https:\/\/panel\.example\/requests\?v=alertas"/);
  assert.match(mail.html, /Qué hacer: pedir al laboratorio 1,580 u\./);
  // los nombres de tiendas van escapados
  assert.match(mail.html, /Valenza &lt;hn&gt;/);
  assert.match(mail.text, /🔴 MUY URGENTE · Honduras/);
  assert.match(mail.text, /Confirmar o descartar: https:\/\/panel\.example\/requests\?v=alertas$/);
  const again = urgentAlertEmail([a, a], "reminder", "https://panel.example");
  assert.equal(again.subject, "Sigue sin respuesta · inventario muy urgente · 2 productos");
  assert.match(again.html, /más de 24 horas abiertas/);
});

// ─── "Por agotarse" ───

/** Las pulseras con cristales verdes de Guatemala, como estaban el 21 de diciembre de 2026. */
const bracelets = (stores: { name: string | null; units: number; out14: number }[] = [{ name: "Vital Market", units: 50, out14: 0 }], stock = 53): AlertInput => ({
  row: {
    account_id: "gt", account_name: "Drop Guatemala", external_id: "wb34s", code: "ID-WB34S", name: "Pulsera Magnética de Cobre Con Cristales Verdes", stock, out14: 45, ret14: 0, pending_orders: 5,
    daily: [0, 4, 2, 4, 3, 2, 3, 0, 10, 2, 4, 14, 7, 1, 0, 2, 1, 6, 0, 6, 6, 0, 7, 2, 1, 8, 0, 5, 0, 3], exclusive_stores: stores,
  },
  country: "GT", incoming: 0, stores: 2, storeNames: ["Vital Market", "Vitalea Gt"],
});

test("por agotarse: las pulseras no llegan a 15 al día, pero a las tiendas solo les quedan 3", () => {
  const i = bracelets();
  assert.equal(stockAlert(i, 0, TODAY), null);
  assert.equal(usableStock(i.row), 3);
  assert.deepEqual(idleStock(i.row), [{ name: "Vital Market", units: 50 }]);
  const a = lowStock(i, 0, TODAY)!;
  assert.equal(a.urgency, "low");
  assert.equal(a.stock, 53);
  assert.equal(a.usable, 3);
  assert.equal(alertDetail(a), "3 u. para menos de 1 día · 3 u./día · 5 pedidos por despachar · privatizadas sin uso: 50 u. de Vital Market");
  // sin origen marcado no se supone que sale del laboratorio; las 50 quietas se descuentan de lo que se pide
  assert.equal(alertAction(a), "ver si se liberan 50 u. de Vital Market y reponer 210 u.");
});

test("por agotarse: lo privatizado cuenta si la tienda lo está usando", () => {
  // las mismas 50, pero la tienda despacha de ahí: 53 u. a 3 al día alcanzan para 16 días
  assert.equal(lowStock(bracelets([{ name: "Vital Market", units: 50, out14: 12 }]), 0, TODAY), null);
});

test("por agotarse: desde 3 al día y con 7 días o menos", () => {
  const cr = { country: "CR" };
  assert.equal(lowStock(input(2.9, 5, cr), 0, TODAY), null);
  assert.equal(lowStock(input(3, 22, cr), 0, TODAY), null);
  const a = lowStock(input(3, 21, cr), 0, TODAY)!;
  assert.equal(a.point, 21);
  assert.equal(a.pointDays, 7);
  assert.equal(a.daysLeft, 7);
  // lo que viene cuenta: si con eso pasa de 7 días, no avisa
  assert.equal(lowStock(input(3, 10, { ...cr, incoming: 12 }), 0, TODAY), null);
});

test("por agotarse: lo agotado sigue en la lista con el ritmo que traía", () => {
  // vendía 8 al día y lleva 10 días en cero: el promedio de 14 días ya no lo dice
  const i = input(0, 0, { country: "CR" });
  i.row.daily = [...Array(20).fill(8), ...Array(10).fill(0)];
  i.row.out14 = 32;
  const a = lowStock(i, 0, TODAY)!;
  assert.equal(a.rate, 8);
  assert.equal(a.soldOut, true);
  assert.equal(alertDetail(a), "Agotado · vendía 8 u./día");
  // nunca vendió lo suficiente: no avisa
  i.row.daily = [...Array(20).fill(2), ...Array(10).fill(0)];
  assert.equal(lowStock(i, 0, TODAY), null);
});

test("por agotarse: para lo agotado usa los 14 días antes de la última venta, no la mejor semana", () => {
  // VITAL ROOTS de El Salvador: dos días de 44 y 33 en una semana, y 5 al día el resto
  const daily = [0, 0, 0, 0, 0, 0, 0, 0, 9, 5, 10, 2, 1, 5, 0, 44, 33, 5, 5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  assert.equal(paceBefore(daily), 8.5);
  assert.ok(peakPace(daily) > 13);
  assert.equal(paceBefore([]), 0);
  assert.equal(paceBefore([0, 0, 5]), 0);
});

test("por agotarse: no sugiere un traslado que no alcanza ni para 7 días", () => {
  const stock = (n: number) => new Map([[equivalenceKey("Gotas de magnesio"), hub(n)]]);
  const [small] = stockAlerts([input(10, 0)], stock(69), TODAY);
  assert.equal(small.transfer, 0);
  assert.equal(alertAction(small), "reponer 630 u.");
  const [enough] = stockAlerts([input(10, 0)], stock(70), TODAY);
  assert.equal(enough.transfer, 70);
});

test("por agotarse: con producto en Guatemala sugiere el traslado, después de atender las alertas", () => {
  const stock = new Map([[equivalenceKey("Gotas de magnesio"), hub(900)]]);
  const [a] = stockAlerts([input(10, 30)], stock, TODAY);
  assert.equal(a.urgency, "low");
  assert.equal(alertAction(a), "trasladar 630 u. desde Guatemala");
  // si El Salvador tiene una alerta del mismo producto, se lleva primero lo que sobra
  const sv = input(25, 100, { country: "SV" });
  sv.row = { ...sv.row, account_id: "sv" };
  const both = stockAlerts([input(10, 30), sv], stock, TODAY);
  assert.deepEqual(both.map((x) => [x.country, x.urgency, x.transfer > 0]), [["SV", "urgent", true], ["HN", "low", false]]);
});

test("por agotarse: un producto con alerta no sale dos veces y la lista va al final", () => {
  const strong = input(30, 40, { country: "CR", stores: 1 });
  const weak = input(5, 0, { country: "CR", stores: 4 });
  weak.row = { ...weak.row, external_id: "p2" };
  const list = stockAlerts([weak, strong], new Map(), TODAY);
  assert.deepEqual(list.map((x) => [x.external_id, x.urgency]), [["p1", "urgent"], ["p2", "low"]]);
});

test("por agotarse: descartarlo no calla la alerta si después se dispara, y no manda correo", () => {
  const low = lowStock(input(5, 10, { country: "CR" }), 0, TODAY)!;
  const strong = stockAlert(input(30, 10, { country: "CR", stores: 3 }), 0, TODAY)!;
  const base = {
    id: "a1", account_id: "hn", product_external_id: "p1", product_name: low.name, country: "CR", status: "dismissed" as const, urgency: "low" as const, data: low,
    first_seen_at: "2026-12-10T12:00:00Z", last_seen_at: "2026-12-10T12:00:00Z", notified_at: null, reminded_at: null, request_id: null, closed_at: "2026-12-11T12:00:00Z", closed_by: null, dismiss_reason: "ya no se repone",
  };
  const ctx = { restocks: () => [], openRequests: new Set<string>() };
  assert.deepEqual(reconcileAlerts([low], [base], ctx).open, []);
  assert.deepEqual(reconcileAlerts([strong], [base], ctx).open, [strong]);
  // descartada como alerta, no vuelve como aviso cuando la venta baja
  assert.deepEqual(reconcileAlerts([low], [{ ...base, urgency: "very_urgent" }], ctx).open, []);
  assert.deepEqual(dueNotices([{ ...base, status: "open" }], Date.now()), { fresh: [], remind: [] });
});

test("por agotarse: un solo mensaje de WhatsApp con toda la lista, por país", () => {
  const gt = lowStock(bracelets(), 0, TODAY)!;
  const cr = lowStock(input(5, 10, { country: "CR", origin: "import" }), 0, TODAY)!;
  const text = lowMessage([gt, cr], (c) => ({ GT: "Guatemala", CR: "Costa Rica" })[c] ?? c);
  assert.match(text, /^🟡 POR AGOTARSE\n\nGuatemala\n• Pulsera/);
  assert.match(text, /\n\nCosta Rica\n• Gotas de magnesio: 10 u\. para 2 días · 5 u\.\/día\. Qué hacer: importar \d+ u\.$/);
});
