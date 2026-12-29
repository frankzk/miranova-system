// Solicitudes: el recorrido de una solicitud de inicio a fin, en pasos. Cada paso es de alguien (Miranova, el
// laboratorio, la aduana, la bodega de Guatemala, quien despacha, la bodega de destino) y solo salen los que esa
// solicitud necesita. Con esto se dice en qué va y a quién le toca. Sin base de datos ni Next: sirve en servidor,
// cliente y pruebas.

import { dispatchesFrom, receivesAt, type Permission } from "./permissions.ts";
import { anyProduct, type ProductState } from "./product-specs.ts";
import { DIRECT_COUNTRIES } from "./production.ts";
import { FLOW, type FlowLeg, type RequestEvidence } from "./request-flow.ts";
import { isDecided, supplyKey, type SupplyState } from "./request-supply.ts";
import { requestLines, type RequestLine, type StoreRequest } from "./store-requests.ts";

const HUB = "GT";
/** Cómo se dice cuando le toca a la empresa. */
export const MIRANOVA = "Miranova";

export const STEPS = [
  { id: "request", label: "Solicitud", role: "miranova", pill: "Por repartir", tone: "accent" },
  { id: "product", label: "Producto", role: "miranova", pill: "Producto por definir", tone: "accent" },
  { id: "decide", label: "Cómo se atiende", role: "miranova", pill: "Por decidir", tone: "accent" },
  { id: "production", label: "Producción", role: "lab", pill: "En producción", tone: "info" },
  { id: "import", label: "Importación", role: "customs", pill: "En camino a Guatemala", tone: "info" },
  { id: "hub", label: "Recepción en Guatemala", role: "hub", pill: "Por recibir en Guatemala", tone: "info" },
  { id: "transfer", label: "Traslado", role: "dispatch", pill: "Por enviar", tone: "warning" },
  { id: "arrival", label: "Recepción en destino", role: "bodega", pill: "En camino al país", tone: "info" },
  { id: "entry", label: "Entrada a Drop", role: "miranova", pill: "Por ingresar en Drop", tone: "accent" },
] as const;
export type StepId = (typeof STEPS)[number]["id"];
export type StepRole = (typeof STEPS)[number]["role"];
export const stepInfo = (id: StepId) => STEPS.find((s) => s.id === id)!;

export type JourneyLine = RequestLine & {
  key: string;
  state: SupplyState | null;
  /** Con «Cómo se atiende» decidido y vigente. */
  decided: boolean;
  /** Es de antes de que existiera «Cómo se atiende», pero ya se envió: se siguió por el nombre del producto. */
  inferred: boolean;
  legs: FlowLeg[];
  /** Si ya se sabe exactamente qué producto es. */
  what: ProductState;
};

export type Journey = {
  lines: JourneyLine[];
  steps: { id: StepId; state: "done" | "now" | "next" }[];
  /** El paso en el que va; null si terminó, si está en espera o descartada. */
  current: StepId | null;
  /** Desde qué día está en ese paso (YYYY-MM-DD). */
  since: string | null;
  /** Falta decidir: los pasos de después no se saben todavía. */
  open_ended: boolean;
};

const rank = (r: Pick<StoreRequest, "status">) => FLOW.indexOf(r.status);
const shippedAll = (l: FlowLeg) => (l.country === HUB ? l.arrived : l.shipped) >= l.allocated;
const max = (days: (string | null | undefined)[]) => days.filter((d): d is string => !!d).map((d) => d.slice(0, 10)).sort().at(-1) ?? null;
const min = (days: (string | null | undefined)[]) => days.filter((d): d is string => !!d).map((d) => d.slice(0, 10)).sort()[0] ?? null;

/**
 * En qué va una solicitud. Un estado puesto a mano por un dueño (En tránsito o más adelante) da por hechos los pasos
 * anteriores, igual que en la lista. `product` dice de cada producto si ya existe o si falta definirlo.
 */
export function journeyOf(r: StoreRequest, supply: ReadonlyMap<string, SupplyState>, e: RequestEvidence | undefined, product: (name: string) => ProductState = anyProduct): Journey {
  const at = rank(r);
  const lines: JourneyLine[] = requestLines(r).map((l) => {
    const key = supplyKey(r.id, l.product);
    const state = supply.get(key) ?? null;
    const legs = (e?.legs ?? []).filter((x) => supplyKey(r.id, x.product) === key);
    const decided = isDecided(state ?? undefined);
    return { ...l, key, state, legs, decided, what: product(l.product), inferred: !decided && !state && (at >= FLOW.indexOf("in_progress") || (legs.length > 0 && legs.every(shippedAll))) };
  });
  const decided = lines.every((l) => l.decided || l.inferred);
  const states = lines.flatMap((l) => (l.decided ? [l.state!] : []));
  const lab = states.filter((s) => s.mode === "lab"), imp = states.filter((s) => s.mode === "import");
  const made = [...lab, ...imp];
  const legs = e?.legs ?? [];
  const away = legs.filter((l) => l.country !== HUB);
  const travels = lines.some((l) => Object.entries(l.byCountry).some(([c, n]) => c !== HUB && n > 0));
  const past = (s: StoreRequest["status"]) => at >= FLOW.indexOf(s);
  // lo que ya salió no tapa lo que el laboratorio o el proveedor todavía deben de una entrega incompleta
  const owes = (list: SupplyState[]) => list.some((s) => s.counted > 0 && s.dispatched < s.needed);
  const all: [StepId, boolean, boolean][] = [
    // paso, si esta solicitud lo tiene, si ya está hecho
    ["request", true, lines.every((l) => Object.values(l.byCountry).reduce((a, b) => a + b, 0) >= l.quantity) || past("in_progress")],
    ["product", true, lines.every((l) => l.what.ready || l.decided || l.inferred)],
    ["decide", true, decided],
    ["production", lab.length > 0, lab.every((s) => s.dispatched >= s.needed) || (past("in_progress") && !owes(lab))],
    ["import", imp.length > 0, imp.every((s) => s.dispatched >= s.needed) || past("in_progress")],
    ["hub", made.some((s) => s.needed > 0), made.every((s) => s.ready) || (past("in_progress") && !owes(made))],
    ["transfer", decided && travels, (away.length > 0 && away.every((l) => l.shipped >= l.allocated)) || past("in_progress")],
    ["arrival", decided && travels, (away.length > 0 && away.every((l) => l.arrived >= l.allocated)) || past("dest_verified")],
    ["entry", decided, (legs.length > 0 && legs.every((l) => l.entered >= l.allocated)) || past("done")],
  ];
  const has = all.filter(([, on]) => on);
  const stopped = r.status === "on_hold" || r.status === "dropped";
  const now = r.status === "done" ? -1 : has.findIndex(([, , done]) => !done);
  const steps = has.map(([id], i) => ({ id, state: r.status === "done" || now === -1 || i < now ? ("done" as const) : i === now && !stopped ? ("now" as const) : ("next" as const) }));
  const current = stopped || now === -1 ? null : has[now][0];
  const decidedOn = max(states.map((s) => s.link.decided_at));
  const hubOn = max([...states.map((s) => s.received_on), decidedOn]);
  const since: Record<StepId, string | null> = {
    request: r.requested_at,
    product: r.requested_at,
    decide: r.requested_at,
    production: decidedOn,
    import: decidedOn,
    hub: max(made.map((s) => s.dispatched_on)) ?? decidedOn,
    transfer: hubOn ?? r.requested_at,
    arrival: min(away.map((l) => (l.waiting_arrival.length ? l.waiting_since : null))) ?? hubOn,
    entry: min(legs.map((l) => (l.waiting_entry.length ? l.waiting_since : null))) ?? hubOn,
  };
  return { lines, steps, current, since: current ? since[current] : null, open_ended: !decided };
}

// ─── A quién le toca ───

export type StepPerson = { name: string; permissions: Permission[]; point_ids?: string[]; is_owner: boolean; active?: boolean };

const firstName = (name: string) => name.trim().split(/\s+/)[0];
const listNames = (names: string[]) => (names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} y ${names.at(-1)}`);

export type StepPlaces = {
  /** La bodega de Guatemala, el laboratorio de su orden y las bodegas de destino que faltan. */
  hub: { id: string; name: string } | null;
  lab: { id: string; name: string } | null;
  dests: { id: string; name: string }[];
  /** Países a los que falta enviar: a Honduras no despacha la persona de la bodega de Guatemala, sino Miranova. */
  away?: string[];
};

/**
 * Quién tiene que hacer un paso, por su nombre. Si su usuario todavía no existe, se dice el lugar ("Bodega Alex El
 * Salvador"). Al laboratorio siempre se le dice por su nombre.
 */
export function whoList(role: StepRole, users: readonly StepPerson[], places: StepPlaces): string[] {
  const active = users.filter((u) => u.active !== false);
  const uniq = (names: string[]) => [...new Set(names)];
  const at = (test: (u: StepPerson, id: string) => boolean, p: { id: string; name: string } | null, fallback: string): string[] => {
    if (!p) return [fallback];
    const names = uniq(active.filter((u) => test(u, p.id)).map((u) => firstName(u.name)));
    return names.length ? names : [p.name];
  };
  switch (role) {
    case "miranova": return [MIRANOVA];
    case "lab": return [places.lab?.name ?? "El laboratorio"];
    case "customs": {
      const names = uniq(active.filter((u) => !u.is_owner && u.permissions.includes("imports_customs")).map((u) => firstName(u.name)));
      return names.length ? names : ["Aduana"];
    }
    case "hub": return at(receivesAt, places.hub, "La bodega de Guatemala");
    case "dispatch": {
      const own = (places.away ?? []).filter((c) => DIRECT_COUNTRIES.includes(c)), rest = places.away?.length ? places.away.length - own.length : 1;
      return [...(rest ? at(dispatchesFrom, places.hub, "Quien despacha") : []), ...(own.length ? [MIRANOVA] : [])];
    }
    case "bodega": {
      const names = uniq(places.dests.flatMap((d) => at(receivesAt, d, d.name)));
      return names.length ? names : ["La bodega de destino"];
    }
  }
}

/** Lo mismo en una frase: "Mario y Alex". */
export function whoDoes(role: StepRole, users: readonly StepPerson[], places: StepPlaces): string {
  const names = whoList(role, users, places);
  return names.length > 3 ? "Las bodegas de destino" : listNames(names);
}

/** Días que un paso puede esperar antes de darse por atrasado, si no tiene una fecha prometida. */
export const STEP_DAYS: Record<StepId, number> = { request: 3, product: 3, decide: 3, production: 5, import: 30, hub: 1, transfer: 2, arrival: 7, entry: 1 };

/** ¿Va atrasado? Si tiene fecha prometida (de la orden, la importación o el traslado), cuando pasa; si no, por los días que lleva. */
export function stepLate(step: StepId, since: string | null, due: string | null, today: string): boolean {
  if (due && (step === "production" || step === "import" || step === "arrival")) return due.slice(0, 10) < today;
  return !!since && daysSince(since, today) > STEP_DAYS[step];
}

const daysSince = (since: string, today: string) => Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${since}T00:00:00Z`)) / 86_400_000);

/** "hoy", "hace 1 día", "hace 12 días". */
export function agoText(since: string | null, today: string): string {
  if (!since) return "";
  const d = daysSince(since, today);
  return !(d > 0) ? "hoy" : d === 1 ? "hace 1 día" : `hace ${d} días`;
}

// ─── Recordatorio por WhatsApp ───

const n = (v: number) => v.toLocaleString("en-US");
const daySay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("es-HN", { day: "numeric", month: "long", timeZone: "UTC" });

/**
 * El mensaje para pedirle a quien le toca su parte. A los de afuera no se les dice qué tienda lo pidió ni precios.
 * null: no hay a quién recordarle (le toca a Miranova).
 */
export function reminderText(step: StepId, who: string, ctx: {
  product: string;
  code: string | null;
  units: number;
  promised?: string | null;
  countries: { name: string; units: number }[];
}): string | null {
  const to = ctx.countries.map((c) => `${n(c.units)} u. a ${c.name}`);
  const where = to.length <= 1 ? to.join("") : `${to.slice(0, -1).join(", ")} y ${to.at(-1)}`;
  switch (step) {
    case "production":
      return `Hola, ${who}. ¿Cómo va la orden ${ctx.code ?? ""}? ${ctx.product}, ${n(ctx.units)} u.${ctx.promised ? `, prometida para el ${daySay(ctx.promised)}` : ""}. Cuando salga, regístrala en el panel con el lote y la foto de las cajas.`.replace(/ {2,}/g, " ").replace(" ?", "?");
    case "import":
      return `Hola, ${who}. ¿Cómo va la importación ${ctx.code ?? ""}? ${ctx.product}, ${n(ctx.units)} u.${ctx.promised ? `, con llegada estimada el ${daySay(ctx.promised)}` : ""}. Por favor actualiza su estado en el panel.`.replace(/ {2,}/g, " ").replace(" ?", "?");
    case "hub":
      return `Hola, ${who}. Va para la bodega: ${ctx.product}, ${n(ctx.units)} u. Cuando llegue, cuéntalo y sube la foto en «Mis recepciones».`;
    case "transfer":
      return `Hola, ${who}. Ya está todo junto para enviar ${ctx.product}: ${where}. Está en «Mis envíos», en «Por enviar».`;
    case "arrival":
      return `Hola, ${who}. Va en camino ${ctx.product}: ${where}. Cuando llegue, cuéntenlo y suban la foto y el comprobante en el panel.`;
    default: return null;
  }
}
