import "server-only";
import { randomUUID } from "node:crypto";
import { db } from "./supabase";
import { nextOrderCode } from "./production";
import { isLabStatus, parseDistribution, type LabPurchase } from "./lab-purchases";
import { parseSpecs } from "./product-specs";

// tabla que todavía no existe (migración 0046 sin aplicar): la sección se ve vacía en vez de fallar
const missingTable = (e: { code?: string }) => e.code === "42P01" || e.code === "PGRST205";

export type LabRow = LabPurchase & { created_by_name: string | null };

const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));

/** Todas las compras a laboratorios, de la más reciente a la más vieja (por fecha de solicitud). */
export async function listLabPurchases(): Promise<LabRow[]> {
  const [{ data, error }, users] = await Promise.all([
    db().from("lab_purchases").select("*").order("requested_at", { ascending: false }).order("created_at", { ascending: false }).limit(5000),
    db().from("app_users").select("id, name"),
  ]);
  if (error) {
    if (missingTable(error)) return [];
    throw error;
  }
  const names = new Map(((users.data ?? []) as { id: string; name: string }[]).map((u) => [u.id, u.name]));
  return ((data ?? []) as LabPurchase[]).map((r) => ({
    ...r,
    status: isLabStatus(r.status) ? r.status : "requested",
    boxes: num(r.boxes),
    qty_requested: Number(r.qty_requested),
    qty_courtesy: Number(r.qty_courtesy ?? 0),
    distribution: parseDistribution(r.distribution),
    group_id: r.group_id ?? null,
    line: Number(r.line ?? 1),
    specs: parseSpecs(r.specs),
    unit_price_gtq: num(r.unit_price_gtq),
    fx_gtq_per_usd: num(r.fx_gtq_per_usd),
    created_by_name: r.created_by ? names.get(r.created_by) ?? null : null,
  }));
}

/**
 * Quetzales por dólar para una compra nueva: el de la cuenta de Guatemala (Drop), redondeado a
 * 2 decimales; si no hay, 7.75.
 */
export async function defaultGtqRate(): Promise<number> {
  const { data } = await db().from("account_fx").select("usd_rate, currency").eq("currency", "GTQ");
  const rate = ((data ?? []) as { usd_rate: number | null }[]).map((r) => Number(r.usd_rate)).find((r) => r > 0);
  return rate ? Math.round((1 / rate) * 100) / 100 : 7.75;
}

/**
 * Guarda una orden nueva con su código (OP-2026-001…) y el laboratorio que la produce, y lo anota en su historial.
 * Con varios productos es una fila por producto con el mismo grupo, y cada uno lleva su número detrás del código
 * (OP-2026-003-1, OP-2026-003-2). Si dos se crean a la vez, se reintenta con el código que sigue.
 */
export async function insertLabOrders(rows: Record<string, unknown>[], labPointId: string | null, userId: string, note = "Orden creada"): Promise<{ ok: true; ids: string[]; code: string } | { ok: false; msg: string }> {
  const now = new Date().toISOString();
  const group = rows.length > 1 ? { group_id: randomUUID() } : {};
  let last = "";
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data: codes } = await db().from("lab_purchases").select("code");
    const code = nextOrderCode(new Date().getFullYear(), ((codes ?? []) as { code: string | null }[]).map((x) => x.code));
    const { data, error } = await db().from("lab_purchases").insert(rows.map((row, i) => ({
      ...row, ...group, ...(rows.length > 1 ? { line: i + 1 } : {}), qty_courtesy: 0, code: rows.length > 1 ? `${code}-${i + 1}` : code,
      lab_point_id: labPointId, created_by: userId, created_at: now, updated_at: now,
    }))).select("id, code");
    if (!error && data?.length === rows.length) {
      const saved = (data as { id: string; code: string }[]).sort((a, b) => a.code.localeCompare(b.code, "en", { numeric: true }));
      await db().from("lab_events").insert(saved.map((r) => ({ purchase_id: r.id, note, by_user: userId, at: now })));
      return { ok: true, ids: saved.map((r) => r.id), code };
    }
    if (error && !/duplicate|unique/i.test(error.message)) return { ok: false, msg: `No se pudo guardar: ${error.message}` };
    last = error?.message ?? "";
  }
  return { ok: false, msg: `No se pudo guardar${last ? `: ${last}` : ""}. Inténtalo de nuevo.` };
}
/** Una orden de un solo producto. */
export async function insertLabOrder(row: Record<string, unknown>, labPointId: string | null, userId: string, note?: string): Promise<{ ok: true; id: string; code: string } | { ok: false; msg: string }> {
  const r = await insertLabOrders([row], labPointId, userId, note);
  return r.ok ? { ok: true, id: r.ids[0], code: r.code } : r;
}
