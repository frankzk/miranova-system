import assert from "node:assert/strict";
import { test } from "node:test";
import type { InventoryRow, RestockOrder, Supply } from "./inventory.ts";
import type { Surge } from "./product-surge.ts";
import { parseRecipients, restockDigest } from "./restock-digest.ts";

const TODAY = "2026-10-04";
const row = (p: Partial<InventoryRow>): InventoryRow => ({
  account_id: "a", account_name: "Drop Honduras", external_id: "p", code: null, name: "Producto", status: "Activo", image_url: null,
  stock: 0, public_stock: 0, exclusive: 0, exclusive_stores: [], exclusive_unknown: [], variants_count: 0, out14: 140, ret14: 0, out30: 300, ret30: 0, last_out_at: null, first_at: null, last_restock_at: null,
  restocks: [], pending_orders: 0, daily: [...Array(29).fill(10), 3], ...p,
});
const order = (p: Partial<RestockOrder>): RestockOrder => ({
  id: "o", account_id: "a", product_external_id: "p", units: 200, ordered_at: "2026-09-20T12:00:00+00:00", eta: null,
  note: null, cancelled_at: null, ...p,
});
const supply = (orders: RestockOrder[] = []): Supply => ({ orders, leads: new Map() });

test("destinatarios: separa, limpia y descarta lo que no es correo", () => {
  assert.deepEqual(parseRecipients("gaby@aurela.pe"), ["gaby@aurela.pe"]);
  assert.deepEqual(parseRecipients(" Gaby@Aurela.pe; ops@miranova.com , no-es-correo,gaby@aurela.pe "), ["gaby@aurela.pe", "ops@miranova.com"]);
  assert.deepEqual(parseRecipients(undefined), []);
});

test("resumen: agotados, pedir hoy, esta semana y pedidos atrasados, con el botón al panel", () => {
  const rows = [
    row({ external_id: "a", name: "Gotas <Drenaje> & Co", stock: 0, pending_orders: 3 }),
    row({ external_id: "b", name: "Cayenne", stock: 90, account_name: "Drop El Salvador" }),
    row({ external_id: "c", name: "Pulsera", stock: 150 }),
    row({ external_id: "d", name: "Holgado", stock: 500 }),
    row({ external_id: "e", name: "Quieto", stock: 80, out14: 0, out30: 0, daily: [] }),
  ];
  const late = order({ product_external_id: "d", eta: "2026-10-01", note: "Proveedor X" });
  const d = restockDigest(rows, supply([late]), TODAY, "https://miranova-system.vercel.app/");
  assert.deepEqual(d.counts, { out: 1, now: 1, soon: 1, late: 1, imports: 0, surges: 0, transfers: 0, entries: 0 });
  assert.equal(d.empty, false);
  assert.equal(d.subject, "Qué pedir hoy · 1 agotado, 1 para pedir hoy, 1 esta semana, 1 pedido atrasado");
  // los nombres van escapados (vienen de Drop)
  assert.ok(d.html.includes("Gotas &lt;Drenaje&gt; &amp; Co"));
  assert.ok(!d.html.includes("<Drenaje>"));
  assert.ok(d.html.includes('href="https://miranova-system.vercel.app/products/inventory"'));
  assert.match(d.text, /- Gotas <Drenaje> & Co \(Drop Honduras\): pedir ya 410 u\./);
  assert.match(d.text, /- Cayenne \(Drop El Salvador\): pedir hoy 320 u\./);
  assert.match(d.text, /- Pulsera \(Drop Honduras\): pedir antes del .+ 300 u\./);
  assert.match(d.text, /PEDIDOS ATRASADOS \(1\)\n- Holgado \(Drop Honduras\): 200 u\. sin llegar\. pedido el .+ · llegaba el .+ · Proveedor X/);
  assert.ok(!d.text.includes("Quieto"));
});

test("lo que ya viene no se vuelve a pedir; sin nada que pedir, el resumen queda vacío", () => {
  const coming = supply([order({ product_external_id: "b", units: 300, ordered_at: "2026-10-03T12:00:00+00:00", eta: "2026-10-09" })]);
  const d = restockDigest([row({ external_id: "b", stock: 90 })], coming, TODAY, "https://x.app");
  assert.equal(d.empty, true);
  assert.match(d.subject, /^Inventario al día · /);
});

test("importaciones en el resumen: atrasadas, esta semana y sin avisar; sin montos ni duplicar pedidos atrasados", () => {
  const base = { supplier: "Yiwu <Trading>", reported_at: null, units: 450 };
  const imports = [
    { ...base, id: "1", code: "IMP-2026-001", dest_country: "GT", status: "transit", eta: "2026-10-02" },
    { ...base, id: "2", code: "IMP-2026-002", dest_country: "CR", status: "customs", eta: "2026-10-07", reported_at: "2026-10-03T10:00:00Z" },
  ];
  // la línea de importación atrasada no sale como "pedido atrasado" del producto
  const fromImport = order({
    product_external_id: "d", units: 300, eta: "2026-10-02", note: "IMP-2026-001",
    import: { id: "1", code: "IMP-2026-001", item_id: "l1", declared_at: null }, min_units: 150,
  });
  const names: Record<string, string> = { GT: "Guatemala", CR: "Costa Rica" };
  const d = restockDigest([row({ external_id: "d", stock: 500 })], supply([fromImport]), TODAY, "https://x.app", imports, (c) => names[c] ?? c);
  assert.deepEqual(d.counts, { out: 0, now: 0, soon: 0, late: 0, imports: 2, surges: 0, transfers: 0, entries: 0 });
  assert.equal(d.empty, false);
  assert.equal(d.subject, "Importaciones · 1 importación atrasada, 1 importación llega esta semana, 1 sin avisar a la bodega");
  assert.match(d.text, /IMPORTACIONES ATRASADAS \(1\)\n- IMP-2026-001 · Yiwu <Trading> \(Guatemala\): llegaba el .+\. 450 u\. · En tránsito · falta avisar a la bodega/);
  assert.match(d.text, /IMPORTACIONES QUE LLEGAN ESTA SEMANA \(1\)\n- IMP-2026-002 · Yiwu <Trading> \(Costa Rica\): llega .+ · bodega avisada/);
  assert.match(d.text, /SIN AVISAR A LA BODEGA \(1\)\n- IMP-2026-001 .+avisar a la bodega por WhatsApp \(llega con retraso\)/);
  assert.ok(!d.text.includes("PEDIDOS ATRASADOS"));
  assert.ok(d.html.includes("Yiwu &lt;Trading&gt;"));
  assert.ok(d.html.includes('href="https://x.app/imports"'));
  assert.ok(!/\$\d/.test(d.text), "sin montos");
});

test("importaciones que viajan sin novedades hace una semana o más", () => {
  const base = { supplier: null, dest_country: "GT", reported_at: "2026-09-20T10:00:00Z", units: 10, eta: "2026-10-30" };
  const d = restockDigest([], supply(), TODAY, "https://x.app", [
    { ...base, id: "1", code: "IMP-A", status: "customs", last_event_at: "2026-09-25T10:00:00Z" },
    { ...base, id: "2", code: "IMP-B", status: "transit", last_event_at: "2026-10-01T10:00:00Z" },
  ]);
  assert.equal(d.subject, "Importaciones · 1 sin novedades");
  assert.match(d.text, /VIAJAN SIN NOVEDADES \(7\+ DÍAS\) \(1\)\n- IMP-A \(GT\): sin novedades hace 9 días/);
});

test("productos que se dispararon: van primero, con cuánto alcanza, qué viene y quién lo empuja", () => {
  const surge: Surge = {
    key: "a:inst", account_id: "a", account_name: "Drop Honduras", external_id: "inst", name: "INSTINTO Crema", pace: 92.3, base: 0, stock: 33,
    daysLeft: 0.36, incoming: 0, refs: [], stores: [{ name: "Ofertas HN", orders: 152 }, { name: "ZONAHN", orders: 27 }], storeOrders: 184, severity: 1,
  };
  // sin nada más que pedir, igual se envía
  const d = restockDigest([row({ external_id: "x", stock: 900 })], supply(), TODAY, "https://x.app", [], (c) => c, [surge]);
  assert.equal(d.empty, false);
  assert.equal(d.counts.surges, 1);
  assert.equal(d.subject, "Qué pedir hoy · 1 producto se disparó");
  assert.match(d.text, /SE DISPARARON \(1\)\n- INSTINTO Crema \(Drop Honduras\): 92 u\.\/día en 3 días: se acaba hoy\. antes casi no se vendía · 33 u\. en existencia · nada en camino · lo empuja Ofertas HN \(83\u00a0%\)/);
  assert.match(d.html, /Se dispararon · 1/);
});

test("traslados demorados: su propia sección, en el asunto y con el enlace a Demorados", () => {
  const late = {
    id: "t1", code: "TR-2026-004", origin: "Boxful Guatemala", dest_country: "SV", carrier: "Boxful", reference: "INT-9", units: 2800,
    eta: null, days: 38, traveling: 45, missing: ["Bodega Alex El Salvador"],
  };
  const d = restockDigest([], supply(), TODAY, "https://x.app", [], (c) => (c === "SV" ? "El Salvador" : c), [], [late]);
  assert.equal(d.empty, false);
  assert.equal(d.counts.transfers, 1);
  assert.equal(d.subject, "Traslados · 1 traslado demorado");
  assert.match(d.text, /TRASLADOS DEMORADOS \(1\)\n- TR-2026-004 · Boxful Guatemala → El Salvador \(Boxful\): 45 días en camino, sin fecha de llegada\. 2,800 u\. · manifiesto INT-9 · sin registrar la llegada en Bodega Alex El Salvador · si ya llegó, registra la llegada; si no, pregúntale a quien lo lleva/);
  assert.match(d.text, /Ver traslados demorados: https:\/\/x\.app\/imports\/transfers\?v=demorados/);
  assert.match(d.html, /Traslados demorados · 1/);
  // sin traslados demorados, nada cambia
  assert.equal(restockDigest([], supply(), TODAY, "https://x.app").empty, true);
});

test("recepciones sin entrar a Drop: su propia sección, en el asunto y con el enlace a la lista", () => {
  const at = Date.parse("2026-10-04T15:00:00Z");
  const entry = {
    key: "tr:t2:alex", kind: "transfer" as const, code: "TR-2026-018", href: "/imports/transfers/t2", place: "Bodega Alex El Salvador", country: "SV", account: "Drop El Salvador",
    units: 204, received_at: "2026-10-04T10:00:00Z",
  };
  const d = restockDigest([], supply(), TODAY, "https://x.app", [], (c) => c, [], [], [entry], at);
  assert.equal(d.empty, false);
  assert.equal(d.counts.entries, 1);
  assert.equal(d.subject, "Entrada a Drop · 1 recepción sin entrar a Drop");
  assert.match(d.text, /SIN ENTRAR A DROP \(1\)\n- TR-2026-018 · Bodega Alex El Salvador \(Drop El Salvador\): 204 u\. recibidas hace 5 h\. Bodega Alex El Salvador ya contó\. Ingresa esas unidades en Drop El Salvador/);
  assert.match(d.text, /Ver qué falta ingresar en Drop: https:\/\/x\.app\/imports\/ingresos/);
  assert.match(d.html, /Sin entrar a Drop · 1/);
});
