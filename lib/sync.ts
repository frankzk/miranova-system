import "server-only";
import { getAccount, updateAccount, type Account } from "./accounts";
import { connectorFor, PlatformError, SessionExpired, type Connector, type Session } from "./connectors";
import { boxful } from "./connectors/boxful";
import { SOYDROP_BALANCE_PAGE_SIZE, SOYDROP_CATALOG_PAGE_SIZE, SOYDROP_PAGE_SIZE, SOYDROP_PRODUCTS_PAGE_SIZE, STOCK_MOVEMENTS_PAGE_SIZE } from "./connectors/soydrop";
import { todayIn } from "./format";
import { advanceImports, linkNewProducts, productsToWatch } from "./imports-data";
import { advanceDropEntries, entryProductsToWatch, notifyLateEntries } from "./drop-entry-data";
import { notifyStockAlerts, syncStockAlerts } from "./stock-alerts-data";
import { advanceRequests } from "./request-flow-data";
import { digestRecipients } from "./restock-digest-send";
import { refreshTracking } from "./imports-tracking";
import { refreshXpressReturns } from "./xpress-returns";
import { extractProducts } from "./products";
import { extractMovements } from "./stock-movements";
import { decrypt, encrypt } from "./crypto";
import { db } from "./supabase";
import { refreshSynced } from "./synced-cache";
import { rangeChunks } from "./sync-ranges";
import { extractOrders } from "./normalize";
import { GROUPS } from "./status";
import { ingestPayload, purgeIngestLog, saveCatalog, saveProducts, type AccountCtx } from "./store";
import { walletBalance } from "./wallet";
import { movementList, oldestMovementAt, settlementsFromPage } from "./drop-settlements";
import { boxfulSettlements } from "./boxful-settlements";
import { guessOrigin, isOriginCountry } from "./bank-origin";

const DAY = 86_400_000;
const RECENT_DAYS = 45; // cada sync revisa estas órdenes (para actualizar sus estados)
const WINDOW_DAYS = 30; // el historial se baja por ventanas de un mes
const HISTORY_LIMIT_DAYS = 548; // no ir más atrás de ~18 meses
const MAX_PAGES_PER_CHUNK = 200; // por tramo de una semana (ver lib/sync-ranges.ts): hasta 20,000 pedidos
const MAX_PRODUCT_PAGES = 50;
const TIME_BUDGET_MS = 240_000; // la función tiene 300 s; dejamos margen
const GEO_MAX_AGE_MS = 7 * DAY;
const MOVEMENT_PRODUCTS_PER_SYNC = 20; // productos por sincronización (los revisados hace más tiempo primero)
const WATCHED_PER_SYNC = 5; // de esos, primero los de importaciones por llegar
const WATCH_EVERY_MS = 30 * 60_000; // y no más seguido que esto
const AWAITED_PER_SYNC = 10; // antes que esos, los de recepciones que esperan su entrada a Drop (aviso de las 2 horas)…
const AWAITED_EVERY_MS = 8 * 60_000; // …en cada sincronización
const MAX_MOVEMENT_PAGES = 20;
const OPEN_REFRESH_EVERY_MS = 6 * 3_600_000; // pedidos abiertos fuera de la ventana reciente
const OPEN_REFRESH_MAX_DAYS = 120;
const MAX_CATALOG_PAGES = 300; // catálogo de la competencia: puede ser grande
const WALLET_PROBE_EVERY_MS = 6 * 3_600_000; // si no se encontró la billetera, reintentar cada 6 h
const BOXFUL_FIRST_DAYS = 180; // Boxful: la primera lectura…
const BOXFUL_WINDOW_DAYS = 45; // …y las siguientes
const BOXFUL_CHUNK_DAYS = 31; // por ventanas (cada liquidación trae todos sus envíos: respuestas grandes)
const SETTLEMENTS_EVERY_MS = 30 * 60_000; // liquidaciones de Drop (en la billetera)
const SETTLEMENTS_WINDOW_DAYS = 30; // después de la primera lectura completa, se relee este tramo…
const MAX_BALANCE_PAGES = 300; // …o hasta la liquidación pendiente más vieja; tope de páginas de 100
const BALANCE_PAGES_PER_RUN = 30; // por sincronización, para no comerse el tiempo de las demás cuentas

/** Estados que aún pueden cambiar (por despachar, en tránsito, con problemas). */
const OPEN_CODES = GROUPS.filter((g) => ["dispatch", "transit", "problem"].includes(g.id)).flatMap((g) => g.codes);

/** Pedido abierto más antiguo que ya quedó fuera de la ventana reciente (si lo hay). */
async function oldestStaleOpenOrder(accountId: string, before: Date, floor: Date): Promise<Date | null> {
  const { data, error } = await db()
    .from("orders")
    .select("ordered_at")
    .eq("account_id", accountId)
    .in("status_code", OPEN_CODES)
    .lt("ordered_at", before.toISOString())
    .gte("ordered_at", floor.toISOString())
    .order("ordered_at")
    .limit(1);
  if (error) throw error;
  return data[0]?.ordered_at ? new Date(data[0].ordered_at) : null;
}

/**
 * Inicia sesión y elige la cuenta. Si el correo tiene varias cuentas y aún no
 * se eligió una, guarda la lista para que el usuario la escoja en Ajustes.
 */
async function freshSession(acc: Account): Promise<Session> {
  const c = connectorFor(acc.platform, acc.country, acc.timezone);
  const login = await c.login(acc.login_email, decrypt(acc.password_enc), {
    totpSecret: acc.totp_secret_enc ? decrypt(acc.totp_secret_enc) : undefined,
  });

  let ref = acc.platform_ref;
  const debug = { ...(acc.debug ?? {}), available_accounts: login.accounts };
  if (!ref) {
    if (login.accounts.length === 1) ref = login.accounts[0].ref;
    else {
      await updateAccount(acc.id, { debug });
      throw new PlatformError(
        login.accounts.length
          ? `Este correo tiene ${login.accounts.length} cuentas en la plataforma: elige cuál sincronizar.`
          : "La plataforma no devolvió ninguna cuenta para este correo.",
      );
    }
  }
  if (login.accounts.length && !login.accounts.some((a) => a.ref === ref)) {
    throw new PlatformError("La cuenta elegida ya no aparece en este login: vuelve a elegirla en Ajustes.");
  }

  const session = await c.selectAccount(login, ref);
  await updateAccount(acc.id, {
    platform_ref: ref,
    platform_ref_name: login.accounts.find((a) => a.ref === ref)?.name ?? acc.platform_ref_name,
    session_enc: encrypt(JSON.stringify(session)),
    debug,
  });
  return session;
}

async function loadSession(acc: Account): Promise<Session> {
  if (acc.session_enc) {
    try {
      return JSON.parse(decrypt(acc.session_enc)) as Session;
    } catch {
      /* sesión ilegible: iniciar de nuevo */
    }
  }
  return freshSession(acc);
}

/** `saved`: pedidos revisados; `changed`: pedidos, productos y movimientos que llegaron con cambios. */
export type SyncResult = { ok: boolean; message: string; saved: number; changed: number };

/** Sincroniza una cuenta; si algo cambió, descarta la caché de lo sincronizado. */
export async function syncAccount(accountId: string, deadline = Date.now() + TIME_BUDGET_MS): Promise<SyncResult> {
  let changed = true; // ante un error inesperado, mejor descartarla
  try {
    const r = await syncAccountData(accountId, deadline);
    changed = r.changed > 0;
    return r;
  } finally {
    if (changed) refreshSynced();
  }
}

async function syncAccountData(accountId: string, deadline: number): Promise<SyncResult> {
  const acc = await getAccount(accountId);
  if (!acc) return { ok: false, message: "Cuenta no encontrada", saved: 0, changed: 0 };

  // Cuenta de dropshipper dedicada a espiar el catálogo: baja solo el catálogo, no órdenes.
  if (acc.catalog_only) return syncCatalogAccount(acc, deadline);
  // Boxful (Mireva): solo las liquidaciones de Conciliación, no pedidos.
  if (acc.platform === "boxful") return syncBoxfulAccount(acc, deadline - 30_000);

  const c = connectorFor(acc.platform, acc.country, acc.timezone);
  const pageSize = c.pageSize ?? SOYDROP_PAGE_SIZE;
  let saved = 0;
  let ordersChanged = 0;
  let changed = 0;
  let capped = 0; // tramos que llegaron al tope de páginas (quedaron pedidos sin revisar)

  try {
    let session = await loadSession(acc);
    let relogged = false;

    const withSession = async <T>(fn: (s: Session) => Promise<T>): Promise<T> => {
      try {
        return await fn(session);
      } catch (e) {
        if (!(e instanceof SessionExpired) || relogged) throw e;
        relogged = true;
        session = await freshSession((await getAccount(acc.id))!);
        return fn(session);
      }
    };

    // 1. ruta de órdenes (se descubre una vez)
    let path = acc.orders_path;
    if (!path) {
      const probe = await withSession(async (s) => {
        const r = await c.discoverOrdersPath(s);
        if (!r.path && r.attempts.every((a) => a.status === 401 || a.status === 403)) throw new SessionExpired();
        return r;
      });
      const fresh = (await getAccount(acc.id))!;
      await updateAccount(acc.id, { orders_path: probe.path, debug: { ...(fresh.debug ?? {}), probe: probe.attempts } });
      if (!probe.path) {
        throw new PlatformError(
          "Inicié sesión, pero aún no encuentro dónde entrega la plataforma las órdenes. Ya quedó el diagnóstico guardado para ajustarlo.",
        );
      }
      path = probe.path;
    }

    // 2. nombres de departamentos/ciudades (se refrescan cada semana)
    let geo = acc.geo?.map ?? null;
    const geoAge = acc.geo?.at ? Date.now() - Date.parse(acc.geo.at) : Infinity;
    if (c.fetchGeo && (!geo || geoAge > GEO_MAX_AGE_MS)) {
      const fetched = await withSession((s) => c.fetchGeo!(s)).catch(() => null);
      if (fetched) {
        geo = fetched;
        await updateAccount(acc.id, { geo: { map: fetched, at: new Date().toISOString() } });
      }
    }

    const ctx: AccountCtx = { id: acc.id, currency: acc.currency, timezone: acc.timezone, geo };

    /** Baja todas las páginas de un tramo de fechas. Devuelve cuántas órdenes había. */
    const syncChunk = async (from: Date, to: Date): Promise<number> => {
      let count = 0;
      for (let page = 1; ; page++) {
        if (page > MAX_PAGES_PER_CHUNK) {
          capped++;
          console.warn(`sync ${acc.name}: tramo ${from.toISOString()}–${to.toISOString()} llegó al tope de ${MAX_PAGES_PER_CHUNK} páginas`);
          break;
        }
        const res = await withSession((s) => c.fetchOrders(s, path!, page, { from, to }));
        const found = extractOrders(res.payload).length;
        const rows = res.rows ?? found;
        if (rows === 0) break;
        count += found;
        const r = await ingestPayload(res.payload, "sync", res.url, ctx);
        saved += r.found;
        ordersChanged += r.changed;
        changed += r.changed;
        if (rows < pageSize) break;
      }
      return count;
    };

    /** Un rango de fechas, por tramos de una semana del más nuevo al más viejo (Drop entrega del más viejo al más nuevo). */
    const syncRange = async (from: Date, to: Date): Promise<number> => {
      let count = 0;
      for (const ch of rangeChunks(from, to)) count += await syncChunk(ch.from, ch.to);
      return count;
    };

    // 3. órdenes recientes: nuevas + cambios de estado
    const now = new Date();
    const recentFrom = new Date(now.getTime() - RECENT_DAYS * DAY);
    await syncRange(recentFrom, new Date(now.getTime() + DAY));

    // 3a. pedidos abiertos más antiguos que la ventana reciente: sin esto su estado
    // (y su liquidación) quedaría congelado. Se revisan cada pocas horas.
    const lastOpenRefresh = acc.open_refresh_at ? Date.parse(acc.open_refresh_at) : 0;
    if (now.getTime() - lastOpenRefresh > OPEN_REFRESH_EVERY_MS) {
      const oldest = await oldestStaleOpenOrder(acc.id, recentFrom, new Date(now.getTime() - OPEN_REFRESH_MAX_DAYS * DAY));
      if (oldest) await syncRange(new Date(oldest.getTime() - 60_000), recentFrom);
      await updateAccount(acc.id, { open_refresh_at: new Date().toISOString() });
    }

    // 3b. catálogo de productos (todas las páginas). Un fallo aquí no detiene las órdenes.
    let productsNote = "";
    if (c.fetchProducts && c.discoverProductsPath) {
      try {
        let ppath = acc.products_path;
        if (!ppath) {
          const probe = await withSession((s) => c.discoverProductsPath!(s));
          const fresh = (await getAccount(acc.id))!;
          await updateAccount(acc.id, { products_path: probe.path, debug: { ...(fresh.debug ?? {}), products_probe: probe.attempts } });
          if (!probe.path) throw new PlatformError("no encontré la ruta del catálogo");
          ppath = probe.path;
        }
        let total = 0;
        let productsChanged = 0;
        for (let page = 1; page <= MAX_PRODUCT_PAGES; page++) {
          const res = await withSession((s) => c.fetchProducts!(s, ppath!, page));
          const items = extractProducts(res.payload);
          if (items.length === 0) break;
          const r = await saveProducts(acc.id, acc.currency, items);
          total += r.found;
          productsChanged += r.changed;
          if (items.length < SOYDROP_PRODUCTS_PAGE_SIZE) break;
        }
        changed += productsChanged;
        productsNote = ` · ${total} productos`;
        await updateAccount(acc.id, {
          products_sync_at: new Date().toISOString(),
          products_sync_msg: `${total} productos revisados · ${productsChanged} con cambios`,
        });
        // productos nuevos de importaciones que ya aparecen en el catálogo: se enlazan solos
        await linkNewProducts(acc.id, acc.country).catch((e) => console.error(`importaciones: enlazar productos ${acc.name}`, e));
      } catch (e) {
        if (e instanceof SessionExpired) throw e;
        const msg = e instanceof Error ? e.message : String(e);
        productsNote = " · productos: error";
        await updateAccount(acc.id, { products_sync_msg: `No se pudo sincronizar el catálogo: ${msg}` });
      }
    }

    // 3c. saldo de la billetera: una consulta por sincronización. Un fallo aquí no detiene lo demás.
    if (c.fetchWallet && c.discoverWalletPath) {
      try {
        await syncWallet(acc, (fn) => withSession(fn), c);
      } catch (e) {
        await updateAccount(acc.id, { wallet_msg: `No se pudo leer el saldo: ${e instanceof Error ? e.message : String(e)}` });
      }
    }

    // 3c'. liquidaciones de Drop (vienen en la billetera): cada 30 min. Un fallo aquí no detiene lo demás.
    if (c.fetchBalanceMovements && Date.now() < deadline - 60_000) {
      try {
        await syncSettlements(acc, (fn) => withSession(fn), c.fetchBalanceMovements.bind(c), deadline - 45_000);
      } catch (e) {
        if (e instanceof SessionExpired) throw e;
        await updateAccount(acc.id, { settlements_msg: `No se pudieron leer las liquidaciones: ${e instanceof Error ? e.message : String(e)}` }).catch(() => {});
      }
    }

    // 3d. movimientos de inventario: unos cuantos productos por vez para no cargar la plataforma;
    // de cada uno se bajan solo los movimientos nuevos (vienen del más reciente al más antiguo)
    let movesNote = "";
    if (c.fetchStockMovements && Date.now() < deadline - 60_000) {
      try {
        const added = await syncStockMovements(acc, (fn) => withSession(fn), c.fetchStockMovements.bind(c), deadline - 45_000);
        changed += added;
        if (added > 0) movesNote = ` · ${added} movimientos de inventario`;
      } catch (e) {
        if (e instanceof SessionExpired) throw e;
        const fresh = (await getAccount(acc.id))!;
        await updateAccount(acc.id, { debug: { ...(fresh.debug ?? {}), stock_movements_error: e instanceof Error ? e.message : String(e) } });
      }
    }
    productsNote += movesNote;
    // importaciones cuyos productos ya entraron todos a Drop: pasan a "Ingresado en Drop"
    if (c.fetchStockMovements) {
      await advanceImports(acc.id, todayIn(acc.timezone)).catch((e) => console.error(`importaciones: avanzar ${acc.name}`, e));
    }

    // 4. historial, hacia atrás por meses, retomando donde quedó la vez anterior
    let cursor = acc.backfill_cursor ? new Date(acc.backfill_cursor) : null;
    let emptyWindows = 0;
    const floor = now.getTime() - HISTORY_LIMIT_DAYS * DAY;
    while (cursor && Date.now() < deadline) {
      const from = new Date(cursor.getTime() - WINDOW_DAYS * DAY);
      const n = await syncRange(from, cursor);
      emptyWindows = n === 0 ? emptyWindows + 1 : 0;
      cursor = emptyWindows >= 2 || from.getTime() <= floor ? null : from;
      await updateAccount(acc.id, { backfill_cursor: cursor?.toISOString() ?? null });
    }

    const orders = `${saved} pedidos revisados · ${ordersChanged} con cambios${capped ? ` · ⚠ ${capped} ${capped === 1 ? "tramo llegó" : "tramos llegaron"} al tope de páginas` : ""}`;
    const message = cursor
      ? `${orders}${productsNote} · cargando historial (hasta ${cursor.toISOString().slice(0, 10)}), continúa en la próxima sincronización`
      : `${orders}${productsNote}`;
    await updateAccount(acc.id, { last_sync_at: new Date().toISOString(), last_sync_ok: true, last_sync_msg: message });
    return { ok: true, message, saved, changed };
  } catch (e) {
    const message = e instanceof PlatformError || e instanceof SessionExpired
      ? e.message
      : `Error inesperado: ${e instanceof Error ? e.message : String(e)}`;
    console.error(`sync ${acc.name}`, e);
    await updateAccount(acc.id, { last_sync_at: new Date().toISOString(), last_sync_ok: false, last_sync_msg: message });
    return { ok: false, message, saved, changed };
  }
}

/**
 * Boxful de Mireva: solo sus liquidaciones (lib/boxful-settlements.ts), cada 30 min. La primera vez, 6 meses por
 * ventanas de un mes; después, los últimos 45 días. Van en la empresa Miranova con operación Mireva, donde están
 * sus PDF y sus abonos. De cada liquidación se guarda lo de la liquidación: nunca los envíos ni datos de clientes.
 */
async function syncBoxfulAccount(acc: Account, deadline: number): Promise<SyncResult> {
  try {
    const fresh = Date.now() - Date.parse(acc.settlements_sync_at ?? "") < SETTLEMENTS_EVERY_MS;
    if (fresh) return { ok: true, message: acc.last_sync_msg ?? "Al día", saved: 0, changed: 0 };
    // sin la migración de liquidaciones: no leer nada
    const ready = await db().from("settlements").select("id").limit(1);
    if (ready.error) throw ready.error;
    let session = await loadSession(acc);
    const full = !acc.settlements_sync_at;
    const end = new Date();
    const start = new Date(end.getTime() - (full ? BOXFUL_FIRST_DAYS : BOXFUL_WINDOW_DAYS) * DAY);
    const payloads: unknown[] = [];
    let complete = true;
    for (let from = start; from < end; from = new Date(from.getTime() + BOXFUL_CHUNK_DAYS * DAY)) {
      if (Date.now() > deadline) {
        complete = false;
        break;
      }
      const to = new Date(Math.min(end.getTime(), from.getTime() + BOXFUL_CHUNK_DAYS * DAY));
      try {
        payloads.push((await boxful.fetchSettlements(session, from, to)).payload);
      } catch (e) {
        if (!(e instanceof SessionExpired)) throw e;
        session = await freshSession((await getAccount(acc.id))!);
        payloads.push((await boxful.fetchSettlements(session, from, to)).payload);
      }
    }
    const found = boxfulSettlements(payloads);
    payloads.length = 0; // los envíos (con datos de clientes) no se guardan ni se quedan en memoria
    const operation = guessOrigin(acc.name, acc.platform_ref_name).operation ?? "mireva";
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: acc.timezone || "America/Tegucigalpa" });
    const now = new Date().toISOString();
    const rows = found.map((s) => ({
      ...s,
      company: "miranova",
      source: "boxful",
      account_id: acc.id,
      operation,
      country: isOriginCountry(acc.country) ? acc.country : null,
      currency: acc.currency,
      requested_on: day.format(new Date(s.requested_at)),
      synced_at: now,
    }));
    for (let i = 0; i < rows.length; i += 200) {
      const { error } = await db().from("settlements").upsert(rows.slice(i, i + 200), { onConflict: "source,external_id" });
      if (error) throw error;
    }
    const message = `${found.length} liquidaciones de Boxful leídas (${full ? "últimos 6 meses" : "últimos 45 días"})${complete ? "" : " · faltó tiempo: sigue en la próxima"}`;
    const debug = { ...((await getAccount(acc.id))?.debug ?? {}) } as Record<string, unknown>;
    delete debug.boxful_list;
    delete debug.boxful_probe;
    await updateAccount(acc.id, {
      settlements_sync_at: complete || !full ? now : null,
      settlements_msg: message,
      last_sync_at: now,
      last_sync_ok: true,
      last_sync_msg: message,
      debug: debug as Account["debug"],
    });
    return { ok: true, message, saved: found.length, changed: 0 };
  } catch (e) {
    const message = e instanceof PlatformError || e instanceof SessionExpired
      ? e.message
      : `Error inesperado: ${e instanceof Error ? e.message : String(e)}`;
    console.error(`boxful sync ${acc.name}`, e instanceof Error ? e.message : String(e));
    await updateAccount(acc.id, { last_sync_at: new Date().toISOString(), last_sync_ok: false, last_sync_msg: message, settlements_msg: message }).catch(() => {});
    return { ok: false, message, saved: 0, changed: 0 };
  }
}

/**
 * Sincroniza una cuenta de dropshipper marcada `catalog_only`: inicia sesión,
 * descubre la ruta del catálogo de dropshipping (una vez) y baja todas las
 * páginas hacia `catalog_products`. No toca órdenes ni el catálogo propio.
 */
async function syncCatalogAccount(acc: Account, deadline: number): Promise<SyncResult> {
  const c = connectorFor(acc.platform, acc.country, acc.timezone);
  if (!c.discoverCatalogPath || !c.fetchCatalog) {
    const message = "Esta plataforma todavía no trae el catálogo de dropshipping.";
    await updateAccount(acc.id, { catalog_sync_msg: message, last_sync_at: new Date().toISOString(), last_sync_ok: false, last_sync_msg: message });
    return { ok: false, message, saved: 0, changed: 0 };
  }

  try {
    let session = await loadSession(acc);
    let relogged = false;
    const withSession = async <T>(fn: (s: Session) => Promise<T>): Promise<T> => {
      try {
        return await fn(session);
      } catch (e) {
        if (!(e instanceof SessionExpired) || relogged) throw e;
        relogged = true;
        session = await freshSession((await getAccount(acc.id))!);
        return fn(session);
      }
    };

    let path = acc.catalog_path;
    if (!path) {
      const probe = await withSession(async (s) => {
        const r = await c.discoverCatalogPath!(s);
        if (!r.path && r.attempts.every((a) => a.status === 401 || a.status === 403)) throw new SessionExpired();
        return r;
      });
      const fresh = (await getAccount(acc.id))!;
      await updateAccount(acc.id, { catalog_path: probe.path, debug: { ...(fresh.debug ?? {}), catalog_probe: probe.attempts } });
      if (!probe.path) {
        throw new PlatformError(
          "Inicié sesión, pero aún no encuentro dónde entrega la plataforma el catálogo de dropshipping. Ya quedó el diagnóstico guardado para ajustarlo.",
        );
      }
      path = probe.path;
    }

    let total = 0;
    for (let page = 1; page <= MAX_CATALOG_PAGES && Date.now() < deadline; page++) {
      const res = await withSession((s) => c.fetchCatalog!(s, path!, page));
      const found = extractProducts(res.payload).length;
      if (found === 0) break;
      total += await saveCatalog(acc.id, acc.currency, res.payload);
      if (found < SOYDROP_CATALOG_PAGE_SIZE) break;
    }

    const message = `${total} productos de la competencia actualizados`;
    await updateAccount(acc.id, {
      catalog_sync_at: new Date().toISOString(),
      catalog_sync_msg: message,
      last_sync_at: new Date().toISOString(),
      last_sync_ok: true,
      last_sync_msg: message,
    });
    return { ok: true, message, saved: total, changed: 0 }; // el catálogo de la competencia no está en la caché
  } catch (e) {
    const message = e instanceof PlatformError || e instanceof SessionExpired
      ? e.message
      : `Error inesperado: ${e instanceof Error ? e.message : String(e)}`;
    console.error(`catalog sync ${acc.name}`, e);
    await updateAccount(acc.id, { catalog_sync_msg: message, last_sync_at: new Date().toISOString(), last_sync_ok: false, last_sync_msg: message });
    return { ok: false, message, saved: 0, changed: 0 };
  }
}

export async function syncAll(): Promise<Record<string, SyncResult>> {
  await purgeIngestLog();
  const { data, error } = await db().from("accounts").select("id, name").eq("enabled", true);
  if (error) throw error;
  const out: Record<string, SyncResult> = {};
  const deadline = Date.now() + TIME_BUDGET_MS; // un solo presupuesto para todas las cuentas
  for (const a of data) {
    out[a.name] = await syncAccount(a.id, deadline);
  }
  // guías de las importaciones con 17TRACK (cada una, cada pocas horas); sin clave no hace nada
  if (Date.now() < deadline) await refreshTracking().catch((e) => console.error("importaciones: seguimiento", e));
  // entrada a Drop de lo que recibieron las bodegas: se marcan solas las que Drop ya registró y, de las que
  // llevan más de 2 horas sin entrar, se manda el correo (una vez por recepción). Solo lee lo ya guardado:
  // corre aunque alguna cuenta no haya podido sincronizar
  await advanceDropEntries().catch((e) => console.error("entrada a Drop: marcar", e));
  await notifyLateEntries(digestRecipients).catch((e) => console.error("entrada a Drop: aviso", e));
  // alertas de inventario (la etapa previa de Solicitudes): se abren las nuevas, se actualizan las abiertas y se
  // resuelven las que ya no hacen falta, con lo que quedó guardado de esta sincronización
  // (si la sincronización ya se pasó de su tiempo, quedan para la siguiente: en 10 minutos)
  if (Date.now() < deadline) {
    await syncStockAlerts().catch((e) => console.error("alertas de inventario", e));
    // correo de las muy urgentes: al abrirse y cada 24 horas mientras nadie las confirme o las descarte
    await notifyStockAlerts().catch((e) => console.error("alertas de inventario: aviso", e));
    // las solicitudes avanzan solas con lo que ya pasó (orden, traslado enviado, llegada, entrada a Drop)
    await advanceRequests().catch((e) => console.error("solicitudes: avance", e));
  }
  // devoluciones pendientes de Xpress: qué dice su rastreo de unas cuantas guías por vuelta. Va al final: es lo
  // que menos prisa tiene
  if (Date.now() < deadline) await refreshXpressReturns(deadline).catch((e) => console.error("devoluciones: rastreo de Xpress", e));
  return out;
}

/**
 * Saldo actual de la billetera del proveedor. La ruta se busca la primera vez (y otra vez si
 * deja de responder); si no aparece, se reintenta cada 6 h con el diagnóstico guardado en debug.
 */
async function syncWallet(acc: Account, withSession: <T>(fn: (s: Session) => Promise<T>) => Promise<T>, c: Connector): Promise<void> {
  let path = acc.wallet_path;
  if (!path) {
    if (acc.wallet_probe_at && Date.now() - Date.parse(acc.wallet_probe_at) < WALLET_PROBE_EVERY_MS) return;
    const probe = await withSession((s) => c.discoverWalletPath!(s));
    const fresh = (await getAccount(acc.id))!;
    await updateAccount(acc.id, {
      wallet_path: probe.path,
      wallet_probe_at: new Date().toISOString(),
      ...(probe.path ? {} : { wallet_msg: "Todavía no encuentro la billetera en la plataforma: lo vuelvo a intentar en unas horas." }),
      debug: { ...(fresh.debug ?? {}), wallet_probe: probe.attempts },
    });
    if (!probe.path) return;
    path = probe.path;
  }

  let payload: unknown;
  try {
    payload = (await withSession((s) => c.fetchWallet!(s, path!))).payload;
  } catch (e) {
    // la ruta dejó de responder (cambió en la plataforma): buscarla de nuevo
    if (e instanceof PlatformError) await updateAccount(acc.id, { wallet_path: null });
    throw e;
  }
  const reading = walletBalance(payload);
  if (!reading) {
    const fresh = (await getAccount(acc.id))!;
    await updateAccount(acc.id, {
      wallet_path: null,
      wallet_msg: "La billetera respondió, pero sin un saldo legible.",
      debug: { ...(fresh.debug ?? {}), wallet_sample: JSON.stringify(payload).slice(0, 2000) },
    });
    return;
  }
  await updateAccount(acc.id, { wallet_balance: reading.balance, wallet_at: new Date().toISOString(), wallet_msg: null });
}

/**
 * Liquidaciones de Drop: cada una llega en la billetera como "Descuento por liquidación" con la solicitud
 * completa (lib/drop-settlements.ts). La primera vez se lee la billetera entera; después, los últimos 30 días
 * o hasta la liquidación pendiente más vieja (para ver cuándo la pagan o la rechazan). Solo lectura en Drop:
 * aquí se guardan los datos de la plataforma, nunca el vínculo con el PDF (ese lo confirma una persona).
 */
async function syncSettlements(
  acc: Account,
  withSession: <T>(fn: (s: Session) => Promise<T>) => Promise<T>,
  fetchPage: (s: Session, page: number) => Promise<{ payload: unknown }>,
  deadline: number,
): Promise<void> {
  const resume = acc.settlements_resume_page ?? null;
  if (acc.settlements_sync_at && !resume && Date.now() - Date.parse(acc.settlements_sync_at) < SETTLEMENTS_EVERY_MS) return;
  // sin la migración todavía (o sin acceso a la tabla): no leer nada de Drop
  const ready = await db().from("settlements").select("id").limit(1);
  if (ready.error) throw ready.error;
  // primera lectura completa (o una a medias): por tandas, retomando donde quedó
  const full = !acc.settlements_sync_at || !!resume;
  const start = resume ?? 1;
  let cutoff: number | null = null;
  if (!full) {
    const { data, error } = await db().from("settlements").select("requested_at").eq("account_id", acc.id).eq("status", "pending").order("requested_at").limit(1);
    if (error) throw error;
    const oldestPending = data?.[0] ? Date.parse(data[0].requested_at) : Infinity;
    cutoff = Math.min(Date.now() - SETTLEMENTS_WINDOW_DAYS * DAY, oldestPending - 2 * DAY);
  }
  const movements: unknown[] = [];
  let pages = 0;
  let complete = false;
  for (let page = start; page < start + BALANCE_PAGES_PER_RUN && page <= MAX_BALANCE_PAGES && Date.now() < deadline; page++) {
    const res = await withSession((s) => fetchPage(s, page));
    pages++;
    const list = movementList(res.payload);
    movements.push(...list);
    const oldest = oldestMovementAt(res.payload);
    if (list.length < SOYDROP_BALANCE_PAGE_SIZE || (cutoff !== null && oldest !== null && oldest < cutoff)) {
      complete = true;
      break;
    }
  }
  const found = settlementsFromPage({ data: { movements } });
  const operation = guessOrigin(acc.platform_ref_name, acc.name).operation ?? "miranova";
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: acc.timezone || "America/Tegucigalpa" });
  const now = new Date().toISOString();
  const rows = found.map((s) => ({
    ...s,
    company: operation,
    source: "drop",
    account_id: acc.id,
    operation,
    country: isOriginCountry(acc.country) ? acc.country : null,
    currency: acc.currency,
    requested_on: day.format(new Date(s.requested_at)),
    synced_at: now,
  }));
  for (let i = 0; i < rows.length; i += 200) {
    const { error } = await db().from("settlements").upsert(rows.slice(i, i + 200), { onConflict: "source,external_id" });
    if (error) throw error;
  }
  // la primera lectura sigue en la próxima sincronización desde la página que falta (las nuevas que entren
  // mientras tanto corren todo hacia atrás: se releen algunas, ninguna se salta)
  const next = start + pages;
  const pending = full && !complete && next <= MAX_BALANCE_PAGES;
  await updateAccount(acc.id, {
    settlements_sync_at: pending ? acc.settlements_sync_at : now,
    // si no alcanzó a leer ni una página, se queda donde estaba (desde la 1: sin página guardada)
    settlements_resume_page: pending && next > 1 ? next : null,
    settlements_msg: `${found.length} liquidaciones leídas en ${pages} página${pages === 1 ? "" : "s"} de la billetera${pending ? " (sigue en la próxima sincronización)" : complete ? "" : " (solo las más recientes)"}`,
  });
}

/** Movimientos de inventario de los productos revisados hace más tiempo. Devuelve cuántos movimientos nuevos guardó. */
async function syncStockMovements(
  acc: Account,
  withSession: <T>(fn: (s: Session) => Promise<T>) => Promise<T>,
  fetchPage: (s: Session, productId: string, page: number) => Promise<{ payload: unknown }>,
  deadline: number,
): Promise<number> {
  const { data: oldest, error } = await db()
    .from("products")
    .select("external_id")
    .eq("account_id", acc.id)
    .order("movements_sync_at", { ascending: true, nullsFirst: true })
    .limit(MOVEMENT_PRODUCTS_PER_SYNC);
  if (error) throw error;
  // primero los de importaciones por llegar (si no se revisaron hace poco), para ver antes su entrada
  const watch = await productsToWatch(acc.id, todayIn(acc.timezone)).catch(() => [] as string[]);
  let first: string[] = [];
  if (watch.length) {
    const { data: due } = await db().from("products").select("external_id, movements_sync_at").eq("account_id", acc.id).in("external_id", watch);
    first = ((due ?? []) as { external_id: string; movements_sync_at: string | null }[])
      .filter((p) => !p.movements_sync_at || Date.now() - Date.parse(p.movements_sync_at) > WATCH_EVERY_MS)
      .sort((a, b) => (a.movements_sync_at ?? "").localeCompare(b.movements_sync_at ?? ""))
      .slice(0, WATCHED_PER_SYNC)
      .map((p) => p.external_id);
  }
  // y antes que todos, los de recepciones que una bodega ya contó y esperan su entrada a Drop: en cada
  // sincronización, para verla a los pocos minutos de hecha (a las 2 horas sin entrada se avisa)
  const awaited = await entryProductsToWatch(acc.id).catch(() => [] as string[]);
  if (awaited.length) {
    const { data: due } = await db().from("products").select("external_id, movements_sync_at").eq("account_id", acc.id).in("external_id", awaited);
    const urgent = ((due ?? []) as { external_id: string; movements_sync_at: string | null }[])
      .filter((p) => !p.movements_sync_at || Date.now() - Date.parse(p.movements_sync_at) > AWAITED_EVERY_MS)
      .sort((a, b) => (a.movements_sync_at ?? "").localeCompare(b.movements_sync_at ?? ""))
      .slice(0, AWAITED_PER_SYNC)
      .map((p) => p.external_id);
    first = [...urgent, ...first.filter((id) => !urgent.includes(id))];
  }
  const queue = [...first, ...((oldest ?? []) as { external_id: string }[]).map((p) => p.external_id).filter((id) => !first.includes(id))].slice(0, MOVEMENT_PRODUCTS_PER_SYNC);

  let added = 0;
  let sampled = Boolean(acc.debug?.stock_movements_sample);
  let failed: string | null = null;
  for (const productId of queue) {
    if (Date.now() > deadline) break;
    const { data: known } = await db()
      .from("stock_movements")
      .select("external_id")
      .eq("account_id", acc.id)
      .eq("product_external_id", productId);
    const seen = new Set((known ?? []).map((r: { external_id: string }) => r.external_id));

    try {
      for (let page = 1; page <= MAX_MOVEMENT_PAGES && Date.now() < deadline; page++) {
        const { payload } = await withSession((s) => fetchPage(s, productId, page));
        if (!sampled) {
          // muestra de la respuesta real, para revisar el mapeo de campos
          const fresh = (await getAccount(acc.id))!;
          await updateAccount(acc.id, { debug: { ...(fresh.debug ?? {}), stock_movements_sample: JSON.stringify(payload).slice(0, 4000) } });
          sampled = true;
        }
        const list = extractMovements(payload);
        const fresh = list.filter((m) => !seen.has(m.external_id));
        if (fresh.length) {
          const rows = fresh.map((m) => ({ ...m, account_id: acc.id, product_external_id: productId }));
          const { error: e } = await db().from("stock_movements").upsert(rows, { onConflict: "account_id,product_external_id,external_id", ignoreDuplicates: true });
          if (e) throw e;
          added += fresh.length;
          for (const m of fresh) seen.add(m.external_id);
        }
        // se detiene al llegar a movimientos ya guardados o a la última página
        if (fresh.length < list.length || list.length < STOCK_MOVEMENTS_PAGE_SIZE) break;
      }
    } catch (e) {
      if (e instanceof SessionExpired) throw e;
      // un producto que Drop ya borró (404) o una caída momentánea no frena a los demás: antes, el
      // mismo producto quedaba primero en la fila y trababa los movimientos de toda la cuenta
      failed = `${productId}: ${e instanceof Error ? e.message : String(e)}`;
    }
    await db().from("products").update({ movements_sync_at: new Date().toISOString() }).eq("account_id", acc.id).eq("external_id", productId);
  }
  // el último error queda a la vista en el diagnóstico; si esta vez no hubo, se limpia
  if (failed || acc.debug?.stock_movements_error) {
    const fresh = (await getAccount(acc.id))!;
    await updateAccount(acc.id, { debug: { ...(fresh.debug ?? {}), stock_movements_error: failed ?? undefined } });
  }
  return added;
}
