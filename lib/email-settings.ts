import "server-only";
import { decrypt, encrypt } from "./crypto";
import { appPassword, type PanelEmail, type PanelProvider } from "./email-config";
import { db } from "./supabase";

// Ajustes → Correo: con qué se envía (Gmail con su contraseña de aplicación, o Brevo con su clave API; las
// dos cifradas con ENCRYPTION_KEY, igual que las contraseñas de las plataformas) y a quién le llega el resumen diario.
// Tabla app_settings, clave "email" (migración 0028).

const KEY = "email";
type Stored = {
  gmail_user?: string | null;
  gmail_app_password?: string | null;
  digest_to?: string[];
  provider?: PanelProvider;
  brevo_api_key?: string | null;
  brevo_sender?: string | null;
  brevo_sender_name?: string | null;
};

const open = (enc: string | null | undefined): string | null => {
  if (!enc) return null;
  try {
    return decrypt(enc);
  } catch {
    return null; // otra ENCRYPTION_KEY: hay que volver a escribirla
  }
};

const missingTable = (e: { code?: string }) => e.code === "42P01" || e.code === "PGRST205";

async function stored(): Promise<Stored | null> {
  const { data, error } = await db().from("app_settings").select("value").eq("key", KEY).maybeSingle();
  if (error) {
    if (missingTable(error)) return null;
    throw error;
  }
  return data ? ((data.value ?? {}) as Stored) : null;
}

export async function loadPanelEmail(): Promise<PanelEmail | null> {
  const v = await stored();
  if (!v) return null;
  return {
    gmailUser: v.gmail_user || null,
    gmailAppPassword: open(v.gmail_app_password),
    digestTo: Array.isArray(v.digest_to) ? v.digest_to : [],
    provider: v.provider === "brevo" ? "brevo" : "gmail",
    brevoKey: open(v.brevo_api_key),
    brevoSender: v.brevo_sender || null,
    brevoSenderName: v.brevo_sender_name || null,
  };
}

/**
 * Guarda los ajustes. `newPassword` / `newBrevoKey` vacíos conservan lo guardado; sin correo que envía
 * (o sin remitente de Brevo), se borra también su contraseña o llave.
 */
export async function savePanelEmail(
  next: {
    provider: PanelProvider; gmailUser: string | null; newPassword: string; digestTo: string[];
    brevoSender: string | null; brevoSenderName: string | null; newBrevoKey: string;
  },
  userId: string,
): Promise<string | null> {
  const prev = await stored();
  const pass = !next.gmailUser ? null : next.newPassword ? encrypt(appPassword(next.newPassword)) : prev?.gmail_app_password ?? null;
  const brevoKey = !next.brevoSender ? null : next.newBrevoKey ? encrypt(next.newBrevoKey.trim()) : prev?.brevo_api_key ?? null;
  const value: Stored = {
    provider: next.provider, gmail_user: next.gmailUser, gmail_app_password: pass, digest_to: next.digestTo,
    brevo_api_key: brevoKey, brevo_sender: next.brevoSender, brevo_sender_name: next.brevoSenderName,
  };
  // borrar e insertar: lo mismo que un upsert, y funciona igual con los datos de prueba
  const del = await db().from("app_settings").delete().eq("key", KEY);
  if (del.error) return del.error.message;
  const { error } = await db().from("app_settings").insert({ key: KEY, value, updated_by: userId, updated_at: new Date().toISOString() });
  return error ? error.message : null;
}
