"use client";

import { useActionState, useEffect, useState } from "react";
import { SubmitButton } from "./submit-button";

export type EmailFormState = { ok: boolean; msg: string } | null;
type Action = (prev: EmailFormState, form: FormData) => Promise<EmailFormState>;

function Msg({ state }: { state: EmailFormState }) {
  if (!state) return null;
  return <p className="fu-msg" data-ok={state.ok} role={state.ok ? "status" : "alert"}>{state.msg}</p>;
}

/** Con qué se envía (Gmail o Brevo) y a quién le llega el resumen diario. La contraseña y la llave nunca vuelven al navegador. */
export function EmailSettingsForm({
  action, provider: initialProvider, gmailUser, hasPassword, digestTo, brevoSender, brevoSenderName, hasBrevoKey,
}: {
  action: Action; provider: "gmail" | "brevo"; gmailUser: string; hasPassword: boolean; digestTo: string[];
  brevoSender: string; brevoSenderName: string; hasBrevoKey: boolean;
}) {
  const [state, run] = useActionState(action, null);
  // campos controlados: React vacía el formulario tras cada envío y, si algo no pasa la
  // validación, no hay que volver a escribirlo todo
  const [provider, setProvider] = useState(initialProvider);
  const [user, setUser] = useState(gmailUser);
  const [pass, setPass] = useState("");
  const [sender, setSender] = useState(brevoSender);
  const [senderName, setSenderName] = useState(brevoSenderName);
  const [key, setKey] = useState("");
  const [to, setTo] = useState(digestTo.join(", "));
  useEffect(() => {
    if (state?.ok) {
      setPass("");
      setKey("");
    }
  }, [state]);
  return (
    <form action={run} className="em-form">
      <fieldset className="em-provider">
        <legend>Enviar con</legend>
        <label><input type="radio" name="provider" value="brevo" checked={provider === "brevo"} onChange={() => setProvider("brevo")} /> Brevo <span className="hint">gratis hasta 300 correos al día</span></label>
        <label><input type="radio" name="provider" value="gmail" checked={provider === "gmail"} onChange={() => setProvider("gmail")} /> Gmail</label>
      </fieldset>
      {provider === "brevo" ? (
        <>
          <div className="ct-row">
            <label className="field">
              <span>Remitente <span className="hint">validado en Brevo</span></span>
              <input className="input" name="brevo_sender" type="email" value={sender} onChange={(e) => setSender(e.target.value)} autoComplete="off" spellCheck={false} placeholder="ej. avisos@miranova.com" />
            </label>
            <label className="field">
              <span>Nombre que se ve</span>
              <input className="input" name="brevo_sender_name" maxLength={60} value={senderName} onChange={(e) => setSenderName(e.target.value)} autoComplete="off" placeholder="Miranova" />
            </label>
          </div>
          <label className="field">
            <span>Clave API de Brevo <span className="hint">empieza con xkeysib-</span></span>
            <input
              className="input" name="brevo_api_key" type="password" autoComplete="new-password" spellCheck={false}
              value={key} onChange={(e) => setKey(e.target.value)}
              placeholder={hasBrevoKey ? "Guardada · escribe otra para cambiarla" : "xkeysib-…"}
            />
          </label>
          {/* lo de Gmail se conserva aunque hoy se envíe con Brevo */}
          <input type="hidden" name="gmail_user" value={user} />
        </>
      ) : (
        <>
          <div className="ct-row">
            <label className="field">
              <span>Cuenta de Gmail que envía</span>
              <input className="input" name="gmail_user" type="email" value={user} onChange={(e) => setUser(e.target.value)} autoComplete="off" spellCheck={false} placeholder="ej. miranova.avisos@gmail.com" />
            </label>
            <label className="field">
              <span>Contraseña de aplicación <span className="hint">16 letras</span></span>
              <input
                className="input" name="gmail_app_password" type="password" autoComplete="new-password" spellCheck={false}
                value={pass} onChange={(e) => setPass(e.target.value)}
                placeholder={hasPassword ? "Guardada · escribe otra para cambiarla" : "abcd efgh ijkl mnop"}
              />
            </label>
          </div>
          <input type="hidden" name="brevo_sender" value={sender} />
          <input type="hidden" name="brevo_sender_name" value={senderName} />
        </>
      )}
      <label className="field">
        <span>Reciben el resumen diario de inventario <span className="hint">separa varios con coma</span></span>
        <input className="input" name="digest_to" value={to} onChange={(e) => setTo(e.target.value)} autoComplete="off" spellCheck={false} placeholder="ej. gaby@aurela.pe, ops@miranova.com" />
      </label>
      <div className="fu-actions">
        <Msg state={state} />
        <SubmitButton className="btn btn-primary" pending="Guardando…">Guardar</SubmitButton>
      </div>
    </form>
  );
}

/** Envía un correo de prueba a quienes reciben el resumen. */
export function TestEmailForm({ action }: { action: Action }) {
  const [state, run] = useActionState(action, null);
  return (
    <form action={run} className="em-test">
      <SubmitButton className="btn" pending="Enviando…">Enviar correo de prueba</SubmitButton>
      <Msg state={state} />
    </form>
  );
}
