// Simulación local de inventory_status: salidas = unidades de pedidos no cancelados, devoluciones = no entregados.
/* eslint-disable @typescript-eslint/no-explicit-any */
import type { FixtureCtx, FixtureModule, Row } from "./types";

function inventoryStatus(args: Row, ctx: FixtureCtx) {
  const rows: Row[] = baseStatus(args, ctx);
  // para ver en local los estados de "Qué pedir": el que más sale, agotado; el segundo, con ~3 días
  const top = [...rows].filter((r) => r.out14 > 0).sort((a, b) => b.out14 - a.out14);
  if (top[0]) top[0].stock = 0;
  if (top[1]) top[1].stock = Math.max(1, Math.round((top[1].out14 / 14) * 3));
  // productos que se dispararon (lib/product-surge.ts): Sovexa casi sin stock; MINI FAN con existencia y un traslado en camino
  const surge = (name: string, last3: number[], stock: number) => {
    const r = rows.find((x) => x.name.startsWith(name));
    if (!r) return;
    r.daily = [...r.daily.slice(0, 26).map((v: number) => Math.min(v, 2)), ...last3, 3];
    r.out14 = r.daily.slice(-14).reduce((t: number, v: number) => t + v, 0);
    r.stock = stock;
  };
  surge("Sovexa", [58, 81, 94], 40);
  surge("MINI FAN", [22, 35, 41], 448);
  // alertas de inventario (lib/stock-alerts.ts), además del Sovexa de arriba (muy urgente, pedir al laboratorio):
  // el cinturón de El Salvador vende 30 al día con 150 u.; Guatemala tiene 900 del mismo con otro nombre (ver
  // lib/dev-fixtures.ts): al confirmar la equivalencia en Cobertura, la alerta sugiere el traslado
  const belt = rows.find((x) => x.name.startsWith("Cinturón sin Hebilla"));
  if (belt) {
    belt.daily = [...Array(29).fill(30), 12];
    belt.out14 = 402;
    belt.stock = 150;
  }
  // la crema con biotina vendía 40 al día y se agotó hace 5 días, con pedidos esperando
  const cream = rows.find((x) => x.name.startsWith("Crema Tópica con Biotina"));
  if (cream) {
    cream.daily = [...Array(10).fill(6), ...Array(14).fill(40), 0, 0, 0, 0, 0, 0];
    cream.out14 = 360;
    cream.out30 = 620;
    cream.stock = 0;
    cream.pending_orders = 6;
  }
  for (const r of rows) Object.assign(r, { public_stock: r.stock, exclusive: 0, exclusive_stores: [], exclusive_unknown: [] });
  // inventario privatizado: el tercero con más salida tiene unidades apartadas para dos tiendas y una más sin movimientos
  const t = top[2] ?? rows.find((r) => r !== top[0] && r !== top[1] && r.stock > 0);
  if (t) {
    const at = new Date(Date.now() - 2 * ctx.DAY).toISOString();
    t.exclusive_stores = [
      { seller_id: "name:Noelia Home", name: "Noelia Home", units: 36, out14: 27, at },
      { seller_id: "name:ZONAHN", name: null, units: 12, out14: 0, at: new Date(Date.now() - 20 * ctx.DAY).toISOString() },
    ];
    t.exclusive = 48;
    t.stock = t.public_stock + 48;
    t.exclusive_unknown = ["name:Velora Honduras"];
  }
  // "Por agotarse" (lib/stock-alerts.ts), con números parecidos a los reales de dic 2026: las pulseras de Guatemala
  // venden 3 al día, con 50 privatizadas a una tienda que no las usa y 3 para las demás; el suplemento de El
  // Salvador se agotó hace 11 días y Guatemala tiene 400
  const only = (id: string) => rows.find((r) => r.external_id === id);
  const bracelets = only("p-gt2");
  if (bracelets) {
    bracelets.daily = [0, 4, 2, 4, 3, 2, 3, 0, 10, 2, 4, 14, 7, 1, 0, 2, 1, 6, 0, 6, 6, 0, 7, 2, 1, 8, 0, 5, 0, 3];
    Object.assign(bracelets, {
      out14: 45, out30: 103, pending_orders: 5, stock: 53, exclusive: 50,
      exclusive_stores: [{ seller_id: "name:Vital Market", name: "Vital Market", units: 50, out14: 0, at: new Date(Date.now() - 28 * ctx.DAY).toISOString() }],
    });
  }
  const roots = only("p-sv3");
  if (roots) {
    roots.daily = [0, 0, 0, 0, 0, 0, 0, 0, 9, 5, 10, 2, 1, 5, 0, 44, 33, 5, 5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    Object.assign(roots, { out14: 43, out30: 119, pending_orders: 1 });
  }
  return rows;
}

function baseStatus(args: Row, { ORDERS, ACCOUNTS, CATALOG, DAY, groupOf }: FixtureCtx) {
  const now = Date.now();
  return CATALOG.filter((p) => !args.p_account || p.account_id === args.p_account).map((p) => {
    const lines = ORDERS.filter((o) => o.account_id === p.account_id && groupOf(o.status_code) !== "cancelled")
      .flatMap((o) => (o.order_items ?? []).filter((i: any) => i.product_name === p.name).map((i: any) => ({ o, q: i.quantity })));
    const within = (days: number, pred: (o: Row) => boolean) =>
      lines.filter(({ o }) => now - Date.parse(o.ordered_at) <= days * DAY && pred(o)).reduce((t, x) => t + x.q, 0);
    const failed = (o: Row) => groupOf(o.status_code) === "failed";
    const daily = Array.from({ length: 30 }, (_, i) =>
      lines.filter(({ o }) => Math.floor((now - Date.parse(o.ordered_at)) / DAY) === 29 - i).reduce((t, x) => t + x.q, 0));
    return {
      account_id: p.account_id, account_name: ACCOUNTS.find((a) => a.id === p.account_id)?.name, external_id: p.external_id,
      code: p.code, name: p.name, status: p.status, image_url: p.image_url, stock: p.stock ?? 0, variants_count: p.variants_count,
      out14: within(14, () => true), ret14: within(14, failed), out30: within(30, () => true), ret30: within(30, failed),
      last_out_at: lines.map(({ o }) => o.ordered_at).sort().pop() ?? null, first_at: null,
      last_restock_at: new Date(now - 12 * DAY).toISOString(),
      restocks: [{ at: new Date(now - 12 * DAY).toISOString(), units: 120, reason: "STOCK_REQUEST" }, { at: new Date(now - 40 * DAY).toISOString(), units: 200, reason: "INITIAL_STOCK" }],
      pending_orders: lines.filter(({ o }) => groupOf(o.status_code) === "dispatch").length,
      daily,
    };
  });
}

// entradas de mercadería en stock_movements, iguales a las `restocks` de arriba (para importaciones)
const HN = "11111111-1111-4111-8111-111111111111";
const stock_movements: Row[] = Array.from({ length: 8 }, (_, i) => [
  { id: `sm-${i}-a`, account_id: HN, product_external_id: `p${i}`, external_id: `m${i}a`, units: 120, kind: "IN", reason: "STOCK_REQUEST", occurred_at: new Date(Date.now() - 12 * 86_400_000).toISOString() },
  { id: `sm-${i}-b`, account_id: HN, product_external_id: `p${i}`, external_id: `m${i}b`, units: 200, kind: "IN", reason: "INITIAL_STOCK", occurred_at: new Date(Date.now() - 40 * 86_400_000).toISOString() },
]).flat();
// entradas que esperan las llegadas de traslados (lib/drop-entry.ts): el cinturón de TR-2026-002 entró a Drop
// El Salvador al día siguiente; el drenaje de TR-2026-006 entró hace 3 horas, con 6 u. más de las que contó la bodega
const SV = "33333333-3333-4333-8333-333333333333";
stock_movements.push(
  { id: "sm-sv1-a", account_id: SV, product_external_id: "p-sv1", external_id: "msv1a", units: 250, kind: "IN", reason: "STOCK_REQUEST", variant: null, occurred_at: new Date(Date.now() - 7 * 86_400_000).toISOString() },
  { id: "sm-sv2-a", account_id: SV, product_external_id: "p-sv2", external_id: "msv2a", units: 300, kind: "IN", reason: "INITIAL_STOCK", variant: null, occurred_at: new Date(Date.now() - 3 * 3_600_000).toISOString() },
  // lo repartido a Guatemala de la orden OP-2026-001: Miranova lo ingresó en Drop Guatemala hace 2 horas, antes de
  // que la bodega registrara su conteo (cuando lo registre, el panel ya ve la entrada)
  { id: "sm-gt0-a", account_id: "22222222-2222-4222-8222-222222222222", product_external_id: "p-gt0", external_id: "mgt0a", units: 400, kind: "IN", reason: "STOCK_REQUEST", variant: null, occurred_at: new Date(Date.now() - 2 * 3_600_000).toISOString() },
);

// pedidos de reposición ("Ya lo pedí") y tiempos fijados a mano: empiezan vacíos y se llenan desde el panel
// las alertas de inventario (lib/stock-alerts.ts) se calculan al abrir Solicitudes: empiezan vacías
export const fixtures: FixtureModule = { rpc: { inventory_status: inventoryStatus }, tables: { restock_orders: [], product_lead_times: [], stock_movements, stock_alerts: [], product_origins: [], product_links: [] } };
