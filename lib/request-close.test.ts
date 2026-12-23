import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanClose, closeNeeds, suggested, type CloseGroup, type DropEntry } from "./request-close.ts";

const e = (key: string, units: number, at = "2026-11-26T12:00:00Z", extra: Partial<DropEntry> = {}): DropEntry => ({ key, country: "HN", product: "GREATLIP Relieve Sciatica", at, units, used_by: null, ...extra });
const name = (c: string) => ({ HN: "Honduras", SV: "El Salvador" })[c] ?? c;

test("cerrar con la entrada de Drop: qué tiene que haber entrado", () => {
  assert.deepEqual(closeNeeds([{ product: "A", quantity: 150, byCountry: { HN: 150 } }]), [{ product: "A", country: "HN", units: 150 }]);
  assert.deepEqual(closeNeeds([{ product: "A", quantity: 300, byCountry: { HN: 200, SV: 100 } }]).map((x) => [x.country, x.units]), [["HN", 200], ["SV", 100]]);
  // sin repartir: el total, en el país que sea
  assert.deepEqual(closeNeeds([{ product: "A", quantity: 300, byCountry: {} }]), [{ product: "A", country: null, units: 300 }]);
});

test("cerrar con la entrada de Drop: cubre lo pedido y no se usa dos veces", () => {
  const g = (entries: DropEntry[], units = 150): CloseGroup => ({ product: "Relieve Sciatica", country: "HN", units, entries });
  const msg = (groups: CloseGroup[], picked: string[]) => { const r = cleanClose(groups, picked, name); return r.ok ? "ok" : r.msg; };
  assert.equal(msg([g([e("a", 150)])], []), "Elige la entrada de «Relieve Sciatica» en Honduras.");
  assert.equal(msg([g([e("a", 50)])], ["a"]), "De «Relieve Sciatica» en Honduras pidieron 150 u. y solo elegiste 50. Si falta una parte, la solicitud sigue abierta.");
  // unas pocas menos valen; una clave inventada no
  assert.equal(msg([g([e("a", 140)])], ["a"]), "ok");
  assert.equal(msg([g([e("a", 150)])], ["b"]), "Elige la entrada de «Relieve Sciatica» en Honduras.");
  assert.equal(msg([g([e("a", 150, undefined, { used_by: "Nuvora" })])], ["a"]), "La entrada del 26 nov ya se usó para cerrar la solicitud de Nuvora.");
  const ok = cleanClose([g([e("a", 100), e("b", 60, "2026-12-01T12:00:00Z")])], ["a", "b"], name);
  assert.deepEqual(ok, { ok: true, keys: ["a", "b"], note: "entró a Drop: 100 u. de «GREATLIP Relieve Sciatica» en Honduras el 26 nov; 60 u. de «GREATLIP Relieve Sciatica» en Honduras el 1 dic" });
  // lo que se propone: lo más viejo libre hasta cubrir; si no alcanza, nada
  assert.deepEqual(suggested(g([e("b", 90, "2026-12-01T00:00:00Z"), e("a", 100), e("c", 500, "2026-12-09T00:00:00Z")])), ["a", "b"]);
  assert.deepEqual(suggested(g([e("a", 20)])), []);
});
