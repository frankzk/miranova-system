"use server";

import { revalidatePath } from "next/cache";
import { authorizeAction } from "@/lib/auth";
import { setProductLink, syncStockAlerts } from "@/lib/stock-alerts-data";

export type LinkState = { ok: boolean; msg: string } | null;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Confirmar una equivalencia dudosa: el producto es el mismo que ese de Guatemala, o no tiene equivalente. Lo
 * decide quien usa Solicitudes, porque cambia lo que sugieren las alertas de inventario.
 */
export async function saveProductLink(_prev: LinkState, form: FormData): Promise<LinkState> {
  const auth = await authorizeAction("requests");
  if (!auth.ok) return auth;
  const account = String(form.get("account_id") ?? "");
  const product = String(form.get("external_id") ?? "").slice(0, 120);
  const hub = String(form.get("hub_external_id") ?? "").slice(0, 120);
  if (!UUID.test(account) || !product) return { ok: false, msg: "Ese producto ya no existe." };
  const r = await setProductLink(account, product, hub || null, auth.user.id);
  if ("error" in r) return { ok: false, msg: r.error };
  await syncStockAlerts().catch((e) => console.error("equivalencias: recalcular alertas", e));
  revalidatePath("/products/coverage");
  revalidatePath("/requests");
  return { ok: true, msg: hub ? "Unidos: las alertas ya lo toman en cuenta." : "Marcado sin equivalente." };
}
