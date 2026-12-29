// Simulación local de lab_purchases (Compras › Laboratorios): tabla en memoria con ejemplos.
import type { FixtureModule, Row } from "./types";

const DAY = 86_400_000;
const at = (days: number) => new Date(Date.now() - days * DAY).toISOString();
const day = (days: number) => new Date(Date.now() - days * DAY - 6 * 3_600_000).toISOString().slice(0, 10);
const OWNER = "a0000000-0000-4000-8000-000000000001";

const ALTAMIRA = "d0000000-0000-4000-8000-000000000002";
const BOXFUL_GT = "d0000000-0000-4000-8000-000000000001";
const DANNIS = "a0000000-0000-4000-8000-000000000014";
const row = (n: number, r: Row): Row => ({
  id: `f0000000-0000-4000-8000-00000000000${n}`, lab_name: null, shipped_at: null, arrived_at: null, boxes: null, qty_courtesy: 0,
  distribution: {}, unit_price_gtq: null, fx_gtq_per_usd: 7.65, notes: null, created_by: OWNER,
  code: `OP-2026-00${n}`, lab_point_id: ALTAMIRA, promised_at: null,
  created_at: at(r.days), updated_at: at(r.days), requested_at: day(r.days), ...r,
});

const GROUP_A = "f4000000-0000-4000-8000-000000000001", GROUP_B = "f4000000-0000-4000-8000-000000000002";
const HEPATEX = { content: "60 cápsulas", bottle: "Frasco plástico", color: "cápsula verde", expiry: "2 años", notes: "Etiqueta v2, tapa blanca" };
const lab_purchases: Row[] = [
  row(1, {
    days: 12, product: "Drenaje linfático Maya Verra", lab_name: "Laboratorios Maya", status: "transit", shipped_at: day(3), boxes: 21,
    qty_requested: 1000, qty_courtesy: 30, unit_price_gtq: 12.5, promised_at: day(-5),
    distribution: { miranova_gt: 400, miranova_hn: 300, mireva_hn: 100, miranova_sv: 100, dropi_gt: 100 },
  }),
  row(2, { days: 4, product: "Colágeno hidrolizado 500 g", status: "requested", qty_requested: 600, unit_price_gtq: 38, distribution: { miranova_gt: 300 } }),
  row(3, {
    days: 30, product: "Gotas de magnesio", lab_name: "Laboratorios Maya", status: "arrived", shipped_at: day(22), arrived_at: day(20), boxes: 8,
    qty_requested: 400, qty_courtesy: 20, unit_price_gtq: 9.75,
    distribution: { miranova_gt: 120, miranova_hn: 100, miranova_cr: 80, mireva_cr: 50, dropi_cr: 50 },
  }),
  // una orden con dos productos para tres países, por entregar: se registra en una sola entrega
  row(4, { code: "OP-2026-004-1", group_id: GROUP_A, line: 1, days: 2, product: "Hepatex cápsulas", lab_name: "Altamira", status: "requested", qty_requested: 500, promised_at: day(-1), confirmed_at: at(2), distribution: { miranova_hn: 200, miranova_sv: 150, miranova_gt: 150 }, specs: HEPATEX }),
  row(5, { code: "OP-2026-004-2", group_id: GROUP_A, line: 2, days: 2, product: "Digescan cápsulas", lab_name: "Altamira", status: "requested", qty_requested: 300, promised_at: day(-1), confirmed_at: at(2), distribution: { miranova_sv: 100, miranova_gt: 200 } }),
  // otra que la bodega ya contó: un producto con dañadas y faltantes sin decidir, y otro que el laboratorio debe
  row(6, { code: "OP-2026-005-1", group_id: GROUP_B, line: 1, days: 6, product: "Kora cápsulas", lab_name: "Altamira", status: "transit", shipped_at: day(2), qty_requested: 400, qty_courtesy: 20, promised_at: day(1), confirmed_at: at(6), distribution: { miranova_gt: 250, miranova_sv: 150 } }),
  row(7, { code: "OP-2026-005-2", group_id: GROUP_B, line: 2, days: 6, product: "Neurovit cápsulas", lab_name: "Altamira", status: "transit", shipped_at: day(2), qty_requested: 200, promised_at: day(1), confirmed_at: at(6), distribution: { miranova_gt: 200 } }),
];

// la orden 1 tiene su ficha técnica y una primera entrega que va en camino a Bodega Drop Guatemala; la 2 todavía no
// tiene ficha (el laboratorio no la ve) y la 3 es una compra de antes, ya recibida
const doc = (n: number, r: Row): Row => ({
  id: `f2000000-0000-4000-8000-00000000000${n}`, delivery_id: null, content_type: "application/pdf", size_bytes: 48_000, uploaded_by: OWNER, created_at: at(11), ...r,
});
const lab_documents: Row[] = [
  doc(1, { purchase_id: lab_purchases[0].id, kind: "spec", storage_path: `${lab_purchases[0].id}/f2000000-0000-4000-8000-000000000001.pdf`, filename: "ficha-drenaje-maya-verra.pdf" }),
  doc(2, { purchase_id: lab_purchases[2].id, kind: "spec", storage_path: `${lab_purchases[2].id}/f2000000-0000-4000-8000-000000000002.pdf`, filename: "ficha-gotas-magnesio.pdf" }),
];
const lab_deliveries: Row[] = [
  {
    id: "f1000000-0000-4000-8000-000000000001", purchase_id: lab_purchases[0].id, number: 1, qty: 600, courtesy_qty: 30, lot: "L-2291", boxes: 12, expires_on: null,
    dest_point_id: BOXFUL_GT, dispatched_at: day(3), eta: null, carrier: null, note: null, transfer_id: null, created_by: OWNER, created_at: at(3),
    received_at: null, received_qty: null, damaged_qty: 0, courtesy_received: 0, received_note: null, received_by: null, received_logged_at: null, stocked_at: null, stocked_by: null,
  },
  // la orden 3 llegó completa en una sola entrega y ya está en Drop
  {
    id: "f1000000-0000-4000-8000-000000000002", purchase_id: lab_purchases[2].id, number: 1, qty: 400, courtesy_qty: 20, lot: "L-2204", boxes: 8, expires_on: null,
    dest_point_id: BOXFUL_GT, dispatched_at: day(22), eta: null, carrier: null, note: null, transfer_id: null, created_by: OWNER, created_at: at(22),
    received_at: day(20), received_qty: 400, damaged_qty: 0, courtesy_received: 20, received_note: null, received_by: OWNER, received_logged_at: at(20), stocked_at: at(19), stocked_by: OWNER,
  },
  // la orden 5: de Kora llegaron 270 que se cuentan (150 siguen a El Salvador), con dañadas y faltantes; de Neurovit solo una parte
  {
    id: "f1000000-0000-4000-8000-000000000003", purchase_id: lab_purchases[5].id, number: 1, qty: 400, courtesy_qty: 20, through_qty: 150, lot: "L-3310", boxes: 9, expires_on: day(-700),
    dest_point_id: BOXFUL_GT, dispatched_at: day(2), eta: null, carrier: null, note: null, transfer_id: null, created_by: OWNER, created_at: at(2), landed_at: at(2), late_arrival: false,
    received_at: day(2), counted_on: day(1), received_qty: 390, damaged_qty: 30, courtesy_received: 20, received_note: "Una caja venía mojada", received_by: DANNIS, received_logged_at: at(1), stocked_at: null, stocked_by: null,
  },
  {
    id: "f1000000-0000-4000-8000-000000000004", purchase_id: lab_purchases[6].id, number: 1, qty: 120, courtesy_qty: 0, lot: "L-3311", boxes: 3, expires_on: day(-700), partial_reason: "Faltó envase, el resto sale el viernes",
    dest_point_id: BOXFUL_GT, dispatched_at: day(2), eta: null, carrier: null, note: null, transfer_id: null, created_by: OWNER, created_at: at(2), landed_at: at(2), late_arrival: false,
    received_at: day(2), counted_on: day(1), received_qty: 120, damaged_qty: 0, courtesy_received: 0, received_note: "Una caja venía mojada", received_by: DANNIS, received_logged_at: at(1), stocked_at: null, stocked_by: null,
  },
];
const lab_events: Row[] = [
  { id: "f3000000-0000-4000-8000-000000000001", purchase_id: lab_purchases[0].id, note: "Orden creada", by_user: OWNER, at: at(12) },
  { id: "f3000000-0000-4000-8000-000000000002", purchase_id: lab_purchases[0].id, note: "Entrega 1: 600 u. + 30 de cortesía · lote L-2291 · 12 cajas → Bodega Drop Guatemala", by_user: OWNER, at: at(3) },
];

export const fixtures: FixtureModule = { tables: { lab_purchases, lab_deliveries, lab_documents, lab_events } };
