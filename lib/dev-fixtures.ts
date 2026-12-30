// Datos de prueba para desarrollo local del panel (MIRANOVA_FIXTURES=1).
// Simula el subconjunto del cliente de Supabase que usa la app, con órdenes
// sintéticas (clientes inventados). Nunca se activa en Vercel.
/* eslint-disable @typescript-eslint/no-explicit-any */

type Row = Record<string, any>;

import { MODULES } from "./fixtures";
import type { FixtureCtx } from "./fixtures/types";
import { groupOf } from "./status";

const DAY = 86_400_000;
let seed = 7;
const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const pick = <T,>(a: T[]) => a[Math.floor(rand() * a.length)];

const FIRST = ["Norma", "Luis", "Karla", "José", "María", "Carlos", "Dania", "Óscar", "Yesenia", "Kevin", "Iris", "Marvin", "Sofía", "Héctor", "Paola", "Wilmer"];
const LAST = ["García", "Mejía", "Hernández", "López", "Martínez", "Rodríguez", "Flores", "Reyes", "Aguilar", "Castro", "Zelaya", "Pineda"];
const PLACES_HN = [["San Pedro Sula", "Cortés"], ["Tegucigalpa", "Francisco Morazán"], ["La Ceiba", "Atlántida"], ["Nueva Arcadia", "Copán"], ["Choluteca", "Choluteca"], ["El Progreso", "Yoro"], ["Comayagua", "Comayagua"], ["Juticalpa", "Olancho"]];
const PLACES_GT = [["Mixco", "Guatemala"], ["Quetzaltenango", "Quetzaltenango"], ["Escuintla", "Escuintla"], ["Cobán", "Alta Verapaz"]];
const SELLERS = ["Velora Honduras", "ZONAHN", "Trendyhaus", "Nutralix", "Noelia Home", "MercaGo HN"];
const PRODUCTS = [
  ["PRODUCTO EXCLUSIVO DLG", 589.67, 319],
  ["Sovexa Cayenne Pepper Suplemento Botánico para Circulación Saludable 60 Cápsulas", 575.28, 290],
  ["Lymphatic Drainage - Gotas de drenaje linfático 100 ml", 699, 330],
  ["Suplemento Natural para Hígado y Drenaje Linfático", 602.36, 305],
  ["NAD Mens Complex Energía Rendimiento y Vitalidad Masculina 60 Cápsulas", 799, 360],
  ["Cinturón sin Hebilla Pack de 5", 499, 210],
] as const;
const STATUSES: [string, string, number][] = [
  ["4", "Entregado", 38], ["3", "En ruta a destino", 16], ["2", "Recolectado", 6], ["fulfilled", "Creado en sistema", 7],
  ["registered", "Pendiente", 5], ["pending_correction", "Verificar", 4], ["6", "Problemas en gestión", 6],
  ["8", "No entregado", 9], ["5", "Guía cancelada", 3], ["cancelled", "Orden cancelada", 4], ["rejected", "Orden rechazada", 2],
];
const weighted = () => {
  const total = STATUSES.reduce((t, s) => t + s[2], 0);
  let r = rand() * total;
  for (const s of STATUSES) if ((r -= s[2]) <= 0) return s;
  return STATUSES[0];
};

const ACCOUNTS: Row[] = [
  {
    id: "11111111-1111-4111-8111-111111111111", name: "Drop Honduras", platform: "soydrop", country: "HN", currency: "HNL",
    timezone: "America/Tegucigalpa", login_email: "proveedor@example.com", password_enc: "x", platform_ref: "r1",
    platform_ref_name: "MIRANOVA", session_enc: null, orders_path: "/orders", geo: null, backfill_cursor: null, enabled: true,
    products_path: "/products/", products_sync_at: new Date(Date.now() - 4 * 60_000).toISOString(), products_sync_msg: "8 productos actualizados",
    last_sync_at: new Date(Date.now() - 4 * 60_000).toISOString(), last_sync_ok: true, last_sync_msg: "212 pedidos actualizados",
    wallet_path: "/wallets/me", wallet_balance: 48215.3, wallet_at: new Date(Date.now() - 4 * 60_000).toISOString(), wallet_msg: null,
    debug: null, created_at: "2026-09-25T00:00:00Z",
  },
  {
    id: "22222222-2222-4222-8222-222222222222", name: "Drop Guatemala", platform: "soydrop", country: "GT", currency: "GTQ",
    timezone: "America/Guatemala", login_email: "proveedor@example.com", password_enc: "x", platform_ref: "r2",
    platform_ref_name: "MIRANOVA GT", session_enc: null, orders_path: "/orders", geo: null, backfill_cursor: "2026-06-01T00:00:00Z",
    enabled: true, last_sync_at: new Date(Date.now() - 26 * 60_000).toISOString(), last_sync_ok: false,
    last_sync_msg: "Correo o contraseña incorrectos (Drop respondió 401)", debug: null, created_at: "2026-09-25T01:00:00Z",
    // la sincronización falla: el saldo se quedó en la última lectura
    wallet_path: "/wallets/me", wallet_balance: 7424.94, wallet_at: new Date(Date.now() - 26 * 3_600_000).toISOString(), wallet_msg: null,
  },
  {
    // El Salvador despacha desde dos bodegas: la de Alex (suplementos) y la de Drop (lo importado)
    id: "33333333-3333-4333-8333-333333333333", name: "Drop El Salvador", platform: "soydrop", country: "SV", currency: "USD",
    timezone: "America/El_Salvador", login_email: "proveedor@example.com", password_enc: "x", platform_ref: "r3",
    platform_ref_name: "MIRANOVA SV", session_enc: null, orders_path: "/orders", geo: null, backfill_cursor: null, enabled: true,
    last_sync_at: new Date(Date.now() - 6 * 60_000).toISOString(), last_sync_ok: true, last_sync_msg: "58 pedidos actualizados",
    wallet_path: "/wallets/me", wallet_balance: 1930.4, wallet_at: new Date(Date.now() - 6 * 60_000).toISOString(), wallet_msg: null,
    debug: null, created_at: "2026-09-26T00:00:00Z",
  },
];
const PLACES_SV = [["San Salvador", "San Salvador"], ["Santa Ana", "Santa Ana"], ["San Miguel", "San Miguel"], ["Soyapango", "San Salvador"]];
/** Productos guardados en la bodega de Drop (lo importado); el resto sale de la bodega propia. */
const IN_BOXFUL = new Set(["Cinturón sin Hebilla Pack de 5"]);

/** Direcciones inventadas: completas, incompletas y casi vacías. */
const ADDRESSES = [
  "Barrio El Centro, casa color verde frente a la pulpería", "Barrio El Centro", "Col. Las Brisas, casa verde de dos pisos",
  "Pulpería Rosita", "Col. Las Brisas, bloque 4, casa 12, una cuadra al sur de la escuela",
];

function makeOrders(): Row[] {
  const out: Row[] = [];
  let n = 1790373164131;
  for (let i = 0; i < 420; i++) {
    const gt = rand() < 0.22;
    const acc = gt ? ACCOUNTS[1] : ACCOUNTS[0];
    const ageDays = Math.pow(rand(), 1.3) * 88;
    const at = new Date(Date.now() - ageDays * DAY);
    let st = weighted();
    if (ageDays < 2 && (st[0] === "4" || st[0] === "8")) st = STATUSES[3];
    const [city, dept] = pick(gt ? PLACES_GT : PLACES_HN);
    const lines = rand() < 0.2 ? 2 : 1;
    const items = Array.from({ length: lines }, (_, k) => {
      const p = pick(PRODUCTS as unknown as (readonly [string, number, number])[]);
      const q = rand() < 0.25 ? 2 + Math.floor(rand() * 2) : 1;
      const fx = gt ? 0.31 : 1;
      return { product_name: p[0], quantity: q, price: +(p[1] * q * fx).toFixed(2), vendor_price: +(p[2] * q * fx).toFixed(2), sku: String(8668450 + k), image_url: null, position: k };
    });
    const total = +items.reduce((t, x) => t + x.price, 0).toFixed(2);
    const vendor = +items.reduce((t, x) => t + x.vendor_price, 0).toFixed(2);
    const id = `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
    const phone = `${gt ? "502" : "504"} ${9000_0000 + Math.floor(rand() * 9_999_999)}`;
    out.push({
      id, account_id: acc.id, external_id: String(n - i * 7919), shopify_order: String(113000 + i), status: st[1], status_code: st[0],
      dropshipper: pick(SELLERS), customer_name: `${pick(FIRST)} ${pick(LAST)}`, customer_email: `cliente${i}@example.com`,
      customer_phone: phone, department: dept, city, address: ADDRESSES[i % ADDRESSES.length],
      reference_point: rand() < 0.5 ? "Frente a la iglesia" : null, notes: rand() < 0.3 ? "Llamar antes de llegar" : null,
      carrier: rand() < 0.88 ? "Forza" : "Cargo Expreso", tracking_number: `FD${34972132 + i}`, tracking_url: "https://tracking.example.com",
      label_url: "https://example.com/guia.pdf", total, shipping_cost: 89, vendor_amount: vendor, vendor_net: +(vendor * 0.88).toFixed(2),
      cod: true, paid: st[0] === "4" ? rand() < 0.8 : false, currency: acc.currency, ordered_at: at.toISOString(),
      first_seen_at: at.toISOString(), updated_at: at.toISOString(),
      warehouse: "boxful",
      raw: { orderInfo: { statusTimeline: [
        { label: "Orden despachada", occurredAt: new Date(at.getTime() + 0.6 * DAY).toISOString() },
        { label: st[1], occurredAt: new Date(at.getTime() + 2.1 * DAY).toISOString() },
      ] } },
      order_items: items,
    });
  }
  // El Salvador va aparte (después de las demás, para no cambiar sus datos): cada orden sale de una sola bodega
  const sv = ACCOUNTS[2];
  for (let i = 0; i < 70; i++) {
    const ageDays = Math.pow(rand(), 1.6) * 40;
    const at = new Date(Date.now() - ageDays * DAY);
    let st = weighted();
    if (ageDays < 2 && (st[0] === "4" || st[0] === "8")) st = STATUSES[rand() < 0.5 ? 3 : 4];
    const [city, dept] = pick(PLACES_SV);
    const boxful = rand() < 0.35;
    const p = boxful ? PRODUCTS[5] : PRODUCTS[1 + Math.floor(rand() * 4)];
    const q = rand() < 0.25 ? 2 : 1;
    const items = [{ product_name: p[0], quantity: q, price: +(p[1] * q * 0.04).toFixed(2), vendor_price: +(p[2] * q * 0.04).toFixed(2), sku: String(8668460 + (boxful ? 1 : 0)), image_url: null, position: 0 }];
    out.push({
      id: `00000000-0000-4000-8000-${String(1000 + i).padStart(12, "0")}`, account_id: sv.id, external_id: String(n + 104729 + i * 7919),
      shopify_order: String(213000 + i), status: st[1], status_code: st[0], dropshipper: pick(SELLERS), customer_name: `${pick(FIRST)} ${pick(LAST)}`,
      customer_email: `clientesv${i}@example.com`, customer_phone: `503 ${7000_0000 + Math.floor(rand() * 999_999)}`, department: dept, city,
      address: i % 3 ? "Colonia Escalón, casa esquinera" : "Cantón San Marcos", reference_point: null, notes: null, carrier: rand() < 0.6 ? "Xpress" : "Forza",
      tracking_number: `FD${35972132 + i}`, tracking_url: "https://tracking.example.com", label_url: "https://example.com/guia.pdf",
      total: items[0].price, shipping_cost: 3.5, vendor_amount: items[0].vendor_price, vendor_net: +(items[0].vendor_price * 0.88).toFixed(2),
      cod: true, paid: st[0] === "4" ? rand() < 0.8 : false, currency: sv.currency, ordered_at: at.toISOString(), first_seen_at: at.toISOString(),
      updated_at: at.toISOString(), warehouse: IN_BOXFUL.has(p[0]) ? "boxful" : "vendor",
      raw: { hasBoxfulProducts: boxful, orderInfo: { statusTimeline: [
        { label: "Orden despachada", occurredAt: new Date(at.getTime() + 0.6 * DAY).toISOString() },
        { label: st[1], occurredAt: new Date(at.getTime() + 2.1 * DAY).toISOString() },
      ] } },
      order_items: items,
    });
  }
  return out;
}

const ORDERS = makeOrders();
// un cliente con una dirección corta que ya recibió antes (en otra tienda) con una completa, y otro que nunca recibió
{
  const open = ORDERS.filter((o) => ["registered", "fulfilled"].includes(o.status_code) && o.account_id === ACCOUNTS[0].id && Date.parse(o.ordered_at) > Date.now() - 25 * DAY);
  const past = (code: string) => ORDERS.find((o) => o.status_code === code && o.account_id === ACCOUNTS[0].id && o.address.includes("bloque 4"));
  [past("4"), past("8")].forEach((p, i) => {
    const o = open[i];
    if (!p || !o) return;
    Object.assign(o, { customer_phone: p.customer_phone, customer_name: p.customer_name, city: p.city, department: p.department, address: i ? "Pulpería Rosita" : "Col. Las Brisas, casa verde de dos pisos", reference_point: null });
    p.ordered_at = new Date(Date.parse(o.ordered_at) - 20 * DAY).toISOString();
  });
}

const CATALOG: Row[] = [
  ["Klenvas - Urocontrol 60 Capsulas", "38182608", 249.31, 95, "Activo"],
  ["Set de Pelador de Verduras Abridor", "00940184", 276.6, 3, "Activo"],
  ["PRODUCTO EXCLUSIVO DLG", "10954739", 263.22, 99, "Activo"],
  ["CARE:NEL - Crema removedora de manchas", "22955654", 262.15, 3, "Activo"],
  ["MINI FAN", "MINI.FAN", 292.11, 448, "Activo"],
  ["Sovexa Cayenne Pepper Suplemento Botánico para Circulación Saludable 60 Cápsulas", "CAYENNE.PEPPER", 255.73, 62, "Activo"],
  ["Crema Tópica con Biotina 10 en 1", "BIOTINA.10", 239.68, 0, "Activo"],
  ["Chip ECOOBD2 Ahorrador de Combustible", "AHORRADOR.COMBUSTIBLE", 216.68, 99, "Inactivo"],
].map(([name, sku, price, stock, status], i) => ({
  id: `99999999-0000-4000-8000-${String(i).padStart(12, "0")}`, account_id: ACCOUNTS[0].id, external_id: `p${i}`,
  code: `ID-${["Z1GIC", "96CMB", "76BX6", "JYKG0", "DG241", "43149", "EINVS", "N261K"][i]}`, name, sku, status, price,
  suggested_price: null, stock, image_url: null, variants_count: 0, currency: "HNL",
  // raw_sku: lo que lee `raw->>sku` en la base (el SKU que Drop manda en el producto)
  created_at_platform: new Date(Date.now() - (i * 5 + 2) * DAY).toISOString(), updated_at: new Date().toISOString(), raw: { sku, warehouse: "BOXFUL" }, raw_sku: sku,
  // raw_warehouse: lo que lee `raw->>warehouse` (dónde guarda Drop el producto: BOXFUL o VENDOR_ADDRESS)
  raw_warehouse: "BOXFUL",
}));

// El Salvador: unos en la bodega de Drop y otros en la dirección del proveedor (la Bodega de Alex)
for (const [i, [name, sku, price, stock, wh]] of ([
  ["Bividi Camiseta de Alta Compresión", "BIVIDI.CAMISETA", 8.6, 63, "VENDOR_ADDRESS"],
  ["Cinturón sin Hebilla Pack de 5", "CINTURON.HEBILLA", 7.49, 529, "VENDOR_ADDRESS"],
  ["Drenaje Linfático en gotas 100ml", "LINFATICO.GOTAS", 9.95, 267, "BOXFUL"],
] as const).entries()) {
  CATALOG.push({
    id: `99999999-0000-4000-8000-0000000002${i}0`, account_id: ACCOUNTS[2].id, external_id: `p-sv${i}`, code: `ID-SV${i}0A`, name, sku,
    status: "Activo", price, suggested_price: null, stock, image_url: null, variants_count: 0, currency: "USD",
    created_at_platform: new Date(Date.now() - (i * 7 + 3) * DAY).toISOString(), updated_at: new Date().toISOString(),
    raw: { sku, warehouse: wh }, raw_sku: sku, raw_warehouse: wh,
  });
}

// Guatemala: el maquilado que el laboratorio entrega en Bodega Drop Guatemala (su entrada a Drop se reconoce por el nombre)
CATALOG.push({
  id: "99999999-0000-4000-8000-000000000300", account_id: ACCOUNTS[1].id, external_id: "p-gt0", code: "ID-GT00A", name: "Drenaje linfático Maya Verra", sku: "MAYA.VERRA",
  status: "Activo", price: 89, suggested_price: null, stock: 40, image_url: null, variants_count: 0, currency: "GTQ",
  created_at_platform: new Date(Date.now() - 20 * DAY).toISOString(), updated_at: new Date().toISOString(),
  raw: { sku: "MAYA.VERRA", warehouse: "BOXFUL" }, raw_sku: "MAYA.VERRA", raw_warehouse: "BOXFUL",
});

// Guatemala también tiene el cinturón, con otro nombre y el mismo SKU: sale en Cobertura como equivalencia por
// confirmar y, una vez confirmada, la alerta de El Salvador sugiere el traslado (lib/coverage.ts)
CATALOG.push({
  id: "99999999-0000-4000-8000-000000000301", account_id: ACCOUNTS[1].id, external_id: "p-gt1", code: "ID-GT01B", name: "Cinturon sin hebilla (pack x5)", sku: "CINTURON.HEBILLA",
  status: "Activo", price: 59, suggested_price: null, stock: 900, image_url: null, variants_count: 0, currency: "GTQ",
  created_at_platform: new Date(Date.now() - 25 * DAY).toISOString(), updated_at: new Date().toISOString(),
  raw: { sku: "CINTURON.HEBILLA", warehouse: "BOXFUL" }, raw_sku: "CINTURON.HEBILLA", raw_warehouse: "BOXFUL",
});

// para el aviso "Por agotarse" (lib/fixtures/inventory.ts): las pulseras de Guatemala, casi todas privatizadas a una
// tienda, y un suplemento agotado en El Salvador que Guatemala tiene
for (const [i, [account, external, name, sku, price, stock, currency]] of ([
  [1, "p-gt2", "Pulsera Magnética de Cobre Con Cristales Verdes", "37890415", 89.89, 3, "GTQ"],
  [1, "p-gt3", "SUPER HUMAN VITAL ROOTS 30 ml.", "VITAL.ROOTS", 95, 400, "GTQ"],
  [2, "p-sv3", "SUPER HUMAN VITAL ROOTS 30 ml.", "VITAL.ROOTS", 11.5, 0, "USD"],
] as const).entries()) {
  CATALOG.push({
    id: `99999999-0000-4000-8000-0000000004${i}0`, account_id: ACCOUNTS[account].id, external_id: external, code: `ID-PA${i}0C`, name, sku,
    status: "Activo", price, suggested_price: null, stock, image_url: null, variants_count: 0, currency,
    created_at_platform: new Date(Date.now() - (60 + i) * DAY).toISOString(), updated_at: new Date().toISOString(),
    raw: { sku, warehouse: "BOXFUL" }, raw_sku: sku, raw_warehouse: "BOXFUL",
  });
}

// un producto con variantes (color × talla), como las manda Drop en raw.variants
CATALOG.push({
  id: "99999999-0000-4000-8000-000000000099", account_id: ACCOUNTS[0].id, external_id: "p-bra", code: "ID-V1H5N",
  name: "Brasier Corrector de Postura con Refuerzo", sku: "BRA.CORREC", status: "Activo", price: 275, suggested_price: 999, stock: 360,
  image_url: null, variants_count: 8, currency: "HNL", created_at_platform: new Date(Date.now() - 9 * DAY).toISOString(), updated_at: new Date().toISOString(),
  raw_sku: "BRA.CORREC",
  raw: {
    sku: "BRA.CORREC",
    variants: [["Negro", "XL"], ["Beige", "XXL"], ["Beige", "L"], ["Negro", "M"], ["Beige", "M"], ["Negro", "XXL"], ["Negro", "L"], ["Beige", "XL"], ["Rojo", "S"]].map(([color, talla], i) => ({
      id: `6aee63efd4e73b8adf698b${String(10 + i)}`, sku: `${color}-${talla}`, name: `${color} / ${talla}`, active: true, deleted: color === "Rojo", quantity: 40,
      attributes: [{ name: "Color", value: color }, { name: "Talla", value: talla }],
    })),
  },
});

const GROUP: Record<string, string> = {
  registered: "dispatch", pending: "dispatch", fulfilled: "dispatch", "1": "transit", "2": "transit", "3": "transit", "4": "delivered",
  pending_correction: "problem", "6": "problem", "7": "failed", "8": "failed", "5": "cancelled", cancelled: "cancelled", rejected: "cancelled",
};

function withRelations(table: string, r: Row): Row {
  if (table === "orders") {
    const a = ACCOUNTS.find((x) => x.id === r.account_id);
    return { ...r, accounts: a ? { name: a.name, country: a.country, timezone: a.timezone } : null };
  }
  if (table === "accounts") return { ...r, orders: [{ count: ORDERS.filter((o) => o.account_id === r.id).length }] };
  if (table === "products") {
    const a = ACCOUNTS.find((x) => x.id === r.account_id);
    return { ...r, accounts: a ? { name: a.name, timezone: a.timezone, country: a.country } : null };
  }
  return r;
}

class Query {
  private filters: ((r: Row) => boolean)[] = [];
  private sorts: { col: string; asc: boolean }[] = [];
  private from = 0;
  private to = Infinity;
  private one: "maybe" | "single" | null = null;
  private opts: { count?: string; head?: boolean } = {};
  constructor(private table: string) {}
  select(_c?: string, opts?: { count?: string; head?: boolean }) { this.opts = opts ?? {}; return this; }
  eq(c: string, v: any) {
    // "pf.product_name": embed de order_items usado para filtrar por producto
    if (c === "pf.product_name") this.filters.push((r) => (r.order_items ?? []).some((i: any) => i.product_name === v));
    else this.filters.push((r) => r[c] === v);
    return this;
  }
  in(c: string, v: any[]) { this.filters.push((r) => v.includes(r[c])); return this; }
  neq(c: string, v: any) { this.filters.push((r) => r[c] !== v); return this; }
  is(c: string, v: any) { this.filters.push((r) => (r[c] ?? null) === v); return this; }
  not(c: string, op: string, v: any) {
    if (op === "is") this.filters.push((r) => (r[c] ?? null) !== v);
    else if (op === "eq") this.filters.push((r) => r[c] !== v);
    return this;
  }
  lt(c: string, v: any) { this.filters.push((r) => r[c] < v); return this; }
  gt(c: string, v: any) { this.filters.push((r) => r[c] > v); return this; }
  ilike(c: string, v: string) { this.filters.push((r) => String(r[c] ?? "").toLowerCase().includes(v.replace(/[%*]/g, "").toLowerCase())); return this; }
  gte(c: string, v: any) { this.filters.push((r) => r[c] >= v || Date.parse(r[c]) >= Date.parse(v)); return this; }
  lte(c: string, v: any) { this.filters.push((r) => Date.parse(r[c]) <= Date.parse(v)); return this; }
  or(expr: string) {
    const parts = expr.split(",").map((p) => p.split("."));
    this.filters.push((r) =>
      parts.some(([c, op, ...rest]) => {
        const v = rest.join(".");
        if (op === "ilike") return String(r[c] ?? "").toLowerCase().includes(v.replace(/\*/g, "").toLowerCase());
        if (op === "is") return r[c] === null;
        if (op === "eq") return String(r[c]) === v;
        return false;
      }),
    );
    return this;
  }
  order(col: string, o?: { ascending?: boolean }) { this.sorts.push({ col, asc: o?.ascending ?? true }); return this; }
  range(a: number, b: number) { this.from = a; this.to = b; return this; }
  limit(n: number) { this.to = this.from + n - 1; return this; }
  abortSignal(_signal: AbortSignal) { return this; }
  maybeSingle() { this.one = "maybe"; return this; }
  single() { this.one = "single"; return this; }
  private write: { op: "insert" | "update" | "delete" | "upsert"; rows?: Row[]; patch?: Row; conflict?: string[] } | null = null;
  update(patch?: Row) { this.write = { op: "update", patch }; return this; }
  insert(rows?: Row | Row[]) { this.write = { op: "insert", rows: rows ? (Array.isArray(rows) ? rows : [rows]) : [] }; return this; }
  upsert(rows?: Row | Row[], options?: { onConflict?: string }) {
    this.write = { op: "upsert", rows: rows ? (Array.isArray(rows) ? rows : [rows]) : [], conflict: (options?.onConflict ?? "id").split(",") };
    return this;
  }
  delete() { this.write = { op: "delete" }; return this; }
  private run() {
    const extra = EXTRA_TABLES[this.table];
    if (extra && this.write) {
      // escrituras solo en tablas en memoria de los módulos; las demás se ignoran como antes
      const now = new Date().toISOString();
      if (this.write.op === "upsert") {
        const keys = this.write.conflict!;
        const saved = (this.write.rows ?? []).map((patch) => {
          const found = extra.find((r) => keys.every((k) => patch[k] !== undefined && r[k] === patch[k]));
          if (found) { Object.assign(found, patch); return found; }
          const row = { id: crypto.randomUUID(), created_at: now, ...patch };
          extra.push(row);
          return row;
        });
        return { data: this.one ? saved[0] ?? null : saved, error: null, count: saved.length };
      }
      if (this.write.op === "insert") {
        const added = (this.write.rows ?? []).map((r) => ({ id: crypto.randomUUID(), created_at: now, updated_at: now, ...r }));
        extra.push(...added);
        return { data: this.one ? added[0] ?? null : added, error: null, count: added.length };
      }
      const hit = extra.filter((r) => this.filters.every((f) => f(r)));
      if (this.write.op === "update") for (const r of hit) Object.assign(r, this.write.patch, { updated_at: now });
      else for (const r of hit) extra.splice(extra.indexOf(r), 1);
      return { data: this.one ? hit[0] ?? null : hit, error: null, count: hit.length };
    }
    const src = extra ?? (this.table === "orders" ? ORDERS : this.table === "accounts" ? ACCOUNTS : this.table === "products" ? CATALOG : []);
    let rows = src.filter((r) => this.filters.every((f) => f(r)));
    for (const s of [...this.sorts].reverse()) {
      rows = [...rows].sort((a, b) => (a[s.col] > b[s.col] ? 1 : a[s.col] < b[s.col] ? -1 : 0) * (s.asc ? 1 : -1));
    }
    const count = rows.length;
    const page = rows.slice(this.from, this.to + 1).map((r) => withRelations(this.table, r));
    if (this.opts.head) return { data: null, error: null, count };
    if (this.one) return { data: page[0] ?? null, error: null, count };
    return { data: page, error: null, count };
  }
  then(ok?: (v: any) => any, bad?: (e: any) => any) {
    return Promise.resolve(this.run()).then(ok, bad);
  }
}

function summary(args: Row) {
  const inAcc = (o: Row) => !args.p_account || o.account_id === args.p_account;
  const from = Date.parse(args.p_from), to = Date.parse(args.p_to);
  const base: Row[] = ORDERS.filter(inAcc).map((o) => ({ ...o, grp: GROUP[o.status_code] }));
  const period = base.filter((o) => Date.parse(o.ordered_at) >= from && Date.parse(o.ordered_at) <= to);
  const snapshot: Row = {};
  for (const o of base) snapshot[o.grp] = (snapshot[o.grp] ?? 0) + 1;
  const byCur = new Map<string, Row[]>();
  for (const o of period) byCur.set(o.currency, [...(byCur.get(o.currency) ?? []), o]);
  const sum = (a: Row[], k: string) => +a.reduce((t, o) => t + Number(o[k] ?? 0), 0).toFixed(2);
  const money = [...byCur].map(([currency, a]) => {
    const del = a.filter((o) => o.grp === "delivered");
    return {
      currency, orders: a.length, delivered: del.length, sales: sum(a.filter((o) => o.grp !== "cancelled"), "total"),
      vendor_delivered: sum(del, "vendor_amount"), vendor_paid: sum(del.filter((o) => o.paid), "vendor_amount"),
      vendor_unpaid: sum(del.filter((o) => !o.paid), "vendor_amount"), vendor_net: sum(del, "vendor_net"),
      vendor_in_flight: sum(a.filter((o) => o.grp === "dispatch" || o.grp === "transit"), "vendor_amount"),
    };
  }).sort((a, b) => b.orders - a.orders);
  const unpaidMap = new Map<string, Row[]>();
  for (const o of base.filter((o) => o.grp === "delivered" && !o.paid)) unpaidMap.set(o.currency, [...(unpaidMap.get(o.currency) ?? []), o]);
  const unpaid = [...unpaidMap].map(([currency, a]) => ({ currency, orders: a.length, amount: sum(a, "vendor_amount") }));
  const daily: Row[] = [];
  const hourly = args.p_bucket === "hour";
  const step = hourly ? 3600_000 : DAY;
  const keyOf = (ms: number) => {
    const iso = new Date(ms - 6 * 3600_000).toISOString();
    return hourly ? `${iso.slice(0, 13)}:00` : `${iso.slice(0, 10)}T00:00`;
  };
  for (let t = from; t <= to; t += step) {
    const day = keyOf(t);
    const a = period.filter((o) => keyOf(Date.parse(o.ordered_at)) === day);
    daily.push({ day, orders: a.length, delivered: a.filter((o) => o.grp === "delivered").length, problems: a.filter((o) => o.grp === "problem").length });
  }
  const rank = (key: string) => {
    const m = new Map<string, Row[]>();
    for (const o of period) if (o[key]) m.set(o[key], [...(m.get(o[key]) ?? []), o]);
    return [...m].map(([name, a]) => ({ name, orders: a.length, delivered: a.filter((o) => o.grp === "delivered").length, problems: a.filter((o) => o.grp === "problem").length }))
      .sort((a, b) => b.orders - a.orders).slice(0, 6);
  };
  const pm = new Map<string, Row>();
  for (const o of period.filter((o) => o.grp !== "cancelled")) for (const it of o.order_items) {
    const cur = pm.get(it.product_name) ?? { name: it.product_name, units: 0, orders: 0 };
    cur.units += it.quantity; cur.orders += 1; pm.set(it.product_name, cur);
  }
  return { snapshot, money, unpaid, daily, sellers: rank("dropshipper"), carriers: rank("carrier"), products: [...pm.values()].sort((a, b) => b.units - a.units).slice(0, 6) };
}

function months(args: Row) {
  const m = new Map<string, Row[]>();
  for (const o of ORDERS.filter((o) => !args.p_account || o.account_id === args.p_account)) {
    const key = `${o.ordered_at.slice(0, 7)}-01|${o.account_id}|${o.currency}`;
    m.set(key, [...(m.get(key) ?? []), { ...o, grp: GROUP[o.status_code] }]);
  }
  const sum = (a: Row[], k: string) => +a.reduce((t, o) => t + Number(o[k] ?? 0), 0).toFixed(2);
  return [...m].map(([k, a]) => {
    const [month, acc, currency] = k.split("|");
    const del = a.filter((o) => o.grp === "delivered");
    return {
      month, account_name: ACCOUNTS.find((x) => x.id === acc)?.name, currency, orders: a.length, delivered: del.length,
      problems: a.filter((o) => o.grp === "problem").length, cancelled: a.filter((o) => o.grp === "cancelled").length,
      sales: sum(a.filter((o) => o.grp !== "cancelled"), "total"), vendor_delivered: sum(del, "vendor_amount"),
      vendor_paid: sum(del.filter((o) => o.paid), "vendor_amount"), vendor_unpaid: sum(del.filter((o) => !o.paid), "vendor_amount"),
      vendor_net: sum(del, "vendor_net"),
    };
  }).sort((a, b) => (a.month < b.month ? 1 : -1));
}

const CTX: FixtureCtx = {
  ORDERS, ACCOUNTS, CATALOG, DAY, groupOf,
  storeId: (o) => `name:${o.dropshipper}`,
  productKey: (i) => `name:${i.product_name}`,
  localDay: (iso, tz) => new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date(iso)),
};

/** Tablas en memoria que aportan los módulos de lib/fixtures (p. ej. store_followups). */
// compartidas en globalThis: en desarrollo las rutas de API y las acciones cargan copias
// separadas de los módulos, y así ven los mismos datos (p. ej. un usuario recién creado)
const g = globalThis as { __miranovaFixtureTables?: Record<string, Row[]> };
const EXTRA_TABLES: Record<string, Row[]> = (g.__miranovaFixtureTables ??= Object.assign({}, ...MODULES.map((m) => m.tables ?? {})));
// HMR conserva los datos existentes e incorpora tablas de módulos añadidos al servidor abierto.
for (const module of MODULES) for (const [name, rows] of Object.entries(module.tables ?? {})) EXTRA_TABLES[name] ??= rows;

/** Archivos de Storage en memoria (ruta → tipo y bytes), compartidos con app/api/dev-storage. */
export type DevFile = { type: string; data: Uint8Array; created_at: string };
const gf = globalThis as { __miranovaFixtureFiles?: Map<string, DevFile> };
export const DEV_FILES: Map<string, DevFile> = (gf.__miranovaFixtureFiles ??= new Map());

function storageBucket(bucket: string) {
  const key = (path: string) => `${bucket}/${path}`;
  const url = (kind: string, path: string) => `/api/dev-storage/${kind}/${bucket}/${path.split("/").map(encodeURIComponent).join("/")}`;
  return {
    createSignedUploadUrl: async (path: string) => ({ data: { signedUrl: `${url("upload", path)}?token=dev`, token: "dev", path }, error: null }),
    createSignedUrl: async (path: string, _s: number, o?: { download?: string | boolean }) =>
      DEV_FILES.has(key(path))
        ? { data: { signedUrl: `${url("object", path)}${o?.download ? `?download=${encodeURIComponent(String(o.download))}` : ""}` }, error: null }
        : { data: null, error: { message: "Object not found" } },
    upload: async (path: string, body: Uint8Array, o: { contentType: string }) => {
      DEV_FILES.set(key(path), { type: o.contentType, data: new Uint8Array(body), created_at: new Date().toISOString() });
      return { data: { path }, error: null };
    },
    info: async (path: string) => {
      const f = DEV_FILES.get(key(path));
      return f ? { data: { name: path, size: f.data.byteLength, contentType: f.type, createdAt: f.created_at }, error: null } : { data: null, error: { message: "Object not found" } };
    },
    download: async (path: string) => {
      const f = DEV_FILES.get(key(path));
      return f ? { data: new Blob([f.data as BlobPart], { type: f.type }), error: null } : { data: null, error: { message: "Object not found" } };
    },
    remove: async (paths: string[]) => {
      for (const p of paths) DEV_FILES.delete(key(p));
      return { data: paths.map((name) => ({ name })), error: null };
    },
  };
}

export function fixtureClient(): any {
  return {
    storage: { from: storageBucket },
    from: (t: string) => new Query(t),
    rpc: async (name: string, args: Row) => {
      if (name === "dashboard_summary") return { data: summary(args), error: null };
      if (name === "money_by_month") return { data: months(args), error: null };
      if (name === "product_sales") {
        const out: Row = {};
        const stores = new Map<string, Set<string>>();
        const from = args.p_from ? Date.parse(args.p_from) : 0;
        // como la función real: desde p_from, sin cancelados
        for (const o of ORDERS) for (const it of Date.parse(o.ordered_at) >= from && groupOf(o.status_code) !== "cancelled" && (!args.p_account || o.account_id === args.p_account) ? o.order_items : []) {
          // en la simulación los SKU de las líneas no son los del catálogo: también por nombre
          for (const k of new Set([`${o.account_id}:${it.sku ?? it.product_name}`, `${o.account_id}:${it.product_name}`])) {
            out[k] = { units: (out[k]?.units ?? 0) + it.quantity, orders: (out[k]?.orders ?? 0) + 1 };
            if (o.dropshipper) stores.set(k, (stores.get(k) ?? new Set()).add(o.dropshipper));
          }
        }
        for (const [k, v] of stores) out[k].stores = v.size;
        return { data: out, error: null };
      }
      if (name === "product_stores") {
        // como product_sales: por SKU o nombre (en la simulación las líneas no traen el ID del producto ni su SKU real)
        const from = Date.parse(args.p_from);
        const want = new Set([args.p_sku || args.p_name, args.p_name]);
        const per = new Map<string, Row>();
        let orders = 0;
        for (const o of ORDERS) {
          if (o.account_id !== args.p_account || !o.dropshipper || groupOf(o.status_code) === "cancelled" || Date.parse(o.ordered_at) < from) continue;
          const lines = o.order_items.filter((it: Row) => want.has(it.sku ?? it.product_name) || it.product_name === args.p_name);
          if (!lines.length) continue;
          orders++;
          const s = per.get(o.dropshipper) ?? { store_id: `name:${o.dropshipper}`, name: o.dropshipper, units: 0, orders: 0, last_at: o.ordered_at };
          s.units += lines.reduce((t: number, it: Row) => t + it.quantity, 0);
          s.orders += 1;
          if (o.ordered_at > s.last_at) s.last_at = o.ordered_at;
          per.set(o.dropshipper, s);
        }
        const stores = [...per.values()].sort((a, b) => b.units - a.units || b.orders - a.orders);
        return { data: { units: stores.reduce((t, s) => t + s.units, 0), orders, stores }, error: null };
      }
      if (name === "returns_to_track") return { data: [], error: null }; // sin consultas a Xpress con datos simulados
      if (name === "pending_returns") {
        const failed = ORDERS.filter((o) => GROUP[o.status_code] === "failed" && (!args.p_account || o.account_id === args.p_account));
        const failedAt = (o: Row) => o.raw.orderInfo.statusTimeline[1].occurredAt as string;
        const pending = failed.filter((o) => o.carrier === "Xpress" || Number(o.external_id.slice(-3)) % 3 === 0);
        // rastreo de Xpress: un ejemplo de cada caso, por turno
        const xpress = pending.filter((o) => o.carrier === "Xpress");
        const trackOf = (o: Row) => {
          const after = (days: number) => new Date(Math.min(Date.now(), Date.parse(failedAt(o)) + days * 86_400_000)).toISOString();
          const none = { status_at: null, return_requested_at: null, returned_at: null, return_place: null, checked_at: new Date().toISOString() };
          if (o.carrier !== "Xpress") return null;
          return [
            { ...none, status: "RETURNED", status_at: after(4), return_requested_at: after(0), returned_at: after(4), return_place: "Santa Tecla" },
            { ...none, status: "RETURN_REQUESTED", status_at: after(0), return_requested_at: after(0), return_place: "Santa Tecla" },
            { ...none, status: "RETURNED", status_at: after(0), returned_at: after(0) },
            { ...none, status: "IN_WAREHOUSE", status_at: after(1) },
            { ...none, status: null },
            null,
          ][xpress.indexOf(o) % 6];
        };
        const typical = ACCOUNTS.flatMap((a) => [...new Set(failed.filter((o) => o.account_id === a.id).map((o) => o.warehouse))].map((warehouse) => (
          { account_id: a.id, warehouse, n: a.country === "HN" ? 240 : a.country === "SV" ? 60 : 9, p50: a.country === "SV" ? 10 : 0.9, p90: a.country === "SV" ? 20.6 : 5.1 }
        )));
        return {
          data: {
            rows: pending.map((o) => ({
              id: o.id, account_id: o.account_id, external_id: o.external_id, dropshipper: o.dropshipper, carrier: o.carrier, tracking_number: o.tracking_number,
              tracking_url: o.tracking_url, warehouse: o.warehouse, ordered_at: o.ordered_at, failed_at: failedAt(o), track: trackOf(o),
              items: o.order_items.map((i: Row) => ({ name: i.product_name, qty: i.quantity })),
            })),
            typical,
            unknown: args.p_account && args.p_account !== ACCOUNTS[0].id ? {} : { [ACCOUNTS[0].id]: 4 },
          },
          error: null,
        };
      }
      if (name === "owner_alerts") {
        const hn = ACCOUNTS[0];
        const gt = ACCOUNTS[1];
        const alerts = [
          { kind: "stuck_orders", severity: 1, account_id: hn.id, account: hn.name, country: hn.country, currency: hn.currency, data: { orders: 64, transit: 48, problem: 16, amount: 21480.5 } },
          { kind: "stock_rejections", severity: 1, account_id: hn.id, account: hn.name, country: hn.country, currency: hn.currency, data: { product: PRODUCTS[0][0], orders: 23 } },
          { kind: "store_drop", severity: 2, account_id: gt.id, account: gt.name, country: gt.country, currency: gt.currency, data: { store: "MercaGo HN", cur: 12, prev: 31 } },
          { kind: "carrier_delivery", severity: 2, account_id: hn.id, account: hn.name, country: hn.country, currency: hn.currency, data: { carrier: "Cargo Expreso", rate: 0.63, avg: 0.78, failed: 22, closed: 60 } },
          { kind: "product_growth", severity: 3, account_id: hn.id, account: hn.name, country: hn.country, currency: hn.currency, data: { product: PRODUCTS[3][0], cur: 84, prev: 31 } },
        ].filter((a) => !args.p_account || a.account_id === args.p_account);
        return { data: { total: alerts.length, alerts }, error: null };
      }
      if (name === "order_facets") {
        const a = ORDERS.filter((o) => !args.p_account || o.account_id === args.p_account);
        const tally = (xs: (string | null | undefined)[]) => {
          const m = new Map<string, number>();
          for (const x of xs) if (x) m.set(x, (m.get(x) ?? 0) + 1);
          return [...m].map(([name, n]) => ({ name, n }));
        };
        const statuses = [...new Set(a.map((o) => o.status_code))].map((code) => {
          const rows = a.filter((o) => o.status_code === code);
          return { code, label: rows[0].status, group: groupOf(code), n: rows.length };
        }).sort((x, y) => y.n - x.n);
        return {
          data: {
            dropshippers: [...new Set(a.map((o) => o.dropshipper))].sort(),
            carriers: [...new Set(a.map((o) => o.carrier))].sort(),
            statuses,
            departments: tally(a.map((o) => o.department)).sort((x, y) => x.name.localeCompare(y.name)),
            products: tally(a.flatMap((o): string[] => [...new Set<string>((o.order_items ?? []).map((i: any) => i.product_name))])).sort((x, y) => y.n - x.n),
          },
          error: null,
        };
      }
      for (const m of MODULES) {
        const h = m.rpc?.[name];
        if (h) return { data: h(args, CTX), error: null };
      }
      return { data: null, error: { message: `rpc ${name} no simulado` } };
    },
  };
}
