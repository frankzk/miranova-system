import assert from "node:assert/strict";
import { test } from "node:test";
import { missingSpecs, parseSpecs, productExists, productProblem, productStates, similarProducts, specsText, type ProductSpecs } from "./product-specs.ts";
import { flowEvidence } from "./request-flow.ts";
import { journeyOf } from "./request-steps.ts";
import type { RequestProduct, StoreRequest } from "./store-requests.ts";

const FULL: ProductSpecs = { content: "60 cápsulas", bottle: "Frasco plástico", label: "Kora v2", color: "cápsula verde", cap: "blanca", expiry: "2 años" };
const product = (p: Partial<RequestProduct>): RequestProduct => ({ id: "p", name: "Kora", photo: null, linked: null, kind: null, specs: {}, ...p });
const states = (created: RequestProduct[] = [], drop: string[] = [], made: string[] = []) => productStates({ created, drop, made });

test("características: qué falta según si se produce o se importa", () => {
  assert.deepEqual(missingSpecs("lab", {}, false), ["la foto", "el contenido por unidad", "el tipo de frasco", "la etiqueta", "el color de la cápsula o el líquido", "el color de la tapa", "el vencimiento"]);
  assert.deepEqual(missingSpecs("lab", { ...FULL, cap: undefined }, true), ["el color de la tapa"]);
  assert.deepEqual(missingSpecs("lab", FULL, true), []);
  assert.deepEqual(missingSpecs("import", FULL, false), ["la foto", "la descripción"]);
  assert.deepEqual(missingSpecs("import", { description: "Faja negra, tallas S a XL" }, true), []);
  assert.deepEqual(parseSpecs({ content: "  60   cápsulas ", cap: 3, otra: "x", label: "" }), { content: "60 cápsulas" });
  assert.deepEqual(parseSpecs(null), {});
  assert.equal(specsText(FULL), "60 cápsulas · Frasco plástico · etiqueta Kora v2 · cápsula verde · tapa blanca · vence en 2 años");
});

test("un producto que ya existe sigue directo; uno nuevo, solo con todo lleno", () => {
  assert.deepEqual([states([], ["KORA"])("kora").source, states([], ["Kora 60"])("Kora").source], ["drop", null]);
  assert.equal(states([], [], ["kóra"])("Kora").source, "made");
  const linked = states([product({ linked: { account_id: "a", external_id: "x", name: "K.P.E", sku: null, image_url: null, account_name: "Drop SV" } })])("Kora");
  assert.deepEqual([linked.source, linked.ready, linked.dropName, productExists(linked)], ["linked", true, "K.P.E", true]);
  // con las características a medias no pasa, y dice qué falta
  const half = states([product({ kind: "lab", specs: { ...FULL, label: undefined } })])("Kora");
  assert.deepEqual([half.source, half.ready, half.missing], ["new", false, ["la foto", "la etiqueta"]]);
  assert.match(productProblem(half, "lab")!, /^Primero define «Kora» en el paso Producto: falta la foto y la etiqueta\.$/);
  const done = states([product({ kind: "lab", specs: FULL, photo: "/foto" })])("Kora");
  assert.deepEqual([done.ready, productProblem(done, "lab"), productProblem(done, "stock")], [true, null, null]);
  assert.match(productProblem(done, "import")!, /se definió para producir\. Para importarlo falta la descripción/);
  // solo con el nombre y la foto (como se creaba antes) todavía no está definido
  assert.deepEqual([states([product({ photo: "/foto" })])("Kora").ready, states([product({ photo: "/foto" })])("Kora").source], [false, null]);
});

test("sugerencias: productos que se parecen, sin confundir por palabras comunes", () => {
  const list = ["GREATLIP Relieve Sciatica", "INSTINTO Crema Hidratante con Feromonas For Mens 60 gr", "Dr. Melaxin Peel Shot Spray", "Crema para Venas Varicosas", "Relieve sciatica"].map((name) => ({ name }));
  const names = (q: string) => similarProducts(q, list).map((p) => p.name);
  assert.deepEqual(names("Relieve Sciatica gotas"), ["Relieve sciatica", "GREATLIP Relieve Sciatica"]);
  assert.deepEqual(names("Melaxin"), ["Dr. Melaxin Peel Shot Spray"]);
  assert.deepEqual([names("Crema NIDA 100 ml"), names("Gotas 30 ml")], [[], []]);
  // los exclusivos están abreviados en Drop: se proponen, y elige una persona
  const exclusive = ["AURE PRODUCTO EXCLUSIVO", "FRES.PRODUCTO EXCLUSIVO", "DIG P.E", "MNO PRODUCTO EXCLUSIVO", "Aure Glow Crema"].map((name) => ({ name }));
  const found = (q: string) => similarProducts(q, exclusive).map((p) => p.name);
  assert.deepEqual([found("Aurelio Skin Feromonas"), found("Freslab"), found("Digescan"), found("Sedanza")], [["AURE PRODUCTO EXCLUSIVO"], ["FRES.PRODUCTO EXCLUSIVO"], ["DIG P.E"], []]);
});

test("el paso Producto va antes de decidir cómo se atiende", () => {
  const r = { id: "r1", store_name: "Tienda", owner_name: null, countries: ["SV"], product: "Kora", quantity: 150, notes: null, status: "pending", requested_at: "2026-12-01", items: [{ product: "Kora", quantity: 150 }] } as unknown as StoreRequest;
  const walk = (created: RequestProduct[], drop: string[] = [], status = "pending") => {
    const req = { ...r, status } as StoreRequest;
    return journeyOf(req, new Map(), flowEvidence([req], []).get("r1"), states(created, drop));
  };
  assert.deepEqual([walk([]).current, walk([]).steps.map((s) => [s.id, s.state])], ["product", [["request", "done"], ["product", "now"], ["decide", "next"]]]);
  assert.equal(walk([product({ kind: "lab", specs: FULL, photo: "/foto" })]).current, "decide");
  assert.equal(walk([], ["Kora"]).current, "decide");
  // lo que ya va en camino (de antes de este paso) no se devuelve
  assert.notEqual(walk([], [], "in_progress").current, "product");
});
