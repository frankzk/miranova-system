// Con qué se envían los correos (puro, para probarlo). Variables en Vercel:
//   Gmail:  GMAIL_USER (la dirección) y GMAIL_APP_PASSWORD (contraseña de aplicación de 16 letras,
//           no la contraseña normal; requiere la verificación en 2 pasos en esa cuenta).
//   Brevo:  BREVO_API_KEY (clave API v3, empieza con "xkeysib-"), BREVO_SENDER (remitente validado en
//           Brevo) y, opcional, BREVO_SENDER_NAME. Gratis hasta 300 correos al día.
//   Resend: RESEND_API_KEY y, con dominio verificado, EMAIL_FROM.
// Si hay varios, gana Gmail, luego Brevo, luego Resend. Lo que se guarda en Ajustes → Correo gana sobre Vercel.

export type Env = Record<string, string | undefined>;

export type EmailProvider = "gmail" | "brevo" | "resend" | null;

/** Con qué se envía según Ajustes → Correo. */
export type PanelProvider = "gmail" | "brevo";

/** Correo configurado en Ajustes → Correo (la contraseña y la llave ya descifradas). */
export type PanelEmail = {
  gmailUser: string | null;
  gmailAppPassword: string | null;
  digestTo: string[];
  /** Sin dato: Gmail (lo único que había antes de Brevo). */
  provider?: PanelProvider;
  brevoKey?: string | null;
  brevoSender?: string | null;
  brevoSenderName?: string | null;
};

/** Brevo completo en Ajustes: llave y remitente. */
export const panelBrevoReady = (p: PanelEmail | null) => Boolean(p?.provider === "brevo" && p.brevoKey && p.brevoSender);

/**
 * Variables con las que se envía: la cuenta de Gmail de Ajustes, si está completa, gana sobre la
 * de Vercel (y entonces el remitente es esa cuenta, no un EMAIL_FROM de otro proveedor).
 */
export function effectiveEnv(panel: PanelEmail | null, env: Env): Env {
  if (panelBrevoReady(panel)) {
    return {
      ...env, GMAIL_USER: undefined, GMAIL_APP_PASSWORD: undefined, EMAIL_FROM: undefined,
      BREVO_API_KEY: panel!.brevoKey!, BREVO_SENDER: panel!.brevoSender!, BREVO_SENDER_NAME: panel!.brevoSenderName || undefined,
    };
  }
  if (panel?.provider !== "brevo" && panel?.gmailUser && panel.gmailAppPassword) {
    return { ...env, GMAIL_USER: panel.gmailUser, GMAIL_APP_PASSWORD: panel.gmailAppPassword, EMAIL_FROM: undefined };
  }
  return env;
}

export const isEmailAddress = (v: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.trim());

export function emailProvider(env: Env): EmailProvider {
  if (env.GMAIL_USER?.trim() && env.GMAIL_APP_PASSWORD?.trim()) return "gmail";
  if (env.BREVO_API_KEY?.trim() && (env.BREVO_SENDER?.trim() || env.EMAIL_FROM?.trim())) return "brevo";
  if (env.RESEND_API_KEY?.trim()) return "resend";
  return null;
}

/** Google muestra la contraseña de aplicación en grupos ("abcd efgh ijkl mnop"): sin espacios. */
export const appPassword = (raw: string) => raw.replace(/\s+/g, "");

/** Remitente: EMAIL_FROM si está; si no, el nombre del panel con la dirección que envía. */
export const senderOf = (env: Env, address: string) => env.EMAIL_FROM?.trim() || `Miranova <${address}>`;

/** "Miranova <avisos@x.com>" → { name, email }; para Brevo, que los pide por separado. */
export function brevoSender(env: Env): { name: string; email: string } | null {
  const email = env.BREVO_SENDER?.trim();
  if (email) return { name: env.BREVO_SENDER_NAME?.trim() || "Miranova", email };
  const m = /^\s*(?:"?([^"<]*?)"?\s*)?<([^>]+)>\s*$/.exec(env.EMAIL_FROM ?? "") ?? null;
  if (m) return { name: m[1]?.trim() || "Miranova", email: m[2].trim() };
  const plain = env.EMAIL_FROM?.trim();
  return plain && isEmailAddress(plain) ? { name: "Miranova", email: plain } : null;
}

/** Las claves API v3 de Brevo empiezan con "xkeysib-"; las SMTP ("xsmtpsib-") no sirven para la API. */
export const brevoKeyProblem = (key: string): string | null =>
  /^xsmtpsib-/i.test(key) ? "Esa es una clave SMTP de Brevo. Crea una clave API (empieza con xkeysib-) en Brevo → SMTP y API → Claves API."
    : /^xkeysib-[a-z0-9-]{20,}$/i.test(key) ? null : "La clave API de Brevo empieza con xkeysib- (Brevo → SMTP y API → Claves API).";

export const NOT_CONFIGURED =
  "Falta configurar el correo: agrega Brevo o una cuenta de Gmail en Ajustes → Correo.";

/** Errores conocidos de los proveedores, en español y con qué hacer. */
export function explainSendError(provider: Exclude<EmailProvider, null>, message: string, code?: string): string {
  if (provider === "gmail" && (code === "EAUTH" || /Username and Password not accepted|Invalid login|535/i.test(message))) {
    return "Gmail no aceptó el correo o la contraseña. Revisa en Ajustes → Correo que sea una contraseña de aplicación (16 letras), no la contraseña normal de la cuenta.";
  }
  const testing = message.match(/only send testing emails to your own email address \(([^)]+)\)/i);
  if (provider === "resend" && testing) {
    return `Resend está en modo de prueba: solo deja enviar a ${testing[1]}. Para enviar a otros correos, verifica tu dominio en resend.com/domains o configura una cuenta de Gmail en Ajustes → Correo.`;
  }
  if (provider === "brevo") {
    if (code === "401" || /key not found|unauthorized|api-key/i.test(message)) return "Brevo no aceptó la clave API. Revisa en Ajustes → Correo que sea una clave API v3 activa (empieza con xkeysib-).";
    const sender = /sender (?:you used )?(\S+@\S+?) is not valid|sender.*not (?:valid|verified)/i.exec(message);
    if (sender) return `Brevo rechazó el remitente${sender[1] ? ` ${sender[1]}` : ""}: valídalo en Brevo → Remitentes, dominios e IP dedicadas, o autentica tu dominio.`;
    if (/not yet activated|account.*(suspended|not activated)/i.test(message)) return "Brevo todavía no activa el envío de correos de esta cuenta: revisa el aviso en tu panel de Brevo.";
    return `Brevo: ${message}`;
  }
  return provider === "gmail" ? `Gmail: ${message}` : `Resend: ${message}`;
}
