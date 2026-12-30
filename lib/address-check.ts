// ¿La dirección de un pedido alcanza para encontrar la casa? Se buscan tres datos: la zona (colonia, barrio,
// aldea…), la calle o el número, y cómo llegar (frente a, a dos cuadras de…). En los pedidos cerrados de mayo
// a diciembre de 2026, las direcciones sin ninguno se entregaron en Honduras el 53 % y las que traían los tres
// el 71 % (El Salvador 59 % → 76 %, Guatemala 83 % → 93 %). Sin base de datos ni Next, para probarlo.
//   · roja: 4 palabras o menos, o ninguno de los tres datos.
//   · amarilla: trae solo uno de los tres.
//   · completa: dos o más, o se retira en una agencia.

export type AddressPart = "zone" | "street" | "directions";
export type AddressLevel = "red" | "yellow" | "ok";
/** `pickup`: se retira en una agencia, no hay casa que encontrar. */
export type AddressCheck = { level: AddressLevel; missing: AddressPart[]; words: number; pickup: boolean };
export type AddressFields = { address: string | null; reference_point: string | null; city: string | null };

/** Con estas palabras o menos se entrega mucho menos en todos los países. */
export const SHORT_WORDS = 4;

/** Minúsculas y sin tildes ("ñ" queda como "n"). */
export const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();

/** Teléfonos de la región (8 dígitos, con o sin código de país), para no contarlos como número de casa. */
const PHONE = /(?<![\d-])(?:\(?\+?50[2-7]\)?[\s.-]*)?\d{4}[\s.-]?\d{4}(?![\d-])/g;
const LINK = /\bhttps?:\/\/\S+/gi;

const ZONE = /\b(col|colonia|bo|barrio|res|residencial|residencia|urb|urbanizacion|reparto|lotificacion|condominio|zona|sector|comunidad|cton|canton|caserio|aldea|villa|bosques|altos|brisas)\b/;
const STREET = /\b(calle|clle|avenida|ave|av|avda|pasaje|psje|bloque|blk|bloq|poligono|pol|senda|bulevar|boulevard|blvd|km|kilometro|carretera|diagonal|entrada)\b/;
const NUMBER = /\b(casa|cs|apto|apartamento|local|lote|numero|nro|no|num)\b\.? *(#|n[o°]?\.?|num(ero)?\.?)? *[a-z]?-?\d+|# *\d+|\d+-\d+/;
const DIRECTIONS = /\b(frente|enfrente|contiguo|a ?la ?par|al lado|cerca|detras|atras|cuadras?|esquina|costado|antes de|despues de|junto a|pegado|opuesto|diagonal a|a la vuelta|metros?|mts?)\b/;
const AGENCY = /\b(oficinas?|agencia|sucursal)\b/;
/** Lo que llega en la referencia y no dice nada. */
const EMPTY_REFERENCE = /^(n\/?a|shopify.*|sin ref.*|ver dir.*|ninguna?|no hay.*|[-. ]+|llamar.*)$/;

/** La referencia, si agrega algo a la dirección; si no, null. */
function usefulReference(address: string, reference: string, city: string): string | null {
  if (reference.length < 6 || EMPTY_REFERENCE.test(reference) || /^https?:/.test(reference)) return null;
  if (address.includes(reference) || reference === city) return null;
  return reference;
}

const strip = (s: string | null) => plain((s ?? "").replace(LINK, " ").replace(PHONE, " "));
const referenceOf = (o: AddressFields) => usefulReference(strip(o.address), strip(o.reference_point), plain(o.city ?? ""));

/** Dirección y referencia juntas, como se escribieron (la referencia, solo si dice algo). */
export const fullAddress = (o: AddressFields) => [o.address?.trim(), referenceOf(o) && o.reference_point?.trim()].filter(Boolean).join(". ");

export function checkAddress(o: AddressFields): AddressCheck {
  const address = strip(o.address);
  const reference = referenceOf(o);
  const text = reference ? `${address} ${reference}` : address;
  const words = text.split(" ").filter((w) => /[a-z0-9]/.test(w)).length;
  const missing: AddressPart[] = [];
  if (!ZONE.test(text)) missing.push("zone");
  if (!STREET.test(text) && !NUMBER.test(text)) missing.push("street");
  if (!DIRECTIONS.test(text)) missing.push("directions");
  if (AGENCY.test(text)) return { level: "ok", missing: [], words, pickup: true };
  const level = words <= SHORT_WORDS || missing.length === 3 ? "red" : missing.length === 2 ? "yellow" : "ok";
  return { level, missing, words, pickup: false };
}

/** Cómo se le dice a la zona en cada país. */
const ZONE_NAME: Record<string, string> = { GT: "zona o colonia", SV: "colonia o cantón", CR: "barrio" };

/** Lo que falta, para leer: ["colonia o barrio", "cómo llegar"]. Una dirección corta con los tres datos pide más detalle. */
export function missingLabels(check: AddressCheck, country: string): string[] {
  const names: Record<AddressPart, string> = { zone: ZONE_NAME[country] ?? "colonia o barrio", street: "calle o número", directions: "cómo llegar" };
  return check.missing.length ? check.missing.map((m) => names[m]) : ["más detalle"];
}

/** Un ejemplo bien escrito de cada país (inventado). */
export function goodExample(country: string): string {
  switch (country) {
    case "SV": return "Col. San Antonio, pasaje 3, polígono B, casa 12. A media cuadra de la escuela, frente a la tienda Lupita.";
    case "GT": return "6a avenida 4-25, zona 1, barrio El Centro. Frente a la farmacia La Salud, segundo nivel.";
    case "CR": return "San Rafael, barrio Los Ángeles. De la iglesia católica, 200 metros norte y 50 este. Casa blanca, portón café.";
    default: return "Col. Las Brisas, bloque 4, casa 12. Una cuadra al sur de la pulpería Rosita. Casa verde, portón negro.";
  }
}

/**
 * La dirección como va en el mensaje: en una línea, corta, sin enlaces ni teléfonos (son del cliente) y sin
 * los signos que WhatsApp usa para dar formato.
 */
export function addressForMessage(address: string | null, max = 110): string {
  const text = (address ?? "").replace(LINK, " ").replace(PHONE, " ").replace(/\S+@\S+/g, " ").replace(/[*_~`@\p{Cc}\p{Cf}]/gu, " ").replace(/\s+/g, " ").trim();
  if (!text) return "(sin dirección)";
  const chars = [...text];
  return chars.length > max ? `${chars.slice(0, max - 1).join("").trimEnd()}…` : text;
}
