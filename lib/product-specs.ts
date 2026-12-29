// Solicitudes: qué producto es, antes de decidir cómo se atiende. Uno que ya existe (está en Drop, ya se pidió o se
// eligió cuál es) sigue directo; uno nuevo se define aquí, con todas sus características: las que necesita el
// laboratorio para producirlo o, si se trae de afuera, qué es y cómo se ve. Sin eso no se decide cómo se atiende.
// Sin base de datos ni Next: sirve en servidor, cliente y pruebas.

import { norm, type RequestProduct } from "./store-requests.ts";

export const PRODUCT_KINDS = [
  { id: "lab", label: "Lo produce el laboratorio" },
  { id: "import", label: "Se importa" },
] as const;
export type ProductKind = (typeof PRODUCT_KINDS)[number]["id"];
export const isProductKind = (v: unknown): v is ProductKind => PRODUCT_KINDS.some((k) => k.id === v);

export const BOTTLES = ["Frasco plástico", "Frasco de vidrio", "Gotero", "Spray", "Tarro", "Tubo", "Bolsa", "Otro"] as const;
export const DEFAULT_EXPIRY = "2 años";

/** Las características que pide el laboratorio. Todas son obligatorias, además de la foto. La etiqueta, la tapa y lo demás van en Observaciones. */
export const LAB_FIELDS = [
  { id: "content", label: "Contenido por unidad", hint: "Ej.: 60 cápsulas o 30 ml", ask: "el contenido por unidad" },
  { id: "bottle", label: "Tipo de frasco", hint: "Elige una opción", ask: "el tipo de frasco" },
  { id: "color", label: "Color de cápsula o líquido", hint: "Ej.: cápsula blanca", ask: "el color de la cápsula o el líquido" },
  { id: "expiry", label: "Vencimiento", hint: "Ej.: 2 años", ask: "el vencimiento" },
] as const;
type LabField = (typeof LAB_FIELDS)[number]["id"];

export type ProductSpecs = Partial<Record<LabField | "notes" | "description" | "link", string>>;
const LIMITS: Record<keyof Required<ProductSpecs>, number> = { content: 120, bottle: 60, color: 120, expiry: 60, notes: 1000, description: 1000, link: 500 };

/** Lee las características guardadas (jsonb) o escritas, sin confiar en su forma. La etiqueta y la tapa, que antes tenían su campo, pasan a las observaciones. */
export function parseSpecs(v: unknown): ProductSpecs {
  const out: ProductSpecs = {};
  if (!v || typeof v !== "object") return out;
  for (const [k, max] of Object.entries(LIMITS) as [keyof ProductSpecs, number][]) {
    const raw = (v as Record<string, unknown>)[k];
    const text = typeof raw === "string" ? raw.replace(/[ \t]+/g, " ").trim().slice(0, max) : "";
    if (text) out[k] = text;
  }
  const old = (["label", "cap"] as const).map((k) => { const t = (v as Record<string, unknown>)[k]; return typeof t === "string" && t.trim() ? `${k === "label" ? "Etiqueta" : "Tapa"}: ${t.trim()}` : ""; }).filter((t) => t && !out.notes?.includes(t));
  if (old.length) out.notes = [...old, out.notes].filter(Boolean).join(". ").slice(0, LIMITS.notes);
  return out;
}

/** Lo que falta para que un producto nuevo quede definido, dicho para leerse: "la foto", "el tipo de frasco"… */
export function missingSpecs(kind: ProductKind, specs: ProductSpecs, photo: boolean): string[] {
  const out = photo ? [] : ["la foto"];
  if (kind === "import") return specs.description ? out : [...out, "la descripción"];
  return [...out, ...LAB_FIELDS.filter((f) => !specs[f.id]).map((f) => f.ask)];
}

export const listText = (l: readonly string[]) => (l.length <= 1 ? l.join("") : `${l.slice(0, -1).join(", ")} y ${l.at(-1)}`);

/** Las características dichas en una línea: "60 cápsulas · Frasco plástico · cápsula blanca · vence en 2 años". */
export function specsText(s: ProductSpecs): string {
  return [s.content, s.bottle, s.color, s.expiry && `vence en ${s.expiry}`].filter(Boolean).join(" · ");
}
export const hasLabSpecs = (s: ProductSpecs) => LAB_FIELDS.some((f) => f.id !== "expiry" && !!s[f.id]) || !!s.notes;

/** Un producto de una solicitud: si ya se sabe exactamente qué es. */
export type ProductState = {
  name: string;
  /** drop: está en Drop con ese nombre · linked: se eligió cuál es · made: ya se pidió antes · new: se definió aquí. */
  source: "drop" | "linked" | "made" | "new" | null;
  ready: boolean;
  /** Para uno nuevo: si se produce o se importa, y lo que le falta. */
  kind: ProductKind | null;
  missing: string[];
  specs: ProductSpecs;
  photo: string | null;
  /** Su ficha en Solicitudes (request_products), si tiene. */
  id: string | null;
  /** Cómo se llama en Drop, si se eligió uno con otro nombre. */
  dropName: string | null;
};

/** ¿Ya existe? Los que existen siguen directo, tengan o no sus características guardadas. */
export const productExists = (s: Pick<ProductState, "source">) => s.source !== null && s.source !== "new";

/** Por qué un producto todavía no se puede atender así; null si se puede. */
export function productProblem(s: ProductState, mode: ProductKind | "stock"): string | null {
  if (productExists(s) || mode === "stock") return s.ready ? null : `Primero define «${s.name}» en el paso Producto.`;
  const missing = missingSpecs(mode, s.specs, !!s.photo);
  if (!missing.length) return null;
  if (s.ready) return mode === "lab" ? `«${s.name}» se definió para importar. Para producirlo falta ${listText(missing)}.` : `«${s.name}» se definió para producir. Para importarlo falta ${listText(missing)}.`;
  return `Primero define «${s.name}» en el paso Producto: falta ${listText(missing)}.`;
}

/**
 * Dice de cada producto si ya existe o si hay que definirlo. `drop`: los nombres del catálogo de Drop; `made`: los de
 * las órdenes y las importaciones que ya se hicieron. Se compara el nombre completo, sin mayúsculas ni tildes: si
 * solo se parece, lo elige una persona.
 */
export function productStates(input: { created: readonly RequestProduct[]; drop: Iterable<string>; made: Iterable<string> }): (name: string) => ProductState {
  const created = new Map(input.created.map((p) => [norm(p.name), p]));
  const drop = new Set([...input.drop].map(norm)), made = new Set([...input.made].map(norm));
  return (name) => {
    const key = norm(name);
    const p = created.get(key);
    const base = { name, specs: p?.specs ?? {}, photo: p?.photo ?? null, id: p?.id ?? null, dropName: p?.linked?.name ?? null };
    const known = p?.linked ? "linked" as const : drop.has(key) ? "drop" as const : null;
    if (known) return { ...base, source: known, ready: true, kind: null, missing: [] };
    const kind = p?.kind ?? null;
    const missing = kind ? missingSpecs(kind, base.specs, !!base.photo) : [];
    if (kind && !missing.length) return { ...base, source: "new", ready: true, kind, missing };
    if (made.has(key)) return { ...base, source: "made", ready: true, kind: null, missing: [] };
    return { ...base, source: kind ? "new" : null, ready: false, kind, missing };
  };
}

// palabras que tienen muchos productos: no alcanzan para decir que uno se parece a otro
const COMMON = new Set(["crema", "gotas", "spray", "capsulas", "capsula", "aceite", "suplemento", "natural", "organic", "organico", "pack", "para", "con", "producto", "exclusivo", "super", "human", "extract", "extracto", "liquido", "unidades", "polvo", "drops"]);
const words = (s: string) => new Set(norm(s).split(/[^a-z0-9ñ]+/).filter((t) => t.length > 2 && !COMMON.has(t) && !/^\d+(ml|gr?|mg)?$/.test(t)));

// los exclusivos entran a Drop abreviados: "AURE PRODUCTO EXCLUSIVO" es Aurelio, "DIG P.E" es Digescan
const ABBREVIATED = /exclusiv|\bp\.?\s?e\b/;
const short = (w: Set<string>, term: string) => [...w].some((x) => x.length >= 3 && x.length <= 6 && term.startsWith(x));

/** Los productos que se parecen a este nombre, del que más al que menos: para elegir si es alguno de esos. */
export function similarProducts<T extends { name: string }>(name: string, list: readonly T[], max = 4): T[] {
  const mine = words(name);
  if (!mine.size) return [];
  const seen = new Set<string>();
  return list.map((p) => {
    const w = words(p.name);
    let both = 0;
    const abbreviated = ABBREVIATED.test(norm(p.name));
    for (const t of mine) if (w.has(t) || (abbreviated && short(w, t))) both++;
    return { p, score: both ? both / Math.min(mine.size, Math.max(1, w.size)) + both / 100 : 0 };
  }).filter((x) => x.score >= 0.34).sort((a, b) => b.score - a.score || a.p.name.length - b.p.name.length)
    .filter(({ p }) => !seen.has(norm(p.name)) && seen.add(norm(p.name))).slice(0, max).map((x) => x.p);
}

/** Todo existe: para calcular el recorrido sin mirar los productos. */
export const anyProduct = (name: string): ProductState => ({ name, source: "drop", ready: true, kind: null, missing: [], specs: {}, photo: null, id: null, dropName: null });
