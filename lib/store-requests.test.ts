import assert from "node:assert/strict";
import { test } from "node:test";
import {
  cleanProductName, cleanRequest, demandByProduct, filterRequests, inScope, isDay, isOverdue, isRequestPhotoPath, matchesRequest, norm, parseRequestFilters, prospectSuggestions,
  OPEN_STATUSES, REQUEST_STATUSES, requestItems, requestPhotoProblem, requestPhotoType, requestProductIndex, requestStatus, storeSuggestions,
  type StoreRequest,
} from "./store-requests.ts";

const ALLOWED = ["HN", "GT", "SV", "CR"];

test("solicitud válida: limpia espacios, ordena los países y acepta 1,500", () => {
  const r = cleanRequest(
    { store_name: "  Tienda   X ", owner_name: " Ana López ", countries: ["cr", "HN", "HN"], items: [{ product: " Drenaje en gotas ", quantity: "1,500" }], notes: "  " },
    ALLOWED,
    "2026-10-23",
  );
  assert.deepEqual(r, {
    ok: true,
    row: {
      client_kind: "store", request_type: "product", contact_phone: null, contact_email: null,
      store_name: "Tienda X", owner_name: "Ana López", countries: ["HN", "CR"], product: "Drenaje en gotas", quantity: 1500,
      items: [{ product: "Drenaje en gotas", quantity: 1500 }], notes: null,
      requested_at: "2026-10-23", arrival_at: null, origin_country: null,
    },
  });
});

test("los cuatro países a la vez", () => {
  const r = cleanRequest({ store_name: "T", items: [{ product: "P", quantity: "500" }], countries: ["SV", "GT", "CR", "HN"] }, ALLOWED);
  assert.ok(r.ok);
  assert.deepEqual(r.ok && r.row.countries, ["HN", "GT", "SV", "CR"]);
});

test("faltantes y valores inválidos devuelven un mensaje claro", () => {
  const base = { store_name: "T", items: [{ product: "P", quantity: "10" }], countries: ["HN"] };
  assert.deepEqual(cleanRequest({ ...base, store_name: " " }, ALLOWED), { ok: false, msg: "Escribe el nombre de la tienda." });
  assert.deepEqual(cleanRequest({ ...base, items: [{ product: "", quantity: "" }] }, ALLOWED), { ok: false, msg: "Escribe qué producto pide." });
  assert.deepEqual(cleanRequest({ ...base, items: [] }, ALLOWED), { ok: false, msg: "Escribe qué producto pide." });
  for (const quantity of ["", "0", "-5", "2.5", "diez"]) {
    assert.equal(cleanRequest({ ...base, items: [{ product: "P", quantity }] }, ALLOWED).ok, false, quantity);
  }
  assert.deepEqual(cleanRequest({ ...base, countries: [] }, ALLOWED), { ok: false, msg: "Marca al menos un país." });
  assert.deepEqual(cleanRequest({ ...base, countries: ["HN", "MX"] }, ALLOWED), { ok: false, msg: "País no válido: MX." });
  assert.equal(cleanRequest({ ...base, items: [{ product: "P", quantity: "20000000" }] }, ALLOWED).ok, false);
});

test("búsqueda sin importar mayúsculas ni tildes", () => {
  const r = { store_name: "Vital Market", owner_name: "José Pérez", product: "Drenaje Linfático en Gotas", notes: null };
  assert.ok(matchesRequest(r, "linfatico"));
  assert.ok(matchesRequest(r, "jose"));
  assert.ok(matchesRequest(r, "VITAL"));
  assert.ok(matchesRequest(r, ""));
  assert.ok(!matchesRequest(r, "colágeno"));
});

const req = (p: Partial<StoreRequest>): StoreRequest => ({
  id: "x", store_name: "Tienda", owner_name: null, countries: ["HN"], product: "Drenaje", quantity: 100, items: [], notes: null,
  requested_at: "2026-10-01", arrival_at: null, origin_country: null,
  status: "pending", created_by: null, created_at: "2026-10-01T10:00:00Z", updated_at: "2026-10-01T10:00:00Z", ...p,
});

test("lo más pedido: suma por producto aunque se escriba distinto, con tiendas y países", () => {
  const d = demandByProduct(
    [
      req({ product: "Drenaje en gotas", quantity: 500, store_name: "Tienda X", countries: ["HN"] }),
      req({ product: "drenaje en GOTAS ", quantity: 300, store_name: "tienda x", countries: ["CR", "GT"], created_at: "2026-10-05T10:00:00Z" }),
      req({ product: "Colágeno", quantity: 1000, store_name: "Otra", countries: ["SV"] }),
      req({ product: "Drenaje en gotas", quantity: 200, store_name: "Vital", countries: ["HN"] }),
    ],
    ALLOWED,
  );
  assert.deepEqual(d.map((x) => [x.product, x.units, x.requests, x.stores, x.countries.join(",")]), [
    ["drenaje en GOTAS ", 1000, 3, 2, "HN,GT,CR"],
    ["Colágeno", 1000, 1, 1, "SV"],
  ]);
  assert.equal(d[0].last, "2026-10-05T10:00:00Z");
});

test("reparto: cantidades por país, total parcial y estados mixtos sin duplicar pedidos compartidos", () => {
  const [d] = demandByProduct([
    req({ id: "shared", quantity: 300, countries: ["HN", "GT"], items: [{ product: "Drenaje", quantity: 300, country_quantities: { HN: 100, GT: 150 } }] }),
    req({ id: "legacy", quantity: 200, countries: ["HN", "SV"], status: "in_progress" }),
    req({ id: "single", quantity: 50, countries: ["HN"], status: "done" }),
  ], ALLOWED);
  assert.equal(d.units, 550);
  assert.deepEqual(d.country_quantities, { HN: 150, GT: 150 });
  assert.equal(d.allocated, 300);
  assert.equal(d.unallocated, 250);
  assert.deepEqual(d.statuses, { pending: 300, in_progress: 200, done: 50 });
});

test("reparto: valida enteros, destinos seleccionados y que no supere lo solicitado", () => {
  const base = { store_name: "Tienda", countries: ["HN", "GT"], requested_at: "2026-10-01" };
  const invalidSplits: Record<string, string>[] = [{ HN: "301" }, { HN: "-1" }, { HN: "0.5" }, { HN: "abc" }, { SV: "1" }, { HN: "100", GT: "201" }];
  for (const split of invalidSplits) {
    const r = cleanRequest({ ...base, items: [{ product: "P", quantity: "300", country_quantities: split }] }, ALLOWED);
    assert.equal(r.ok, false, JSON.stringify(split));
  }
  const r = cleanRequest({ ...base, items: [
    { product: "P", quantity: "300", country_quantities: { HN: "100", GT: "150" } },
    { product: "p", quantity: "100", country_quantities: { HN: "50", GT: "50" } },
  ] }, ALLOWED);
  assert.ok(r.ok);
  if (r.ok) assert.deepEqual(r.row.items, [{ product: "P", quantity: 400, country_quantities: { HN: 150, GT: 200 } }]);
});

test("sugerencias de tiendas: una por nombre, dueño más reciente y sus países", () => {
  const s = storeSuggestions([
    { name: "Vital Market", person: "Ana", country: "HN", last_at: "2026-09-01", orders90: 50 },
    { name: "vital market", person: "Ana María", country: "GT", last_at: "2026-10-01", orders90: 30 },
    { name: "Pequeña", person: null, country: "SV", last_at: null, orders90: 2 },
    { name: " ", person: "X", country: "HN", last_at: null, orders90: 999 },
  ]);
  assert.deepEqual(s, [
    { name: "Vital Market", owner: "Ana María", countries: ["HN", "GT"] },
    { name: "Pequeña", owner: null, countries: ["SV"] },
  ]);
});

test("filtros de la URL: pestaña, país y búsqueda", () => {
  const rows = [
    req({ id: "a", status: "pending", countries: ["HN"], store_name: "Vital" }),
    req({ id: "b", status: "in_progress", countries: ["HN", "GT"], product: "Colágeno" }),
    req({ id: "c", status: "done", countries: ["GT"] }),
    req({ id: "d", status: "dropped", countries: ["SV"] }),
  ];
  const ids = (sp: Record<string, string>) => filterRequests(rows, parseRequestFilters(sp)).map((r) => r.id).join("");
  assert.equal(ids({}), "ab"); // por defecto, las abiertas
  assert.equal(ids({ v: "todas" }), "abcd");
  assert.equal(ids({ v: "atendidas" }), "c");
  assert.equal(ids({ v: "descartadas" }), "d");
  assert.equal(ids({ v: "todas", c: "gt" }), "bc");
  assert.equal(ids({ c: "HN", q: "colageno" }), "b");
  assert.equal(ids({ v: "otra" }), "ab");
  assert.equal(parseRequestFilters({ c: "Honduras" }).country, undefined);
});

test("fechas y origen: solicitud por defecto hoy, no futura; llegada no antes de la solicitud", () => {
  const base = { store_name: "T", items: [{ product: "P", quantity: "10" }], countries: ["HN"] };
  const today = "2026-10-23";
  const ok = cleanRequest({ ...base, requested_at: "2026-10-20", arrival_at: "2026-11-15", origin_country: "  China  " }, ALLOWED, today);
  assert.ok(ok.ok);
  assert.deepEqual(ok.ok && [ok.row.requested_at, ok.row.arrival_at, ok.row.origin_country], ["2026-10-20", "2026-11-15", "China"]);
  assert.deepEqual(cleanRequest({ ...base, requested_at: "2026-10-24" }, ALLOWED, today), { ok: false, msg: "La fecha de solicitud no puede ser futura." });
  assert.deepEqual(cleanRequest({ ...base, requested_at: "2026-02-30" }, ALLOWED, today), { ok: false, msg: "La fecha de solicitud no es válida." });
  assert.deepEqual(cleanRequest({ ...base, requested_at: "2026-10-20", arrival_at: "2026-10-19" }, ALLOWED, today), {
    ok: false, msg: "La fecha de llegada no puede ser anterior a la solicitud.",
  });
  assert.equal(cleanRequest({ ...base, arrival_at: "mañana" }, ALLOWED, today).ok, false);
  assert.ok(isDay("2028-02-29") && !isDay("2026-02-29") && !isDay("2026-1-5"));
  // vencida: abierta y con la llegada ya pasada
  assert.equal(isOverdue({ status: "pending", arrival_at: "2026-10-22" }, today), true);
  assert.equal(isOverdue({ status: "done", arrival_at: "2026-10-22" }, today), false);
  assert.equal(isOverdue({ status: "in_progress", arrival_at: today }, today), false);
  assert.equal(isOverdue({ status: "pending", arrival_at: null }, today), false);
  // los pasos intermedios siguen abiertos; ingresada o descartada, no
  assert.equal(isOverdue({ status: "dest_verified", arrival_at: "2026-10-22" }, today), true);
  assert.equal(isOverdue({ status: "dropped", arrival_at: "2026-10-22" }, today), false);
});

test("varios productos en una solicitud: filas vacías fuera, el mismo producto se suma, total y resumen", () => {
  const r = cleanRequest(
    {
      store_name: "ZONAHN", countries: ["HN"],
      items: [
        { product: "SommaSleep Spray", quantity: "400" },
        { product: "", quantity: "" },
        { product: "Drenaje en gotas", quantity: "1,000" },
        { product: "sommasleep  spray", quantity: "100" },
      ],
    },
    ALLOWED, "2026-10-23",
  );
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.deepEqual(r.row.items, [{ product: "SommaSleep Spray", quantity: 500 }, { product: "Drenaje en gotas", quantity: 1000 }]);
  assert.deepEqual([r.row.product, r.row.quantity], ["SommaSleep Spray", 1500]);
  const bad = (items: { product?: string; quantity?: string }[]) => {
    const x = cleanRequest({ store_name: "T", countries: ["HN"], items }, ALLOWED, "2026-10-23");
    return x.ok ? "ok" : x.msg;
  };
  assert.equal(bad([{ product: "A", quantity: "10" }, { product: "", quantity: "5" }]), "Escribe el producto de la fila 2.");
  assert.equal(bad([{ product: "A", quantity: "10" }, { product: "B", quantity: "" }]), "La cantidad de “B” debe ser un número entero mayor que cero.");
  assert.match(bad(Array.from({ length: 31 }, (_, i) => ({ product: `P${i}`, quantity: "1" }))), /máximo 30/);
});

test("lo más pedido cuenta cada producto del pedido; la búsqueda encuentra cualquiera", () => {
  const rows = [
    req({ store_name: "ZONAHN", items: [{ product: "SommaSleep", quantity: 400 }, { product: "Drenaje", quantity: 100 }], product: "SommaSleep", quantity: 500 }),
    req({ store_name: "Vital", items: [{ product: "drenaje", quantity: 300 }], product: "drenaje", quantity: 300 }),
    req({ store_name: "Vieja", items: [], product: "Colágeno", quantity: 50 }),
  ];
  assert.deepEqual(demandByProduct(rows, ALLOWED).map((d) => [d.product, d.units, d.requests, d.stores]), [
    // mismas unidades: primero el pedido por más solicitudes
    ["Drenaje", 400, 2, 2],
    ["SommaSleep", 400, 1, 1],
    ["Colágeno", 50, 1, 1],
  ]);
  assert.ok(matchesRequest(rows[0], "drenaje"));
  assert.deepEqual(requestItems(rows[2]), [{ product: "Colágeno", quantity: 50 }]);
});

test("cliente potencial: sin tienda ni país, con su contacto y el tipo de solicitud", () => {
  const base = { client_kind: "prospect", request_type: "maquila", store_name: " Laboratorios  Nida ", owner_name: "Karla", items: [{ product: "Crema NIDA", quantity: "500" }] };
  const r = cleanRequest({ ...base, contact_phone: "9999-8888", contact_email: " Karla@Nida.com " }, ALLOWED, "2026-11-04");
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.row.client_kind, "prospect");
  assert.equal(r.row.request_type, "maquila");
  assert.equal(r.row.store_name, "Laboratorios Nida");
  // sin país marcado vale; el número local toma el código de Honduras
  assert.deepEqual(r.row.countries, []);
  assert.equal(r.row.contact_phone, "50499998888");
  assert.equal(r.row.contact_email, "karla@nida.com");
  // con país, el código de ese país; con +, el que escribió
  const gt = cleanRequest({ ...base, countries: ["GT"], contact_phone: "5555 4444" }, ALLOWED);
  assert.equal(gt.ok && gt.row.contact_phone, "50255554444");
  const us = cleanRequest({ ...base, contact_phone: "+1 305 555 0101" }, ALLOWED);
  assert.equal(us.ok && us.row.contact_phone, "13055550101");
  // mensajes claros
  assert.deepEqual(cleanRequest({ ...base, store_name: "" }, ALLOWED), { ok: false, msg: "Escribe el nombre del cliente." });
  assert.equal(cleanRequest({ ...base, contact_phone: "123" }, ALLOWED).ok, false);
  assert.deepEqual(cleanRequest({ ...base, contact_email: "karla@" }, ALLOWED), { ok: false, msg: "El correo no parece válido." });
  assert.equal(cleanRequest({ ...base, contact_email: "a@b.com?bcc=x@y.com" }, ALLOWED).ok, false);
  // en una tienda el contacto no se ve: lo que no es válido se descarta sin frenar el guardado
  const hiddenBad = cleanRequest({ ...base, client_kind: "store", countries: ["HN"], contact_phone: "9999", contact_email: "karla@" }, ALLOWED);
  assert.ok(hiddenBad.ok);
  assert.equal(hiddenBad.ok && hiddenBad.row.contact_phone, null);
  assert.equal(hiddenBad.ok && hiddenBad.row.contact_email, null);
  // y lo válido se conserva (si después vuelve a cliente potencial o era uno)
  const hiddenOk = cleanRequest({ ...base, client_kind: "store", countries: ["HN"], contact_phone: "+50499998888" }, ALLOWED);
  assert.equal(hiddenOk.ok && hiddenOk.row.contact_phone, "50499998888");
  assert.deepEqual(cleanRequest({ ...base, request_type: "otra" }, ALLOWED), { ok: false, msg: "Tipo de solicitud no válido." });
  assert.deepEqual(cleanRequest({ ...base, client_kind: "socio" }, ALLOWED), { ok: false, msg: "Tipo de cliente no válido." });
  // una tienda sigue necesitando al menos un país; sin tipo, pide un producto
  const store = cleanRequest({ store_name: "T", items: [{ product: "P", quantity: "1" }] }, ALLOWED);
  assert.deepEqual(store, { ok: false, msg: "Marca al menos un país." });
  const plain = cleanRequest({ store_name: "T", countries: ["HN"], items: [{ product: "P", quantity: "1" }] }, ALLOWED);
  assert.equal(plain.ok && plain.row.client_kind, "store");
  assert.equal(plain.ok && plain.row.request_type, "product");
  // testeo: una tienda o un cliente potencial pide unas unidades para probar el producto
  const test1 = cleanRequest({ store_name: "T", countries: ["HN"], request_type: "test", items: [{ product: "P", quantity: "20" }] }, ALLOWED);
  assert.equal(test1.ok && test1.row.request_type, "test");
  assert.equal(cleanRequest({ ...base, request_type: "test" }, ALLOWED).ok, true);
  assert.ok(matchesRequest(req({ id: "t1", request_type: "test", store_name: "Tienda X", product: "Crema", quantity: 20 }), "testeo"));
});

test("lista: filtro por tienda o cliente potencial, búsqueda por contacto o tipo y lo más pedido aparte", () => {
  const lab = req({ id: "p1", client_kind: "prospect", request_type: "maquila", store_name: "Laboratorios Nida", owner_name: "Karla", contact_phone: "50288887777", contact_email: "karla@nida.com", countries: [], product: "Crema", quantity: 500 });
  const shop = req({ id: "s1", store_name: "ZONAHN", product: "Crema", quantity: 200 });
  assert.equal(parseRequestFilters({ k: "prospect" }).kind, "prospect");
  assert.equal(parseRequestFilters({ k: "otro" }).kind, undefined);
  assert.ok(inScope(lab, { kind: "prospect" }));
  assert.ok(!inScope(shop, { kind: "prospect" }));
  // las de antes de la migración (sin client_kind) son tiendas
  assert.ok(inScope(req({}), { kind: "store" }));
  assert.ok(matchesRequest(lab, "8888 7777"));
  assert.ok(matchesRequest(lab, "+502 8888-7777"));
  // un producto con números no encuentra teléfonos que los contengan
  assert.ok(!matchesRequest(lab, "Vitamina C 8888"));
  assert.ok(matchesRequest(lab, "nida.com"));
  assert.ok(matchesRequest(lab, "maquila"));
  assert.ok(!matchesRequest(shop, "maquila"));
  const [crema] = demandByProduct([lab, shop]);
  assert.equal(crema.units, 700);
  assert.equal(crema.stores, 1);
  assert.equal(crema.prospects, 1);
});

test("clientes potenciales ya cargados: uno por nombre con su contacto más reciente", () => {
  const rows = [
    req({ id: "a", client_kind: "prospect", store_name: "Lab Nida", owner_name: "Karla", contact_phone: null, created_at: "2026-11-01T10:00:00Z" }),
    req({ id: "b", client_kind: "prospect", store_name: "lab nida ", owner_name: null, contact_phone: "50288887777", created_at: "2026-11-03T10:00:00Z" }),
    req({ id: "c", store_name: "ZONAHN" }),
  ];
  assert.deepEqual(prospectSuggestions(rows), [{ name: "lab nida", contact: "Karla", phone: "50288887777", email: null }]);
});

test("producto nuevo: nombre limpio, foto admitida y ruta de la foto", () => {
  assert.equal(cleanProductName("  Crema   NIDA\n100 ml "), "Crema NIDA 100 ml");
  assert.equal(cleanProductName("   "), "");
  assert.equal(cleanProductName("x".repeat(200)).length, 160);
  assert.equal(requestPhotoType("image/PNG", "a.png"), "image/png");
  // sin tipo del navegador: por la extensión
  assert.equal(requestPhotoType("", "foto.JPEG"), "image/jpeg");
  assert.equal(requestPhotoType("application/octet-stream", "foto.webp"), "image/webp");
  // un tipo que no es foto no se cambia por la extensión
  assert.equal(requestPhotoType("application/pdf", "foto.jpg"), null);
  assert.equal(requestPhotoType("", "foto.gif"), null);
  assert.equal(requestPhotoProblem("image/gif", "a.gif", 10), "La foto debe ser JPG, PNG o WEBP.");
  assert.equal(requestPhotoProblem("image/jpeg", "a.jpg", 0), "La foto está vacía.");
  assert.equal(requestPhotoProblem("image/jpeg", "a.jpg", 11 * 1024 * 1024), "La foto pesa más de 10 MB.");
  assert.equal(requestPhotoProblem("image/jpeg", "a.jpg", 5000), null);
  assert.ok(isRequestPhotoPath("products/0f8fad5b-d9cb-469f-a165-70867728950e.jpg"));
  assert.ok(!isRequestPhotoPath("products/../import-files/x.jpg"));
  assert.ok(!isRequestPhotoPath("0f8fad5b-d9cb-469f-a165-70867728950e.jpg"));
  assert.ok(!isRequestPhotoPath("products/0f8fad5b-d9cb-469f-a165-70867728950e.gif"));
});

test("producto nuevo: se reconoce en las líneas sin importar mayúsculas ni tildes", () => {
  const idx = requestProductIndex([{ id: "1", name: "Crema Hidratante NIDA", photo: null, linked: null }]);
  assert.equal(idx.get("crema hidratante nida")?.id, "1");
  assert.equal(idx.get(norm("  CREMA hidratante  NÍDA "))?.id, "1");
  assert.equal(idx.get("crema"), undefined);
});

test("estados de la solicitud: el recorrido completo, en orden", () => {
  assert.deepEqual(REQUEST_STATUSES.map((s) => s.label), [
    "Solicitado por el cliente", "Solicitado al laboratorio", "Recibido en Drop Guatemala", "En tránsito a país de destino",
    "Recibido y verificado en destino", "Ingresado a inventario Drop", "En espera", "Descartada",
  ]);
  // "En espera" no cuenta como abierta: no vence ni está por enviar
  assert.deepEqual([...OPEN_STATUSES], ["pending", "lab_requested", "gt_received", "in_progress", "dest_verified"]);
  assert.equal(requestStatus("in_progress").label, "En tránsito a país de destino");
  assert.equal(requestStatus("raro").label, "Solicitado por el cliente");
});

test("Miranova va primero en las tiendas sugeridas, sin repetirse si ya se cargó a mano", async () => {
  const { OWN_STORE, withOwnStore } = await import("./store-requests.ts");
  const list = withOwnStore([{ name: "ZONAHN", owner: "Darwin", countries: ["HN"] }, { name: "miranova", owner: null, countries: ["HN"] }]);
  assert.deepEqual(list.map((s) => s.name), [OWN_STORE, "ZONAHN"]);
  assert.equal(list[0].owner, null);
  assert.equal(list[0].note, "Solicitud nuestra");
  assert.deepEqual(list[0].countries, []);
});
