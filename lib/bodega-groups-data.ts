import "server-only";
import { isEmailAddress } from "./email-config";
import { webGroupUrl } from "./problem-notices";
import { parseWhatsappGroup } from "./store-contacts";
import { db } from "./supabase";

// Grupo de WhatsApp de cada bodega (equipo operativo de la bodega de Drop o de la bodega propia) y los envíos del
// reporte de Órdenes › Despachos a bodegas. Tablas: supabase/migrations/*_bodega_groups.sql.

const missingTable = (e: { code?: string }) => e.code === "42P01" || e.code === "PGRST205";
export const BODEGA_KEY = /^[A-Z]{2}-(boxful|vendor|none)$/;

export type BodegaGroup = {
  key: string;
  group_name: string | null;
  group_url: string | null;
  group_code: string | null;
  email: string | null;
  updated_at: string;
  updated_by: string | null;
};

export type BodegaSend = { bodega_key: string; bodega_name: string; orders: number; sent_at: string; sent_via: "mcp" | "panel"; sent_by: string | null };

/** El grupo de cada bodega por su clave ("SV-vendor"); `ready` es false si falta la migración. */
export async function bodegaGroups(): Promise<{ groups: Map<string, BodegaGroup>; ready: boolean }> {
  const { data, error } = await db().from("bodega_groups").select("*");
  if (error) {
    if (missingTable(error)) return { groups: new Map(), ready: false };
    throw error;
  }
  return { groups: new Map(((data ?? []) as BodegaGroup[]).map((g) => [g.key, g])), ready: true };
}

/** El último envío de cada bodega. */
export async function lastSends(): Promise<Map<string, BodegaSend>> {
  const { data, error } = await db().from("dispatch_report_sends").select("*").order("sent_at", { ascending: false }).limit(300);
  if (error) {
    if (missingTable(error)) return new Map();
    throw error;
  }
  const out = new Map<string, BodegaSend>();
  for (const s of (data ?? []) as BodegaSend[]) if (!out.has(s.bodega_key)) out.set(s.bodega_key, s);
  return out;
}

/** Enlace para abrir el grupo directo en WhatsApp Web (si quien lo abre ya está en el grupo). */
export const bodegaWebUrl = (g: BodegaGroup | null | undefined) => webGroupUrl(g?.group_code ?? null);

/** Guarda el grupo de una bodega. Devuelve un error en español o null. */
export async function saveBodegaGroup(key: string, input: { name: string; link: string; email: string }, by: string): Promise<string | null> {
  if (!BODEGA_KEY.test(key)) return "Bodega no válida.";
  const name = input.name.replace(/\s+/g, " ").trim().slice(0, 120);
  const link = input.link.trim();
  const group = link ? parseWhatsappGroup(link) : null;
  if (link && !group) return "Pega el enlace de invitación del grupo (https://chat.whatsapp.com/…).";
  const email = input.email.trim().toLowerCase();
  if (email && !isEmailAddress(email)) return "El correo no es válido.";
  const row = {
    key, group_name: name || null, group_url: group?.url ?? null, group_code: group?.code ?? null, email: email || null,
    updated_at: new Date().toISOString(), updated_by: by,
  };
  const { error } = await db().from("bodega_groups").upsert(row, { onConflict: "key" });
  if (error) return missingTable(error) ? "Falta activar los grupos de bodegas en la base de datos." : `No se pudo guardar: ${error.message}`;
  return null;
}

/** Anota que el reporte de una bodega se mandó (a mano o por el asistente). */
export async function logDispatchSend(send: Omit<BodegaSend, "sent_at">): Promise<string | null> {
  const { error } = await db().from("dispatch_report_sends").insert({ ...send, sent_at: new Date().toISOString() });
  if (error) return missingTable(error) ? "Falta activar el registro de envíos en la base de datos." : `No se pudo guardar: ${error.message}`;
  return null;
}
