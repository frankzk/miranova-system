// Órdenes › Despachos a bodegas: el reporte de órdenes por despachar que se manda a cada grupo de WhatsApp
// de bodega a las 8:00 a. m. y a las 2:00 p. m. Una tarjeta por bodega (país + quién despacha, según Drop:
// Boxful o la bodega propia), con sus órdenes (Orden, Fecha, Guía), el mensaje listo para pegar y las
// filas del Excel. Sin base de datos ni Next, para probarlo.

import { countryByCode } from "./countries.ts";
import { dispatchDelayHours } from "./status.ts";
import { isWarehouse, WAREHOUSES, type Warehouse, type WarehousePoint } from "./warehouses.ts";

export type DispatchOrder = {
  external_id: string;
  ordered_at: string | null;
  tracking_number: string | null;
  status_code: string | null;
  warehouse: string | null;
  country: string;
  timezone: string;
};

export type DispatchLine = { orden: string; fecha: string | null; guia: string | null; late: boolean };

export type DispatchGroup = {
  /** "SV-vendor", "HN-boxful" (o "HN-none" si Drop no dijo la bodega). */
  key: string;
  country: string;
  warehouse: Warehouse | null;
  name: string;
  lines: DispatchLine[];
  without_guide: number;
  late: number;
  message: string;
};

const countryName = (c: string) => countryByCode(c)?.name ?? c;
const keyOf = (country: string, warehouse: Warehouse | null) => `${country}-${warehouse ?? "none"}`;

/**
 * Nombre de la bodega: la de Compras › Traslados › Bodegas de ese país marcada con ese tipo; sin una sola,
 * el genérico con el país ("Boxful Honduras").
 */
export function bodegaName(points: readonly WarehousePoint[], warehouse: Warehouse | null, country: string): string {
  if (!warehouse) return `Bodega sin identificar ${countryName(country)}`;
  const own = points.filter((p) => p.active && p.drop_warehouse === warehouse && p.country === country);
  return own.length === 1 ? own[0].name : `${WAREHOUSES.find((w) => w.id === warehouse)!.label} ${countryName(country)}`;
}

/** "2026-12-09" en la zona de la cuenta. */
export function localDay(iso: string | null, tz: string): string | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(t));
}

const WEEKDAYS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

/** "mié 9 dic, 8:05 a. m." en hora de Centroamérica. */
export function cutLabel(now: number, tz = "America/Tegucigalpa"): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date(now))
      .map((x) => [x.type, x.value]),
  );
  const y = Number(p.year), m = Number(p.month), d = Number(p.day), h = Number(p.hour) % 24;
  const wd = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${wd} ${d} ${MONTHS[m - 1]}, ${h12}:${p.minute} ${h < 12 ? "a. m." : "p. m."}`;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Mensaje para pegar en el grupo de la bodega. */
export function dispatchMessage(name: string, lines: DispatchLine[], cut: string): string {
  const head = `*Órdenes por despachar — ${name}*`;
  if (!lines.length) return `${head}\n${cut}\nNo hay órdenes por despachar.`;
  const missing = lines.filter((l) => !l.guia).length;
  const summary = `${cut} · ${plural(lines.length, "orden", "órdenes")}${missing ? ` (${missing} sin guía)` : ""}`;
  const rows = lines.map((l) => `${l.orden} | ${l.fecha ?? "—"} | ${l.guia ?? "sin guía"}`);
  return [head, summary, "", "Orden | Fecha | Guía", ...rows].join("\n");
}

/**
 * Un reporte por bodega. Salen siempre las bodegas conocidas (Boxful en cada país con cuenta de Drop y las
 * bodegas propias marcadas en Traslados), aunque no tengan órdenes, y cualquier otra que tenga órdenes.
 * Las órdenes van de la más nueva a la más vieja, como el Excel que se mandaba a mano.
 */
export function buildDispatchReport(
  orders: readonly DispatchOrder[],
  opts: { countries: readonly string[]; points: readonly WarehousePoint[]; now: number },
): DispatchGroup[] {
  const groups = new Map<string, { country: string; warehouse: Warehouse | null; orders: DispatchOrder[] }>();
  const ensure = (country: string, warehouse: Warehouse | null) => {
    const k = keyOf(country, warehouse);
    let g = groups.get(k);
    if (!g) groups.set(k, (g = { country, warehouse, orders: [] }));
    return g;
  };
  for (const c of opts.countries) {
    ensure(c, "boxful");
    if (opts.points.some((p) => p.active && p.country === c && p.drop_warehouse === "vendor")) ensure(c, "vendor");
  }
  for (const o of orders) ensure(o.country, isWarehouse(o.warehouse) ? o.warehouse : null).orders.push(o);

  const cut = cutLabel(opts.now);
  return [...groups.values()]
    .map((g) => {
      const name = bodegaName(opts.points, g.warehouse, g.country);
      const sorted = [...g.orders].sort((a, b) => (b.ordered_at ?? "").localeCompare(a.ordered_at ?? "") || b.external_id.localeCompare(a.external_id));
      const lines: DispatchLine[] = sorted.map((o) => ({
        orden: o.external_id,
        fecha: localDay(o.ordered_at, o.timezone),
        guia: o.tracking_number?.trim() || null,
        late: dispatchDelayHours(o.status_code, o.ordered_at, opts.now) !== null,
      }));
      return {
        key: keyOf(g.country, g.warehouse),
        country: g.country,
        warehouse: g.warehouse,
        name,
        lines,
        without_guide: lines.filter((l) => !l.guia).length,
        late: lines.filter((l) => l.late).length,
        message: dispatchMessage(name, lines, cut),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "es"));
}

/** Columnas y filas del Excel de una bodega: Orden, Fecha y Guía (como texto, para que Excel no las cambie). */
export function dispatchSheet(g: DispatchGroup) {
  return {
    name: "Por despachar",
    columns: [{ header: "Orden", width: 18 }, { header: "Fecha", width: 12 }, { header: "Guía", width: 18 }],
    rows: g.lines.map((l) => [l.orden, l.fecha, l.guia]),
  };
}

/** "por-despachar-bodega-de-alex-2026-12-09-0805.xlsx" */
export function dispatchFileName(name: string, now: number, tz = "America/Tegucigalpa"): string {
  const slug = name.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date(now))
      .map((x) => [x.type, x.value]),
  );
  return `por-despachar-${slug}-${p.year}-${p.month}-${p.day}-${p.hour}${p.minute}.xlsx`;
}
