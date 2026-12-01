import assert from "node:assert/strict";
import { test } from "node:test";
import { describeAlert, mergeAlerts, type OwnerAlert } from "./alerts.ts";
import type { InventoryRow, RestockOrder, Supply } from "./inventory.ts";
import {
  detectSurges, incomingFor, isSurge, runsOutText, storesByProduct, storesText, surgeAlerts, surgePace, surgeSeverity,
  type IncomingLine,
} from "./product-surge.ts";

const HN = "4a3db29b-0177-433a-8792-59eed500421f";
const SV = "bf7b53b3-5582-49d0-8f93-1a3a3fb5590f";
const COUNTRY: Record<string, string> = { [HN]: "HN", [SV]: "SV" };
const ACCOUNTS = [
  { id: HN, name: "Drop Honduras", country: "HN", currency: "HNL" },
  { id: SV, name: "Drop El Salvador", country: "SV", currency: "USD" },
];
const TODAY = "2026-11-28";

const row = (p: Partial<InventoryRow>): InventoryRow => ({
  account_id: HN, account_name: "Drop Honduras", external_id: "p", code: null, name: "Producto", status: "Activo", image_url: null,
  stock: 0, public_stock: 0, exclusive: 0, exclusive_stores: [], exclusive_unknown: [], variants_count: 0, out14: 0, ret14: 0, out30: 0, ret30: 0,
  last_out_at: null, first_at: null, last_restock_at: null, restocks: [], pending_orders: 0, daily: [], ...p,
});
const NO_SUPPLY: Supply = { orders: [], leads: new Map() };
const ctx = (p: Partial<Parameters<typeof detectSurges>[1]> = {}) => ({
  supply: NO_SUPPLY, transfers: [], stores: new Map(), countryOf: (id: string) => COUNTRY[id] ?? "HN", today: TODAY, ...p,
});

// Producción, 28 nov 2026 (inventory_status: salida neta por día, 30 días, el último es hoy)
const REAL = {
  instintoHN: row({
    external_id: "6afb2f", name: "INSTINTO Crema Hidratante con Feromonas For Mens 60 gr", stock: 33, out14: 279,
    daily: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 67, 126, 84, 2],
  }),
  sovexaSV: row({
    account_id: SV, account_name: "Drop El Salvador", external_id: "6a9dc912788a577769dfe7ce", name: "Sovexa Cayenne Pepper Suplemento Botánico para Circulación Saludable 60 Cápsulas",
    stock: 400, out14: 593, daily: [21, 8, 0, 0, 25, 12, 14, 22, 1, 0, 0, 0, 0, 0, -19, 24, 0, 48, 3, 9, 18, 36, 15, 0, 84, 41, 42, 99, 198, 0],
  }),
  mnoSV: row({
    account_id: SV, account_name: "Drop El Salvador", external_id: "mno", name: "MNO PRODUCTO EXCLUSIVO", stock: 67, out14: 83,
    daily: [...Array(27).fill(0), 40, 43, 0],
  }),
  instintoSV: row({
    account_id: SV, account_name: "Drop El Salvador", external_id: "6afb33001ec69cdc7493ca24", name: "INSTINTO Crema Hidratante con Feromonas For Mens 60 gr",
    stock: 42, out14: 58, daily: [...Array(27).fill(0), 8, 50, 0],
  }),
  // ya lleva una semana a ~50/día: es su venta normal, no un salto
  amuaHN: row({
    external_id: "amua", name: "AMUA VITALDROPS Multisuplemento Herbal 30 ml", stock: 571, out14: 454,
    daily: [...Array(20).fill(0), 31, 62, 54, 0, 101, 18, 59, 37, 59, 13],
  }),
  // devoluciones grandes: la salida neta es negativa
  sovexaHN: row({
    external_id: "sovexa-hn", name: "Sovexa Cayenne Pepper", stock: 262, out14: 596, ret14: 203,
    daily: [-13, -5, 0, -3, -7, 17, 35, 50, 27, 0, 153, 55, 47, 24, 54, 37, 0, 141, 0, 88, 74, 99, 50, 0, 27, -63, -35, 19, -15, 10],
  }),
};

test("ritmo: los 3 días completos (sin hoy) contra las 2 semanas anteriores", () => {
  const p = surgePace(REAL.instintoHN.daily);
  assert.equal(Math.round(p.pace), 92);
  assert.equal(p.base, 0);
  assert.equal(p.active, 3);
  const s = surgePace(REAL.sovexaSV.daily);
  assert.equal(Math.round(s.pace), 113);
  assert.equal(+s.base.toFixed(1), 18.5);
  // hoy va a medias y no cuenta, aunque ya venda mucho
  assert.equal(surgePace([...Array(29).fill(0), 500]).pace, 0);
  assert.deepEqual(surgePace([]), { pace: 0, base: 0, active: 0 });
  assert.deepEqual(surgePace(null), { pace: 0, base: 0, active: 0 });
});

test("se dispararon INSTINTO (HN y SV), Sovexa SV y MNO; AMUA y Sovexa HN no", () => {
  const hit = Object.entries(REAL).filter(([, r]) => isSurge(surgePace(r.daily))).map(([k]) => k);
  assert.deepEqual(hit, ["instintoHN", "sovexaSV", "mnoSV", "instintoSV"]);
});

test("umbrales: poco volumen, un solo día grande o un aumento moderado no avisan", () => {
  // 14/día: debajo del mínimo
  assert.equal(isSurge(surgePace([...Array(26).fill(0), 14, 14, 14, 0])), false);
  // un pedido mayorista de 60 en un solo día
  assert.equal(isSurge(surgePace([...Array(26).fill(0), 0, 0, 60, 0])), false);
  // de 10 a 25 por día: sube, pero no se disparó
  assert.equal(isSurge(surgePace([...Array(26).fill(10), 25, 25, 25, 0])), false);
  // de 10 a 30: el triple
  assert.equal(isSurge(surgePace([...Array(26).fill(10), 30, 30, 30, 0])), true);
});

test("gravedad: hoy si se acaba en menos de 3 días y no viene nada", () => {
  assert.equal(surgeSeverity(0.4, 0), 1);
  assert.equal(surgeSeverity(0.4, 100), 2);
  assert.equal(surgeSeverity(5, 0), 2);
  assert.equal(surgeSeverity(12, 0), 3);
});

const line = (p: Partial<IncomingLine>): IncomingLine => ({
  code: "TR-2026-005", dest_country: "SV", dest_accounts: ["miranova_sv"], account_id: SV, product_external_id: "x", name: "Otro", qty: 100, ...p,
});

test("traslados en camino: mismo producto de Drop o mismo nombre, a una bodega que abastece a Drop del país", () => {
  const r = REAL.instintoSV;
  const lines = [
    line({ product_external_id: r.external_id, name: "INSTINTO Crema Hidratante con " }),
    // elegido del catálogo de Honduras para El Salvador: coincide por nombre (sin tildes ni mayúsculas)
    line({ code: "TR-2026-009", account_id: HN, product_external_id: "otro-id", name: "instinto crema hidratante con feromonas for mens 60 GR" }),
    // a Mireva, no al inventario de Drop
    line({ code: "TR-2026-010", dest_accounts: ["mireva_sv"], product_external_id: r.external_id }),
    // a otro país
    line({ code: "TR-2026-011", dest_country: "HN", dest_accounts: ["miranova_hn"], product_external_id: r.external_id }),
    line({ code: "TR-2026-012", name: "Sovexa" }),
  ];
  assert.deepEqual(incomingFor(r, "SV", lines).map((l) => l.code), ["TR-2026-005", "TR-2026-009"]);
});

test("tiendas que lo empujan: un pedido cuenta una vez por producto, por id o por nombre", () => {
  const stores = storesByProduct([
    { account_id: HN, dropshipper: "Ofertas HN", items: [{ product_external_id: "6afb2f", product_name: "INSTINTO" }, { product_external_id: "6afb2f", product_name: "INSTINTO" }] },
    { account_id: HN, dropshipper: "Ofertas HN", items: [{ product_external_id: "6afb2f", product_name: "INSTINTO" }] },
    { account_id: HN, dropshipper: "ZONAHN", items: [{ product_external_id: "6afb2f", product_name: "INSTINTO" }] },
    { account_id: HN, dropshipper: null, items: [{ product_external_id: null, product_name: "Ánfora" }] },
  ]);
  assert.deepEqual(stores.get(`${HN}:6afb2f`), [{ name: "Ofertas HN", orders: 2 }, { name: "ZONAHN", orders: 1 }]);
  assert.deepEqual(stores.get(`${HN}:name:anfora`), [{ name: "Tienda sin nombre", orders: 1 }]);
});

test("textos: cuánto alcanza y quién lo empuja", () => {
  assert.equal(runsOutText(33, 0.36), "se acaba hoy");
  assert.equal(runsOutText(120, 1.3), "se acaba mañana");
  assert.equal(runsOutText(400, 3.5), "alcanza para ~3 días");
  assert.equal(runsOutText(0, 0), "ya se agotó");
  assert.equal(storesText([{ name: "Ofertas HN", orders: 152 }, { name: "ZONAHN", orders: 27 }], 184), "lo empuja Ofertas HN (83 %)");
  assert.equal(storesText([{ name: "EcuOfertas", orders: 64 }, { name: "DanielC", orders: 55 }], 143), "lo empujan EcuOfertas (45 %) y DanielC (38 %)");
  assert.equal(storesText([], 0), "");
});

test("detección completa con lo que viene en camino y las tiendas; aviso para Inicio", () => {
  const supply: Supply = {
    orders: [{ id: "o1", account_id: SV, product_external_id: "mno", units: 200, ordered_at: "2026-11-27T12:00:00Z", eta: null, note: null, cancelled_at: null } as RestockOrder],
    leads: new Map(),
  };
  const transfers = [
    line({ code: "TR-2026-005", product_external_id: REAL.instintoSV.external_id, qty: 100 }),
    line({ code: "TR-2026-004", product_external_id: REAL.sovexaSV.external_id, qty: 800 }),
  ];
  const stores = storesByProduct([
    ...Array(152).fill({ account_id: HN, dropshipper: "Ofertas HN", items: [{ product_external_id: "6afb2f", product_name: "INSTINTO" }] }),
    ...Array(27).fill({ account_id: HN, dropshipper: "ZONAHN", items: [{ product_external_id: "6afb2f", product_name: "INSTINTO" }] }),
  ]);
  const surges = detectSurges(Object.values(REAL), ctx({ supply, transfers, stores }));
  assert.deepEqual(surges.map((s) => [s.name.slice(0, 12), s.account_name, s.severity, s.incoming, s.refs]), [
    ["INSTINTO Cre", "Drop Honduras", 1, 0, []],
    // 42 u. a 19/día (2.2 días) antes que 67 u. a 28/día (2.4 días)
    ["INSTINTO Cre", "Drop El Salvador", 2, 100, ["TR-2026-005"]],
    ["MNO PRODUCTO", "Drop El Salvador", 2, 200, ["reposición pedida"]],
    ["Sovexa Cayen", "Drop El Salvador", 2, 800, ["TR-2026-004"]],
  ]);
  const top = surges[0];
  assert.equal(top.stock, 33);
  assert.equal(top.daysLeft < 1, true);
  assert.deepEqual(top.stores, [{ name: "Ofertas HN", orders: 152 }, { name: "ZONAHN", orders: 27 }]);

  const alerts = surgeAlerts(surges, ACCOUNTS);
  assert.equal(alerts.length, 4);
  const v = describeAlert(alerts[0], "America/Tegucigalpa");
  assert.equal(v.tag, "Hoy");
  assert.equal(v.title, "INSTINTO Crema Hidratante con Feromonas For Mens 60 gr: se disparó a 92 u./día y se acaba hoy");
  assert.equal(v.detail, "Drop Honduras · antes casi no se vendía · 33 u. en existencia · nada en camino · lo empujan Ofertas HN (85 %) y ZONAHN (15 %).");
  assert.match(v.href, /^\/api\/scope\?account=4a3db29b-0177-433a-8792-59eed500421f&next=%2Fproducts%2Finventory%3Fp%3D/);
  const sv = describeAlert(alerts[3], "America/Tegucigalpa");
  assert.equal(sv.title, "Sovexa Cayenne Pepper Suplemento Botánico para Circulación Saludable 60 Cápsulas: se disparó a 113 u./día y alcanza para ~3 días");
  assert.equal(sv.detail, "Drop El Salvador · antes 19 u./día · 400 u. en existencia · vienen 800 u. (TR-2026-004).");
  // sin permiso de Productos: texto sin enlace
  assert.equal(describeAlert(alerts[0], undefined, { money: true, orders: true, products: false, stores: true }).href, "");
});

test("como máximo 4 avisos y solo de cuentas conocidas", () => {
  const many = Array.from({ length: 6 }, (_, i) => row({ external_id: `p${i}`, name: `P${i}`, stock: 500, daily: [...Array(26).fill(0), 40, 40, 40, 0] }));
  assert.equal(surgeAlerts(detectSurges(many, ctx()), ACCOUNTS).length, 4);
  assert.equal(surgeAlerts(detectSurges([row({ account_id: "otra", stock: 5, daily: [...Array(26).fill(0), 40, 40, 40, 0] })], ctx()), ACCOUNTS).length, 0);
});

test("Inicio: el producto que se disparó reemplaza su \"producto en alza\" y todo queda por gravedad", () => {
  const acc = { account_id: HN, account: "Drop Honduras", country: "HN", currency: "HNL" };
  const db: OwnerAlert[] = [
    { ...acc, kind: "stuck_orders", severity: 2, data: { orders: 12 } },
    { ...acc, kind: "product_growth", severity: 3, data: { product: "INSTINTO Crema", cur: 279, prev: 0 } },
    { ...acc, kind: "product_growth", severity: 3, data: { product: "Cinturón", cur: 90, prev: 40 } },
  ];
  const surge: OwnerAlert = { ...acc, kind: "product_surge", severity: 1, data: { product: "INSTINTO Crema" } };
  const m = mergeAlerts({ total: 5, alerts: db }, [surge]);
  assert.deepEqual(m.alerts.map((a) => [a.kind, String(a.data.product ?? "")]), [
    ["product_surge", "INSTINTO Crema"], ["stuck_orders", ""], ["product_growth", "Cinturón"],
  ]);
  assert.equal(m.total, 5);
  // sin alertas del panel queda igual
  const same = { total: 3, alerts: db };
  assert.equal(mergeAlerts(same, []), same);
});
