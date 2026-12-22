"use server";

import { revalidatePath } from "next/cache";
import { authorizeAction } from "@/lib/auth";
import { automaticCostFx, cleanProfitProduct, parseMoney, type MarketInput } from "@/lib/profit";
import { cleanCostProduct, costMarketWrites } from "@/lib/profit-access";
import { can } from "@/lib/permissions";
import { listProfitProducts, marketAccounts } from "@/lib/profit-data";
import { purchaseWrites, transferWrites } from "@/lib/real-costs";
import { loadRealCosts } from "@/lib/real-costs-data";
import { db } from "@/lib/supabase";

// Rentabilidad: guardar y borrar fichas de costos, y vincular productos de la plataforma a una ficha.

export type ProfitFormState = { ok: boolean; msg: string } | null;

const field = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail = (msg: string): ProfitFormState => ({ ok: false, msg });
const GONE = "Esa ficha ya no existe.";

function refresh() {
  revalidatePath("/profit");
  revalidatePath("/profit/costs");
  revalidatePath("/profit/prices");
}

/** Productos de la plataforma que ya están en otra ficha: "X (Drop Honduras) ya está en la ficha de Y". */
async function linkConflicts(links: { account_id: string; product_key: string }[], self: string | null, accountName: (id: string) => string): Promise<string | null> {
  if (!links.length) return null;
  const { data, error } = await db()
    .from("profit_links")
    .select("account_id, product_key, product_id")
    .in("product_key", links.map((l) => l.product_key));
  if (error) return `No se pudo revisar los productos vinculados: ${error.message}`;
  const taken = ((data ?? []) as { account_id: string; product_key: string; product_id: string }[])
    .filter((r) => r.product_id !== self && links.some((l) => l.account_id === r.account_id && l.product_key === r.product_key));
  if (!taken.length) return null;
  const { data: owners } = await db().from("profit_products").select("id, name").in("id", [...new Set(taken.map((t) => t.product_id))]);
  const owner = new Map(((owners ?? []) as { id: string; name: string }[]).map((o) => [o.id, o.name]));
  const t = taken[0];
  return `El producto elegido en ${accountName(t.account_id)} ya está en la ficha de ${owner.get(t.product_id) ?? "otro producto"}. Quítalo de esa ficha o elige otro.`;
}

/** Ficha nueva o editada: costos comunes, cada cuenta (traslado, precios, cantidad) y los productos vinculados. */
export async function saveProfitProduct(_prev: ProfitFormState, form: FormData): Promise<ProfitFormState> {
  const auth = await authorizeAction("product_costs");
  if (!auth.ok) return auth;
  const id = field(form, "id");
  if (id && !UUID.test(id)) return fail(GONE);
  const accounts = await marketAccounts();
  const hnlFx = automaticCostFx(accounts, "HNL"), gtqFx = automaticCostFx(accounts, "GTQ");
  if (field(form, "cost_currency") === "HNL" && hnlFx === null) {
    return fail("Todavía no hay un tipo de cambio de lempiras sincronizado. Vuelve a intentar después de sincronizar la cuenta de Honduras.");
  }
  const markets: Record<string, MarketInput> = {};
  for (const a of accounts) {
    markets[a.id] = {
      carrier: field(form, `m_${a.id}_carrier`),
      transfer_cost: field(form, `m_${a.id}_transfer`),
      transfer_currency: field(form, `m_${a.id}_transfer_currency`) || field(form, "cost_currency") || "USD",
      ...(form.has(`m_${a.id}_collection`) ? {
        collection_cost: field(form, `m_${a.id}_collection`),
        collection_currency: field(form, `m_${a.id}_collection_currency`) || field(form, `m_${a.id}_transfer_currency`) || field(form, "cost_currency") || "USD",
      } : {}),
      qty_in: field(form, `m_${a.id}_qty`),
    };
  }
  const baseCurrency = field(form, "cost_currency") || "USD";
  const usedCurrencies = new Set([baseCurrency]);
  if ((parseMoney(field(form, "import_cost")) ?? 0) > 0) usedCurrencies.add(field(form, "import_currency") || baseCurrency);
  if ((parseMoney(field(form, "pickup_cost")) ?? 0) > 0) usedCurrencies.add(field(form, "pickup_currency") || baseCurrency);
  for (const m of Object.values(markets)) if ((parseMoney(m.transfer_cost) ?? 0) > 0) usedCurrencies.add(m.transfer_currency || baseCurrency);
  for (const m of Object.values(markets)) if ((parseMoney(m.collection_cost) ?? 0) > 0) usedCurrencies.add(m.collection_currency || m.transfer_currency || baseCurrency);
  for (const currency of ["GTQ", "HNL"] as const) {
    if (usedCurrencies.has(currency) && automaticCostFx(accounts, currency) === null) return fail(`Falta una tasa automática sincronizada para ${currency}. Sincroniza la cuenta antes de guardar.`);
  }
  // el producto elegido en cada cuenta y los demás que se dejaron marcados, como "cuenta|product_key"
  const links = [
    ...accounts.map((a) => (field(form, `link_${a.id}`) ? `${a.id}|${field(form, `link_${a.id}`)}` : "")).filter(Boolean),
    ...form.getAll("links_extra").map(String),
  ];
  const c = cleanCostProduct(
    {
      name: field(form, "name"),
      cost_currency: field(form, "cost_currency"),
      fx_gtq_per_usd: gtqFx === null ? "" : String(gtqFx),
      import_currency: field(form, "import_currency") || field(form, "cost_currency") || "USD",
      pickup_currency: field(form, "pickup_currency") || field(form, "cost_currency") || "USD",
      fx_hnl_per_usd: hnlFx === null ? "" : String(hnlFx),
      unit_cost: field(form, "unit_cost"),
      import_cost: field(form, "import_cost"),
      pickup_cost: field(form, "pickup_cost"),
      notes: field(form, "notes"),
      markets,
      links,
    },
    accounts,
  );
  if (!c.ok) return fail(c.msg);
  const nameOf = (aid: string) => accounts.find((a) => a.id === aid)?.name ?? "otra cuenta";
  const conflict = await linkConflicts(c.links, id || null, nameOf);
  if (conflict) return fail(conflict);

  const now = new Date().toISOString();
  let productId = id;
  if (id) {
    const { data, error } = await db().from("profit_products").update({ ...c.row, updated_at: now }).eq("id", id).select("id");
    if (error) return fail(error.code === "23505" ? `Ya hay una ficha llamada ${c.row.name}.` : `No se pudo guardar: ${error.message}`);
    if (!data?.length) return fail(GONE);
  } else {
    const { data, error } = await db().from("profit_products").insert({ ...c.row, created_by: auth.user.id, created_at: now, updated_at: now }).select("id").single();
    if (error) return fail(error.code === "23505" ? `Ya hay una ficha llamada ${c.row.name}: búscala en la lista y edítala.` : `No se pudo guardar: ${error.message}`);
    productId = (data as { id: string }).id;
  }

  // Update only cost columns; never delete markets or overwrite commercial prices.
  const existing = await db().from("profit_markets").select("account_id").eq("product_id", productId);
  if (existing.error) return fail(`No se pudo leer las cuentas: ${existing.error.message}`);
  const known = new Set(accounts.map((a) => a.id));
  const ids = [...new Set([...c.markets.filter((m) => m.carrier || m.transfer_cost !== null || m.collection_cost != null || m.qty_in !== null).map((m) => m.account_id), ...c.links.map((l) => l.account_id),
    ...(existing.data ?? []).map((m: { account_id: string }) => m.account_id).filter((id: string) => known.has(id))])];
  if (ids.length) {
    const { error } = await db().from("profit_markets").upsert(costMarketWrites(productId, c.markets, ids), { onConflict: "product_id,account_id" });
    if (error) return fail(`No se pudo guardar las cuentas: ${error.message}`);
  }
  const delL = await db().from("profit_links").delete().eq("product_id", productId);
  if (delL.error) return fail(`No se pudo guardar los productos vinculados: ${delL.error.message}`);
  if (c.links.length) {
    const { error } = await db().from("profit_links").insert(c.links.map((l) => ({ ...l, product_id: productId, created_at: now })));
    if (error) return fail(error.code === "23505" ? "Uno de los productos elegidos se acaba de vincular a otra ficha. Vuelve a abrir la ficha." : `No se pudo guardar los productos vinculados: ${error.message}`);
  }
  refresh();
  const missingCost = c.row.unit_cost === null ? " Falta el costo: hasta cargarlo no entra en la utilidad." : "";
  return { ok: true, msg: `${id ? "Guardado" : `Ficha de ${c.row.name} creada`}.${missingCost}` };
}

export async function deleteProfitProduct(_prev: ProfitFormState, form: FormData): Promise<ProfitFormState> {
  const auth = await authorizeAction("product_costs");
  if (!auth.ok) return auth;
  if (!can(auth.user, "product_prices")) return fail("Borrar una ficha también elimina sus precios. Necesitas Costos de productos y Precios comerciales.");
  const id = field(form, "id");
  if (!UUID.test(id)) return fail(GONE);
  const { error } = await db().from("profit_products").delete().eq("id", id);
  if (error) return fail(`No se pudo borrar: ${error.message}`);
  refresh();
  return { ok: true, msg: "Ficha borrada." };
}

/**
 * Usar en la ficha el costo real: el de su última importación (compra e importación por unidad) o el
 * de su último traslado a una cuenta. El monto se vuelve a calcular aquí; del formulario solo llega cuál.
 */
export async function applyRealCost(_prev: ProfitFormState, form: FormData): Promise<ProfitFormState> {
  const auth = await authorizeAction("product_costs");
  if (!auth.ok) return auth;
  if (!can(auth.user, "money")) return fail("Los costos de importaciones y traslados requieren el permiso de Dinero.");
  const id = field(form, "id");
  const what = field(form, "what");
  const accountId = field(form, "account_id");
  if (!UUID.test(id)) return fail(GONE);
  const [products, accounts] = await Promise.all([listProfitProducts(), marketAccounts()]);
  const p = products.find((x) => x.id === id);
  if (!p) return fail(GONE);
  const real = (await loadRealCosts(products, accounts)).find((r) => r.product_id === id);
  const now = new Date().toISOString();
  const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const STALE = "Ese costo ya cambió: vuelve a abrir la página.";

  if (what === "purchase") {
    const buy = real?.purchase;
    // el código de la importación con que se mostró: si ya es otra, no se aplica a ciegas
    if (!buy || buy.code !== field(form, "code")) return fail(STALE);
    const extra = buy.import_cost;
    if (extra === null) return fail(`A ${buy.code} le faltan los impuestos de importación: cárgalos en Abastecimiento › Importaciones (Costos, tipo Importación) para usar su costo.`);
    const w = purchaseWrites(p, { unit_cost: buy.unit_cost, import_cost: extra });
    const { data, error } = await db().from("profit_products").update({ ...w.product, updated_at: now }).eq("id", id).select("id");
    if (error) return fail(`No se pudo guardar: ${error.message}`);
    if (!data?.length) return fail(GONE);
    if (w.markets.length) {
      const { error: mErr } = await db().from("profit_markets").upsert(w.markets.map((m) => ({ product_id: id, ...m })), { onConflict: "product_id,account_id" });
      if (mErr) return fail(`Se guardó el costo, pero no la moneda de las cuentas: ${mErr.message}. Revisa la ficha.`);
    }
    refresh();
    return { ok: true, msg: `${p.name}: costo ${usd(buy.unit_cost)} + ${usd(extra)} de importación, según ${buy.code}.` };
  }
  if (what === "transfer") {
    const t = real?.transfers.find((x) => x.account_id === accountId);
    if (!t || t.code !== field(form, "code")) return fail(STALE);
    const { error } = await db().from("profit_markets").upsert({ product_id: id, ...transferWrites(p, accountId, t.per_unit) }, { onConflict: "product_id,account_id" });
    if (error) return fail(`No se pudo guardar: ${error.message}`);
    refresh();
    return { ok: true, msg: `${p.name}: traslado ${usd(t.per_unit)} por unidad, según ${t.code}.` };
  }
  return fail("No se indicó qué costo usar.");
}

/** Desde "Entregados sin ficha": este producto de la plataforma es el de una ficha que ya existe. */
export async function linkToProfitProduct(_prev: ProfitFormState, form: FormData): Promise<ProfitFormState> {
  const auth = await authorizeAction("product_costs");
  if (!auth.ok) return auth;
  const productId = field(form, "product_id");
  const account_id = field(form, "account_id");
  const product_key = field(form, "product_key");
  if (!UUID.test(productId)) return fail("Elige la ficha.");
  if (!UUID.test(account_id) || !product_key || product_key.length > 200) return fail("Ese producto ya no está.");
  const { data: p } = await db().from("profit_products").select("name").eq("id", productId).maybeSingle();
  if (!p) return fail(GONE);
  const { error } = await db().from("profit_links").insert({ account_id, product_key, product_id: productId, created_at: new Date().toISOString() });
  if (error) return fail(error.code === "23505" ? "Ese producto ya está en otra ficha." : `No se pudo vincular: ${error.message}`);
  refresh();
  return { ok: true, msg: `Vinculado a ${(p as { name: string }).name}.` };
}

/** Commercial prices are saved separately and cannot overwrite costs or links. */
export async function saveProductPrices(_prev: ProfitFormState, form: FormData): Promise<ProfitFormState> {
  const auth = await authorizeAction("product_prices");
  if (!auth.ok) return auth;
  const id = field(form, "id");
  if (!UUID.test(id)) return fail(GONE);
  const accounts = await marketAccounts();
  const markets = Object.fromEntries(accounts.map((a) => [a.id, {
    price_community: field(form, `m_${a.id}_pc`), price_users: field(form, `m_${a.id}_pu`),
  }]));
  const c = cleanProfitProduct({ name: "Precios", markets }, accounts);
  if (!c.ok) return fail(c.msg);
  const p = await db().from("profit_products").select("id").eq("id", id).maybeSingle();
  if (p.error) return fail("No se pudo comprobar la ficha. Inténtalo de nuevo.");
  if (!p.data) return fail(GONE);
  const existing = await db().from("profit_markets").select("account_id").eq("product_id", id);
  if (existing.error) return fail("No se pudo leer las cuentas. Inténtalo de nuevo.");
  const ids = new Set([...c.markets.map((m) => m.account_id), ...(existing.data ?? []).map((m: { account_id: string }) => m.account_id)]);
  const rows = accounts.filter((a) => ids.has(a.id)).map((a) => {
    const m = c.markets.find((m) => m.account_id === a.id);
    return { product_id: id, account_id: a.id, price_community: m?.price_community ?? null, price_users: m?.price_users ?? null };
  });
  if (rows.length) {
    const { error } = await db().from("profit_markets").upsert(rows, { onConflict: "product_id,account_id" });
    if (error) return fail(`No se pudo guardar los precios: ${error.message}`);
  }
  refresh();
  return { ok: true, msg: "Precios guardados." };
}
