// Simulación local de Compras › Traslados: bodegas, traslados (en camino, llegado con merma, preparando y uno
// vencido), sus llegadas y un manifiesto.
import type { FixtureModule, Row } from "./types";

const DAY = 86_400_000;
const at = (days: number) => new Date(Date.now() - days * DAY).toISOString();
const day = (days: number) => new Date(Date.now() - days * DAY - 6 * 3_600_000).toISOString().slice(0, 10);
const OWNER = "a0000000-0000-4000-8000-000000000001";
const HN = "11111111-1111-4111-8111-111111111111";
const SV = "33333333-3333-4333-8333-333333333333";
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

const P = (n: number, code: string, name: string, country: string, extra: Row = {}): Row => ({
  id: `d0000000-0000-4000-8000-00000000000${n}`, code, name, country, city: null, goods: "both", is_origin: false, is_destination: true, accounts: [],
  active: true, position: n * 10, created_at: at(30), updated_at: at(30), ...extra,
});
const transfer_points: Row[] = [
  P(1, "boxful_gt", "Bodega Drop Guatemala", "GT", { city: "Ciudad de Guatemala", is_origin: true, accounts: ["miranova_gt"], drop_warehouse: "boxful" }),
  P(2, "moi_gt", "Altamira", "GT", { goods: "maquila", is_origin: true, accounts: ["dropi_gt"] }),
  P(3, "mireva_tgu", "Mireva · Tegucigalpa", "HN", { city: "Tegucigalpa", accounts: ["mireva_hn"] }),
  P(4, "miranova_sps", "Miranova · San Pedro Sula", "HN", { city: "San Pedro Sula", accounts: ["miranova_hn"] }),
  P(5, "alex_sv", "Bodega Alex El Salvador", "SV", { accounts: ["miranova_sv"], drop_warehouse: "vendor" }),
  P(6, "boxful_sv", "Bodega Drop El Salvador", "SV", { goods: "import", accounts: ["miranova_sv"], drop_warehouse: "boxful" }),
  P(7, "bodega_cr", "Bodega Costa Rica", "CR", { is_origin: true, accounts: ["miranova_cr", "mireva_cr", "dropi_cr"] }),
];
const pt = (code: string) => transfer_points.find((p) => p.code === code)!.id as string;

const T = (n: number, r: Row): Row => ({
  id: `c1000000-0000-4000-8000-00000000000${n}`, code: `TR-2026-00${n}`, carrier: null, reference: null, shipped_at: null, eta: null, notes: null,
  created_by: OWNER, created_at: at(r.days ?? 1), updated_at: at(r.days ?? 1), ...r,
});
const transfers: Row[] = [
  T(1, { days: 4, origin_id: pt("boxful_gt"), dest_country: "HN", carrier: "Drop", reference: "MAN-4471", status: "transit", shipped_at: day(3), eta: day(-1) }),
  T(2, { days: 12, origin_id: pt("boxful_gt"), dest_country: "SV", carrier: "Drop", reference: "MAN-4402", status: "arrived", shipped_at: day(11), eta: day(8) }),
  T(3, { days: 1, origin_id: pt("boxful_gt"), dest_country: "CR", carrier: "Drop", status: "preparing" }),
  T(4, { days: 7, origin_id: pt("moi_gt"), dest_country: "HN", carrier: "Moi", status: "transit", shipped_at: day(6), eta: day(2) }),
  // salió sin fecha estimada hace 12 días: demorado (a los 7 días de salir)
  T(5, { days: 13, origin_id: pt("boxful_gt"), dest_country: "SV", carrier: "Castañeda", reference: "INT-2026-0170", status: "transit", shipped_at: day(12) }),
  // entrada a Drop (lib/drop-entry.ts): uno que la bodega contó hace 5 horas y Drop ya registró (con 6 u. de más),
  // y otro contado hace menos de una hora, todavía en plazo
  T(6, { days: 6, origin_id: pt("boxful_gt"), dest_country: "SV", carrier: "Transportadora Castañeda", reference: "INT-2026-0188", status: "arrived", shipped_at: day(5), eta: day(1) }),
  T(7, { days: 5, origin_id: pt("boxful_gt"), dest_country: "HN", carrier: "Raulito", reference: "MAN-4490", status: "arrived", shipped_at: day(4), eta: day(0) }),
];
const tr = (n: number) => transfers[n - 1].id as string;

let pos = 0;
const I = (n: number, t: number, dest: string, kind: string, name: string, qty: number, extra: Row = {}): Row => ({
  id: `c2000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`, transfer_id: tr(t), dest_id: pt(dest), kind, name, sku: null, account_id: null,
  product_external_id: null, image_url: null, qty, source: null, received_qty: null, damaged_qty: 0, received_note: null, position: pos++, created_at: at(4), ...extra,
});
const transfer_items: Row[] = [
  // vinculado al producto de Drop de la ficha "Drenaje linfático DLG": su traslado real sale de aquí
  I(1, 1, "miranova_sps", "import", "Drenaje Linfático en Gotas", 250, { source: "req:e0000000-0000-4000-8000-000000000001:drenaje linfatico en gotas:HN", account_id: HN, product_external_id: "p2" }),
  I(2, 1, "miranova_sps", "import", "Cinturón sin hebilla", 250),
  I(3, 1, "miranova_sps", "import", "Autogrip", 250),
  I(4, 1, "mireva_tgu", "maquila", "Drenaje linfático Maya Verra", 100, { source: "lab:f0000000-0000-4000-8000-000000000001:mireva_hn", received_qty: 100 }),
  I(5, 2, "alex_sv", "maquila", "Drenaje linfático Maya Verra", 100, { source: "lab:f0000000-0000-4000-8000-000000000001:miranova_sv", received_qty: 98, damaged_qty: 1, received_note: "Una caja golpeada" }),
  // salió del catálogo de Drop El Salvador: su entrada se reconoce sola (el Autogrip de abajo todavía no está en ese catálogo)
  I(6, 2, "boxful_sv", "import", "Cinturón sin Hebilla Pack de 5", 250, { received_qty: 250, account_id: SV, product_external_id: "p-sv1", sku: "CINTURON.HEBILLA" }),
  I(7, 2, "boxful_sv", "import", "Autogrip", 250, { received_qty: 246, received_note: "Faltaron 4 en el bulto 3" }),
  I(8, 3, "bodega_cr", "import", "Mini ventilador portátil", 120),
  I(9, 4, "miranova_sps", "maquila", "Gotas de magnesio", 100, { source: "lab:f0000000-0000-4000-8000-000000000003:miranova_hn" }),
  // en camino para un producto que se disparó (lib/product-surge.ts)
  I(12, 4, "miranova_sps", "import", "MINI FAN", 300),
  // el mismo producto en dos variantes: en la llegada cada fila tiene que decir cuál es
  I(10, 1, "miranova_sps", "import", "Brasier Corrector de Postura con Refuerzo Lumbar", 120, { variant: "Beige / M" }),
  I(11, 1, "miranova_sps", "import", "Brasier Corrector de Postura con Refuerzo Lumbar", 80, { variant: "Negro / XL" }),
  I(13, 5, "alex_sv", "import", "Pack de 4 Bóxers", 240),
  I(14, 6, "alex_sv", "maquila", "Drenaje Linfático en gotas 100ml", 300, { received_qty: 296, damaged_qty: 2, account_id: SV, product_external_id: "p-sv2", sku: "LINFATICO.GOTAS" }),
  I(15, 7, "miranova_sps", "import", "MINI FAN", 200, { received_qty: 200, account_id: HN, product_external_id: "p4", sku: "MINI.FAN" }),
];

const transfer_arrivals: Row[] = [
  { transfer_id: tr(1), dest_id: pt("mireva_tgu"), arrived_at: day(1), note: null, received_by: OWNER, created_at: at(1) },
  // marcada a mano por Miranova: su producto no está en el catálogo de Drop El Salvador
  { transfer_id: tr(2), dest_id: pt("alex_sv"), arrived_at: day(8), note: "Cotejado con Dannis", received_by: OWNER, created_at: at(8), stocked_at: at(7), stocked_by: OWNER },
  { transfer_id: tr(2), dest_id: pt("boxful_sv"), arrived_at: day(8), note: null, received_by: OWNER, created_at: at(8) },
  { transfer_id: tr(6), dest_id: pt("alex_sv"), arrived_at: day(0), note: null, received_by: OWNER, created_at: hoursAgo(5) },
  { transfer_id: tr(7), dest_id: pt("miranova_sps"), arrived_at: day(0), note: null, received_by: OWNER, created_at: hoursAgo(0.8) },
];

const transfer_documents: Row[] = [
  { id: "c3000000-0000-4000-8000-000000000001", transfer_id: tr(2), kind: "manifest", storage_path: `${tr(2)}/c3000000-0000-4000-8000-000000000001.pdf`, filename: "manifiesto-4402.pdf", content_type: "application/pdf", size_bytes: 92_000, uploaded_by: OWNER, created_at: at(11) },
];

// lo que costó cada traslado (solo se ve con Dinero)
const transfer_costs: Row[] = [
  { id: "c5000000-0000-4000-8000-000000000001", transfer_id: tr(1), label: "Flete Drop", amount: 2600, currency: "GTQ", created_by: OWNER, created_at: at(3) },
  { id: "c5000000-0000-4000-8000-000000000002", transfer_id: tr(1), label: "Trámite de frontera", amount: 1500, currency: "HNL", created_by: OWNER, created_at: at(3) },
  { id: "c5000000-0000-4000-8000-000000000003", transfer_id: tr(2), label: "Flete Drop", amount: 210, currency: "USD", created_by: OWNER, created_at: at(11) },
];

const E = (n: number, t: number, days: number, note: string): Row => ({ id: `c4000000-0000-4000-8000-00000000000${n}`, transfer_id: tr(t), note, by_user: OWNER, at: at(days) });
const transfer_events: Row[] = [
  E(1, 1, 4, "Traslado creado"), E(2, 1, 3, `Salió el ${day(3)}; llegada estimada ${day(-1)}`), E(3, 1, 1, `Llegó a Mireva · Tegucigalpa el ${day(1)}: 100 de 100 u.`),
  E(4, 2, 12, "Traslado creado"), E(5, 2, 8, `Llegó a Bodega de Alex el ${day(8)}: 98 de 100 u., merma 2, 1 dañadas`),
  E(6, 3, 1, "Traslado creado"), E(7, 4, 7, "Traslado creado"),
];

export const fixtures: FixtureModule = {
  tables: { transfer_points, transfers, transfer_items, transfer_arrivals, transfer_documents, transfer_events, transfer_costs, transfer_settled: [], drop_entry_notices: [] },
};
