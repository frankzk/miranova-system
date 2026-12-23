// Rastreo público de Xpress (El Salvador): el único que dice si un paquete no entregado volvió. Drop corta
// su línea de tiempo en «No entregado» y Boxful no muestra las devoluciones de Xpress.
//   1. La página de rastreo de Boxful de la guía trae el enlace propio de Xpress, con un código de 64 letras.
//   2. Con ese código, Xpress da el historial: RETURN_REQUESTED («Devolución», viene de regreso) y RETURNED
//      («Devuelta», la entregó).
// Antes de fines de noviembre de 2026 Xpress marcaba RETURNED sin RETURN_REQUESTED, a veces varias veces y con
// la dirección del cliente: eso no prueba que haya vuelto. Solo cuenta como devuelta con los dos pasos.

export type XpressTrack = {
  status: string;
  /** fecha del último movimiento */
  status_at: string | null;
  /** «Devolución»: empezó el regreso */
  return_requested_at: string | null;
  /** «Devuelta»: con return_requested_at, la entregó; sin él, es una marca de antes que no prueba nada */
  returned_at: string | null;
  /** municipio a donde la devuelve (solo si va de regreso: si no, sería la dirección del cliente) */
  return_place: string | null;
};

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Obj) : null);
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/** Solo las guías de Xpress: "c807 Xpress" es otra paquetera, con otros números y sin este rastreo. */
export const isXpress = (carrier: string | null | undefined): boolean => carrier?.trim().toLowerCase() === "xpress";

const TOKEN = /^[0-9a-f]{64}$/;
export const isXpressToken = (v: unknown): v is string => typeof v === "string" && TOKEN.test(v);

/** El código de Xpress en la página de rastreo de Boxful (dentro de JSON con las comillas escapadas). */
export function xpressToken(html: string): string | null {
  return html.replaceAll("\\", "").match(/"courierTrackingUrl":"https:\/\/xpress\.facilitoerp\.com\/public\/tnt\/track\/([0-9a-f]{64})"/)?.[1] ?? null;
}

/** Respuesta de tnt.tracking.getByToken → historial de la guía. null: Xpress ya no reconoce el código. */
export function parseXpress(json: unknown): XpressTrack | null {
  const data = obj(obj(obj(Array.isArray(json) ? json[0] : null)?.result)?.data);
  const body = obj(data?.json) ?? data;
  if (!body || typeof body.valid !== "boolean") throw new Error("Xpress respondió algo que no se reconoce.");
  if (!body.valid) return null;
  const shipment = obj(body.shipment);
  const status = text(shipment?.status);
  if (!shipment || !status) throw new Error("Xpress respondió algo que no se reconoce.");

  const logs = (Array.isArray(shipment.statusLogs) ? shipment.statusLogs : [])
    .map((l) => ({ status: text(obj(l)?.status), ms: Date.parse(text(obj(l)?.createdAt) ?? "") }))
    .filter((l): l is { status: string; ms: number } => !!l.status && !Number.isNaN(l.ms))
    .sort((a, b) => a.ms - b.ms);
  const last = (s: string) => logs.findLast((l) => l.status === s)?.ms ?? null;
  const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());

  // si al final la entregó, no hubo regreso
  const delivered = status === "DELIVERED";
  const requested = delivered ? null : last("RETURN_REQUESTED");
  const back = delivered ? null : last("RETURNED");
  return {
    status,
    status_at: iso(logs.at(-1)?.ms ?? null),
    return_requested_at: iso(requested),
    returned_at: iso(back !== null && (requested === null || back >= requested) ? back : null),
    return_place: requested === null ? null : text(obj(shipment.recipient)?.municipality),
  };
}

const LABELS: Record<string, string> = {
  CREATED: "creada", PICKED_UP: "recolectada", IN_WAREHOUSE: "en su bodega", IN_TRANSIT: "en ruta", INCIDENT: "con incidencia",
  COORDINATING: "coordinando", MANAGING: "en gestión", DELIVERED: "entregada", RETURN_REQUESTED: "de regreso", RETURNED: "devuelta",
};
export const xpressStatusLabel = (status: string): string => LABELS[status] ?? status.toLowerCase().replaceAll("_", " ");
