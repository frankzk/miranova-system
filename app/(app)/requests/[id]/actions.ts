"use server";

import { revalidatePath } from "next/cache";
import { authorizeAction } from "@/lib/auth";
import { countryByCode } from "@/lib/countries";
import { todayIn } from "@/lib/format";
import { insertImport } from "@/lib/imports-data";
import { insertLabOrder } from "@/lib/lab-purchases-data";
import { can, IMPORTS_EDIT } from "@/lib/permissions";
import { defaultLabPoint } from "@/lib/production";
import { sentForRequest } from "@/lib/production-data";
import { cleanHold } from "@/lib/request-flow";
import { advanceRequestsQuietly, contextSupply, flowContext } from "@/lib/request-flow-data";
import { joinable } from "@/lib/request-page-data";
import { claimsByOrder, cleanDecision, distributionFor, fitDistribution, isDecided, missingUnits, supplyKey } from "@/lib/request-supply";
import { listRequests, type RequestRow } from "@/lib/store-requests-data";
import { norm, requestLines } from "@/lib/store-requests";
import { db } from "@/lib/supabase";

// La página de una solicitud: decidir cómo se atiende cada producto (producir, importar, usar lo que ya está en
// Guatemala, dejar en espera o descartar) y cambiarlo mientras no haya salido nada.

/** `order_id`: la orden recién creada, para subirle la ficha técnica elegida en el mismo formulario. */
export type DecideState = { ok: boolean; msg: string; order_id?: string } | null;

const field = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail = (msg: string): DecideState => ({ ok: false, msg });
const GONE = "Esa solicitud ya no existe.";
const NO_TABLE = "Falta preparar la base de datos para esta parte. Avísale al administrador.";
const missingTable = (e: { code?: string }) => e.code === "42P01" || e.code === "PGRST205";
const n = (v: number) => v.toLocaleString("en-US");
const country = (c: string) => countryByCode(c)?.name ?? c;
const now = () => new Date().toISOString();

function refresh(id: string) {
  for (const p of ["/requests", `/requests/${id}`, "/imports/transfers", "/imports/labs", "/imports", "/envios"]) revalidatePath(p);
}

async function find(id: string): Promise<{ all: RequestRow[]; request: RequestRow } | null> {
  if (!UUID.test(id)) return null;
  const all = await listRequests();
  const request = all.find((r) => r.id === id);
  return request ? { all, request } : null;
}

/** El estado se vuelve a calcular desde el principio con lo recién decidido; lo que ya salió o terminó no se toca. */
async function recalculate(id: string) {
  await db().from("store_requests").update({ status: "pending", updated_at: now() }).eq("id", id).in("status", ["lab_requested", "gt_received"]);
  await advanceRequestsQuietly();
}

/** Decide cómo se atiende un producto de la solicitud y lo une de verdad con su orden o su importación. */
export async function decideSupply(form: FormData): Promise<DecideState> {
  const auth = await authorizeAction("requests");
  if (!auth.ok) return auth;
  const id = field(form, "id");
  const mode = field(form, "mode");
  const found = await find(id);
  if (!found) return fail(GONE);
  const { all, request } = found;

  if (mode === "hold") {
    const hold = cleanHold({ reason: field(form, "hold_reason"), note: field(form, "hold_note") });
    if (!hold.ok) return fail(hold.msg);
    const { error } = await db().from("store_requests").update({ status: "on_hold", hold_reason: hold.reason, hold_note: hold.note, updated_at: now() }).eq("id", id);
    if (error) return fail(`No se pudo guardar: ${error.message}`);
    refresh(id);
    return { ok: true, msg: "Quedó en espera." };
  }
  if (mode === "drop") {
    const reason = field(form, "drop_reason").replace(/\s+/g, " ").slice(0, 200);
    if (reason.length < 3) return fail("Escribe por qué se descarta.");
    const day = new Intl.DateTimeFormat("es-HN", { day: "numeric", month: "short", year: "numeric", timeZone: "America/Tegucigalpa" }).format(new Date()).replace(/\./g, "");
    const notes = [request.notes, `[${day} · ${auth.user.name ?? "Miranova"}] Descartada: ${reason}`].filter(Boolean).join("\n").slice(0, 2000);
    const { error } = await db().from("store_requests").update({ status: "dropped", hold_reason: null, hold_note: null, notes, updated_at: now() }).eq("id", id);
    if (error) return fail(`No se pudo guardar: ${error.message}`);
    refresh(id);
    return { ok: true, msg: "Solicitud descartada." };
  }

  const key = norm(field(form, "product"));
  const line = requestLines(request).find((l) => norm(l.product) === key);
  if (!line) return fail("Ese producto ya no está en la solicitud. Recarga la página.");
  if (request.status === "dropped" || request.status === "on_hold") return fail("Primero retoma la solicitud.");
  if (mode === "lab" && !can(auth.user, "imports")) return fail("No tienes permiso de Compras para crear órdenes: pídeselo a quien lleva Compras.");
  if (mode === "import" && !IMPORTS_EDIT.some((p) => can(auth.user, p))) return fail("No tienes permiso de Compras para crear importaciones: pídeselo a quien lleva Compras.");

  const ctx = await flowContext();
  const supply = contextSupply(all, ctx);
  const mine = supplyKey(id, line.product);
  const before = supply.get(mine);
  if (isDecided(before)) return fail("Alguien ya decidió cómo se atiende. Recarga la página; si hay que cambiarlo, usa «Cambiar».");
  const open = joinable(line.product, mine, ctx, supply);
  const c = cleanDecision(
    { mode, hub_units: field(form, "hub_units"), join: field(form, "join"), produce: field(form, "produce"), promised_at: field(form, "promised_at"), eta: field(form, "eta") },
    line,
    { today: todayIn(), free: (ref) => [...open.orders, ...open.imports].find((o) => o.id === ref)?.free ?? null },
  );
  if (!c.ok) return fail(c.msg);
  const d = c.row;
  // antes de crear nada: si la tabla todavía no existe, no queda una orden suelta
  const probe = await db().from("request_supply").select("id").limit(1);
  if (probe.error) return fail(missingTable(probe.error) ? NO_TABLE : `No se pudo guardar: ${probe.error.message}`);

  const missing = missingUnits(line.byCountry, d.hub_units);
  let lab: string | null = null, imp: string | null = null, code = "", created = false;
  if (d.mode === "lab") {
    if (d.join) lab = d.join;
    else {
      const point = defaultLabPoint(ctx.points);
      const today = todayIn();
      const r = await insertLabOrder({
        product: line.product, lab_name: point?.name ?? null, status: "requested", requested_at: today, shipped_at: null, arrived_at: null, boxes: null,
        qty_requested: d.produce, distribution: distributionFor(missing), notes: null, promised_at: d.promised_at,
      }, point?.id ?? null, auth.user.id, "Orden creada desde una solicitud");
      if (!r.ok) return fail(r.msg);
      lab = r.id;
      code = r.code;
      created = true;
    }
  } else if (d.mode === "import") {
    if (d.join) imp = d.join;
    else {
      const r = await insertImport({ dest_country: "GT", transport: "courier", eta: d.eta }, auth.user.id, "Importación creada desde una solicitud");
      if (!r.ok) return fail(r.msg);
      const item = await db().from("import_items").insert({ import_id: r.id, name: line.product, qty: d.units, unit_cost: 0, position: 0, created_at: now() });
      if (item.error) {
        await db().from("imports").delete().eq("id", r.id);
        return fail(`No se pudo crear la importación: ${item.error.message}`);
      }
      imp = r.id;
      code = r.code;
      created = true;
    }
  }
  const row = { request_id: id, product_key: key, mode: d.mode, lab_purchase_id: lab, import_id: imp, hub_units: d.hub_units, units: d.units, decided_by: auth.user.id, decided_at: now() };
  const { error } = await db().from("request_supply").upsert(row, { onConflict: "request_id,product_key" });
  if (error) {
    // lo recién creado para esta solicitud no se queda suelto
    if (created && lab) await db().from("lab_purchases").delete().eq("id", lab);
    if (created && imp) await db().from("imports").delete().eq("id", imp);
    return fail(`No se pudo guardar: ${error.message}`);
  }

  let extra = "";
  if (d.mode === "lab" && d.join) {
    // el reparto de esa orden tiene que alcanzar para lo de esta solicitud: es lo que ve el laboratorio
    const order = ctx.orders.find((o) => o.id === d.join)!;
    code = order.code ?? "la orden";
    const claimed = { ...claimsByOrder([...supply.values()].filter((s) => supplyKey(s.link.request_id, s.product) !== mine)).get(order.id) };
    for (const [k, units] of Object.entries(missing)) claimed[k] = (claimed[k] ?? 0) + units;
    const fit = fitDistribution(order, claimed);
    const text = fit.moved.map((m) => `${country(m.country)} ${n(m.from)} → ${n(m.to)}`).join(", ");
    if (text) await db().from("lab_purchases").update({ distribution: fit.distribution, updated_at: now() }).eq("id", order.id);
    await db().from("lab_events").insert({ purchase_id: order.id, note: `Cubre una solicitud más: ${n(d.units)} u.${text ? ` Reparto: ${text}` : ""}`, by_user: auth.user.id, at: now() });
    if (text) extra = ` El reparto de la orden cambió: ${text}.`;
  }
  if (d.mode === "import" && d.join) code = open.imports.find((i) => i.id === d.join)?.code ?? "la importación";
  await recalculate(id);
  refresh(id);
  const msg = d.mode === "stock" ? "Listo: sale de lo que ya hay en Guatemala." : created ? `Se creó ${code}.` : `Se sumó a ${code}.`;
  return { ok: true, msg: msg + extra, ...(created && lab ? { order_id: lab } : {}) };
}

/** Volver a decidir cómo se atiende un producto, mientras no haya salido nada para él. */
export async function undoSupply(_prev: DecideState, form: FormData): Promise<DecideState> {
  const auth = await authorizeAction("requests");
  if (!auth.ok) return auth;
  const id = field(form, "id");
  const key = norm(field(form, "product"));
  if (!UUID.test(id)) return fail(GONE);
  const sent = await sentForRequest(id);
  if ([...sent.keys()].some((k) => k.startsWith(`req:${id}:${key}:`))) return fail("Ya hay un traslado armado o enviado con este producto. Cancélalo primero en Traslados.");
  const { error } = await db().from("request_supply").delete().eq("request_id", id).eq("product_key", key);
  if (error) return fail(`No se pudo cambiar: ${error.message}`);
  await recalculate(id);
  refresh(id);
  return { ok: true, msg: "Decide de nuevo cómo se atiende." };
}

/** Retomar una solicitud en espera o recuperar una descartada: vuelve a donde le corresponde por lo que ya pasó. */
export async function resumeRequest(_prev: DecideState, form: FormData): Promise<DecideState> {
  const auth = await authorizeAction("requests");
  if (!auth.ok) return auth;
  const id = field(form, "id");
  if (!UUID.test(id)) return fail(GONE);
  const { error } = await db().from("store_requests").update({ status: "pending", hold_reason: null, hold_note: null, updated_at: now() }).eq("id", id).in("status", ["on_hold", "dropped"]);
  if (error) return fail(`No se pudo guardar: ${error.message}`);
  await advanceRequestsQuietly();
  refresh(id);
  return { ok: true, msg: "Retomada." };
}
