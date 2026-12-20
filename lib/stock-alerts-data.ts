import "server-only";
import { countryByCode } from "./countries";
import { dropAccounts } from "./drop-entry-data";
import { appUrl, sendEmail } from "./email";
import { todayHN } from "./format";
import { inventoryStatus, inventorySupply } from "./inventory-data";
import { demand, productKey, reorderPlan, type InventoryRow, type Restock } from "./inventory";
import { incomingFor, nameKey, storesByProduct } from "./product-surge";
import { recentOrders } from "./product-surge-data";
import { listOrders } from "./production-data";
import { OPEN_STATUSES } from "./store-requests";
import {
  alertAction, alertDetail, byUrgency, dueNotices, equivalenceKey, HUB, isStale, ORIGIN, peakPace, reconcileAlerts, STOCK_ALERT, stockAlerts, urgentAlertEmail,
  type AlertInput, type HubStock, type Origin, type StockAlert, type StoredAlert,
} from "./stock-alerts";
import { db } from "./supabase";
import { pendingTransferLines } from "./transfers-data";

// Alertas de inventario (lib/stock-alerts.ts): leer lo que hace falta para calcularlas, guardarlas en cada
// sincronización y confirmarlas o descartarlas desde Solicitudes.

// tabla que todavía no existe (migración sin aplicar): no hay alertas, y nada falla
const missingTable = (e: { code?: string }) => e.code === "42P01" || e.code === "PGRST205";

type OriginRow = { account_id: string; product_external_id: string; origin: Origin };

/** De dónde viene cada producto, marcado a mano (clave `cuenta:producto`). */
async function manualOrigins(): Promise<Map<string, Origin>> {
  const { data, error } = await db().from("product_origins").select("account_id, product_external_id, origin");
  if (error) {
    if (missingTable(error)) return new Map();
    throw error;
  }
  return new Map(((data ?? []) as OriginRow[]).map((r) => [productKey(r.account_id, r.product_external_id), r.origin]));
}

const isHot = (r: InventoryRow) =>
  demand(r) >= STOCK_ALERT.minPerDay || (r.stock <= 0 && r.pending_orders > 0 && peakPace(r.daily) >= STOCK_ALERT.minPerDay);

export type Computed = { alerts: StockAlert[]; restocks: Map<string, Restock[]> };

/**
 * Las alertas de hoy con los datos del panel: la existencia y la venta de Drop, lo que viene en camino (pedidos,
 * importaciones, traslados que no estén viejos y órdenes de producción), las tiendas que vendieron cada producto
 * en 7 días y lo que Drop Guatemala tiene de lo mismo. Solo consulta de más si algún producto vende lo suficiente.
 */
export async function computeStockAlerts(): Promise<Computed> {
  const accounts = await dropAccounts();
  const country = new Map(accounts.map((a) => [a.id, a.country.toUpperCase()]));
  // por cuenta (la misma consulta que guarda Inventario de cada país), no todas de una vez
  const rows = (await Promise.all(accounts.map((a) => inventoryStatus(a.id)))).flat();
  const hot = rows.filter(isHot);
  if (!hot.length) return { alerts: [], restocks: new Map() };

  const today = todayHN();
  const ids = [...new Set(hot.map((r) => r.account_id))].sort();
  const [supply, transfers, orders, origins, labs] = await Promise.all([
    inventorySupply(), pendingTransferLines(), recentOrders(ids, STOCK_ALERT.storeDays), manualOrigins(),
    listOrders().catch((e) => (console.error("alertas de inventario: órdenes de producción", e), [])),
  ]);
  const fresh = transfers.filter((l) => !isStale(l.since, today));
  const stores = storesByProduct(orders);
  // las compras de antes (sin entregas registradas) que ya llegaron no deben nada
  const openLabs = labs.filter((o) => o.status !== "cancelled" && o.status !== "arrived" && o.viability !== "no" && !o.progress.complete);

  /** Lo que una orden de producción todavía debe a un país: su reparto, en la proporción que falta por recibir. */
  const labIncoming = (name: string, c: string) => {
    const key = equivalenceKey(name);
    let units = 0;
    const refs: string[] = [];
    for (const o of openLabs) {
      if (equivalenceKey(o.product) !== key) continue;
      const share = Number((o.distribution as Record<string, number | undefined>)[`miranova_${c.toLowerCase()}`] ?? 0);
      const owed = o.progress.pending + o.progress.in_transit;
      if (share <= 0 || owed <= 0 || o.progress.requested <= 0) continue;
      units += Math.round(share * Math.min(1, owed / o.progress.requested));
      refs.push(o.code ?? "orden de producción");
    }
    return { units, refs };
  };

  /** Origen por historial: vino en una importación, o lo produce el laboratorio. */
  const history = (r: InventoryRow, viaImport: boolean): Origin | null =>
    viaImport ? "import" : labs.some((o) => equivalenceKey(o.product) === equivalenceKey(r.name)) ? "lab" : null;

  const restocks = new Map<string, Restock[]>();
  const describe = (r: InventoryRow) => {
    const key = productKey(r.account_id, r.external_id);
    const plan = reorderPlan(r, supply, today);
    return { key, plan, origin: origins.get(key) ?? history(r, plan.orders.some((o) => o.import)), manualLead: supply.leads.get(key) ?? null };
  };

  const inputs: AlertInput[] = hot.map((r) => {
    const c = country.get(r.account_id)!;
    const d = describe(r);
    restocks.set(d.key, r.restocks ?? []);
    const lines = incomingFor(r, c, fresh);
    const lab = labIncoming(r.name, c);
    const seen = stores.get(d.key) ?? stores.get(nameKey(r.account_id, r.name)) ?? [];
    const etas = d.plan.open.map((o) => o.eta).filter((e): e is string => Boolean(e)).sort();
    return {
      row: r, country: c,
      incoming: d.plan.inTransit + lines.reduce((t, l) => t + l.qty, 0) + lab.units,
      refs: [...new Set([...d.plan.open.map((o) => o.import?.code ?? "Ya lo pedí"), ...lines.map((l) => l.code), ...lab.refs])],
      nextEta: etas[0] ?? null,
      origin: d.origin, manualLead: d.manualLead,
      stores: seen.length, storeNames: seen.slice(0, 4).map((s) => s.name),
    };
  });

  // lo que Drop Guatemala tiene de cada producto, por su nombre (la equivalencia entre países)
  const hub = new Map<string, HubStock>();
  for (const r of rows) {
    if (country.get(r.account_id) !== HUB) continue;
    const key = equivalenceKey(r.name);
    const d = describe(r);
    const prev = hub.get(key);
    hub.set(key, { stock: (prev?.stock ?? 0) + Math.max(0, r.stock), rate: (prev?.rate ?? 0) + demand(r), origin: prev?.origin ?? d.origin, manualLead: prev?.manualLead ?? d.manualLead, name: r.name });
  }

  return { alerts: stockAlerts(inputs, hub, today), restocks };
}

const COLS = "id, account_id, product_external_id, product_name, country, status, urgency, data, first_seen_at, last_seen_at, notified_at, reminded_at, request_id, closed_at, closed_by, dismiss_reason";

async function storedAlerts(statuses: readonly string[]): Promise<StoredAlert[] | null> {
  const { data, error } = await db().from("stock_alerts").select(COLS).in("status", [...statuses]).order("first_seen_at", { ascending: false }).limit(2000);
  if (error) {
    if (missingTable(error)) return null;
    throw error;
  }
  return (data ?? []) as StoredAlert[];
}

export type AlertSyncResult = { opened: number; updated: number; resolved: number };

/**
 * Pone la tabla al día con lo calculado: abre las alertas nuevas, actualiza los números de las que siguen abiertas
 * y resuelve las que ya no hacen falta. Corre al final de cada sincronización y después de fijar el origen o los
 * días de un producto.
 */
export async function syncStockAlerts(): Promise<AlertSyncResult> {
  const stored = await storedAlerts(["open", "confirmed", "dismissed"]);
  if (stored === null) return { opened: 0, updated: 0, resolved: 0 };
  const { alerts, restocks } = await computeStockAlerts();
  const requestIds = [...new Set(stored.filter((a) => a.status === "confirmed" && a.request_id).map((a) => a.request_id!))];
  let openRequests = new Set<string>();
  if (requestIds.length) {
    const { data, error } = await db().from("store_requests").select("id, status").in("id", requestIds);
    if (error) throw error;
    openRequests = new Set(((data ?? []) as { id: string; status: string }[]).filter((r) => (OPEN_STATUSES as readonly string[]).includes(r.status)).map((r) => r.id));
  }
  const plan = reconcileAlerts(alerts, stored, { restocks: (key) => restocks.get(key) ?? [], openRequests });
  const now = new Date().toISOString();
  const fields = (a: StockAlert) => ({ product_name: a.name, country: a.country, urgency: a.urgency, data: a, last_seen_at: now });
  let opened = 0;
  for (const a of plan.open) {
    const { error } = await db().from("stock_alerts").insert({ account_id: a.account_id, product_external_id: a.external_id, status: "open", first_seen_at: now, ...fields(a) });
    // otra sincronización la abrió a la vez: ya está
    if (error && error.code !== "23505") throw error;
    if (!error) opened++;
  }
  for (const u of plan.update) {
    const { error } = await db().from("stock_alerts").update(fields(u.alert)).eq("id", u.id).eq("status", "open");
    if (error) throw error;
  }
  if (plan.resolve.length) {
    const { error } = await db().from("stock_alerts").update({ status: "resolved", closed_at: now }).in("id", plan.resolve).eq("status", "open");
    if (error) throw error;
  }
  return { opened, updated: plan.update.length, resolved: plan.resolve.length };
}

/** Las alertas abiertas, muy urgentes primero. Sin la migración, ninguna. */
export async function listOpenAlerts(): Promise<StoredAlert[]> {
  // con datos simulados no corre la sincronización: se ponen al día al abrir
  if (process.env.MIRANOVA_FIXTURES === "1") await syncStockAlerts().catch((e) => console.error("alertas de inventario (simulado)", e));
  const rows = await storedAlerts(["open"]);
  return (rows ?? []).sort((a, b) => byUrgency(a.data, b.data));
}

/** Una alerta confirmada por su id, para mostrar qué sigue (null si no existe o no se confirmó). */
export async function confirmedAlert(id: string): Promise<StoredAlert | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
  const { data, error } = await db().from("stock_alerts").select(COLS).eq("id", id).eq("status", "confirmed").maybeSingle();
  if (error) {
    if (missingTable(error)) return null;
    throw error;
  }
  return (data as StoredAlert | null) ?? null;
}

/** Una alerta abierta por su id (null si ya no está abierta). */
async function openAlert(id: string): Promise<StoredAlert | null> {
  const { data, error } = await db().from("stock_alerts").select(COLS).eq("id", id).eq("status", "open").maybeSingle();
  if (error) throw error;
  return (data as StoredAlert | null) ?? null;
}

export type Confirmed = { request_id: string; alert: StoredAlert; units: number };

/**
 * Confirmar: la alerta pasa a ser una solicitud a nombre de Miranova, con el producto, el país y la cantidad (la
 * sugerida o la que se escribió), y queda cerrada. Lo repartido a ese país aparece en Traslados → Por enviar.
 */
export async function confirmAlert(id: string, units: number, userId: string, userName: string): Promise<Confirmed | { error: string }> {
  const alert = await openAlert(id);
  if (!alert) return { error: "Esa alerta ya no está abierta: alguien la confirmó o la descartó, o el producto recibió inventario." };
  if (!Number.isSafeInteger(units) || units <= 0 || units > 1_000_000) return { error: "Escribe cuántas unidades se van a pedir." };
  const a = alert.data;
  const now = new Date().toISOString();
  const today = todayHN();
  const how = [a.transfer > 0 && "Traslado desde Guatemala", a.order > 0 && ORIGIN[a.origin].label].filter(Boolean).join(" y ");
  const { data, error } = await db()
    .from("store_requests")
    .insert({
      client_kind: "store", request_type: "product", store_name: "Miranova · Reposición", owner_name: userName || null, contact_phone: null, contact_email: null,
      countries: [a.country], product: a.name, quantity: units,
      notes: `Alerta de inventario: ${alertDetail(a)}. Sugerido: ${alertAction(a)}.${how ? ` Vía: ${how}.` : ""}`.slice(0, 1000),
      requested_at: today, arrival_at: null, origin_country: a.transfer > 0 && a.order === 0 ? "Guatemala" : null,
      status: "pending", created_by: userId, created_at: now, updated_at: now,
    })
    .select("id")
    .single();
  if (error || !data) return { error: `No se pudo crear la solicitud: ${error?.message ?? "sin respuesta"}` };
  const requestId = (data as { id: string }).id;
  const line = await db().from("store_request_items").insert({ request_id: requestId, position: 0, product: a.name, quantity: units, country_quantities: { [a.country]: units } });
  if (line.error) {
    await db().from("store_requests").delete().eq("id", requestId);
    return { error: `No se pudo crear la solicitud: ${line.error.message}` };
  }
  const closed = await db().from("stock_alerts").update({ status: "confirmed", request_id: requestId, closed_at: now, closed_by: userId }).eq("id", id).eq("status", "open").select("id");
  if (closed.error || !closed.data?.length) {
    // alguien más la cerró mientras tanto: no queda una solicitud repetida
    await db().from("store_request_items").delete().eq("request_id", requestId);
    await db().from("store_requests").delete().eq("id", requestId);
    return { error: closed.error ? `No se pudo confirmar: ${closed.error.message}` : "Esa alerta ya no está abierta." };
  }
  return { request_id: requestId, alert, units };
}

/** Descartar con un motivo: no vuelve a salir hasta que el producto reciba inventario y se quede corto otra vez. */
export async function dismissAlert(id: string, reason: string, userId: string): Promise<{ ok: true; name: string } | { error: string }> {
  const text = reason.trim().replace(/\s+/g, " ").slice(0, 300);
  if (text.length < 3) return { error: "Escribe por qué se descarta (por ejemplo, “ya no se va a reponer”)." };
  const { data, error } = await db()
    .from("stock_alerts")
    .update({ status: "dismissed", dismiss_reason: text, closed_at: new Date().toISOString(), closed_by: userId })
    .eq("id", id).eq("status", "open").select("product_name");
  if (error) return { error: `No se pudo descartar: ${error.message}` };
  if (!data?.length) return { error: "Esa alerta ya no está abierta." };
  return { ok: true, name: (data[0] as { product_name: string }).product_name };
}

/**
 * De dónde viene un producto y cuántos días tarda, fijados a mano desde la alerta. Origen vacío: vuelve a salir del
 * historial; días vacíos: los del origen (15 laboratorio, 30 importación).
 */
export async function setProductSupply(accountId: string, externalId: string, origin: Origin | null, leadDays: number | null, userId: string): Promise<{ ok: true } | { error: string }> {
  if (leadDays !== null && (!Number.isSafeInteger(leadDays) || leadDays < 1 || leadDays > 180)) return { error: "Los días de abastecimiento van de 1 a 180." };
  const now = new Date().toISOString();
  const where = { account_id: accountId, product_external_id: externalId };
  const o = origin
    ? await db().from("product_origins").upsert({ ...where, origin, updated_by: userId, updated_at: now }, { onConflict: "account_id,product_external_id" })
    : await db().from("product_origins").delete().eq("account_id", accountId).eq("product_external_id", externalId);
  if (o.error) return { error: `No se pudo guardar el origen: ${o.error.message}` };
  const l = leadDays
    ? await db().from("product_lead_times").upsert({ ...where, lead_days: leadDays, updated_by: userId, updated_at: now }, { onConflict: "account_id,product_external_id" })
    : await db().from("product_lead_times").delete().eq("account_id", accountId).eq("product_external_id", externalId);
  if (l.error) return { error: `No se pudieron guardar los días: ${l.error.message}` };
  return { ok: true };
}

// ─── Avisos por correo de las muy urgentes ───

/** A quién le llegan: a los dueños del panel (su usuario es su correo). */
export async function alertRecipients(): Promise<string[]> {
  const { data, error } = await db().from("app_users").select("username, is_owner, active");
  if (error) throw error;
  return ((data ?? []) as { username: string; is_owner: boolean | null; active: boolean | null }[])
    .filter((u) => u.is_owner && u.active !== false && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(u.username))
    .map((u) => u.username.toLowerCase());
}

/**
 * Manda el correo de las alertas muy urgentes que todavía no se avisaron y repite el de las que llevan 24 horas o
 * más abiertas sin respuesta. Cada alerta queda marcada, así que no se repite antes de tiempo. Devuelve cuántas
 * alertas se avisaron por primera vez y cuántas se repitieron.
 */
export async function notifyStockAlerts(
  recipients: () => Promise<string[]> = alertRecipients, now = Date.now(), send: typeof sendEmail = sendEmail,
): Promise<{ fresh: number; reminded: number }> {
  const open = await storedAlerts(["open"]);
  const none = { fresh: 0, reminded: 0 };
  if (!open?.length) return none;
  const due = dueNotices(open, now);
  if (!due.fresh.length && !due.remind.length) return none;
  const to = await recipients();
  if (!to.length) return none;
  const countryName = (c: string) => countryByCode(c)?.name ?? c;
  const at = new Date(now).toISOString();
  const out = { ...none };
  for (const [kind, list, column] of [["new", due.fresh, "notified_at"], ["reminder", due.remind, "reminded_at"]] as const) {
    if (!list.length) continue;
    const res = await send({ to, ...urgentAlertEmail(list.map((a) => a.data).sort(byUrgency), kind, appUrl(), countryName) });
    if (!res.ok) {
      console.error("alertas de inventario: correo", kind, res.error);
      continue;
    }
    const { error } = await db().from("stock_alerts").update({ [column]: at }).in("id", list.map((a) => a.id));
    if (error) console.error("alertas de inventario: anotar el aviso enviado", error);
    if (kind === "new") out.fresh = list.length;
    else out.reminded = list.length;
  }
  return out;
}
