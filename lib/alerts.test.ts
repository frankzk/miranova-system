import assert from "node:assert/strict";
import { test } from "node:test";
import { describeAlert, missingCostAlerts, transferLateAlert, visibleAlerts, type OwnerAlert } from "./alerts.ts";
import type { LateTransfer } from "./transfers.ts";

const base = { account_id: "11111111-1111-4111-8111-111111111111", account: "Drop Honduras", country: "HN", currency: "HNL" };

test("cuenta frenada: rojo, con la semana anterior y enlace a sus órdenes", () => {
  const v = describeAlert({ ...base, kind: "account_stalled", severity: 1, data: { cur: 0, prev: 190, last_order: "2026-09-18T17:16:55Z" } }, "America/El_Salvador");
  assert.equal(v.tone, "danger");
  assert.equal(v.tag, "Hoy");
  assert.equal(v.title, "Drop Honduras: 0 pedidos en 7 días");
  assert.match(v.detail, /190/);
  assert.match(v.href, /^\/api\/scope\?account=11111111-/);
  assert.match(decodeURIComponent(v.href), /next=\/orders/);
});

test("tienda en caída: porcentaje con signo y filtro por tienda", () => {
  const v = describeAlert({ ...base, kind: "store_drop", severity: 1, data: { store: "Vital Market", cur: 34, prev: 119 } });
  assert.equal(v.title, "Vital Market: −71\u00a0% en 14 días");
  assert.equal(v.href, "/orders?dropshipper=Vital%20Market");
});

test("producto que crece desde cero: se describe como nuevo", () => {
  const v = describeAlert({ ...base, kind: "product_growth", severity: 3, data: { product: "Auto Wash Water Gun", cur: 60, prev: 0 } });
  assert.equal(v.tone, "info");
  assert.equal(v.tag, "Oportunidad");
  assert.match(v.title, /nuevo en alza/);
  assert.equal(v.href, "/products?q=Auto%20Wash%20Water%20Gun");
});

test("pedidos estancados: monto en la moneda de la cuenta y pestaña con más pedidos", () => {
  const a: OwnerAlert = { ...base, kind: "stuck_orders", severity: 1, data: { orders: 984, transit: 745, problem: 239, amount: 321821.5 } };
  const v = describeAlert(a);
  assert.equal(v.title, "Drop Honduras: 984 pedidos sin moverse hace más de 5 días");
  assert.match(v.detail, /L\u00a0321,821\.50/);
  assert.match(decodeURIComponent(v.href), /group=transit/);
});

test("entrega baja por paquetera: tasas en porcentaje", () => {
  const v = describeAlert({ ...base, account: "Drop Costa Rica", currency: "CRC", kind: "carrier_delivery", severity: 2, data: { carrier: "Wyn Plataforma Envio", rate: 0.521, avg: 0.569, failed: 45, closed: 94 } });
  assert.equal(v.title, "Wyn Plataforma Envio: 52\u00a0% de entrega en Drop Costa Rica");
  assert.match(v.detail, /57\u00a0%/);
  assert.equal(v.tone, "warning");
});

test("ventas sin ficha de costos: un aviso por cuenta, con el monto, los que más pesan y enlace a Rentabilidad", () => {
  const accounts = [{ id: base.account_id, name: "Drop Honduras", country: "HN", currency: "HNL" }];
  const [a] = missingCostAlerts([{ account_id: base.account_id, products: 6, revenue: 7507.4, share: 0.31, top: ["Brasier", "AMUA", "Crema"] }, { account_id: "otra", products: 1, revenue: 500, share: 0.5, top: [] }], accounts);
  assert.equal(a.kind, "no_cost_sheet");
  assert.equal(a.severity, 2);
  const v = describeAlert(a);
  assert.equal(v.tone, "warning");
  assert.equal(v.title, "Drop Honduras: 6 productos se venden sin ficha de costos");
  assert.match(v.detail, /\$7,507 entregados en 30\u00a0días sin costo \(31\u00a0% de lo entregado\)/);
  assert.match(v.detail, /Brasier, AMUA, Crema\.$/);
  assert.match(decodeURIComponent(v.href), /next=\/profit\?r=30#sin-ficha/);
  // sin permiso de Rentabilidad: sin enlace, y no se muestra
  assert.equal(describeAlert(a, undefined, { money: true, orders: true, products: true, stores: true }).href, "");
  assert.equal(visibleAlerts({ total: 1, alerts: [a] }, { money: true, orders: true, products: true, stores: true }).alerts.length, 0);
  assert.equal(visibleAlerts({ total: 1, alerts: [a] }, { money: true, orders: true, products: true, stores: true, profit: true }).alerts.length, 1);
  // solo fichas sin costo (ningún producto sin ficha)
  const [b] = missingCostAlerts([{ account_id: base.account_id, products: 0, revenue: 300, share: 0.2, top: [] }], accounts);
  assert.equal(describeAlert(b).title, "Drop Honduras: hay ventas con la ficha sin costo");
});

const lateTr = (over: Partial<LateTransfer>): LateTransfer => ({
  id: "t1", code: "TR-2026-002", origin: "Boxful Guatemala", dest_country: "HN", carrier: "Boxful", reference: null, units: 100,
  eta: "2026-11-18", days: 30, traveling: 37, missing: ["Miranova SPS"], ...over,
});
const countries: Record<string, string> = { HN: "Honduras", SV: "El Salvador" };

test("traslado demorado: uno solo va a su página, con qué hacer", () => {
  const [a] = transferLateAlert([lateTr({})], (c) => countries[c] ?? c);
  assert.equal(a.severity, 1);
  const v = describeAlert(a);
  assert.equal(v.tag, "Hoy");
  assert.equal(v.title, "TR-2026-002: 30 días tarde: debía llegar el 18 nov 2026");
  assert.equal(v.detail, "Boxful Guatemala → Honduras · 100\u00a0u. · Si ya llegó, registra la llegada en Miranova SPS; si no, pregúntale a Boxful y anota lo que te diga en el historial.");
  assert.equal(v.href, "/imports/transfers/t1");
});

test("varios traslados demorados: un solo aviso con los primeros y el enlace a Demorados", () => {
  const list = [
    lateTr({ id: "a", code: "TR-2026-004", dest_country: "SV", eta: null, days: 38, traveling: 45 }),
    lateTr({}),
    lateTr({ id: "c", code: "TR-2026-006", dest_country: "SV", eta: null, days: 24, traveling: 31 }),
    lateTr({ id: "d", code: "TR-2026-005", dest_country: "SV", eta: null, days: 18, traveling: 25 }),
    lateTr({ id: "e", code: "TR-2026-017", eta: null, days: 1, traveling: 1 }),
  ];
  const alerts = transferLateAlert(list, (c) => countries[c] ?? c);
  assert.equal(alerts.length, 1);
  const v = describeAlert(alerts[0]);
  assert.equal(v.title, "5 traslados demorados");
  assert.equal(
    v.detail,
    "TR-2026-004 a El Salvador (45\u00a0días en camino), TR-2026-002 a Honduras (30\u00a0días tarde), TR-2026-006 a El Salvador (31\u00a0días en camino), " +
      "TR-2026-005 a El Salvador (25\u00a0días en camino) y 1 más. Si ya llegaron, registra la llegada; si no, pregúntale a quien los lleva.",
  );
  assert.equal(v.href, "/imports/transfers?v=demorados");
  assert.deepEqual(transferLateAlert([]), []);
});

test("traslados demorados: sin acceso a Traslados no se ven", () => {
  const data = { total: 1, alerts: transferLateAlert([lateTr({})]) };
  const access = { money: true, orders: true, products: true, stores: true, profit: true };
  assert.equal(visibleAlerts(data, access).alerts.length, 0);
  assert.equal(visibleAlerts(data, { ...access, imports: true }).alerts.length, 1);
  assert.equal(describeAlert(data.alerts[0], undefined, { ...access, imports: false }).href, "");
});
