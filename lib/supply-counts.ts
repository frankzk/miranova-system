import "server-only";
import { pendingEntryCount } from "./drop-entry-data";
import { isActive } from "./imports";
import { inLabView, LAB_VIEWS } from "./lab-purchases";
import { can, comprasViews, type Grantee } from "./permissions";
import { db } from "./supabase";
import { OPEN_STATUSES } from "./store-requests";
import { listPending, listPoints, listTransfers } from "./transfers-data";

// Abastecimiento: cuántos casos abiertos tiene cada pestaña. Se cuentan con las mismas reglas que sus listas y solo
// lo que ese usuario puede abrir. Si una cuenta no se puede leer, su pestaña sale sin número.

export type SupplyTab = "requests" | "transfers" | "labs" | "imports" | "entry";
export type SupplyCounts = Partial<Record<SupplyTab, number>>;

/** Los estados de una tabla (son pocas filas: se cuentan aquí con la misma regla que usa la lista). */
async function statuses(table: "store_requests" | "lab_purchases" | "imports"): Promise<string[]> {
  const { data, error } = await db().from(table).select("status").limit(5000);
  if (error) throw error;
  return ((data ?? []) as { status: string }[]).map((r) => r.status);
}

/** Traslados: los que van en camino, los armados que no salen y un caso por cada país al que ya se puede armar uno. */
async function openTransfers(edit: boolean): Promise<number> {
  const [transfers, points] = await Promise.all([listTransfers(), listPoints()]);
  const pending = edit ? await listPending(transfers, points) : [];
  return transfers.filter((t) => t.status === "transit" || t.status === "preparing").length + new Set(pending.filter((p) => !p.waiting).map((p) => p.country)).size;
}

/** Los casos abiertos de cada pestaña que ve este usuario. No falla: lo que no se pudo contar queda sin número. */
export async function supplyCounts(user: Grantee): Promise<SupplyCounts> {
  const views = comprasViews(user);
  const jobs: [SupplyTab, boolean, () => Promise<number>][] = [
    ["requests", can(user, "requests"), async () => (await statuses("store_requests")).filter((s) => (OPEN_STATUSES as readonly string[]).includes(s)).length],
    ["transfers", views.transfers, () => openTransfers(can(user, "imports"))],
    ["labs", views.labs, async () => (await statuses("lab_purchases")).filter((s) => inLabView({ status: s as "requested" }, LAB_VIEWS[0])).length],
    ["imports", views.imports, async () => (await statuses("imports")).filter(isActive).length],
    ["entry", views.transfers, pendingEntryCount],
  ];
  const out: SupplyCounts = {};
  await Promise.all(jobs.filter(([, on]) => on).map(async ([tab, , count]) => {
    try {
      out[tab] = await count();
    } catch (e) {
      console.error("abastecimiento: contador", tab, e);
    }
  }));
  return out;
}
