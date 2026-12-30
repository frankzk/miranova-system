"use server";

import { revalidatePath } from "next/cache";
import { markAddressNoticeSent } from "@/lib/address-notices-data";
import { authorizeAction } from "@/lib/auth";
import type { NoticeFormState } from "../avisos/actions";

// Órdenes › Direcciones incompletas: marcar enviado un aviso mandado a mano (si Grok no lo mandó).

export async function markAddressAction(_prev: NoticeFormState, form: FormData): Promise<NoticeFormState> {
  const auth = await authorizeAction("orders");
  if (!auth.ok) return auth;
  const r = await markAddressNoticeSent(String(form.get("batch") ?? "").trim(), "panel", auth.user.name);
  if (!r.ok) return { ok: false, msg: r.msg };
  revalidatePath("/orders/direcciones");
  return { ok: true, msg: r.already ? "Ya estaba marcado como enviado." : "Marcado como enviado." };
}
