import assert from "node:assert/strict";
import { test } from "node:test";
import { bodegaEntries, canCount, countSummary, receptionNote, receptionState } from "./bodega.ts";
import { dispatchesFrom, homeFor, isExternal, normalizePermissions, receivesAt } from "./permissions.ts";
import type { TransferArrival, TransferFull, TransferItem, TransferPoint } from "./transfers.ts";

const P = (id: string, country: string, extra: Partial<TransferPoint> = {}): TransferPoint => ({
  id, code: id, name: id, country, city: null, goods: "both", is_origin: false, is_destination: true, accounts: [], active: true, position: 0, ...extra,
});
const POINTS = [P("boxful_gt", "GT", { is_origin: true }), P("sps", "HN", { name: "Miranova · San Pedro Sula" }), P("tgu", "HN"), P("alex", "SV")];

const item = (over: Partial<TransferItem>): TransferItem => ({
  id: "i", transfer_id: "t", dest_id: "sps", kind: "import", name: "Producto", sku: null, account_id: null, product_external_id: null, image_url: null,
  qty: 10, source: null, received_qty: null, damaged_qty: 0, received_note: null, position: 0, ...over,
});
const transfer = (over: Partial<TransferFull>): TransferFull => ({
  id: "t", code: "TR-2026-001", origin_id: "boxful_gt", dest_country: "HN", carrier: "Castañeda", reference: "INT-1", status: "transit", shipped_at: "2026-12-10",
  eta: "2026-12-14", notes: "nota interna", created_by: null, created_at: "2026-12-10T00:00:00Z", updated_at: "2026-12-10T00:00:00Z", items: [], arrivals: [], ...over,
});

test("externos: quien solo tiene Bodega no es del equipo y entra a su sección", () => {
  const mario = { is_owner: false, permissions: ["bodega"], point_ids: ["sps"] };
  assert.equal(isExternal(mario), true);
  assert.equal(homeFor(mario), "/bodega");
  assert.equal(receivesAt(mario, "sps"), true);
  assert.equal(receivesAt(mario, "tgu"), false);
  // el equipo y el dueño no son externos; el dueño no registra como bodega aunque "pueda todo"
  assert.equal(isExternal({ is_owner: false, permissions: ["orders"] }), false);
  assert.equal(isExternal({ is_owner: false, permissions: [] }), false);
  const owner = { is_owner: true, permissions: [], point_ids: [] };
  assert.equal(isExternal(owner), false);
  assert.equal(homeFor(owner), "/");
  assert.equal(receivesAt(owner, "sps"), false);
  // sin bodega asignada no registra en ninguna
  assert.equal(receivesAt({ is_owner: false, permissions: ["bodega"] }, "sps"), false);
});

test("permisos: Bodega va sola", () => {
  assert.deepEqual(normalizePermissions(["bodega", "orders", "money"]), ["bodega"]);
  assert.deepEqual(normalizePermissions(["orders", "stores_edit"]), ["orders", "stores", "stores_edit"]);
});

test("traslados de la bodega: solo los que ya salieron con productos para ella, y solo sus líneas", () => {
  const ts = [
    transfer({
      id: "a", code: "TR-2026-010",
      items: [item({ id: "a1", dest_id: "sps", qty: 100, position: 1 }), item({ id: "a2", dest_id: "tgu", qty: 40, position: 0 }), item({ id: "a3", dest_id: "sps", qty: 20, position: 0 })],
    }),
    transfer({ id: "b", code: "TR-2026-011", status: "preparing", items: [item({ dest_id: "sps" })] }),
    transfer({ id: "c", code: "TR-2026-012", status: "cancelled", items: [item({ dest_id: "sps" })] }),
    transfer({ id: "d", code: "TR-2026-013", dest_country: "SV", items: [item({ dest_id: "alex", qty: 7 })] }),
    transfer({
      id: "e", code: "TR-2026-009", status: "arrived", eta: "2026-12-05",
      items: [item({ id: "e1", dest_id: "sps", qty: 50, received_qty: 48, damaged_qty: 1 })],
      arrivals: [{ transfer_id: "e", dest_id: "sps", arrived_at: "2026-12-06", note: null, received_by: "u1" }],
    }),
  ];
  const mine = bodegaEntries(ts, POINTS, ["sps"], "2026-12-18");
  // primero lo que falta recibir; después lo recibido
  assert.deepEqual(mine.map((e) => [e.code, e.dest, e.lines.map((l) => l.id), !!e.arrival]), [
    ["TR-2026-010", "Miranova · San Pedro Sula", ["a3", "a1"], false],
    ["TR-2026-009", "Miranova · San Pedro Sula", ["e1"], true],
  ]);
  assert.equal(mine[0].origin, "boxful_gt");
  assert.equal(mine[0].totals.sent, 120);
  // debía llegar el 14 dic: 4 días de demora; lo ya recibido no cuenta como demorado
  assert.equal(mine[0].late, 4);
  assert.equal(mine[1].late, 0);
  // nada interno del traslado viaja a la bodega
  assert.equal("notes" in mine[0], false);
  // con dos bodegas, una entrada por cada una
  assert.deepEqual(bodegaEntries(ts, POINTS, ["sps", "tgu"], "2026-12-18").filter((e) => e.code === "TR-2026-010").map((e) => e.dest_id).sort(), ["sps", "tgu"]);
  assert.deepEqual(bodegaEntries(ts, POINTS, [], "2026-12-18"), []);
});

test("estado y corrección: la bodega cuenta hasta que el inventario entra a Drop", () => {
  const base: TransferArrival = { transfer_id: "t", dest_id: "sps", arrived_at: "2026-12-16", note: null, received_by: "u1" };
  assert.equal(receptionState({ arrival: null }), "pending");
  assert.equal(canCount(null), true);
  assert.equal(receptionState({ arrival: base }), "received");
  assert.equal(canCount(base), true);
  const stocked: TransferArrival = { ...base, stocked_at: "2026-12-16T20:00:00Z" };
  assert.equal(receptionState({ arrival: stocked }), "stocked");
  assert.equal(canCount(stocked), false);
});

test("resumen del conteo y nota del historial", () => {
  assert.equal(countSummary({ sent: 100, received: 100, shortage: 0, damaged: 0 }), "Completo, sin daños");
  assert.equal(countSummary({ sent: 100, received: 96, shortage: 4, damaged: 1 }), "faltan 4 · 1 dañada");
  assert.equal(countSummary({ sent: 100, received: 103, shortage: 0, damaged: 2 }), "2 dañadas · sobran 3");
  const t = { sent: 1200, received: 1196, shortage: 4, damaged: 2 };
  assert.equal(
    receptionNote({ who: "Mario", dest: "Miranova · San Pedro Sula", day: "16 dic 2026", totals: t, photos: 3, correction: false }),
    "Mario registró la llegada a Miranova · San Pedro Sula el 16 dic 2026: 1,196 de 1,200 u., faltan 4, 2 dañadas · 3 fotos de evidencia",
  );
  assert.equal(
    receptionNote({ who: "Mario", dest: "Miranova · San Pedro Sula", day: "16 dic 2026", totals: { sent: 10, received: 10, shortage: 0, damaged: 0 }, photos: 1, correction: true }),
    "Mario corrigió el conteo de Miranova · San Pedro Sula (llegó el 16 dic 2026): 10 de 10 u. · 1 foto de evidencia",
  );
});

test("quien envía (externo): entra a sus envíos, solo desde su bodega de origen, y su permiso va solo", () => {
  const elsa = { is_owner: false, permissions: ["envios"], point_ids: ["boxful_gt"] };
  assert.equal(isExternal(elsa), true);
  assert.equal(homeFor(elsa), "/envios");
  assert.equal(dispatchesFrom(elsa, "boxful_gt"), true);
  assert.equal(dispatchesFrom(elsa, "moi_gt"), false);
  // su bodega es de origen: no recibe ahí como una bodega de destino
  assert.equal(receivesAt(elsa, "boxful_gt"), false);
  // el dueño y la bodega de destino no despachan por aquí
  assert.equal(dispatchesFrom({ is_owner: true, permissions: [], point_ids: ["boxful_gt"] }, "boxful_gt"), false);
  assert.equal(dispatchesFrom({ is_owner: false, permissions: ["bodega"], point_ids: ["boxful_gt"] }, "boxful_gt"), false);
  // un externo tiene un solo papel, sin nada más del panel
  assert.deepEqual(normalizePermissions(["envios", "orders", "money"]), ["envios"]);
  assert.deepEqual(normalizePermissions(["envios", "bodega"]), ["bodega"]);
});
