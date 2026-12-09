import assert from "node:assert/strict";
import { test } from "node:test";
import { applyProductFilters, parseProductFilters, productQuery } from "./product-filters.ts";
import type { Product } from "./queries";

const product = (p: Partial<Product>): Product => ({
  id: "p1", account_id: "sv", external_id: "x1", code: "ID-1", name: "Bividi", sku: "BIVIDI", status: "Activo", price: 8.6,
  suggested_price: null, stock: 63, image_url: null, variants_count: 0, currency: "USD", created_at_platform: null,
  updated_at: "2026-12-09T00:00:00Z", warehouse: "vendor", accounts: { name: "Drop El Salvador", timezone: "America/El_Salvador", country: "SV" }, ...p,
});

test("filtro de bodega", () => {
  const all = [
    product({ id: "a", warehouse: "vendor" }),
    product({ id: "b", warehouse: "boxful" }),
    product({ id: "c", warehouse: null }),
  ];
  const ids = (sp: Record<string, string>) => applyProductFilters(all, parseProductFilters(sp), {}).map((p) => p.id);
  assert.deepEqual(ids({}), ["a", "b", "c"]);
  assert.deepEqual(ids({ bod: "vendor" }), ["a"]);
  assert.deepEqual(ids({ bod: "boxful" }), ["b"]);
  assert.deepEqual(ids({ bod: "none" }), ["c"]);
  // un valor que no es bodega se ignora
  assert.equal(parseProductFilters({ bod: "otra" }).bodega, undefined);
  assert.equal(productQuery(parseProductFilters({ bod: "vendor", q: "bi" })), "q=bi&bod=vendor");
});
