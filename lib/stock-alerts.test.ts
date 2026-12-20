import assert from "node:assert/strict";
import { test } from "node:test";
import {
  alertAction, alertDetail, alertMessage, alertPoint, alertUrgency, dueNotices, equivalenceKey, hubSurplus, isStale, newLeadDays, peakPace, reconcileAlerts, stockAlert, stockAlerts, toOrder, urgentAlertEmail,
  type AlertInput, type HubStock, type StoredAlert,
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

test("solo alertan los productos que venden 25 al día o más", () => {
  assert.equal(stockAlert(input(24, 10, { country: "CR" }), 0, TODAY), null);
  assert.ok(stockAlert(input(25, 10, { country: "CR" }), 0, TODAY));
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
  assert.equal(alertAction(a), "armar traslado de 1,500 u. desde Guatemala");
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
  assert.equal(alertAction(a), `armar traslado de 150 u. desde Guatemala y pedir al laboratorio ${a.order.toLocaleString("en-US")} u.`);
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
  // vendía 40 al día; se agotó hace 5 días y el promedio bajó a menos de 25
  const i = input(0, 0, { country: "CR" });
  i.row = { ...i.row, out14: 320, pending_orders: 12, daily: [...Array(16).fill(0), ...Array(8).fill(40), 0, 0, 0, 0, 0, 0] };
  assert.equal(Math.round(peakPace(i.row.daily)), 40);
  const a = stockAlert(i, 0, TODAY)!;
  assert.ok(a.soldOut);
  assert.equal(Math.round(a.rate), 40);
  assert.match(alertDetail(a), /^Agotado, 12 pedidos esperando · vendía 40 u\.\/día/);
  // sin pedidos esperando, o si nunca llegó a 25 al día, no alerta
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

test("el correo de las muy urgentes dice qué hacer, enlaza a Solicitudes y trae el texto para WhatsApp", () => {
  const a = stockAlert(input(25, 200, { country: "HN", stores: 2, storeNames: ["DC", "Valenza <hn>"] }), 0, TODAY)!;
  const mail = urgentAlertEmail([a], "new", "https://panel.example/", () => "Honduras");
  assert.equal(mail.subject, "Inventario muy urgente · Gotas de magnesio (Honduras)");
  assert.match(mail.html, /href="https:\/\/panel\.example\/requests"/);
  assert.match(mail.html, /Qué hacer: pedir al laboratorio 1,580 u\./);
  // los nombres de tiendas van escapados
  assert.match(mail.html, /Valenza &lt;hn&gt;/);
  assert.match(mail.text, /🔴 MUY URGENTE · Honduras/);
  assert.match(mail.text, /Confirmar o descartar: https:\/\/panel\.example\/requests$/);
  const again = urgentAlertEmail([a, a], "reminder", "https://panel.example");
  assert.equal(again.subject, "Sigue sin respuesta · inventario muy urgente · 2 productos");
  assert.match(again.html, /más de 24 horas abiertas/);
});
