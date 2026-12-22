// Alertas de inventario: la etapa previa de Solicitudes. Un producto que se vende fuerte y al que no le
// alcanza la existencia (más lo que viene) mientras llega una reposición entra a Solicitudes como
// "Alerta de inventario", con de dónde reponerlo y cuánto pedir.
//
// Reglas (acordadas con Miranova, dic 2026):
//   · solo productos que venden 15 u./día o más en ese país (el mayor entre 7 y 14 días);
//   · punto de alerta = venta diaria × (días de abastecimiento + 3 de colchón);
//   · abastecimiento: laboratorio 15 días, importación 30, traslado desde Guatemala 5; por producto se
//     puede fijar otro número;
//   · lo que viene en camino cuenta como existencia, salvo los traslados que llevan más de 15 días sin llegada
//     registrada (casi siempre ya llegaron y nadie los cerró: contarlos esconde la alerta);
//   · un producto agotado con pedidos esperando alerta con el ritmo que traía antes de agotarse;
//   · Guatemala abastece a Honduras y El Salvador (entre ellos no): si a Guatemala le sobra el producto,
//     la alerta pide el traslado; si no, producto nuevo. Costa Rica y Guatemala reciben del proveedor;
//   · muy urgente si lo vendieron 2 tiendas o más en 7 días; urgente si fue una;
//   · lo que se pide alcanza para 60 días de venta al llegar.
//
// Y un aviso aparte, "Por agotarse", para lo que no llega a esa venta: desde 3 u./día, cuando lo que las tiendas
// pueden vender (más lo que viene) alcanza para 7 días o menos. Lo privatizado a una tienda solo cuenta si
// esa tienda lo está usando: una reserva quieta no le sirve a las demás. No manda correo.
// Puro (sin base de datos), para probarlo.

import { addDays, daysBetween, demand, niceUp, perDay, perDay7, productKey, type ExclusiveStock, type InventoryRow, type Restock } from "./inventory.ts";

export const STOCK_ALERT = {
  /** venta mínima por día para que un producto genere alerta */
  minPerDay: 15,
  /** días de abastecimiento según de dónde viene */
  lead: { lab: 15, import: 30, transfer: 5 },
  /** días de colchón que se suman al abastecimiento */
  cushion: 3,
  /** días de venta que debe cubrir lo que se pide, una vez que llega */
  cover: 60,
  /** días hacia atrás para contar las tiendas que lo venden */
  storeDays: 7,
  /** con estas tiendas o más, es muy urgente */
  veryUrgentStores: 2,
  /** una muy urgente sin respuesta se repite cada estas horas */
  repeatHours: 24,
  /** un traslado sin llegada registrada después de estos días ya no cuenta como "en camino" */
  staleDays: 15,
  /** "Por agotarse": desde cuánto vende por día y para cuántos días le queda */
  low: { minPerDay: 3, days: 7 },
};

/** La bodega que reabastece a otros países y los países que reciben de ella. */
export const HUB = "GT";
export const HUB_FED: readonly string[] = ["HN", "SV"];
export const fedByHub = (country: string) => HUB_FED.includes(country.toUpperCase());

/** De dónde viene un producto nuevo: lo produce el laboratorio o se importa. */
export type Origin = "lab" | "import";
export const ORIGIN: Record<Origin, { label: string; verb: string }> = {
  lab: { label: "Laboratorio", verb: "pedir al laboratorio" },
  import: { label: "Importación", verb: "importar" },
};

export type Urgency = "very_urgent" | "urgent" | "low";
export const URGENCY: Record<Urgency, { label: string; tone: string }> = {
  very_urgent: { label: "Muy urgente", tone: "danger" },
  urgent: { label: "Urgente", tone: "warning" },
  low: { label: "Por agotarse", tone: "warning" },
};

/** Lo que el panel sabe de un producto de Drop en un país, para decidir si alerta. */
export type AlertInput = {
  row: Pick<InventoryRow, "account_id" | "account_name" | "external_id" | "name" | "stock" | "out14" | "ret14" | "daily"> & {
    code?: string | null;
    pending_orders?: number;
    /** lo privatizado a cada tienda y cuánto despachó de ahí en 14 días */
    exclusive_stores?: readonly Pick<ExclusiveStock, "name" | "units" | "out14">[];
  };
  country: string;
  /** unidades que vienen en camino: pedidos, importaciones, traslados y órdenes de producción */
  incoming: number;
  /** de dónde viene (códigos), para mostrarlo */
  refs?: readonly string[];
  /** la llegada estimada más próxima de lo que viene, YYYY-MM-DD */
  nextEta?: string | null;
  /** por su historial: llegó por una orden de producción o por una importación */
  origin?: Origin | null;
  /** días de abastecimiento fijados a mano para este producto */
  manualLead?: number | null;
  /** tiendas distintas con al menos un pedido del producto en los últimos 7 días */
  stores: number;
  /** nombres de esas tiendas, de la que más pidió a la que menos */
  storeNames?: readonly string[];
  /**
   * Con qué producto de Guatemala se une, si alguien lo confirmó a mano: la clave de ese producto, o "" si se
   * marcó que no tiene equivalente. Sin esto, se une por el nombre.
   */
  hubKey?: string | null;
};

/** La clave con la que un producto busca su equivalente en Guatemala. */
export const hubKeyOf = (i: Pick<AlertInput, "hubKey"> & { row: { name: string } }) => i.hubKey ?? equivalenceKey(i.row.name);

/** Lo que Guatemala tiene del mismo producto (su equivalente), para saber si puede mandar. */
export type HubStock = {
  /** existencia para todas las tiendas (sin lo privatizado a tiendas de Guatemala, que no se manda) */
  stock: number;
  /** venta diaria del producto en Guatemala (0 si no se vende ahí) */
  rate: number;
  origin?: Origin | null;
  manualLead?: number | null;
  name?: string;
};

export type StockAlert = {
  account_id: string;
  account_name: string;
  external_id: string;
  code: string | null;
  name: string;
  country: string;
  urgency: Urgency;
  /** venta diaria con la que se calcula y sus dos fuentes */
  rate: number;
  rate7: number;
  rate14: number;
  /** agotado con pedidos esperando: se calcula con el ritmo que traía antes de agotarse */
  soldOut: boolean;
  pendingOrders: number;
  stock: number;
  incoming: number;
  refs: string[];
  /** días que alcanza la existencia sola */
  daysLeft: number;
  stockoutOn: string;
  stores: number;
  storeNames: string[];
  origin: Origin;
  /** el origen sale del historial (o es el supuesto: laboratorio) */
  originKnown: boolean;
  /** días para traer producto nuevo y si se fijaron a mano */
  newLead: number;
  manualLead: boolean;
  /** el punto de alerta que se cruzó (u.) y los días con que se calculó */
  point: number;
  pointDays: number;
  /** unidades que Guatemala puede mandar de este producto (lo que le sobra) */
  hubAvailable: number;
  /** traslado sugerido desde Guatemala (0: no aplica o no hay) */
  transfer: number;
  /** producto nuevo sugerido (0: con el traslado alcanza) */
  order: number;
  /** lo que viene llega después de agotarse: días sin existencia */
  gapDays: number | null;
  /** "Por agotarse": lo que las tiendas pueden vender (sin lo privatizado que nadie usa) */
  usable?: number;
  /** "Por agotarse": lo privatizado sin una sola salida en 14 días, por tienda */
  idle?: IdleStock[];
};

/** Lo privatizado a una tienda que no despachó nada de ahí en 14 días. */
export type IdleStock = { name: string | null; units: number };

const up10 = (n: number) => Math.ceil(n / 10) * 10;

/** Días para traer producto nuevo: lo fijado a mano o, si no, según el origen (sin historial, laboratorio). */
export const newLeadDays = (origin: Origin | null | undefined, manual: number | null | undefined): number =>
  manual && manual > 0 ? manual : STOCK_ALERT.lead[origin ?? "lab"];

/** Punto de alerta: lo que se vende mientras llega la reposición, más el colchón. */
export const alertPoint = (rate: number, leadDays: number) => Math.ceil(rate * (leadDays + STOCK_ALERT.cushion));

/**
 * Cuánto pedir: que al llegar haya para 60 días de venta más el colchón, descontando lo que para entonces
 * quede de lo que hay y de lo que viene. En el punto de alerta da justo 60 días de venta.
 */
export function toOrder(rate: number, position: number, leadDays: number): number {
  const leftOnArrival = Math.max(0, position - rate * leadDays);
  return Math.max(0, rate * (STOCK_ALERT.cover + STOCK_ALERT.cushion) - leftOnArrival);
}

/**
 * Lo que a Guatemala le sobra de un producto: su existencia menos lo que necesita para su propia venta mientras
 * le llega producto nuevo. Solo eso se ofrece para traslado: no se vacía Guatemala para cubrir a otro país.
 */
export function hubSurplus(h: HubStock | null | undefined): number {
  if (!h) return 0;
  const own = h.rate > 0 ? alertPoint(h.rate, newLeadDays(h.origin, h.manualLead)) : 0;
  return Math.max(0, Math.floor(h.stock) - own);
}

/**
 * El ritmo que traía un producto antes de agotarse: la mejor semana de los últimos 30 días (sin hoy). Un producto
 * sin existencia deja de vender y su promedio baja justo cuando más urge reponerlo.
 */
export function peakPace(daily: readonly number[] | null | undefined): number {
  const d = (daily ?? []).slice(0, -1);
  let best = 0;
  for (let i = 0; i + 7 <= d.length; i++) best = Math.max(best, d.slice(i, i + 7).reduce((t, v) => t + v, 0) / 7);
  return Math.max(0, best);
}

/** Un traslado que salió (o se empezó a preparar) hace más de 15 días y sigue sin llegada: ya no cuenta como en camino. */
export const isStale = (since: string | null | undefined, today: string): boolean =>
  Boolean(since) && daysBetween(since!.slice(0, 10), today) > STOCK_ALERT.staleDays;

export const alertUrgency = (stores: number): Urgency => (stores >= STOCK_ALERT.veryUrgentStores ? "very_urgent" : "urgent");

/**
 * La alerta de un producto en un país, o null si no corresponde. `available` es lo que Guatemala puede mandarle
 * (0 para los países que no reciben de Guatemala).
 */
export function stockAlert(input: AlertInput, available: number, today: string): StockAlert | null {
  const { row } = input;
  const stock = Math.max(0, row.stock);
  const pendingOrders = Math.max(0, row.pending_orders ?? 0);
  const soldOut = stock <= 0 && pendingOrders > 0;
  const rate = soldOut ? Math.max(demand(row), peakPace(row.daily)) : demand(row);
  if (rate < STOCK_ALERT.minPerDay) return null;

  const country = input.country.toUpperCase();
  const incoming = Math.max(0, input.incoming);
  const position = stock + incoming;
  const hub = fedByHub(country) ? Math.max(0, Math.floor(available)) : 0;
  const newLead = newLeadDays(input.origin, input.manualLead);

  // Traslado: Guatemala tiene y lo propio no alcanza para los días que tarda en llegar
  const transferPoint = alertPoint(rate, STOCK_ALERT.lead.transfer);
  const needsTransfer = hub > 0 && position <= transferPoint;
  const transfer = needsTransfer ? Math.min(hub, up10(toOrder(rate, position, STOCK_ALERT.lead.transfer))) : 0;

  // Producto nuevo: ni con lo que Guatemala puede mandar alcanza mientras llega
  const newPoint = alertPoint(rate, newLead);
  const reach = position + hub;
  const needsNew = reach <= newPoint;
  const order = needsNew ? niceUp(toOrder(rate, reach, newLead)) : 0;

  // Lo que viene llega después de agotarse
  const daysLeft = stock / rate;
  const stockoutOn = addDays(today, Math.floor(daysLeft));
  const gapDays = incoming > 0 && input.nextEta && input.nextEta > stockoutOn ? daysBetween(stockoutOn, input.nextEta) : null;

  if (!needsTransfer && !needsNew && gapDays === null) return null;

  const byTransfer = needsTransfer && !needsNew;
  return {
    account_id: row.account_id, account_name: row.account_name, external_id: row.external_id, code: row.code ?? null, name: row.name, country,
    urgency: alertUrgency(input.stores),
    rate, rate7: perDay7(row), rate14: perDay(row), soldOut, pendingOrders,
    stock, incoming, refs: [...(input.refs ?? [])],
    daysLeft, stockoutOn,
    stores: input.stores, storeNames: [...(input.storeNames ?? [])],
    origin: input.origin ?? "lab", originKnown: Boolean(input.origin),
    newLead, manualLead: Boolean(input.manualLead && input.manualLead > 0),
    point: byTransfer ? transferPoint : newPoint,
    pointDays: (byTransfer ? STOCK_ALERT.lead.transfer : newLead) + STOCK_ALERT.cushion,
    hubAvailable: hub, transfer, order, gapDays,
  };
}

/** Lo privatizado que ninguna tienda está usando, de lo que más pesa a lo que menos. */
export const idleStock = (row: AlertInput["row"]): IdleStock[] =>
  (row.exclusive_stores ?? []).filter((x) => x.units > 0 && x.out14 <= 0).map((x) => ({ name: x.name || null, units: x.units })).sort((a, b) => b.units - a.units);

/** Lo que las tiendas pueden vender hoy: la existencia menos lo privatizado que nadie usa. */
export const usableStock = (row: AlertInput["row"]): number => Math.max(0, Math.max(0, row.stock) - idleStock(row).reduce((t, x) => t + x.units, 0));

/**
 * Lo que vendía por día antes de agotarse: el promedio de los 14 días que terminan en su última venta. No la mejor
 * semana (como en las alertas): en lo que vende poco, un par de días buenos inflaría cuánto pedir.
 */
export function paceBefore(daily: readonly number[] | null | undefined): number {
  const d = (daily ?? []).slice(0, -1);
  const last = d.findLastIndex((v) => v > 0);
  return last < 0 ? 0 : Math.max(0, d.slice(Math.max(0, last - 13), last + 1).reduce((t, v) => t + v, 0) / 14);
}

/** El ritmo con el que se mide "Por agotarse": el de siempre o, si ya no hay qué vender, el que traía antes. */
export const lowPace = (row: AlertInput["row"]): number => (usableStock(row) <= 0 ? Math.max(demand(row), paceBefore(row.daily)) : demand(row));

/**
 * El aviso "Por agotarse" de un producto que no tiene alerta: vende poco para la regla de las alertas, pero a las
 * tiendas les queda para 7 días o menos. Las cantidades se calculan igual que en una alerta y con toda la
 * existencia: lo privatizado sin uso también se va a vender, así que no se pide de más.
 */
export function lowStock(input: AlertInput, available: number, today: string): StockAlert | null {
  const { row } = input;
  const stock = Math.max(0, row.stock);
  const usable = usableStock(row);
  const idle = idleStock(row);
  const rate = lowPace(row);
  if (rate < STOCK_ALERT.low.minPerDay) return null;
  const incoming = Math.max(0, input.incoming);
  const point = Math.ceil(rate * STOCK_ALERT.low.days);
  if (usable + incoming > point) return null;

  const country = input.country.toUpperCase();
  const position = stock + incoming;
  // un traslado que no da ni para los días del aviso no vale el viaje: no se sugiere
  const spare = fedByHub(country) ? Math.max(0, Math.floor(available)) : 0;
  const hub = spare >= point ? spare : 0;
  const newLead = newLeadDays(input.origin, input.manualLead);
  const needsTransfer = hub > 0 && position <= alertPoint(rate, STOCK_ALERT.lead.transfer);
  const transfer = needsTransfer ? Math.min(hub, up10(toOrder(rate, position, STOCK_ALERT.lead.transfer))) : 0;
  const reach = position + hub;
  // con un abastecimiento muy corto fijado a mano, los 7 días del aviso mandan
  const needsNew = reach <= Math.max(alertPoint(rate, newLead), point);
  const order = needsNew ? niceUp(toOrder(rate, reach, newLead)) : 0;
  const daysLeft = usable / rate;
  const pendingOrders = Math.max(0, row.pending_orders ?? 0);
  return {
    account_id: row.account_id, account_name: row.account_name, external_id: row.external_id, code: row.code ?? null, name: row.name, country,
    urgency: "low",
    rate, rate7: perDay7(row), rate14: perDay(row), soldOut: usable <= 0, pendingOrders,
    stock, incoming, refs: [...(input.refs ?? [])],
    daysLeft, stockoutOn: addDays(today, Math.floor(daysLeft)),
    stores: input.stores, storeNames: [...(input.storeNames ?? [])],
    origin: input.origin ?? "lab", originKnown: Boolean(input.origin),
    newLead, manualLead: Boolean(input.manualLead && input.manualLead > 0),
    point, pointDays: STOCK_ALERT.low.days,
    hubAvailable: hub, transfer, order, gapDays: null,
    usable, idle,
  };
}

/** Clave para unir el mismo producto entre países: el nombre sin tildes, mayúsculas ni signos. */
export const equivalenceKey = (name: string) =>
  name.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * Todas las alertas de hoy y, después, los avisos "Por agotarse" de lo que no alertó. `hub` es lo que Guatemala tiene de cada producto, por su clave de equivalencia.
 * Lo que a Guatemala le sobra se reparte una sola vez: primero a las alertas y, dentro de cada grupo, al país al que
 * menos días le quedan.
 */
export function stockAlerts(inputs: readonly AlertInput[], hub: ReadonlyMap<string, HubStock>, today: string): StockAlert[] {
  const left = new Map<string, number>();
  for (const [k, h] of hub) left.set(k, hubSurplus(h));
  const cover = (i: AlertInput) => {
    const r = demand(i.row);
    return r > 0 ? (Math.max(0, i.row.stock) + Math.max(0, i.incoming)) / r : Infinity;
  };
  const out: StockAlert[] = [];
  /** Corre una regla sobre la lista y devuelve los que no la cumplieron. */
  const run = (list: readonly AlertInput[], rule: typeof stockAlert): AlertInput[] =>
    list.filter((i) => {
      const key = hubKeyOf(i);
      const a = rule(i, fedByHub(i.country) ? (left.get(key) ?? 0) : 0, today);
      if (!a) return true;
      if (a.transfer > 0) left.set(key, Math.max(0, (left.get(key) ?? 0) - a.transfer));
      out.push(a);
      return false;
    });
  run(run([...inputs].sort((a, b) => cover(a) - cover(b)), stockAlert), lowStock);
  return out.sort(byUrgency);
}

const RANK: Record<Urgency, number> = { very_urgent: 0, urgent: 1, low: 2 };

/** Muy urgentes primero; dentro de cada grupo, al que menos días le quedan contando lo que viene. */
export function byUrgency(a: StockAlert, b: StockAlert): number {
  const days = (x: StockAlert) => ((x.usable ?? x.stock) + x.incoming) / x.rate;
  return RANK[a.urgency] - RANK[b.urgency] || days(a) - days(b) || b.rate - a.rate;
}

const int = (n: number) => Math.round(n).toLocaleString("en-US");
const plural = (n: number, one: string, many: string) => `${int(n)} ${n === 1 ? one : many}`;

/** Lo privatizado sin uso, con su tienda: "50 u. de Vital Market". */
const idleText = (a: StockAlert) => (a.idle ?? []).map((x) => `${int(x.units)} u. de ${x.name ?? "una tienda"}`).join(" y ");

/** Qué hacer, en una frase: el traslado, el pedido, o apurar lo que viene. */
export function alertAction(a: StockAlert): string {
  const parts: string[] = [];
  if (a.urgency === "low") {
    // lo más rápido es lo que ya está en la bodega; sin origen marcado no se supone de dónde viene
    if (a.idle?.length) parts.push(`ver si se liberan ${idleText(a)}`);
    if (a.transfer > 0) parts.push(`trasladar ${int(a.transfer)} u. desde Guatemala`);
    if (a.order > 0) parts.push(`${a.originKnown ? ORIGIN[a.origin].verb : "reponer"} ${int(a.order)} u.`);
    return parts.length <= 1 ? parts.join("") : `${parts.slice(0, -1).join(", ")} y ${parts.at(-1)}`;
  }
  if (a.transfer > 0) parts.push(`trasladar ${int(a.transfer)} u. desde Guatemala`);
  if (a.order > 0) parts.push(`${ORIGIN[a.origin].verb} ${int(a.order)} u.`);
  if (!parts.length && a.gapDays !== null) return `apurar lo que viene: llega ${plural(a.gapDays, "día", "días")} después de agotarse`;
  return parts.join(" y ");
}

/** Por qué salió, en una línea: lo que hay, lo que viene y a qué ritmo se vende. */
export function alertDetail(a: StockAlert): string {
  const days = a.daysLeft < 1 ? "menos de 1 día" : plural(Math.floor(a.daysLeft), "día", "días");
  const coming = a.incoming > 0 ? ` · vienen ${int(a.incoming)} u.` : "";
  if (a.urgency === "low") {
    const usable = a.usable ?? a.stock;
    const waiting = a.pendingOrders > 0 ? ` · ${plural(a.pendingOrders, "pedido por despachar", "pedidos por despachar")}` : "";
    const quiet = a.idle?.length ? ` · privatizadas sin uso: ${idleText(a)}` : "";
    return `${usable <= 0 ? `Agotado · vendía ${int(a.rate)} u./día` : `${int(usable)} u. para ${days} · ${int(a.rate)} u./día`}${waiting}${coming}${quiet}`;
  }
  const have = a.soldOut ? `Agotado, ${plural(a.pendingOrders, "pedido esperando", "pedidos esperando")} · vendía ${int(a.rate)} u./día` : `${int(a.stock)} u. para ${days} · ${int(a.rate)} u./día`;
  return `${have}${coming} · punto de alerta ${int(a.point)} u. (${plural(a.pointDays, "día", "días")})`;
}

// ─── Las alertas guardadas (tabla stock_alerts) ───

export type AlertStatus = "open" | "confirmed" | "dismissed" | "resolved";

/** Una alerta como queda guardada: la foto del cálculo y qué se hizo con ella. */
export type StoredAlert = {
  id: string;
  account_id: string;
  product_external_id: string;
  product_name: string;
  country: string;
  status: AlertStatus;
  urgency: Urgency;
  data: StockAlert;
  first_seen_at: string;
  last_seen_at: string;
  notified_at: string | null;
  reminded_at: string | null;
  /** la solicitud que nació al confirmarla */
  request_id: string | null;
  closed_at: string | null;
  closed_by: string | null;
  dismiss_reason: string | null;
};

/** Una entrada de al menos estas unidades cuenta como "recibió inventario" (los ajustes chicos de stock, no). */
export const MIN_RESTOCK = 20;

export type AlertSync = {
  /** alertas nuevas */
  open: StockAlert[];
  /** las que siguen abiertas, con los números de hoy */
  update: { id: string; alert: StockAlert }[];
  /** las abiertas que ya no hacen falta (entró inventario o bajó la venta) */
  resolve: string[];
};

/**
 * Qué hacer con las alertas calculadas hoy frente a las guardadas. Un producto no vuelve a alertar mientras su
 * solicitud siga abierta (ya se está atendiendo) ni, si se descartó, hasta que reciba inventario y se quede corto
 * otra vez. Descartar un "Por agotarse" no calla la alerta que venga si el producto se dispara.
 */
export function reconcileAlerts(
  computed: readonly StockAlert[],
  stored: readonly StoredAlert[],
  ctx: { restocks: (key: string) => readonly Restock[]; openRequests: ReadonlySet<string> },
): AlertSync {
  // la más reciente de cada producto (las resueltas no cuentan)
  const latest = new Map<string, StoredAlert>();
  for (const a of [...stored].filter((x) => x.status !== "resolved").sort((x, y) => Date.parse(y.first_seen_at) - Date.parse(x.first_seen_at))) {
    const key = productKey(a.account_id, a.product_external_id);
    // una abierta siempre manda sobre una cerrada del mismo producto
    if (!latest.has(key) || (a.status === "open" && latest.get(key)!.status !== "open")) latest.set(key, a);
  }
  const out: AlertSync = { open: [], update: [], resolve: [] };
  const seen = new Set<string>();
  for (const alert of computed) {
    const key = productKey(alert.account_id, alert.external_id);
    seen.add(key);
    const prev = latest.get(key);
    if (prev?.status === "open") {
      out.update.push({ id: prev.id, alert });
    } else if (prev?.status === "confirmed" && prev.request_id && ctx.openRequests.has(prev.request_id)) {
      continue;
    } else if (prev?.status === "dismissed" && !(prev.urgency === "low" && alert.urgency !== "low") && !ctx.restocks(key).some((r) => r.units >= MIN_RESTOCK && Date.parse(r.at) > Date.parse(prev.closed_at ?? prev.last_seen_at))) {
      continue;
    } else {
      out.open.push(alert);
    }
  }
  for (const [key, a] of latest) if (a.status === "open" && !seen.has(key)) out.resolve.push(a.id);
  return out;
}

const MARK: Record<Urgency, string> = { very_urgent: "🔴 MUY URGENTE", urgent: "🟠 URGENTE", low: "🟡 POR AGOTARSE" };

/** El texto para el grupo interno de WhatsApp: qué falta y qué hacer, en pocas líneas. */
export function alertMessage(a: StockAlert, countryName: (c: string) => string = (c) => c): string {
  const stores = a.stores > 0 ? `\nLo venden ${plural(a.stores, "tienda", "tiendas")}${a.storeNames.length ? `: ${a.storeNames.slice(0, 3).join(", ")}` : ""}.` : "";
  return `${MARK[a.urgency]} · ${countryName(a.country)}\n${a.name}\n${alertDetail(a)}.${stores}\nQué hacer: ${alertAction(a).replace(/\.$/, "")}.`;
}

/** Todos los "Por agotarse" en un solo mensaje, por país. */
export function lowMessage(alerts: readonly StockAlert[], countryName: (c: string) => string = (c) => c): string {
  const places = [...new Set(alerts.map((a) => a.country))];
  const blocks = places.map((c) => `${countryName(c)}\n${alerts.filter((a) => a.country === c).map((a) => `• ${a.name}: ${alertDetail(a)}. Qué hacer: ${alertAction(a).replace(/\.$/, "")}.`).join("\n")}`);
  return `${MARK.low}\n\n${blocks.join("\n\n")}`;
}

// ─── Avisos de las muy urgentes ───

const HOUR = 3_600_000;

/**
 * A cuáles alertas abiertas les toca correo: las muy urgentes que todavía no se avisaron (nuevas) y las que se
 * avisaron hace 24 horas o más y siguen sin que nadie las confirme o las descarte (repetición).
 */
export function dueNotices(open: readonly StoredAlert[], now: number): { fresh: StoredAlert[]; remind: StoredAlert[] } {
  const very = open.filter((a) => a.status === "open" && a.urgency === "very_urgent");
  return {
    fresh: very.filter((a) => !a.notified_at),
    remind: very.filter((a) => a.notified_at && now - Date.parse(a.reminded_at ?? a.notified_at) >= STOCK_ALERT.repeatHours * HOUR),
  };
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * El correo de las muy urgentes: una línea por producto con lo que hay, quién lo vende y qué hacer, el enlace a
 * Solicitudes y, al final, el mismo texto listo para pegar en el grupo de WhatsApp.
 */
export function urgentAlertEmail(
  alerts: readonly StockAlert[], kind: "new" | "reminder", link: string, countryName: (c: string) => string = (c) => c,
): { subject: string; html: string; text: string } {
  const url = `${link.replace(/\/$/, "")}/requests?v=alertas`;
  const one = alerts[0];
  const what = alerts.length === 1 ? `${one.name} (${countryName(one.country)})` : `${alerts.length} productos`;
  const subject = kind === "new" ? `Inventario muy urgente · ${what}` : `Sigue sin respuesta · inventario muy urgente · ${what}`;
  const lead = kind === "new"
    ? `${alerts.length === 1 ? "Un producto que venden varias tiendas se está quedando" : "Estos productos que venden varias tiendas se están quedando"} sin existencia antes de que llegue una reposición.`
    : `${alerts.length === 1 ? "Esta alerta lleva" : "Estas alertas llevan"} más de ${STOCK_ALERT.repeatHours} horas abiertas y nadie las confirmó ni las descartó.`;
  const stores = (a: StockAlert) => (a.stores > 0 ? `Lo venden ${plural(a.stores, "tienda", "tiendas")}${a.storeNames.length ? `: ${a.storeNames.slice(0, 3).join(", ")}` : ""}.` : "");
  const html = `<!doctype html><html lang="es"><body style="margin:0;padding:0;background:#f6f8fa;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0a2540">
<div style="max-width:640px;margin:0 auto;padding:24px 16px">
<p style="margin:0 0 4px;font-size:13px;color:#5f6b7a">Miranova · Abastecimiento · Alertas de inventario</p>
<h1 style="margin:0 0 6px;font-size:22px;line-height:1.3">${kind === "new" ? "Inventario muy urgente" : "Alertas muy urgentes sin respuesta"}</h1>
<p style="margin:0 0 20px;font-size:14px;color:#425466">${esc(lead)}</p>
<div style="background:#ffffff;border:1px solid #e3e8ee;border-radius:10px;margin:0 0 16px;overflow:hidden">
${alerts.map((a, i) => `<div style="padding:12px 16px;${i ? "border-top:1px solid #eef1f4;" : ""}">
<p style="margin:0;font-size:12px;font-weight:600;color:#cd3d64">${esc(countryName(a.country))}</p>
<p style="margin:2px 0 0;font-size:14px;font-weight:600">${esc(a.name)}</p>
<p style="margin:2px 0 0;font-size:14px;color:#0a2540"><strong>Qué hacer: ${esc(alertAction(a))}</strong></p>
<p style="margin:2px 0 0;font-size:13px;color:#5f6b7a">${esc(alertDetail(a))}. ${esc(stores(a))}</p>
</div>`).join("\n")}
</div>
<p style="margin:20px 0 8px"><a href="${esc(url)}" style="display:inline-block;background:#635bff;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;padding:10px 16px;border-radius:8px">Confirmar o descartar las alertas</a></p>
<p style="margin:20px 0 6px;font-size:13px;font-weight:600;color:#425466">Para pegar en el grupo de WhatsApp</p>
<pre style="margin:0;padding:12px 14px;background:#ffffff;border:1px solid #e3e8ee;border-radius:10px;font-family:inherit;font-size:13px;line-height:1.45;white-space:pre-wrap;color:#0a2540">${esc(alerts.map((a) => alertMessage(a, countryName)).join("\n\n"))}</pre>
<p style="margin:16px 0 0;font-size:12px;color:#8792a2">Este aviso llega cuando una alerta pasa a muy urgente y se repite cada ${STOCK_ALERT.repeatHours} horas mientras nadie la confirme o la descarte.</p>
</div></body></html>`;
  const text = [
    kind === "new" ? "Inventario muy urgente" : "Alertas muy urgentes sin respuesta",
    lead,
    "",
    ...alerts.map((a) => alertMessage(a, countryName)),
    "",
    `Confirmar o descartar: ${url}`,
  ].join("\n");
  return { subject, html, text };
}
