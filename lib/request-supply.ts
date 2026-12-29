// Solicitudes: cómo se atiende cada producto pedido y la unión real con lo que lo cubre (la orden del laboratorio o
// la importación). La regla: se produce o se importa solo lo que falta, todo se junta en la bodega de Guatemala y
// recién con todo junto sale el traslado a su país. Sin base de datos ni Next: sirve en servidor, cliente y pruebas.

import { LAB_DESTINATIONS, type Distribution, type LabDestination, type LabPurchase } from "./lab-purchases.ts";
import { norm, requestLines, type StoreRequest } from "./store-requests.ts";

/** País donde se junta todo (lib/transfers.ts HUB_COUNTRY). */
const HUB = "GT";

export const SUPPLY_MODES = [
  { id: "lab", label: "Producir con el laboratorio" },
  { id: "import", label: "Importar" },
  { id: "stock", label: "Ya está todo en Guatemala" },
] as const;
export type SupplyMode = (typeof SUPPLY_MODES)[number]["id"];
export const isSupplyMode = (v: unknown): v is SupplyMode => SUPPLY_MODES.some((m) => m.id === v);

/** La decisión guardada: un producto de una solicitud, con lo que lo cubre. */
export type SupplyLink = {
  id: string;
  request_id: string;
  product_key: string;
  mode: SupplyMode;
  lab_purchase_id: string | null;
  import_id: string | null;
  /** Unidades que ya había en Guatemala. */
  hub_units: number;
  /** Unidades que cubre la orden o la importación. */
  units: number;
  decided_by: string | null;
  decided_at: string;
};

/** Lo que hace falta saber de una orden del laboratorio (lib/production-data.ts Order). */
export type SupplyOrder = Pick<LabPurchase, "id" | "product" | "status" | "qty_requested" | "distribution"> & {
  code?: string | null;
  /** `to_replace` y `replace_next`: lo que falta reponer y, de eso, lo que va en la siguiente orden. */
  progress: { complete: boolean; to_replace?: number; replace_next?: number };
  deliveries: readonly {
    qty: number;
    /** Con traslado: fue directo del laboratorio a otro país, sin pasar por Guatemala. */
    transfer_id: string | null;
    dest_point_id: string;
    dispatched_at: string;
    reception: { received: number; damaged: number; arrived_at: string } | null;
    /** Qué día se contó, si no fue el mismo en que llegó. */
    counted_on?: string | null;
    stocked_at: string | null;
    drop_seen_at?: string | null;
    /** De la entrega, lo que sigue a otro país sin contarse en Guatemala. */
    through_qty?: number;
  }[];
};

/** Lo que hace falta saber de una importación. */
export type SupplyImport = { id: string; code: string; status: string; eta?: string | null; arrived_at?: string | null };

/** Clave de un producto de una solicitud. */
export const supplyKey = (requestId: string, product: string) => `${requestId}|${norm(product)}`;

export type SupplyState = {
  link: SupplyLink;
  mode: SupplyMode;
  /** Código de lo que lo cubre ("OP-2026-001", "IMP-2026-012"); null si ya estaba en Guatemala. */
  code: string | null;
  product: string;
  /** Unidades pedidas y su reparto por país. */
  asked: number;
  byCountry: Record<string, number>;
  /** De cada país, lo que sale de lo que ya había en Guatemala y lo que sale de la orden o la importación. */
  fromHub: Record<string, number>;
  made: Record<string, number>;
  /** Unidades pedidas que nada cubre: la solicitud creció después de decidir. */
  short: number;
  /** Se canceló la orden o la importación: hay que decidir de nuevo. */
  cancelled: boolean;
  /** Unidades que el laboratorio ya mandó directo a otro país (con Raulito), sin pasar por Guatemala. */
  direct: Record<string, number>;
  /** Unidades de la orden o la importación que tienen que llegar a Guatemala, y en qué van. */
  needed: number;
  dispatched: number;
  /** De eso, lo que la bodega ya contó (haya llegado bien o no) y lo que llegó bueno. */
  counted: number;
  received: number;
  entered: number;
  /** De lo contado, lo que solo pasa por Guatemala y sigue a otro país: no se queda ahí. */
  through: number;
  /** Lo que faltó o llegó dañado y se va a reponer pronto: no detiene lo que sí llegó bueno. */
  owed: number;
  /** Ya se contó todo en Guatemala: recién ahora puede salir el traslado, con lo que llegó bueno. */
  ready: boolean;
  /** Días (YYYY-MM-DD) en que salió lo último hacia Guatemala y en que se contó lo último. */
  dispatched_on: string | null;
  received_on: string | null;
};

const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);
/** Lo que ya salió de una orden por su reparto ("lab:<orden>:<cuenta>"), directo o desde Guatemala. */
const labSent = (orderId: string, sent: ReadonlyMap<string, number>) => LAB_DESTINATIONS.reduce((s, d) => s + (sent.get(`lab:${orderId}:${d.id}`) ?? 0), 0);
const latest = (a: string | null, b: string) => (a && a > b ? a : b);
const clamp = (v: number, max: number) => Math.max(0, Math.min(v, max));

/** País de una cuenta del reparto ("miranova_hn" → "HN"). */
const countryOf = (account: string) => account.split("_").pop()!.toUpperCase();

/**
 * De lo que ya hay en Guatemala, cuánto le toca a cada país: primero Guatemala (no viaja) y después los países que
 * piden menos, para que los más posibles queden completos con lo que hay.
 */
export function splitHub(byCountry: Record<string, number>, units: number): Record<string, number> {
  const out: Record<string, number> = {};
  let left = units;
  const order = Object.entries(byCountry).filter(([, n]) => n > 0)
    .sort(([a, x], [b, y]) => Number(b === HUB) - Number(a === HUB) || x - y || a.localeCompare(b));
  for (const [c, n] of order) {
    const take = clamp(left, n);
    if (take > 0) out[c] = take;
    left -= take;
  }
  return out;
}

/** Lo que falta por país después de usar lo que ya hay en Guatemala: eso es lo que se produce o se importa. */
export function missingUnits(byCountry: Record<string, number>, hubUnits: number): Record<string, number> {
  const hub = splitHub(byCountry, hubUnits);
  return Object.fromEntries(Object.entries(byCountry).map(([c, n]) => [c, n - (hub[c] ?? 0)] as const).filter(([, n]) => n > 0));
}

/** En qué va una importación para lo que cubre (lib/imports.ts IMPORT_STATUSES). */
const IMPORT_SHIPPED = ["to_warehouse", "received", "in_drop", "closed"];
const IMPORT_RECEIVED = ["received", "in_drop", "closed"];
const IMPORT_ENTERED = ["in_drop", "closed"];

/** Lo que de una orden ya va para la bodega de Guatemala, lo que ya se contó, lo que llegó bueno y lo que ya entró a Drop. */
function orderPool(o: SupplyOrder): { dispatched: number; counted: number; received: number; entered: number; through: number } {
  const hub = o.deliveries.filter((d) => !d.transfer_id);
  const good = (d: (typeof hub)[number]) => (d.reception ? Math.max(0, d.reception.received - d.reception.damaged) : 0);
  const inDrop = (d: (typeof hub)[number]) => !!d.stocked_at || !!d.drop_seen_at;
  // completa (o dada por llegada, como las compras de antes): no falta nada, aunque la cuenta no dé exacta
  const done = o.progress.complete || o.status === "arrived";
  const counted = hub.filter((d) => d.reception);
  return {
    dispatched: done ? Infinity : hub.reduce((s, d) => s + d.qty, 0),
    counted: done ? Infinity : counted.reduce((s, d) => s + d.qty, 0),
    received: done ? Infinity : counted.reduce((s, d) => s + good(d), 0),
    through: counted.reduce((s, d) => s + (d.through_qty ?? 0), 0),
    entered: done && counted.every(inDrop) ? Infinity : counted.filter(inDrop).reduce((s, d) => s + good(d), 0),
  };
}

/** Los productos de una solicitud con su decisión, y los que todavía no tienen. */
type Claim = { link: SupplyLink; line: { product: string; quantity: number; byCountry: Record<string, number> } };

/**
 * En qué va lo que cubre a cada producto con decisión. Una orden puede cubrir varias solicitudes: lo que va llegando
 * se le asigna primero a la que se decidió antes. Las solicitudes descartadas (o un producto que ya no está en la
 * solicitud) sueltan sus unidades. `sent`: unidades enviadas por clave de reparto (lib/transfers.ts sentBySource): lo
 * que ya salió de la orden sin ser de una solicitud no está disponible para ella.
 */
export function supplyStates(input: {
  requests: readonly StoreRequest[];
  links: readonly SupplyLink[];
  orders: readonly SupplyOrder[];
  imports: readonly SupplyImport[];
  points: readonly { id: string; country: string }[];
  sent: ReadonlyMap<string, number>;
}): Map<string, SupplyState> {
  const out = new Map<string, SupplyState>();
  const byId = new Map(input.requests.map((r) => [r.id, r]));
  const claims: Claim[] = [];
  for (const link of input.links) {
    const r = byId.get(link.request_id);
    if (!r || r.status === "dropped") continue;
    const line = requestLines(r).find((l) => norm(l.product) === link.product_key);
    if (line) claims.push({ link, line });
  }
  claims.sort((a, b) => a.link.decided_at.localeCompare(b.link.decided_at) || a.link.id.localeCompare(b.link.id));
  const orderOf = new Map(input.orders.map((o) => [o.id, o]));
  const importOf = new Map(input.imports.map((i) => [i.id, i]));
  const country = new Map(input.points.map((p) => [p.id, p.country]));
  // de cada orden: lo que ya se asignó a las solicitudes anteriores (y lo que ya salió de Guatemala sin ser de ninguna)
  const taken = new Map<string, number>(), passing = new Map<string, number>();
  // y lo que fue directo del laboratorio a otro país, por entrega, que todavía no es de ninguna solicitud
  const direct = new Map<string, { country: string; day: string; left: number }[]>();
  for (const o of input.orders) {
    const list = o.deliveries.filter((d) => d.transfer_id).map((d) => ({ country: country.get(d.dest_point_id) ?? "", day: d.dispatched_at.slice(0, 10), left: d.qty }));
    direct.set(o.id, list);
    taken.set(o.id, Math.max(0, labSent(o.id, input.sent) - list.reduce((s, d) => s + d.left, 0)));
  }
  for (const { link, line } of claims) {
    const order = link.lab_purchase_id ? orderOf.get(link.lab_purchase_id) : undefined;
    const imp = link.import_id ? importOf.get(link.import_id) : undefined;
    const cancelled = link.mode === "lab" ? !order || order.status === "cancelled" : link.mode === "import" ? !imp || imp.status === "cancelled" : false;
    const fromHub = splitHub(line.byCountry, link.hub_units);
    const made: Record<string, number> = {};
    let left = link.units;
    for (const [c, n] of Object.entries(link.mode === "stock" ? {} : missingUnits(line.byCountry, link.hub_units))) {
      const take = clamp(left, n);
      if (take > 0) made[c] = take;
      left -= take;
    }
    const s: SupplyState = {
      link, mode: link.mode, code: order?.code ?? imp?.code ?? null, product: line.product, asked: line.quantity, byCountry: line.byCountry, fromHub, made,
      short: Math.max(0, line.quantity - sum(fromHub) - sum(made)), cancelled, direct: {}, needed: sum(made), dispatched: 0, counted: 0, received: 0, entered: 0, through: 0, owed: 0, ready: false,
      dispatched_on: null, received_on: null,
    };
    if (!cancelled) {
      if (order) {
        // solo lo que salió desde que la orden es de esta solicitud: lo de antes ya tenía otro destino
        for (const [c, n] of Object.entries(made)) {
          for (const d of direct.get(order.id) ?? []) {
            if (d.country !== c || d.day < link.decided_at.slice(0, 10)) continue;
            const take = clamp(d.left, n - (s.direct[c] ?? 0));
            if (!take) continue;
            s.direct[c] = (s.direct[c] ?? 0) + take;
            d.left -= take;
          }
        }
        s.needed -= sum(s.direct);
        const before = taken.get(order.id) ?? 0;
        const pool = orderPool(order);
        s.dispatched = clamp(pool.dispatched - before, s.needed);
        s.counted = clamp(pool.counted - before, s.needed);
        s.received = clamp(pool.received - before, s.counted);
        s.owed = clamp((order.progress.to_replace ?? 0) - (order.progress.replace_next ?? 0), s.counted - s.received);
        s.entered = clamp(pool.entered - before, s.needed);
        const passed = passing.get(order.id) ?? 0;
        s.through = clamp(pool.through - passed, Math.min(s.counted, Object.entries(made).reduce((a, [c, n]) => a + (c === HUB ? 0 : n - (s.direct[c] ?? 0)), 0)));
        passing.set(order.id, passed + s.through);
        taken.set(order.id, before + s.needed);
        for (const d of order.deliveries) {
          if (d.transfer_id) continue;
          s.dispatched_on = latest(s.dispatched_on, d.dispatched_at.slice(0, 10));
          if (d.reception) s.received_on = latest(s.received_on, (d.counted_on ?? d.reception.arrived_at).slice(0, 10));
        }
      } else if (imp) {
        s.dispatched = IMPORT_SHIPPED.includes(imp.status) ? s.needed : 0;
        s.counted = s.received = IMPORT_RECEIVED.includes(imp.status) ? s.needed : 0;
        s.entered = IMPORT_ENTERED.includes(imp.status) ? s.needed : 0;
        if (s.received) s.received_on = imp.arrived_at?.slice(0, 10) ?? null;
      }
      s.ready = s.short === 0 && s.counted >= s.needed;
    }
    out.set(supplyKey(link.request_id, line.product), s);
  }
  return out;
}

/** ¿Ya está decidido? Con una orden cancelada o unidades sin cubrir hay que decidir de nuevo. */
export const isDecided = (s: SupplyState | undefined): s is SupplyState => !!s && !s.cancelled && s.short === 0;

const n = (v: number) => v.toLocaleString("en-US");

/** Por qué todavía no puede salir su traslado (null: ya está todo junto en Guatemala). */
export function waitingText(s: SupplyState): string | null {
  if (s.cancelled) return `Se canceló ${s.code ?? "lo que la cubría"}: Miranova tiene que decidir de nuevo cómo se atiende`;
  if (s.short > 0) return `La solicitud cambió después de decidir: ${n(s.short)} u. no las cubre nada`;
  if (s.ready) return null;
  const hub = sum(s.fromHub);
  return `Faltan ${n(s.needed - s.counted)} de ${n(s.needed)} u. de ${s.code ?? "su orden"} en Guatemala${hub ? `; se juntan con las ${n(hub)} que ya hay` : ""}`;
}

/** Para quien despacha (externo): lo mismo, sin decir de la solicitud ni de la orden más de lo que le toca. */
export function publicWaitingText(s: SupplyState): string | null {
  if (s.ready && !s.cancelled) return null;
  if (s.cancelled || s.short > 0) return "Miranova está completando lo que falta";
  return `Faltan ${n(s.needed - s.counted)} u. por llegar a la bodega`;
}

/** Los países a los que se envía desde Guatemala. */
const awayUnits = (s: SupplyState) => Object.entries(s.byCountry).filter(([c]) => c !== HUB).map(([c, n]) => [c, Math.max(0, n - (s.direct[c] ?? 0))] as const);

/**
 * De lo que se pidió para otros países, lo que ya se puede enviar desde Guatemala. Lo que faltó o llegó dañado se le
 * descuenta primero a lo que se queda en Guatemala; si no alcanza, al país que pide más.
 */
export function sendable(s: SupplyState): Record<string, number> {
  const away = awayUnits(s);
  let lack = Math.max(0, away.reduce((a, [, n]) => a + n, 0) - sum(s.fromHub) - s.received);
  const out: Record<string, number> = {};
  for (const [c, n] of [...away].sort((a, b) => b[1] - a[1])) {
    const cut = Math.min(lack, n);
    out[c] = n - cut + (s.direct[c] ?? 0);
    lack -= cut;
  }
  return out;
}

/** Lo bueno que se queda en Guatemala de una solicitud, y lo que ya se da por entregado ahí (sin esperar lo que no se repone pronto). */
export function hubLeg(s: SupplyState): { arrived: number; good: number; entered: number } {
  const had = s.fromHub[HUB] ?? 0, made = s.made[HUB] ?? 0;
  const stays = (units: number) => had + clamp(units - s.through, made);
  if (!s.ready) return { arrived: stays(s.counted), good: stays(s.received), entered: stays(s.entered) };
  const away = Object.entries(s.made).filter(([c]) => c !== HUB).reduce((a, [c, n]) => a + Math.max(0, n - (s.direct[c] ?? 0)), 0);
  const good = clamp(s.received - away, made);
  // lo que se repone pronto sigue pendiente de entrar; lo demás no detiene la solicitud
  const entered = s.entered >= s.received ? made - Math.min(s.owed, made - good) : Math.min(good, s.entered);
  return { arrived: had + made, good: had + good, entered: had + entered };
}

// ─── La orden: lo que ya cubre y lo que le queda libre ───

const byOrder = (states: Iterable<SupplyState>, units: (s: SupplyState) => Record<string, number>) => {
  const out = new Map<string, Record<string, number>>();
  for (const s of states) {
    if (s.cancelled || !s.link.lab_purchase_id) continue;
    const c = out.get(s.link.lab_purchase_id) ?? {};
    for (const [country, n] of Object.entries(units(s))) c[country] = (c[country] ?? 0) + n;
    out.set(s.link.lab_purchase_id, c);
  }
  return out;
};
/** Unidades de cada orden que ya son de una solicitud, por país. */
export const claimsByOrder = (states: Iterable<SupplyState>) => byOrder(states, (s) => s.made);
/** De esas, las que el laboratorio ya mandó directo a su país. */
export const directByOrder = (states: Iterable<SupplyState>) => byOrder(states, (s) => s.direct);

/**
 * Unidades de una orden o una importación (`total`) que siguen libres: ni son de una solicitud (sin contar la de
 * `except`) ni salieron ya por el reparto de la orden.
 */
export function freeUnits(ref: string, total: number, states: Iterable<SupplyState>, sent: ReadonlyMap<string, number>, except?: string): number {
  let mine = 0, direct = 0;
  for (const s of states) {
    if (s.cancelled || (s.link.lab_purchase_id ?? s.link.import_id) !== ref) continue;
    direct += sum(s.direct);
    if (supplyKey(s.link.request_id, s.product) !== except) mine += sum(s.made);
  }
  return Math.max(0, total - mine - Math.max(0, labSent(ref, sent) - direct));
}

/** Cuentas de un país, con la de Miranova primero: de ahí se toman y ahí se suman las unidades de una solicitud. */
const accountsOf = (country: string): LabDestination[] =>
  LAB_DESTINATIONS.filter((d) => countryOf(d.id) === country).sort((a, b) => Number(b.id.startsWith("miranova_")) - Number(a.id.startsWith("miranova_"))).map((d) => d.id);

/** El reparto sin lo que ya es de una solicitud: lo suyo se envía por ella, no dos veces. */
export function unclaimedDistribution(distribution: Distribution, claimed: Record<string, number> | undefined): Distribution {
  const out: Distribution = { ...distribution };
  for (const [country, units] of Object.entries(claimed ?? {})) {
    let left = units;
    for (const a of accountsOf(country)) {
      const take = clamp(left, out[a] ?? 0);
      if (take > 0) out[a] = (out[a] ?? 0) - take;
      left -= take;
    }
  }
  return out;
}

/** El reparto de una orden nueva: lo que falta de la solicitud, por país. Lo que se pida de más queda sin repartir. */
export function distributionFor(missing: Record<string, number>): Distribution {
  const out: Distribution = {};
  for (const [country, units] of Object.entries(missing)) {
    const a = accountsOf(country)[0];
    if (a && units > 0) out[a] = units;
  }
  return out;
}

/**
 * El reparto de una orden que tiene que cubrir estas unidades por país. Si a un país le faltan, se toman primero de
 * lo que la orden tiene sin repartir y después del país que más tiene sin solicitud. `moved` dice lo que cambió.
 */
export function fitDistribution(order: Pick<LabPurchase, "qty_requested" | "distribution">, claimed: Record<string, number>): { distribution: Distribution; moved: { country: string; from: number; to: number }[] } {
  const next: Distribution = { ...order.distribution };
  const total = (country: string, d: Distribution) => accountsOf(country).reduce((s, a) => s + (d[a] ?? 0), 0);
  const countries = [...new Set(LAB_DESTINATIONS.map((d) => countryOf(d.id)))];
  const all = () => LAB_DESTINATIONS.reduce((s, d) => s + (next[d.id] ?? 0), 0);
  for (const [country, units] of Object.entries(claimed)) {
    const into = accountsOf(country)[0];
    let lack = units - total(country, next);
    if (!into || lack <= 0) continue;
    const add = (v: number) => {
      next[into] = (next[into] ?? 0) + v;
      lack -= v;
    };
    add(clamp(order.qty_requested - all(), lack));
    while (lack > 0) {
      const spare = countries.filter((c) => c !== country).map((c) => ({ c, free: total(c, next) - (claimed[c] ?? 0) })).sort((a, b) => b.free - a.free)[0];
      if (!spare || spare.free <= 0) break;
      let take = Math.min(spare.free, lack);
      const moved = take;
      for (const a of [...accountsOf(spare.c)].reverse()) {
        const v = clamp(take, next[a] ?? 0);
        next[a] = (next[a] ?? 0) - v;
        take -= v;
      }
      add(moved);
    }
  }
  for (const d of LAB_DESTINATIONS) if (!next[d.id]) delete next[d.id];
  const moved = countries.map((c) => ({ country: c, from: total(c, order.distribution), to: total(c, next) })).filter((m) => m.from !== m.to);
  return { distribution: next, moved };
}

/**
 * Lo que de una orden no puede salir directo del laboratorio a otro país, por cuenta: lo de una solicitud que se
 * completa con lo que ya hay en Guatemala (se junta allá) y lo que ya salió de Guatemala en su traslado.
 */
export function heldForHub(orderId: string, states: Iterable<SupplyState>, sent: ReadonlyMap<string, number>): Distribution {
  const out: Distribution = {};
  for (const s of states) {
    if (s.cancelled || s.link.lab_purchase_id !== orderId) continue;
    for (const [country, units] of Object.entries(s.made)) {
      const a = accountsOf(country)[0];
      if (!a || country === HUB) continue;
      const left = units - (s.direct[country] ?? 0);
      const viaHub = Math.max(0, (sent.get(`req:${s.link.request_id}:${s.link.product_key}:${country}`) ?? 0) - (s.fromHub[country] ?? 0));
      const held = sum(s.fromHub) > 0 ? left : Math.min(left, viaHub);
      if (held > 0) out[a] = (out[a] ?? 0) + held;
    }
  }
  return out;
}

// ─── Decidir ───

const whole = (v: string | undefined): number | null => {
  const raw = (v ?? "").trim().replace(/[,\s]/g, "");
  if (!raw) return 0;
  return /^\d+$/.test(raw) && Number.isSafeInteger(Number(raw)) ? Number(raw) : null;
};

export type SupplyDecision =
  | { mode: "stock"; hub_units: number; units: 0 }
  | { mode: "import"; hub_units: number; units: number; join: string | null; eta: string | null }
  | { mode: "lab"; hub_units: number; units: number; join: string };

/**
 * Valida cómo se atiende un producto de una solicitud. Producirlo en una orden nueva va aparte, con sus demás
 * productos (lib/order-draft.ts); aquí solo se suma a una que ya está abierta. `free`: unidades libres de la orden o la importación a la que se quiere sumar (null: ya no está abierta).
 */
export function cleanDecision(
  input: { mode?: string; hub_units?: string; join?: string; eta?: string },
  line: { product: string; quantity: number; byCountry: Record<string, number> },
  ctx: { free: (orderId: string) => number | null },
): { ok: true; row: SupplyDecision } | { ok: false; msg: string } {
  if (!isSupplyMode(input.mode)) return { ok: false, msg: "Elige cómo se atiende." };
  if (sum(line.byCountry) < line.quantity) return { ok: false, msg: "Primero reparte las unidades por país: sin eso no se sabe cuánto va a cada uno." };
  if (input.mode === "stock") return { ok: true, row: { mode: "stock", hub_units: line.quantity, units: 0 } };
  const hub = whole(input.hub_units);
  if (hub === null) return { ok: false, msg: "Escribe cuántas hay en Guatemala con un número entero (0 si no hay)." };
  if (hub >= line.quantity) return { ok: false, msg: `Escribe menos de las ${n(line.quantity)} pedidas. Si ya están todas, elige «Ya está todo en Guatemala».` };
  const units = line.quantity - hub;
  const day = (v: string | undefined) => (v ?? "").trim() || null;
  const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
  const join = (input.join ?? "").trim();
  if (join && join !== "new") {
    const [that, fresh] = input.mode === "lab" ? ["esa orden", "una orden nueva"] : ["esa importación", "una importación nueva"];
    const free = ctx.free(join);
    if (free === null) return { ok: false, msg: `${that[0].toUpperCase()}${that.slice(1)} ya no está abierta. Recarga la página.` };
    if (free < units) return { ok: false, msg: `A ${that} le quedan ${n(free)} u. sin solicitud y aquí faltan ${n(units)}. Crea ${fresh} o súbele la cantidad a esa.` };
    return { ok: true, row: input.mode === "lab" ? { mode: "lab", hub_units: hub, units, join } : { mode: "import", hub_units: hub, units, join, eta: null } };
  }
  if (input.mode === "lab") return { ok: false, msg: "Elige la orden a la que se suma o crea una nueva con sus productos." };
  const eta = day(input.eta);
  if (eta && !isDay(eta)) return { ok: false, msg: "Revisa la fecha estimada de llegada." };
  return { ok: true, row: { mode: "import", hub_units: hub, units, join: null, eta } };
}
