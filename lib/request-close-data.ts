import "server-only";
import { dropAccounts } from "./drop-entry-data";
import { productKey } from "./inventory";
import { stockEntries } from "./inventory-data";
import { closeNeeds, entryKey, type CloseGroup, type DropEntry } from "./request-close";
import { dropCatalog } from "./request-page-data";
import { norm, requestLines } from "./store-requests";
import { listRequestProducts, type RequestRow } from "./store-requests-data";
import { db } from "./supabase";

// Las entradas de Drop que pueden cerrar una solicitud: del mismo producto (por su nombre o por el que se eligió en el
// paso Producto), en las cuentas de sus países, desde el día en que se pidió.

/** Con qué entradas se cerró cada solicitud. Sin la migración, ninguna. */
async function usedEntries(requests: readonly RequestRow[], except: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const { data, error } = await db().from("store_requests").select("id, closed_with").eq("status", "done").limit(5000);
  if (error) return out;
  for (const r of (data ?? []) as { id: string; closed_with: unknown }[]) {
    if (r.id === except || !Array.isArray(r.closed_with)) continue;
    const who = requests.find((x) => x.id === r.id)?.store_name ?? "otra tienda";
    for (const k of r.closed_with) out.set(String(k), who);
  }
  return out;
}

export async function closeGroups(r: RequestRow, all: readonly RequestRow[]): Promise<CloseGroup[]> {
  const [created, catalog, accounts, used] = await Promise.all([listRequestProducts(), dropCatalog(), dropAccounts(), usedEntries(all, r.id)]);
  const country = new Map(accounts.map((a) => [a.id, a.country]));
  const lines = requestLines(r);
  const refs = new Map(lines.map((l) => {
    const linked = created.find((p) => norm(p.name) === norm(l.product))?.linked;
    const names = new Set([l.product, ...(linked ? [linked.name] : [])].map(norm));
    return [l.product, catalog.filter((p) => names.has(norm(p.name)) || (linked && p.account_id === linked.account_id && p.external_id === linked.external_id))] as const;
  }));
  const entries = await stockEntries([...refs.values()].flat(), `${r.requested_at}T00:00:00Z`);
  return closeNeeds(lines).map((need) => {
    const places = need.country ? [need.country] : r.countries;
    const found: DropEntry[] = (refs.get(need.product) ?? []).filter((p) => places.includes(country.get(p.account_id) ?? "")).flatMap((p) => (entries.get(productKey(p.account_id, p.external_id)) ?? []).map((e) => {
      const key = entryKey({ account_id: p.account_id, external_id: p.external_id, at: e.at, units: e.units });
      return { key, country: country.get(p.account_id)!, product: p.name, at: e.at, units: e.units, used_by: used.get(key) ?? null };
    }));
    return { ...need, entries: found.sort((a, b) => a.at.localeCompare(b.at)) };
  });
}
