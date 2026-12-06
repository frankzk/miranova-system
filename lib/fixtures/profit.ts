// Simulación local de Rentabilidad: fichas de costos de ejemplo y profit_delivered calculado con
// las órdenes sintéticas (entregadas, por día de entrega o del pedido).
import type { FixtureModule, Row } from "./types";

const HN = "11111111-1111-4111-8111-111111111111";
const GT = "22222222-2222-4222-8222-222222222222";
const OWNER = "a0000000-0000-4000-8000-000000000001";
const at = new Date(Date.now() - 20 * 86_400_000).toISOString();
const id = (n: number) => `e0000000-0000-4000-8000-00000000000${n}`;
const DLG = "PRODUCTO EXCLUSIVO DLG";
const BELT = "Cinturón sin Hebilla Pack de 5";
const NAD = "NAD Mens Complex Energía Rendimiento y Vitalidad Masculina 60 Cápsulas";

const profit_products: Row[] = [
  { id: id(1), name: "Drenaje linfático DLG", cost_currency: "USD", fx_gtq_per_usd: null, unit_cost: 3.1, import_cost: 0.4, pickup_cost: 0.25, notes: null, created_by: OWNER, created_at: at, updated_at: at },
  { id: id(2), name: BELT, cost_currency: "GTQ", fx_gtq_per_usd: 7.65, unit_cost: 14, import_cost: null, pickup_cost: 2, notes: "Lote de agosto", created_by: OWNER, created_at: at, updated_at: at },
  { id: id(3), name: "NAD Mens Complex", cost_currency: "USD", fx_gtq_per_usd: null, unit_cost: null, import_cost: null, pickup_cost: null, notes: null, created_by: OWNER, created_at: at, updated_at: at },
];

const profit_markets: Row[] = [
  { product_id: id(1), account_id: HN, carrier: "raulito", transfer_cost: 0.6, price_community: 300, price_users: 319, qty_in: 1200 },
  { product_id: id(1), account_id: GT, carrier: null, transfer_cost: null, price_community: 95, price_users: 98.89, qty_in: 400 },
  { product_id: id(2), account_id: HN, carrier: "castaneda", transfer_cost: 5, price_community: 199, price_users: 210, qty_in: 500 },
  { product_id: id(3), account_id: HN, carrier: "raulito", transfer_cost: 0.5, price_community: null, price_users: 360, qty_in: null },
];

const profit_links: Row[] = [
  { product_id: id(1), account_id: HN, product_key: `name:${DLG}`, created_at: at },
  { product_id: id(1), account_id: GT, product_key: `name:${DLG}`, created_at: at },
  // el mismo producto con su id del catálogo: así lo usan las importaciones y los traslados
  { product_id: id(1), account_id: HN, product_key: "p2", created_at: at },
  { product_id: id(2), account_id: HN, product_key: `name:${BELT}`, created_at: at },
  { product_id: id(3), account_id: HN, product_key: `name:${NAD}`, created_at: at },
];

// Gastos del negocio para el estado de resultados: fijos (se repiten cada mes) y de una vez.
const day = (back: number) => new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10);
const ex = (n: number, row: Row): Row => ({
  id: `e1000000-0000-4000-8000-00000000000${n}`, currency: "USD", country: null, recurring: false, ends_on: null, notes: null,
  created_by: OWNER, created_at: at, updated_at: at, ...row,
});
const expenses: Row[] = [
  ex(1, { spent_on: day(150), category: "payroll", description: "Sueldo de bodega", amount: 12000, currency: "HNL", country: "HN", recurring: true }),
  ex(2, { spent_on: day(120), category: "rent", description: "Alquiler de bodega Guatemala", amount: 2500, currency: "GTQ", country: "GT", recurring: true }),
  ex(3, { spent_on: day(90), category: "software", description: "Suscripciones (Shopify, Canva, iComfly)", amount: 145, recurring: true }),
  ex(4, { spent_on: day(200), category: "services", description: "Contador", amount: 180, recurring: true, ends_on: day(70), notes: "Cambió de contador" }),
  ex(5, { spent_on: day(38), category: "ads", description: "Meta Ads: campaña de lanzamiento", amount: 420.5 }),
  ex(6, { spent_on: day(12), category: "ads", description: "Creativos para anuncios", amount: 95 }),
  ex(7, { spent_on: day(3), category: "taxes", description: "Registro sanitario", amount: 1800, currency: "GTQ", country: "GT", notes: "Factura 4471" }),
];

const round2 = (n: number) => Math.round(n * 100) / 100;

export const fixtures: FixtureModule = {
  tables: { profit_products, profit_markets, profit_links, expenses },
  rpc: {
    // flujo de caja: lo que pagó Drop por día y cuenta (el día siguiente a la entrega) y lo que sigue abierto
    cash_flow_drop: (args, ctx) => {
      const now = Date.now();
      const paid = new Map<string, Row>();
      const open = new Map<string, Row>();
      for (const o of ctx.ORDERS) {
        const g = ctx.groupOf(o.status_code);
        const tz = ctx.ACCOUNTS.find((a) => a.id === o.account_id)?.timezone ?? "America/Tegucigalpa";
        const net = Number(o.vendor_net ?? 0);
        const ord = Date.parse(o.ordered_at);
        const r = open.get(o.account_id) ?? { a: o.account_id, unpaid: 0, unpaid_n: 0, flight: 0, flight_n: 0, stale: 0, stale_n: 0, delivered: 0, failed: 0 };
        if (g === "delivered" && !o.paid) { r.unpaid = round2(r.unpaid + net); r.unpaid_n += 1; }
        if (g === "dispatch" || g === "transit" || g === "problem") {
          if (now - ord <= 30 * 86_400_000) { r.flight = round2(r.flight + net); r.flight_n += 1; } else { r.stale = round2(r.stale + net); r.stale_n += 1; }
        }
        if (now - ord >= 7 * 86_400_000 && now - ord <= 60 * 86_400_000) {
          if (g === "delivered") r.delivered += 1;
          if (g === "failed") r.failed += 1;
        }
        open.set(o.account_id, r);
        if (g !== "delivered" || !o.paid) continue;
        const tl = o.raw?.orderInfo?.statusTimeline ?? [];
        const deliveredAt = tl.length ? Date.parse(tl[tl.length - 1].occurredAt) : ord;
        const d = ctx.localDay(new Date(Math.min(now, deliveredAt + 86_400_000)).toISOString(), tz);
        if (d < args.p_from) continue;
        const key = `${d}|${o.account_id}`;
        const p = paid.get(key) ?? { d, a: o.account_id, n: 0, v: 0 };
        p.n += 1;
        p.v = round2(p.v + net);
        paid.set(key, p);
      }
      return { paid: [...paid.values()], open: [...open.values()] };
    },
    profit_delivered: (args, ctx) => {
      const rows = new Map<string, Row>();
      const orders = new Map<string, Row>();
      const names: Record<string, string> = {};
      const now = Date.now();
      for (const o of ctx.ORDERS) {
        if (ctx.groupOf(o.status_code) !== "delivered") continue;
        const tz = ctx.ACCOUNTS.find((a) => a.id === o.account_id)?.timezone ?? "America/Tegucigalpa";
        const tl = o.raw?.orderInfo?.statusTimeline ?? [];
        const deliveredAt = tl.length ? new Date(Math.min(now, Date.parse(tl[tl.length - 1].occurredAt))).toISOString() : o.ordered_at;
        const d = ctx.localDay(args.p_basis === "ordered" ? o.ordered_at : deliveredAt, tz);
        if (d < args.p_from) continue;
        const items: Row[] = o.order_items ?? [];
        const total = items.reduce((t, i) => t + Number(i.vendor_price ?? 0), 0);
        const fee = Number(o.vendor_amount) - Number(o.vendor_net);
        for (const it of items) {
          const k = ctx.productKey(it);
          const p = round2(Number(it.vendor_price) / it.quantity);
          const key = [d, o.account_id, k, p].join("|");
          const share = total > 0 ? Number(it.vendor_price) / total : 1 / items.length;
          const r = rows.get(key) ?? { d, a: o.account_id, k, p, u: 0, v: 0, f: 0, x: null, n: 0 };
          r.u += it.quantity;
          r.v = round2(r.v + Number(it.vendor_price));
          r.f = round2(r.f + share * fee);
          r.n += 1;
          rows.set(key, r);
          names[`${o.account_id}:${k}`] = it.product_name;
        }
        const ok = `${d}|${o.account_id}`;
        const c = orders.get(ok) ?? { d, a: o.account_id, n: 0 };
        c.n += 1;
        orders.set(ok, c);
      }
      return { rows: [...rows.values()], orders: [...orders.values()], names };
    },
  },
};
