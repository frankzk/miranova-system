// Solicitudes: qué tiene que haber pasado para que una solicitud esté en cada estado. El estado ya no se cambia
// "porque sí": cada paso pide lo que de verdad ocurrió en el panel (la orden de producción o la importación, la
// recepción en Guatemala, el traslado enviado con su manifiesto, foto y costo, la llegada contada por la bodega
// y la entrada a Drop). Con eso mismo las solicitudes avanzan solas. Sin base de datos ni Next: sirve en
// servidor, cliente y pruebas.

import { isDecided, supplyKey, type SupplyState } from "./request-supply.ts";
import { norm, requestLines, type RequestStatus, type StoreRequest } from "./store-requests.ts";

/** País donde llega lo importado y se fabrica lo maquilado (lib/transfers.ts HUB_COUNTRY). */
const HUB = "GT";

/** El recorrido, en orden. "En espera" y "Descartada" quedan fuera: se ponen a mano, con su motivo. */
export const FLOW: readonly RequestStatus[] = ["pending", "lab_requested", "gt_received", "in_progress", "dest_verified", "done"];
const rank = (s: RequestStatus) => FLOW.indexOf(s);

/**
 * Algo que se mueve en el panel y sirve de prueba para una solicitud: una línea de un traslado, una entrega del
 * laboratorio a la bodega de Guatemala (o la orden, si todavía no entrega) o un producto de una importación.
 */
export type FlowShipment = {
  /** "TR-2026-021", "OP-2026-001 · entrega 2", "IM-2026-004". */
  code: string;
  kind: "transfer" | "lab" | "import";
  product: string;
  /** A qué país llega. */
  country: string;
  /** Dónde se recibe, para decir qué falta: "Bodega Alex El Salvador". */
  place: string;
  units: number;
  /** Clave exacta del reparto si el traslado se armó desde "Por enviar" ("req:<solicitud>:<producto>:<país>"). */
  source: string | null;
  /**
   * - ordered: pedido, todavía sin salir (orden de producción sin entregar, importación sin embarcar).
   * - preparing: traslado armado, sin marcar como enviado.
   * - transit: ya salió (un traslado solo sale con manifiesto, foto de la carga y costo con comprobante).
   * - arrived: la bodega registró su conteo.
   * - entered: ya está en Drop (o esa bodega no abastece a Drop y con contarlo termina).
   */
  stage: "ordered" | "preparing" | "transit" | "arrived" | "entered";
  /** Día en que se movió por última vez (YYYY-MM-DD): lo anterior a la solicitud no cuenta para ella. */
  date: string | null;
  /** La orden de producción o la importación de donde sale (también en un traslado directo del laboratorio). */
  ref?: string | null;
  /** Unidades buenas que contó la bodega (null: todavía no cuenta). */
  good?: number | null;
};

/** Un producto de la solicitud para un país, con lo que ya tiene cubierto. */
export type FlowLeg = {
  product: string;
  country: string;
  allocated: number;
  /** Unidades que ya salieron, que la bodega ya contó y que ya están en Drop. */
  shipped: number;
  arrived: number;
  entered: number;
  /** De lo que ya llegó, las unidades buenas que contó la bodega (sin lo que faltó o llegó dañado). */
  good: number;
  /** Los traslados que ya salieron con lo suyo ("TR-2026-021"). */
  codes: string[];
  /** Traslados armados sin enviar que la cubrirían ("TR-2026-021"). */
  preparing: string[];
  /** En camino, falta que la bodega registre su llegada ("TR-2026-021 → Bodega Alex El Salvador"). */
  waiting_arrival: string[];
  /** Contado por la bodega, falta ingresarlo en Drop. */
  waiting_entry: string[];
  /** Desde cuándo se espera lo que sigue (YYYY-MM-DD): lo más viejo que va en camino o que falta ingresar en Drop. */
  waiting_since: string | null;
};

export type RequestEvidence = {
  legs: FlowLeg[];
  /** Unidades pedidas que no tienen país (varios países y sin reparto). */
  unallocated: number;
  /** Órdenes de producción o importaciones con alguno de sus productos ("OP-2026-001"). */
  ordered: string[];
  /** Ya está en Guatemala lo que hace falta (con «Cómo se atiende» decidido: todo junto). */
  hub_received: boolean;
};

const tokens = (s: string) => new Set(norm(s).split(/[^a-z0-9ñ]+/).filter((t) => t.length > 1));

/**
 * ¿Es el mismo producto? El mismo nombre (sin mayúsculas ni tildes), uno contenido en el otro ("Ethiopian Black
 * Seed Oil" y "SUPER HUMAN Ethiopian Black Seed Oil") o nombres que comparten casi todas sus palabras.
 */
export function sameProduct(a: string, b: string): boolean {
  if (norm(a) === norm(b)) return true;
  const x = tokens(a), y = tokens(b);
  if (!x.size || !y.size) return false;
  let both = 0;
  for (const t of x) if (y.has(t)) both++;
  const small = Math.min(x.size, y.size);
  return both === small || both / (x.size + y.size - both) >= 0.6;
}

const sourceOf = (requestId: string, product: string, country: string) => `req:${requestId}:${norm(product)}:${country}`;
const moved = (s: FlowShipment) => s.stage === "transit" || s.stage === "arrived" || s.stage === "entered";

/**
 * La prueba de cada solicitud. Lo que salió en un traslado armado desde "Por enviar" es de su solicitud (clave
 * exacta); lo demás se reparte por nombre de producto y país, de la solicitud más vieja a la más nueva, sin
 * contar dos veces la misma unidad y sin usar lo que se movió antes de que existiera la solicitud.
 *
 * `supply`: los productos que ya tienen decidido cómo se atienden (lib/request-supply.ts). Para esos, lo pedido y
 * lo recibido en Guatemala sale de su orden o su importación, no del parecido del nombre.
 */
export function flowEvidence(requests: readonly StoreRequest[], shipments: readonly FlowShipment[], supply: ReadonlyMap<string, SupplyState> = new Map()): Map<string, RequestEvidence> {
  const out = new Map<string, RequestEvidence>();
  // lo que queda sin asignar de cada movimiento que no es de una solicitud en particular
  const left = shipments.map((s) => (s.source?.startsWith("req:") ? 0 : s.units));
  // lo de una orden o una importación que ya es de una solicitud no lo puede tomar otra por el nombre; lo que el
  // laboratorio mandó directo a otro país queda apartado para la suya
  const direct = new Map<string, { shipment: FlowShipment; units: number }[]>();
  for (const [key, st] of supply) {
    const ref = st.link.lab_purchase_id ?? st.link.import_id;
    if (st.cancelled || !ref) continue;
    const reserve = (units: number, of: (s: FlowShipment) => boolean, take?: (shipment: FlowShipment, units: number) => void) => {
      shipments.forEach((s, i) => {
        const n = Math.min(left[i], units);
        if (n <= 0 || s.ref !== ref || !of(s)) return;
        left[i] -= n;
        units -= n;
        take?.(s, n);
      });
    };
    reserve(st.needed, (s) => s.kind !== "transfer");
    for (const [country, units] of Object.entries(st.direct)) {
      const k = `${key}|${country}`;
      reserve(units, (s) => s.kind === "transfer" && s.country === country && moved(s), (shipment, n) => direct.set(k, [...(direct.get(k) ?? []), { shipment, units: n }]));
    }
  }
  const order = [...requests].filter((r) => r.status !== "dropped" && r.status !== "on_hold")
    .sort((a, b) => a.requested_at.localeCompare(b.requested_at) || a.created_at.localeCompare(b.created_at));
  for (const r of order) {
    const legs: FlowLeg[] = [];
    let unallocated = 0;
    const ordered = new Set<string>();
    const hub: { decided: boolean; ok: boolean }[] = [];
    for (const m of requestLines(r)) {
      unallocated += Math.max(0, m.quantity - Object.values(m.byCountry).reduce((a, b) => a + b, 0));
      const st = supply.get(supplyKey(r.id, m.product));
      const own = isDecided(st) ? st : null;
      if (own) {
        if (own.code) ordered.add(own.code);
        hub.push({ decided: true, ok: own.ready });
      } else {
        // lo pedido y lo recibido en Guatemala: basta con que exista algo de ese producto que no sea anterior a la solicitud
        let ok = false;
        for (const s of shipments) {
          if (s.kind === "transfer" || !sameProduct(m.product, s.product)) continue;
          if (s.stage !== "ordered" && s.date && s.date < r.requested_at) continue;
          ordered.add(s.code.split(" · ")[0]);
          if (s.country === HUB && (s.stage === "arrived" || s.stage === "entered")) ok = true;
        }
        hub.push({ decided: false, ok });
      }
      for (const [country, allocated] of Object.entries(m.byCountry)) {
        if (!(allocated > 0)) continue;
        const leg: FlowLeg = { product: m.product, country, allocated, shipped: 0, arrived: 0, entered: 0, good: 0, codes: [], preparing: [], waiting_arrival: [], waiting_entry: [], waiting_since: null };
        // lo de Guatemala no viaja: lo que ya había más lo que va llegando de su orden o su importación
        if (own && country === HUB) {
          const had = own.fromHub[HUB] ?? 0, made = own.made[HUB] ?? 0;
          leg.arrived = leg.shipped = leg.good = had + Math.min(made, own.received);
          leg.entered = had + Math.min(made, own.entered);
          if (leg.entered < leg.arrived) {
            if (own.code) leg.waiting_entry.push(`${own.code} → la bodega de Guatemala`);
            leg.waiting_since = own.received_on;
          }
          legs.push(leg);
          continue;
        }
        const key = sourceOf(r.id, m.product, country);
        let need = allocated;
        const take = (s: FlowShipment, units: number) => {
          if (!(units > 0)) return;
          const label = `${s.code} → ${s.place}`;
          if (s.stage === "preparing") {
            if (!leg.preparing.includes(s.code)) leg.preparing.push(s.code);
            return;
          }
          if (!moved(s)) return;
          leg.shipped += units;
          if (!leg.codes.includes(s.code)) leg.codes.push(s.code);
          if (s.stage !== "transit") leg.good += s.good == null ? units : Math.max(0, units - Math.max(0, s.units - s.good));
          if (s.stage === "transit" && !leg.waiting_arrival.includes(label)) leg.waiting_arrival.push(label);
          if (s.stage === "arrived" || s.stage === "entered") leg.arrived += units;
          if (s.stage === "arrived" && !leg.waiting_entry.includes(label)) leg.waiting_entry.push(label);
          if (s.stage === "entered") leg.entered += units;
          else if (s.date && (!leg.waiting_since || s.date < leg.waiting_since)) leg.waiting_since = s.date;
        };
        // primero lo que es suyo (armado desde "Por enviar" con su clave)
        shipments.forEach((s) => {
          if (s.source !== key) return;
          take(s, s.units);
          if (moved(s)) need -= s.units;
        });
        for (const d of direct.get(`${supplyKey(r.id, m.product)}|${country}`) ?? []) {
          take(d.shipment, d.units);
          need -= d.units;
        }
        // después, lo que se movió de ese producto a ese país sin ser de otra solicitud (lo que sale por el reparto de
        // una orden no es de una solicitud que ya tiene decidido de dónde sale lo suyo)
        shipments.forEach((s, i) => {
          if (own && s.source?.startsWith("lab:")) return;
          if (need <= 0 || left[i] <= 0 || s.stage === "ordered" || s.country !== country || !sameProduct(m.product, s.product)) return;
          if (s.date && s.date < r.requested_at) return;
          const units = Math.min(left[i], need);
          take(s, units);
          if (moved(s)) {
            left[i] -= units;
            need -= units;
          }
        });
        legs.push(leg);
      }
    }
    // con algo decidido, tiene que estar todo junto; si nada está decidido, basta con que haya llegado algo de lo suyo
    const hub_received = hub.some((h) => h.decided) ? hub.every((h) => h.ok) : hub.some((h) => h.ok);
    out.set(r.id, { legs, unallocated, ordered: [...ordered], hub_received });
  }
  return out;
}

const n = (v: number) => v.toLocaleString("en-US");
const list = (items: string[]) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join("; ")} y ${items.at(-1)}`);

/** Lo que le falta a una solicitud para un estado, antes de decirlo con palabras. */
type Missing =
  | { kind: "order" | "hub" | "allocate" | "empty" | "hub_only" }
  | { kind: "send"; legs: FlowLeg[] }
  | { kind: "arrival" | "entry"; legs: FlowLeg[]; waiting: string[] };

function missingFor(status: RequestStatus, e: RequestEvidence): Missing | null {
  if (status === "pending" || status === "dropped" || status === "on_hold") return null;
  if (status === "lab_requested") return e.ordered.length ? null : { kind: "order" };
  if (status === "gt_received") return e.hub_received ? null : { kind: "hub" };
  const away = e.legs.filter((l) => l.country !== HUB);
  if (!e.legs.length) return { kind: e.unallocated > 0 ? "allocate" : "empty" };
  if (status === "in_progress" && !away.length) return { kind: "hub_only" };
  const unsent = away.filter((l) => l.shipped < l.allocated);
  if (unsent.length) return { kind: "send", legs: unsent };
  if (status === "in_progress") return null;
  const notArrived = e.legs.filter((l) => l.arrived < l.allocated);
  if (notArrived.length) return { kind: "arrival", legs: notArrived, waiting: [...new Set(notArrived.flatMap((l) => l.waiting_arrival))] };
  if (status === "dest_verified") return null;
  const notEntered = e.legs.filter((l) => l.entered < l.allocated);
  if (notEntered.length) return { kind: "entry", legs: notEntered, waiting: [...new Set(notEntered.flatMap((l) => l.waiting_entry))] };
  return null;
}

/**
 * Lo que falta para poder poner una solicitud en ese estado (null: se puede), dicho completo. "Solicitado por el
 * cliente", "En espera" y "Descartada" no piden nada.
 */
export function statusBlock(status: RequestStatus, e: RequestEvidence, countryName: (c: string) => string = (c) => c): string | null {
  const m = missingFor(status, e);
  if (!m) return null;
  switch (m.kind) {
    case "order": return "Todavía no hay una orden de producción ni una importación para esta solicitud. Ábrela y elige cómo se atiende: el estado cambia solo.";
    case "hub": return "La bodega de Guatemala todavía no registra que recibió este producto (de una entrega del laboratorio o de una importación).";
    case "allocate": return "Primero reparte las unidades por país («Editar reparto»).";
    case "empty": return "La solicitud no tiene unidades para ningún país.";
    case "hub_only": return "Esta solicitud es solo para Guatemala: no pasa por traslado. Cuando la bodega de Guatemala la reciba pasa a «Recibido y verificado en destino».";
    case "send": {
      const what = list(m.legs.map((l) => `${n(l.allocated - l.shipped)} u. de ${l.product} a ${countryName(l.country)}${l.preparing.length ? ` (${l.preparing.join(", ")} está armado pero no ha salido)` : ""}`));
      return `Falta enviar ${what}. El traslado lo arma quien despacha y solo sale con su manifiesto, la foto de la carga y el costo con comprobante.`;
    }
    case "arrival":
      if (m.waiting.length) return `Falta que la bodega registre su llegada (su conteo con foto): ${list(m.waiting)}.`;
      return `Falta que la bodega de ${list([...new Set(m.legs.map((l) => countryName(l.country)))])} reciba y cuente ${list(m.legs.map((l) => `${n(l.allocated - l.arrived)} u. de ${l.product}`))}.`;
    case "entry":
      return m.waiting.length
        ? `Falta ingresar en Drop lo que ya contó la bodega: ${list(m.waiting)}. Se marca solo cuando Drop registra la entrada.`
        : `Falta ingresar en Drop ${list(m.legs.map((l) => `${n(l.allocated - l.entered)} u. de ${l.product} (${countryName(l.country)})`))}.`;
  }
}

/** Lo mismo en corto, para verlo debajo del estado en la lista. */
function briefBlock(m: Missing, countryName: (c: string) => string): string {
  const byCountry = (legs: FlowLeg[], left: (l: FlowLeg) => number) => {
    const sum = new Map<string, number>();
    for (const l of legs) sum.set(l.country, (sum.get(l.country) ?? 0) + left(l));
    const parts = [...sum.entries()].map(([c, units]) => `${n(units)} u. a ${countryName(c)}`);
    return parts.length <= 1 ? parts.join("") : `${parts.slice(0, -1).join(", ")} y ${parts.at(-1)}`;
  };
  const codes = (labels: string[]) => list(labels.map((x) => x.split(" → ")[0]).filter((x, i, all) => all.indexOf(x) === i));
  switch (m.kind) {
    case "order": return "Falta decidir cómo se atiende.";
    case "hub": return "Falta que la bodega de Guatemala lo reciba.";
    case "allocate": return "Falta repartir las unidades por país («Editar reparto»).";
    case "empty": return "Sin unidades para ningún país.";
    case "hub_only": return "Solo para Guatemala: no pasa por traslado.";
    case "send": {
      const armed = [...new Set(m.legs.flatMap((l) => l.preparing))];
      return `Falta enviar ${byCountry(m.legs, (l) => l.allocated - l.shipped)}.${armed.length ? ` ${list(armed)} ya ${armed.length === 1 ? "está armado" : "están armados"}, sin salir.` : ""}`;
    }
    case "arrival": return m.waiting.length ? `En camino: falta la llegada de ${codes(m.waiting)}.` : `Falta que lo reciba la bodega de ${list([...new Set(m.legs.map((l) => countryName(l.country)))])}.`;
    case "entry": return m.waiting.length ? `Falta ingresar en Drop lo de ${codes(m.waiting)}.` : "Falta ingresarlo en Drop.";
  }
}

/** El estado más avanzado del recorrido que la prueba sostiene (como mínimo, "Solicitado por el cliente"). */
export function reachable(e: RequestEvidence): RequestStatus {
  for (const s of [...FLOW].reverse()) if (!statusBlock(s, e)) return s;
  return "pending";
}

/**
 * El estado al que una solicitud debe avanzar sola (null: se queda como está). Solo hacia adelante y solo las
 * que siguen en el recorrido: las que están en espera, descartadas o ya ingresadas no se tocan.
 */
export function autoStatus(r: Pick<StoreRequest, "status">, e: RequestEvidence): RequestStatus | null {
  if (rank(r.status) < 0 || r.status === "done") return null;
  const target = reachable(e);
  return rank(target) > rank(r.status) ? target : null;
}

/** Qué falta para el siguiente paso, en corto, para verlo debajo del estado (null: nada que decir). */
export function nextStep(r: Pick<StoreRequest, "status">, e: RequestEvidence, countryName: (c: string) => string = (c) => c): string | null {
  const at = rank(r.status);
  if (at < 0 || r.status === "done") return null;
  if (e.unallocated > 0 && !e.legs.length) return briefBlock({ kind: "allocate" }, countryName);
  // si ya hay un traslado armado o enviado, lo que importa decir es eso, no la orden
  const moving = e.legs.some((l) => l.preparing.length > 0 || l.shipped > 0);
  for (const s of FLOW.slice(at + 1)) {
    // lo de solo Guatemala no pasa por "En tránsito"
    if (s === "in_progress" && e.legs.length > 0 && e.legs.every((l) => l.country === HUB)) continue;
    if (moving && (s === "lab_requested" || s === "gt_received")) continue;
    const m = missingFor(s, e);
    if (m) return briefBlock(m, countryName);
  }
  return null;
}

// ─── En espera ───

/** Por qué una solicitud queda en espera (no se descarta: se retoma cuando se resuelva). */
export const HOLD_REASONS = [
  { id: "supplier", label: "El proveedor no puede producirlo por ahora" },
  { id: "packaging", label: "Buscando envase" },
  { id: "requirement", label: "Falta un requerimiento extra" },
  { id: "testing", label: "Producto en testeo" },
  { id: "other", label: "Otro motivo" },
] as const;
export type HoldReason = (typeof HOLD_REASONS)[number]["id"];
export const isHoldReason = (v: unknown): v is HoldReason => HOLD_REASONS.some((h) => h.id === v);
export const holdLabel = (id: string | null | undefined) => HOLD_REASONS.find((h) => h.id === id)?.label ?? null;

/** "Buscando envase · el proveedor responde el lunes" (null si no está en espera o no tiene motivo). */
export function holdText(r: Pick<StoreRequest, "status" | "hold_reason" | "hold_note">): string | null {
  if (r.status !== "on_hold") return null;
  return [holdLabel(r.hold_reason), r.hold_note?.trim()].filter(Boolean).join(" · ") || null;
}

/** Valida el motivo de espera: hay que elegir uno; con "Otro motivo", la nota es obligatoria. */
export function cleanHold(input: { reason?: string; note?: string }): { ok: true; reason: HoldReason; note: string | null } | { ok: false; msg: string } {
  const reason = (input.reason ?? "").trim();
  if (!isHoldReason(reason)) return { ok: false, msg: "Elige por qué queda en espera." };
  const note = (input.note ?? "").trim().replace(/\s+/g, " ").slice(0, 300) || null;
  if (reason === "other" && !note) return { ok: false, msg: "Escribe el motivo." };
  return { ok: true, reason, note };
}
