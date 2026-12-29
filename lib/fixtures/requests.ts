// Simulación local de store_requests (solicitudes de tiendas): tabla en memoria con ejemplos.
import type { FixtureModule, Row } from "./types";

const DAY = 86_400_000;
const at = (days: number) => new Date(Date.now() - days * DAY).toISOString();
const OWNER = "a0000000-0000-4000-8000-000000000001";

const day = (days: number) => new Date(Date.now() - days * DAY - 6 * 3_600_000).toISOString().slice(0, 10);
const row = (n: number, r: Row): Row => ({
  id: `e0000000-0000-4000-8000-00000000000${n}`, owner_name: null, notes: null, status: "pending", created_by: OWNER,
  created_at: at(r.days), updated_at: at(r.days), requested_at: day(r.days), arrival_at: null, origin_country: null, ...r,
});

const store_requests: Row[] = [
  row(1, { days: 1, store_name: "ZONAHN", owner_name: "Andrea Paz", countries: ["HN"], product: "Drenaje Linfático en Gotas", quantity: 500, notes: "Lo quiere antes de fin de mes", origin_country: "China", arrival_at: day(-20) }),
  row(2, { days: 3, store_name: "Vital Market", owner_name: "José Pérez", countries: ["HN", "GT", "SV", "CR"], product: "Colágeno Hidrolizado", quantity: 1200, status: "in_progress", origin_country: "Estados Unidos", arrival_at: day(1) }),
  row(3, { days: 5, store_name: "Tienda Bella", countries: ["GT"], product: "drenaje linfatico en gotas", quantity: 300 }),
  row(4, { days: 20, store_name: "ZONAHN", owner_name: "Andrea Paz", countries: ["HN"], product: "Mini ventilador portátil", quantity: 200, status: "done" }),
  // cliente potencial (todavía no es tienda): maquila de una crema con su marca
  row(5, {
    days: 2, client_kind: "prospect", request_type: "maquila", store_name: "Laboratorios Nida", owner_name: "Karla Mejía",
    contact_phone: "50288887777", contact_email: "karla@nida.com", countries: ["GT", "SV"], product: "Crema hidratante facial NIDA 100 ml", quantity: 500,
    notes: "Quiere su marca en el envase; pide muestras antes de cotizar",
  }),
  // con «Cómo se atiende» ya decidido: una espera lo que falta de su orden para juntarlo con lo que ya hay en
  // Guatemala, y otra sale completa de lo que ya hay
  row(6, { days: 9, store_name: "Tienda Bella", owner_name: "Sofía Luna", countries: ["HN", "SV"], product: "Drenaje linfático Maya Verra", quantity: 350, status: "lab_requested" }),
  row(7, { days: 4, store_name: "Miranova", countries: ["SV"], product: "Cinturón sin hebilla", quantity: 200, status: "gt_received" }),
  // el paso «Producto»: uno que no existe (hay que definirlo) y otro que está en Drop con otro nombre
  row(8, { days: 1, store_name: "Miranova", countries: ["HN", "SV", "GT"], product: "Magnesio en cápsulas", quantity: 2300, notes: "Lo pidió Miriam para las tres cuentas" }),
  row(9, { days: 2, store_name: "Tienda Bella", owner_name: "Sofía Luna", countries: ["HN"], product: "Drenaje Linfático en Gotas", quantity: 600 }),
  // se pidió antes de llevarlo en el panel y ya entró a Drop Honduras: se cierra con esa entrada
  row(10, { id: "e0000000-0000-4000-8000-00000000000a", days: 45, store_name: "Nuvora", countries: ["HN"], product: "Mini ventilador portátil", quantity: 200, request_type: "maquila" }),
  // dos productos en una solicitud, con su orden: una por entregar y otra ya contada con dañadas y faltantes
  row(11, { id: "e0000000-0000-4000-8000-00000000000b", days: 3, store_name: "Miranova", countries: ["HN", "SV", "GT"], product: "Hepatex cápsulas", quantity: 800, status: "lab_requested" }),
  row(12, { id: "e0000000-0000-4000-8000-00000000000c", days: 7, store_name: "Miranova", countries: ["GT", "SV"], product: "Kora cápsulas", quantity: 600, status: "lab_requested" }),
];

const DRENAJE_ORDER = "f0000000-0000-4000-8000-000000000001";
const request_supply: Row[] = [
  {
    id: "e3000000-0000-4000-8000-000000000001", request_id: store_requests[5].id, product_key: "drenaje linfatico maya verra", mode: "lab", lab_purchase_id: DRENAJE_ORDER, import_id: null,
    hub_units: 100, units: 250, decided_by: OWNER, decided_at: at(8),
  },
  {
    id: "e3000000-0000-4000-8000-000000000002", request_id: store_requests[6].id, product_key: "cinturon sin hebilla", mode: "stock", lab_purchase_id: null, import_id: null,
    hub_units: 200, units: 0, decided_by: OWNER, decided_at: at(3),
  },
  ...([[11, 4, "hepatex capsulas", 500, 2], [11, 5, "digescan capsulas", 300, 2], [12, 6, "kora capsulas", 400, 6], [12, 7, "neurovit capsulas", 200, 6]] as const).map(([r, o, product_key, units, days], i) => ({
    id: `e3000000-0000-4000-8000-0000000000${10 + i}`, request_id: store_requests[r - 1].id, product_key, mode: "lab", lab_purchase_id: `f0000000-0000-4000-8000-00000000000${o}`, import_id: null,
    hub_units: 0, units, decided_by: OWNER, decided_at: at(days),
  })),
];

// líneas de producto: ZONAHN pidió dos productos en la misma solicitud; las demás, uno
const store_request_items: Row[] = [
  { id: "e1000000-0000-4000-8000-000000000001", request_id: store_requests[0].id, position: 0, product: "Drenaje Linfático en Gotas", quantity: 500, created_at: at(1) },
  { id: "e1000000-0000-4000-8000-000000000002", request_id: store_requests[0].id, position: 1, product: "SommaSleep Spray Oral Antirronquidos", quantity: 400, created_at: at(1) },
];
store_requests[0].quantity = 900;
// Vital Market reparte el colágeno entre los países (sale en "Por enviar" de Honduras, El Salvador y Costa Rica)
store_request_items.push({
  id: "e1000000-0000-4000-8000-000000000003", request_id: store_requests[1].id, position: 0, product: "Colágeno Hidrolizado", quantity: 1200,
  country_quantities: { HN: 300, SV: 200, CR: 100, GT: 600 }, created_at: at(3),
});

store_request_items.push({
  id: "e1000000-0000-4000-8000-000000000004", request_id: store_requests[5].id, position: 0, product: "Drenaje linfático Maya Verra", quantity: 350,
  country_quantities: { HN: 250, SV: 100 }, created_at: at(9),
});

store_request_items.push({
  id: "e1000000-0000-4000-8000-000000000005", request_id: store_requests[7].id, position: 0, product: "Magnesio en cápsulas", quantity: 2300,
  country_quantities: { HN: 1000, SV: 800, GT: 500 }, created_at: at(1),
});

for (const [i, [r, position, product, quantity, country_quantities]] of ([
  [11, 0, "Hepatex cápsulas", 500, { HN: 200, SV: 150, GT: 150 }], [11, 1, "Digescan cápsulas", 300, { SV: 100, GT: 200 }],
  [12, 0, "Kora cápsulas", 400, { GT: 250, SV: 150 }], [12, 1, "Neurovit cápsulas", 200, { GT: 200 }],
] as const).entries()) store_request_items.push({ id: `e1000000-0000-4000-8000-0000000000${10 + i}`, request_id: store_requests[r - 1].id, position, product, quantity, country_quantities, created_at: at(3) });

// productos nuevos (lo que piden y todavía no está en Drop): la crema del cliente potencial, sin
// vincular, y el mini ventilador, ya vinculado con el MINI FAN de Drop Honduras
const request_products: Row[] = [
  {
    id: "e2000000-0000-4000-8000-000000000001", name: "Crema hidratante facial NIDA 100 ml", name_key: "crema hidratante facial nida 100 ml", photo_path: null,
    account_id: null, product_external_id: null, linked_at: null, created_by: OWNER, created_at: at(2), updated_at: at(2),
  },
  {
    id: "e2000000-0000-4000-8000-000000000002", name: "Mini ventilador portátil", name_key: "mini ventilador portatil", photo_path: null,
    account_id: "11111111-1111-4111-8111-111111111111", product_external_id: "p4", linked_at: at(10), created_by: OWNER, created_at: at(20), updated_at: at(10),
  },
];

export const fixtures: FixtureModule = { tables: { store_requests, store_request_items, request_products, request_supply } };
