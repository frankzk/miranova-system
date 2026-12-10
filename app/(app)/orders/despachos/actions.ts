"use server";

import { revalidatePath } from "next/cache";
import { authorizeAction } from "@/lib/auth";
import { BODEGA_KEY, logDispatchSend, saveBodegaGroup } from "@/lib/bodega-groups-data";
import { dispatchReport } from "@/lib/dispatch-report-data";

// Órdenes › Despachos a bodegas: el grupo de WhatsApp de cada bodega y marcar enviado un reporte mandado a mano.

export type DispatchFormState = { ok: boolean; msg: string } | null;

const field = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

export async function saveBodegaGroupAction(_prev: DispatchFormState, form: FormData): Promise<DispatchFormState> {
  const auth = await authorizeAction("orders");
  if (!auth.ok) return auth;
  const err = await saveBodegaGroup(field(form, "key"), { name: field(form, "group_name"), link: field(form, "group"), email: field(form, "email") }, auth.user.name);
  if (err) return { ok: false, msg: err };
  revalidatePath("/orders/despachos");
  return { ok: true, msg: "Grupo guardado." };
}

export async function markDispatchSentAction(_prev: DispatchFormState, form: FormData): Promise<DispatchFormState> {
  const auth = await authorizeAction("orders");
  if (!auth.ok) return auth;
  const key = field(form, "key");
  if (!BODEGA_KEY.test(key)) return { ok: false, msg: "Bodega no válida." };
  const group = (await dispatchReport()).groups.find((g) => g.key === key);
  if (!group) return { ok: false, msg: "Bodega no encontrada." };
  const err = await logDispatchSend({ bodega_key: key, bodega_name: group.name, orders: group.lines.length, sent_via: "panel", sent_by: auth.user.name });
  if (err) return { ok: false, msg: err };
  revalidatePath("/orders/despachos");
  return { ok: true, msg: "Marcado como enviado." };
}
