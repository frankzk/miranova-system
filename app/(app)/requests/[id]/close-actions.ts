"use server";

import { revalidatePath } from "next/cache";
import { authorizeAction } from "@/lib/auth";
import { countryByCode } from "@/lib/countries";
import { cleanClose } from "@/lib/request-close";
import { closeGroups } from "@/lib/request-close-data";
import { listRequests } from "@/lib/store-requests-data";
import { db } from "@/lib/supabase";

// Cerrar una solicitud que ya entró a Drop, con la entrada que Drop registró como prueba. No hace falta ser dueño: lo
// que se pone a mano sin prueba sigue siendo solo de los dueños (setRequestStatus).

export type CloseResult = { ok: boolean; msg: string };
const no = (msg: string): CloseResult => ({ ok: false, msg });

export async function closeRequest(input: { id?: string; keys?: string[] }): Promise<CloseResult> {
  const auth = await authorizeAction("requests");
  if (!auth.ok) return auth;
  const id = String(input?.id ?? "");
  const all = await listRequests();
  const r = all.find((x) => x.id === id);
  if (!r) return no("Esa solicitud ya no existe.");
  if (r.status === "done") return no("Esa solicitud ya está cerrada.");
  // se vuelve a leer de Drop: lo que llega del navegador solo dice cuáles se eligieron
  const groups = await closeGroups(r, all);
  const c = cleanClose(groups, (Array.isArray(input?.keys) ? input.keys : []).slice(0, 200).map(String), (x) => countryByCode(x)?.name ?? x);
  if (!c.ok) return no(c.msg);
  const today = new Intl.DateTimeFormat("es-HN", { day: "numeric", month: "short", year: "numeric", timeZone: "America/Tegucigalpa" }).format(new Date()).replace(/\./g, "");
  const notes = [r.notes, `[${today} · ${auth.user.name ?? "Miranova"}] Cerrada: ${c.note}`].filter(Boolean).join("\n").slice(0, 2000);
  const { error } = await db().from("store_requests").update({ status: "done", hold_reason: null, hold_note: null, notes, closed_with: c.keys, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) return no(`No se pudo cerrar: ${error.message}`);
  for (const p of ["/requests", `/requests/${id}`, "/imports/transfers", "/envios"]) revalidatePath(p);
  return { ok: true, msg: "Solicitud cerrada." };
}
