// Solicitudes: lo que las tiendas le van pidiendo a Miranova (producto, cantidad y en qué países),
// para saber qué traer, y las oportunidades de clientes potenciales que todavía no son tiendas
// (maquila, desarrollo de producto). Sin base de datos ni Next: sirve en servidor, cliente y pruebas.

import type { ProductKind, ProductSpecs } from "./product-specs.ts";
import { normalizePhone } from "./store-contacts.ts";

// En el orden del recorrido. Los ids de siempre se conservan (pending, in_progress, done) para no tocar los datos:
// in_progress es "En tránsito a país de destino".
export const REQUEST_STATUSES = [
  { id: "pending", label: "Solicitado por el cliente", tone: "warning" },
  { id: "lab_requested", label: "Solicitado al laboratorio", tone: "accent" },
  { id: "gt_received", label: "Recibido en Drop Guatemala", tone: "info" },
  { id: "in_progress", label: "En tránsito a país de destino", tone: "info" },
  { id: "dest_verified", label: "Recibido y verificado en destino", tone: "accent" },
  { id: "done", label: "Ingresado a inventario Drop", tone: "success" },
  // fuera del recorrido: lo que no se puede atender todavía (el proveedor no puede producirlo, falta el envase o
  // un requerimiento, o el producto está en testeo) y lo que ya no se va a atender
  { id: "on_hold", label: "En espera", tone: "neutral" },
  { id: "dropped", label: "Descartada", tone: "neutral" },
] as const;

export type RequestStatus = (typeof REQUEST_STATUSES)[number]["id"];

/** Las que siguen en el recorrido (ni ingresadas a Drop, ni en espera, ni descartadas). */
export const OPEN_STATUSES: readonly RequestStatus[] = ["pending", "lab_requested", "gt_received", "in_progress", "dest_verified"];

/** Las que todavía no salen hacia el país de destino: lo repartido a otros países sigue "Por enviar" (Traslados). */
export const TO_SEND_STATUSES: readonly RequestStatus[] = ["pending", "lab_requested", "gt_received"];

export const isRequestStatus = (v: unknown): v is RequestStatus => REQUEST_STATUSES.some((s) => s.id === v);
export const requestStatus = (id: string) => REQUEST_STATUSES.find((s) => s.id === id) ?? REQUEST_STATUSES[0];

/** Quién pide: una tienda (vende en Drop) o un cliente potencial que todavía no es tienda. */
export const CLIENT_KINDS = [
  { id: "store", label: "Tienda", plural: "Tiendas" },
  { id: "prospect", label: "Cliente potencial", plural: "Clientes potenciales" },
] as const;
export type ClientKind = (typeof CLIENT_KINDS)[number]["id"];
export const isClientKind = (v: unknown): v is ClientKind => CLIENT_KINDS.some((k) => k.id === v);
export const clientKind = (id: string) => CLIENT_KINDS.find((k) => k.id === id) ?? CLIENT_KINDS[0];

/** Qué pide: un producto para vender, unas unidades para probarlo (testeo), maquila o el desarrollo de un producto. */
export const REQUEST_TYPES = [
  { id: "product", label: "Pedido de producto" },
  { id: "test", label: "Testeo" },
  { id: "maquila", label: "Maquila" },
  { id: "development", label: "Desarrollo de producto" },
] as const;
export type RequestType = (typeof REQUEST_TYPES)[number]["id"];
export const isRequestType = (v: unknown): v is RequestType => REQUEST_TYPES.some((t) => t.id === v);
export const requestType = (id: string) => REQUEST_TYPES.find((t) => t.id === id) ?? REQUEST_TYPES[0];

/** Una línea del pedido: producto y cantidad (y, si se sabe, el reparto por país). */
export type RequestItem = { product: string; quantity: number; country_quantities?: Record<string, number> };

/**
 * Producto nuevo: lo que pide un cliente y todavía no existe en Drop. Se crea desde "Nueva
 * solicitud" (nombre y, si hay, foto) y más adelante se vincula con el producto de Drop. Cada línea
 * de una solicitud con el mismo nombre (sin importar mayúsculas ni tildes) es ese producto.
 */
export type RequestProduct = {
  id: string;
  name: string;
  /** enlace a su foto (/api/requests/products/<id>/photo) o null */
  photo: string | null;
  /** el producto de Drop con el que se vinculó (null = todavía sin vincular) */
  linked: DropProductRef | null;
  /** Se produce o se importa, y sus características (lib/product-specs.ts); null si todavía no se define. */
  kind?: ProductKind | null;
  specs?: ProductSpecs;
};

/** Un producto del catálogo de Drop, para vincular o mostrar. */
export type DropProductRef = { account_id: string; external_id: string; name: string; sku: string | null; image_url: string | null; account_name: string };

/** Los productos nuevos por nombre normalizado, para reconocer las líneas de las solicitudes. */
export const requestProductIndex = (list: readonly RequestProduct[]) => new Map(list.map((p) => [norm(p.name), p]));

/** Foto de un producto nuevo: JPG, PNG o WEBP de hasta 10 MB. */
export const REQUEST_PHOTO_TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
export const MAX_REQUEST_PHOTO_BYTES = 10 * 1024 * 1024;

/** Tipo de la foto (o null si no se admite): si el navegador no lo da, se toma de la extensión. */
export function requestPhotoType(type: string, filename: string): string | null {
  const t = type.trim().toLowerCase();
  if (REQUEST_PHOTO_TYPES[t]) return t;
  if (t && t !== "application/octet-stream") return null;
  const byExt: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };
  return byExt[filename.toLowerCase().split(".").pop() ?? ""] ?? null;
}

/** Problema con la foto elegida (o null). */
export function requestPhotoProblem(type: string, filename: string, size: number): string | null {
  if (!requestPhotoType(type, filename)) return "La foto debe ser JPG, PNG o WEBP.";
  if (!(size > 0)) return "La foto está vacía.";
  if (size > MAX_REQUEST_PHOTO_BYTES) return "La foto pesa más de 10 MB.";
  return null;
}

/** Ruta que el servidor le da a la foto de un producto nuevo ("products/<uuid>.<ext>"). */
export const isRequestPhotoPath = (path: string) => /^products\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/.test(path);

/** Enlace a la foto de un producto nuevo, con su versión: si cambia la foto, el navegador no muestra la vieja. */
export const requestPhotoUrl = (id: string, path: string | null) => (path ? `/api/requests/products/${id}/photo?v=${path.slice(9, 17)}` : null);

/** Nombre de un producto nuevo: sin espacios de más y hasta 160 letras (vacío = no válido). */
export const cleanProductName = (name: string) => name.trim().replace(/\s+/g, " ").slice(0, 160);

/** Single-country legacy requests have an unambiguous destination. Never duplicate a shared quantity. */
export function requestAllocation(item: RequestItem, countries: readonly string[]): Record<string, number> {
  const entries = Object.entries(item.country_quantities ?? {}).filter(([c, n]) => countries.includes(c) && Number.isSafeInteger(n) && n > 0);
  return entries.length ? Object.fromEntries(entries) : countries.length === 1 ? { [countries[0]]: item.quantity } : {};
}

export type StoreRequest = {
  id: string;
  /** Tienda o cliente potencial (si no viene, tienda: las de antes de la migración). */
  client_kind?: ClientKind;
  /** Pedido de producto, testeo, maquila o desarrollo (si no viene, pedido de producto). */
  request_type?: RequestType;
  /** Nombre de la tienda o del cliente potencial. */
  store_name: string;
  /** Dueño de la tienda o persona de contacto del cliente. */
  owner_name: string | null;
  /** Teléfono del cliente en dígitos con código de país (sobre todo de clientes potenciales). */
  contact_phone?: string | null;
  contact_email?: string | null;
  /** Códigos de país (HN, GT…): una tienda puede trabajar varios. */
  countries: string[];
  /** Resumen: el primer producto (las líneas están en `items`). */
  product: string;
  /** Resumen: el total de unidades de todas las líneas. */
  quantity: number;
  /** Productos del pedido, en su orden (al menos uno). */
  items: RequestItem[];
  notes: string | null;
  /** Día en que la tienda lo pidió (YYYY-MM-DD). */
  requested_at: string;
  /** Para cuándo debe llegar (YYYY-MM-DD), si se sabe. */
  arrival_at: string | null;
  /** De dónde se traería el producto (p. ej. "China"). */
  origin_country: string | null;
  status: RequestStatus;
  /** Por qué está en espera (lib/request-flow.ts HOLD_REASONS) y su nota; null fuera de "En espera". */
  hold_reason?: string | null;
  hold_note?: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type RequestFields = Pick<
  StoreRequest,
  "store_name" | "owner_name" | "countries" | "product" | "quantity" | "items" | "notes" | "requested_at" | "arrival_at" | "origin_country"
> & { client_kind: ClientKind; request_type: RequestType; contact_phone: string | null; contact_email: string | null };

const kindOf = (r: Pick<StoreRequest, "client_kind">): ClientKind => (r.client_kind === "prospect" ? "prospect" : "store");
export const isProspect = (r: Pick<StoreRequest, "client_kind">) => kindOf(r) === "prospect";

/** Máximo de productos en un mismo pedido. */
export const MAX_ITEMS = 30;

/** Orígenes frecuentes para sugerir en el formulario (se puede escribir cualquiera). */
export const ORIGIN_SUGGESTIONS = ["China", "Estados Unidos", "México", "Colombia", "Panamá", "Guatemala", "Honduras", "El Salvador", "Costa Rica"];

/** "YYYY-MM-DD" que existe en el calendario. */
export function isDay(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === s;
}

/** Para comparar nombres sin importar mayúsculas, tildes ni espacios de más. */
export const norm = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

const MAX_QTY = 10_000_000;

/** Correo simple: sin espacios ni caracteres que cambien un enlace mailto: (?, #, %, &, /). */
const EMAIL = /^[^\s@?#%&/]+@[^\s@?#%&/]+\.[^\s@?#%&/]+$/;

/**
 * Valida lo escrito en el formulario. `items`: los productos del pedido con su cantidad (las filas
 * vacías se ignoran y el mismo producto escrito dos veces se suma). `countries` admitidos: los de
 * las cuentas, en su orden (así "Honduras, Guatemala…" sale siempre igual). La cantidad acepta
 * "1,500" o "1500". La fecha de solicitud, si viene vacía, es `today`; no puede ser futura, y la de
 * llegada no puede ser anterior. Una tienda marca al menos un país; un cliente potencial, si lo sabe.
 * El teléfono queda en dígitos con código de país (un número local de 8 dígitos toma el del primer
 * país marcado o, sin país, el de Honduras).
 */
export function cleanRequest(
  input: {
    client_kind?: string; request_type?: string;
    store_name?: string; owner_name?: string; countries?: string[]; items?: { product?: string; quantity?: string; country_quantities?: Record<string, string> }[]; notes?: string;
    requested_at?: string; arrival_at?: string; origin_country?: string; contact_phone?: string; contact_email?: string;
  },
  allowed: readonly string[],
  today: string = new Date().toISOString().slice(0, 10),
): { ok: true; row: RequestFields } | { ok: false; msg: string } {
  const text = (v: string | undefined, max: number) => (v ?? "").trim().replace(/\s+/g, " ").slice(0, max);
  const kindIn = (input.client_kind ?? "").trim() || "store";
  if (!isClientKind(kindIn)) return { ok: false, msg: "Tipo de cliente no válido." };
  const client_kind: ClientKind = kindIn;
  const typeIn = (input.request_type ?? "").trim() || "product";
  if (!isRequestType(typeIn)) return { ok: false, msg: "Tipo de solicitud no válido." };
  const request_type: RequestType = typeIn;
  const prospect = client_kind === "prospect";
  const store_name = text(input.store_name, 120);
  if (!store_name) return { ok: false, msg: prospect ? "Escribe el nombre del cliente." : "Escribe el nombre de la tienda." };
  const lines = (input.items ?? []).map((i) => ({ product: text(i.product, 160), raw: (i.quantity ?? "").trim().replace(/[,\s]/g, ""), allocation: i.country_quantities }));
  const filled = lines.filter((l) => l.product || l.raw || Object.values(l.allocation ?? {}).some((v) => String(v).trim()));
  if (!filled.length) return { ok: false, msg: "Escribe qué producto pide." };
  if (filled.length > MAX_ITEMS) return { ok: false, msg: `Son demasiados productos: máximo ${MAX_ITEMS} por solicitud.` };
  const many = filled.length > 1;
  const items: RequestItem[] = [];
  for (const [n, l] of filled.entries()) {
    if (!l.product) return { ok: false, msg: many ? `Escribe el producto de la fila ${n + 1}.` : "Escribe qué producto pide." };
    const of = many ? ` de “${l.product}”` : "";
    if (!/^\d+$/.test(l.raw) || Number(l.raw) < 1) return { ok: false, msg: `La cantidad${of} debe ser un número entero mayor que cero.` };
    const qty = Number(l.raw);
    const allocation: Record<string, number> = {};
    for (const [country, value] of Object.entries(l.allocation ?? {})) {
      if (!allowed.includes(country) || !(input.countries ?? []).includes(country)) return { ok: false, msg: `El reparto de ${l.product} incluye un país no seleccionado: ${country}.` };
      const raw = String(value).replace(/[,\s]/g, "");
      if (!raw) continue;
      if (!/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw)) || Number(raw) > MAX_QTY) return { ok: false, msg: `El reparto de ${l.product} debe usar cantidades enteras entre 0 y ${MAX_QTY}.` };
      if (Number(raw) > 0) allocation[country] = Number(raw);
    }
    if (Object.values(allocation).reduce((a, b) => a + b, 0) > qty) return { ok: false, msg: `El total repartido de ${l.product} supera la cantidad solicitada.` };
    const same = items.find((i) => norm(i.product) === norm(l.product));
    if (same) {
      const hasAllocation = Object.keys(same.country_quantities ?? {}).length > 0 || Object.keys(allocation).length > 0;
      const previous = hasAllocation ? requestAllocation(same, input.countries ?? []) : {};
      same.quantity += qty;
      const next = hasAllocation ? requestAllocation({ product: l.product, quantity: qty, country_quantities: allocation }, input.countries ?? []) : {};
      for (const [c, q] of Object.entries(next)) previous[c] = (previous[c] ?? 0) + q;
      if (Object.keys(previous).length) same.country_quantities = previous;
    } else items.push({ product: l.product, quantity: qty, ...(Object.keys(allocation).length ? { country_quantities: allocation } : {}) });
    if ((same?.quantity ?? qty) > MAX_QTY) return { ok: false, msg: `La cantidad${of} es demasiado grande.` };
  }
  const product = items[0].product;
  const quantity = items.reduce((t, i) => t + i.quantity, 0);
  const picked = new Set((input.countries ?? []).map((c) => c.trim().toUpperCase()));
  const unknown = [...picked].filter((c) => !allowed.includes(c));
  if (unknown.length) return { ok: false, msg: `País no válido: ${unknown.join(", ")}.` };
  const countries = allowed.filter((c) => picked.has(c));
  if (!countries.length && !prospect) return { ok: false, msg: "Marca al menos un país." };
  // contacto: se valida para un cliente potencial; en una tienda esos campos no se ven, así que lo
  // que no sea válido se descarta en vez de frenar el guardado
  const phoneIn = (input.contact_phone ?? "").trim();
  const contact_phone = phoneIn ? normalizePhone(phoneIn, countries[0] ?? "HN") : null;
  if (phoneIn && !contact_phone && prospect) return { ok: false, msg: "El teléfono no parece válido: escríbelo con su código de país, p. ej. +504 9999 8888." };
  let contact_email = (input.contact_email ?? "").trim().toLowerCase().slice(0, 120) || null;
  if (contact_email && !EMAIL.test(contact_email)) {
    if (prospect) return { ok: false, msg: "El correo no parece válido." };
    contact_email = null;
  }
  const requested_at = (input.requested_at ?? "").trim() || today;
  if (!isDay(requested_at)) return { ok: false, msg: "La fecha de solicitud no es válida." };
  if (requested_at > today) return { ok: false, msg: "La fecha de solicitud no puede ser futura." };
  const arrival_at = (input.arrival_at ?? "").trim() || null;
  if (arrival_at && !isDay(arrival_at)) return { ok: false, msg: "La fecha de llegada no es válida." };
  if (arrival_at && arrival_at < requested_at) return { ok: false, msg: "La fecha de llegada no puede ser anterior a la solicitud." };
  const origin_country = text(input.origin_country, 60) || null;
  const owner_name = text(input.owner_name, 120) || null;
  const notes = (input.notes ?? "").trim().slice(0, 2000) || null;
  return {
    ok: true,
    row: { client_kind, request_type, store_name, owner_name, contact_phone, contact_email, countries, product, quantity, items, notes, requested_at, arrival_at, origin_country },
  };
}

/** Búsqueda libre: tienda o cliente, dueño o contacto, teléfono, correo, tipo, cualquiera de sus productos, origen o notas. */
export function matchesRequest(
  r: Pick<StoreRequest, "store_name" | "owner_name" | "product" | "notes"> & {
    origin_country?: string | null; items?: RequestItem[]; contact_phone?: string | null; contact_email?: string | null; request_type?: RequestType;
  },
  q: string | undefined,
): boolean {
  const needle = norm(q ?? "");
  if (!needle) return true;
  const products = r.items?.length ? r.items.map((i) => i.product) : [r.product];
  // el tipo, salvo el pedido de producto de siempre ("maquila" encuentra las de maquila)
  const type = r.request_type && r.request_type !== "product" ? requestType(r.request_type).label : null;
  // el teléfono, también sin espacios ni código de país, solo si lo buscado parece un teléfono
  // ("Vitamina C 1000" no debe encontrar un teléfono que tenga 1000)
  const digits = needle.replace(/[^\d]/g, "");
  if (r.contact_phone && digits.length >= 4 && /^[+\d\s().-]+$/.test(needle) && r.contact_phone.includes(digits)) return true;
  return [r.store_name, r.owner_name, ...products, r.origin_country, r.notes, r.contact_email, type].some((v) => v && norm(v).includes(needle));
}

/** Líneas del pedido; si no tiene (solicitudes de antes), el producto y la cantidad del resumen. */
export const requestItems = (r: Pick<StoreRequest, "product" | "quantity"> & { items?: RequestItem[] }): RequestItem[] =>
  r.items?.length ? r.items : [{ product: r.product, quantity: r.quantity }];

/** Por qué se descartó, según lo que quedó anotado en sus notas ("[22 dic 2026 · Frank] Descartada: ya no la quieren"). */
export const dropReason = (r: Pick<StoreRequest, "notes">): string | null =>
  r.notes?.split("\n").findLast((l) => l.includes("Descartada:"))?.split("Descartada:")[1]?.trim() || null;

export type RequestLine = { product: string; quantity: number; byCountry: Record<string, number> };

/** Los productos de una solicitud con su reparto por país; el mismo producto escrito dos veces se suma. */
export function requestLines(r: Pick<StoreRequest, "product" | "quantity" | "countries"> & { items?: RequestItem[] }): RequestLine[] {
  const merged = new Map<string, RequestLine>();
  for (const it of requestItems(r)) {
    const k = norm(it.product);
    const m = merged.get(k) ?? { product: it.product, quantity: 0, byCountry: {} };
    m.quantity += it.quantity;
    for (const [c, n] of Object.entries(requestAllocation(it, r.countries))) m.byCountry[c] = (m.byCountry[c] ?? 0) + n;
    merged.set(k, m);
  }
  return [...merged.values()];
}

/** Abierta y con la fecha de llegada ya pasada. */
export const isOverdue = (r: Pick<StoreRequest, "status" | "arrival_at">, today: string) =>
  !!r.arrival_at && r.arrival_at < today && (OPEN_STATUSES as readonly string[]).includes(r.status);

export type ProductDemand = {
  /** El nombre tal como se escribió en la solicitud más reciente. */
  product: string;
  units: number;
  requests: number;
  /** Tiendas distintas que lo pidieron (y, aparte, clientes potenciales). */
  stores: number;
  prospects: number;
  /** Países pedidos, en el orden de `order` (los de las cuentas). */
  countries: string[];
  last: string;
  country_quantities: Record<string, number>;
  allocated: number;
  unallocated: number;
  statuses: Partial<Record<RequestStatus, number>>;
};

/**
 * Lo más pedido: suma por producto (mismo nombre sin importar mayúsculas ni tildes), con cuántas
 * solicitudes, cuántas tiendas y clientes potenciales distintos y en qué países. De más a menos unidades.
 */
export function demandByProduct(rows: readonly StoreRequest[], order: readonly string[] = []): ProductDemand[] {
  const groups = new Map<string, { product: string; units: number; requests: number; stores: Set<string>; prospects: Set<string>; countries: Set<string>; last: string; country_quantities: Record<string, number>; statuses: Partial<Record<RequestStatus, number>> }>();
  for (const r of rows) {
    for (const it of requestItems(r)) {
      const key = norm(it.product);
      const g = groups.get(key) ?? { product: it.product, units: 0, requests: 0, stores: new Set<string>(), prospects: new Set<string>(), countries: new Set<string>(), last: "", country_quantities: {}, statuses: {} };
      g.units += it.quantity;
      g.requests += 1;
      (isProspect(r) ? g.prospects : g.stores).add(norm(r.store_name));
      for (const [c, n] of Object.entries(requestAllocation(it, r.countries))) g.country_quantities[c] = (g.country_quantities[c] ?? 0) + n;
      g.statuses[r.status] = (g.statuses[r.status] ?? 0) + it.quantity;
      for (const c of r.countries) g.countries.add(c);
      if (r.created_at > g.last) {
        g.last = r.created_at;
        g.product = it.product;
      }
      groups.set(key, g);
    }
  }
  const rank = (c: string) => (order.includes(c) ? order.indexOf(c) : order.length);
  return [...groups.values()]
    .map((g) => ({
      product: g.product,
      units: g.units,
      requests: g.requests,
      stores: g.stores.size,
      prospects: g.prospects.size,
      countries: [...g.countries].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)),
      last: g.last,
      country_quantities: g.country_quantities,
      allocated: Object.values(g.country_quantities).reduce((a, b) => a + b, 0),
      unallocated: g.units - Object.values(g.country_quantities).reduce((a, b) => a + b, 0),
      statuses: g.statuses,
    }))
    .sort((a, b) => b.units - a.units || b.requests - a.requests || a.product.localeCompare(b.product, "es"));
}

/** `note`: lo que se ve debajo del nombre en la lista cuando no hay dueño que mostrar. */
export type StoreSuggestion = { name: string; owner: string | null; countries: string[]; note?: string };

/** Con este nombre quedan las solicitudes propias de Miranova (las que no pide ninguna tienda), también las que nacen de una alerta de inventario. */
export const OWN_STORE = "Miranova";

/** Las tiendas sugeridas con Miranova primero, para cargar una solicitud propia sin escribir el nombre. */
export function withOwnStore(stores: readonly StoreSuggestion[]): StoreSuggestion[] {
  return [{ name: OWN_STORE, owner: null, countries: [], note: "Solicitud nuestra" }, ...stores.filter((s) => norm(s.name) !== norm(OWN_STORE))];
}

/**
 * Tiendas conocidas (de las cuentas de Drop) para autocompletar: una por nombre, con su dueño más
 * reciente y los países donde vende. Las que más venden primero.
 */
export function storeSuggestions(
  directory: readonly { name: string; person: string | null; country: string; last_at: string | null; orders90: number }[],
): StoreSuggestion[] {
  const groups = new Map<string, { name: string; owner: string | null; ownerAt: string; countries: Set<string>; orders: number }>();
  for (const s of directory) {
    const name = s.name?.trim();
    if (!name) continue;
    const key = norm(name);
    const g = groups.get(key) ?? { name, owner: null, ownerAt: "", countries: new Set<string>(), orders: 0 };
    g.countries.add(s.country);
    g.orders += s.orders90 ?? 0;
    if (s.person?.trim() && (s.last_at ?? "") >= g.ownerAt) {
      g.owner = s.person.trim();
      g.ownerAt = s.last_at ?? "";
    }
    groups.set(key, g);
  }
  return [...groups.values()]
    .sort((a, b) => b.orders - a.orders || a.name.localeCompare(b.name, "es"))
    .map((g) => ({ name: g.name, owner: g.owner, countries: [...g.countries] }));
}

/** Pestañas de la lista. */
export const REQUEST_VIEWS = [
  { id: "abiertas", label: "En curso", statuses: OPEN_STATUSES },
  { id: "espera", label: "En espera", statuses: ["on_hold"] },
  { id: "atendidas", label: "Terminadas", statuses: ["done"] },
  { id: "descartadas", label: "Descartadas", statuses: ["dropped"] },
  { id: "todas", label: "Todas", statuses: null },
] as const satisfies readonly { id: string; label: string; statuses: readonly RequestStatus[] | null }[];

export type RequestView = (typeof REQUEST_VIEWS)[number];
export type RequestFilters = { view: RequestView; country?: string; q?: string; kind?: ClientKind };

/** Filtros desde la URL: `v` (pestaña, por defecto Abiertas), `c` (país), `k` (tienda o cliente potencial) y `q` (búsqueda). */
export function parseRequestFilters(sp: Record<string, string | string[] | undefined>): RequestFilters {
  const one = (k: string) => {
    const v = sp[k];
    return (Array.isArray(v) ? v[0] : v)?.trim() || undefined;
  };
  const country = one("c")?.toUpperCase();
  const kind = one("k");
  return {
    view: REQUEST_VIEWS.find((v) => v.id === one("v")) ?? REQUEST_VIEWS[0],
    country: country && /^[A-Z]{2}$/.test(country) ? country : undefined,
    q: one("q")?.slice(0, 120),
    ...(isClientKind(kind) ? { kind } : {}),
  };
}

export const inView = (r: Pick<StoreRequest, "status">, view: RequestView) => view.statuses === null || (view.statuses as readonly string[]).includes(r.status);

/** País, tipo de cliente y búsqueda (sin la pestaña): para contar cuántas hay en cada una. */
export const inScope = (r: StoreRequest, f: Pick<RequestFilters, "country" | "q" | "kind">) =>
  (!f.country || r.countries.includes(f.country)) && (!f.kind || kindOf(r) === f.kind) && matchesRequest(r, f.q);

export function filterRequests<T extends StoreRequest>(rows: readonly T[], f: RequestFilters): T[] {
  return rows.filter((r) => inView(r, f.view) && inScope(r, f));
}

export type ProspectSuggestion = { name: string; contact: string | null; phone: string | null; email: string | null };

/**
 * Clientes potenciales ya cargados, para autocompletar su contacto al registrar otra solicitud:
 * uno por nombre, con lo más reciente que se anotó de cada dato.
 */
export function prospectSuggestions(rows: readonly StoreRequest[]): ProspectSuggestion[] {
  const out = new Map<string, ProspectSuggestion & { at: string }>();
  for (const r of [...rows].filter(isProspect).sort((a, b) => b.created_at.localeCompare(a.created_at))) {
    const key = norm(r.store_name);
    const s = out.get(key) ?? { name: r.store_name.trim(), contact: null, phone: null, email: null, at: r.created_at };
    s.contact ??= r.owner_name?.trim() || null;
    s.phone ??= r.contact_phone || null;
    s.email ??= r.contact_email || null;
    out.set(key, s);
  }
  return [...out.values()].map(({ at: _at, ...s }) => s);
}
