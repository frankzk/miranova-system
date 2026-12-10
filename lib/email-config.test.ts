import assert from "node:assert/strict";
import { test } from "node:test";
import { appPassword, effectiveEnv, emailProvider, explainSendError, isEmailAddress, senderOf } from "./email-config.ts";

test("proveedor: Gmail si están usuario y contraseña de aplicación; si no, Resend; si no, ninguno", () => {
  assert.equal(emailProvider({ GMAIL_USER: "a@gmail.com", GMAIL_APP_PASSWORD: "abcd efgh ijkl mnop", RESEND_API_KEY: "re_x" }), "gmail");
  assert.equal(emailProvider({ GMAIL_USER: "a@gmail.com", RESEND_API_KEY: "re_x" }), "resend");
  assert.equal(emailProvider({ GMAIL_USER: " ", GMAIL_APP_PASSWORD: "x" }), null);
  assert.equal(emailProvider({}), null);
});

test("contraseña de aplicación sin espacios y remitente", () => {
  assert.equal(appPassword(" abcd efgh\tijkl mnop "), "abcdefghijklmnop");
  assert.equal(senderOf({}, "miranova@gmail.com"), "Miranova <miranova@gmail.com>");
  assert.equal(senderOf({ EMAIL_FROM: "Miranova <inventario@aurela.pe>" }, "x@y.z"), "Miranova <inventario@aurela.pe>");
});

test("errores en español y con qué hacer", () => {
  assert.match(explainSendError("gmail", "Invalid login: 535-5.7.8 Username and Password not accepted", "EAUTH"), /contraseña de aplicación/);
  const resend = explainSendError("resend", "You can only send testing emails to your own email address (frvnkzzz@gmail.com). To send emails to other recipients, please verify a domain");
  assert.match(resend, /modo de prueba: solo deja enviar a frvnkzzz@gmail\.com/);
  assert.equal(explainSendError("resend", "rate limited"), "Resend: rate limited");
});

test("la cuenta de Gmail de Ajustes gana sobre Vercel solo si está completa", () => {
  const env = { GMAIL_USER: "vercel@gmail.com", GMAIL_APP_PASSWORD: "x", EMAIL_FROM: "Otro <a@b.c>", RESEND_API_KEY: "re_x" };
  const full = effectiveEnv({ gmailUser: "panel@gmail.com", gmailAppPassword: "abcdefghijklmnop", digestTo: [] }, env);
  assert.equal(full.GMAIL_USER, "panel@gmail.com");
  assert.equal(full.EMAIL_FROM, undefined); // el remitente es la cuenta del panel
  assert.equal(effectiveEnv({ gmailUser: "panel@gmail.com", gmailAppPassword: null, digestTo: [] }, env).GMAIL_USER, "vercel@gmail.com");
  assert.equal(effectiveEnv(null, env), env);
  assert.equal(isEmailAddress("gaby@aurela.pe"), true);
  assert.equal(isEmailAddress("andrea"), false);
});

test("Brevo: proveedor, remitente y llave", async () => {
  const { brevoKeyProblem, brevoSender, panelBrevoReady } = await import("./email-config.ts");
  assert.equal(emailProvider({ BREVO_API_KEY: "xkeysib-abc", BREVO_SENDER: "avisos@miranova.com", RESEND_API_KEY: "re_x" }), "brevo");
  // sin remitente no alcanza
  assert.equal(emailProvider({ BREVO_API_KEY: "xkeysib-abc", RESEND_API_KEY: "re_x" }), "resend");
  assert.deepEqual(brevoSender({ BREVO_SENDER: "avisos@miranova.com" }), { name: "Miranova", email: "avisos@miranova.com" });
  assert.deepEqual(brevoSender({ BREVO_SENDER: "a@b.co", BREVO_SENDER_NAME: "Miranova Avisos" }), { name: "Miranova Avisos", email: "a@b.co" });
  assert.deepEqual(brevoSender({ EMAIL_FROM: "Miranova <inventario@aurela.pe>" }), { name: "Miranova", email: "inventario@aurela.pe" });
  assert.equal(brevoSender({}), null);
  assert.equal(brevoKeyProblem("xkeysib-0123456789abcdef0123456789abcdef-AbCdEfGh"), null);
  assert.match(brevoKeyProblem("xsmtpsib-0123456789abcdef")!, /clave SMTP/);
  assert.match(brevoKeyProblem("hola")!, /xkeysib-/);
  // Brevo de Ajustes gana sobre Gmail de Vercel y de Ajustes
  const panel = { gmailUser: "panel@gmail.com", gmailAppPassword: "abcdefghijklmnop", digestTo: [], provider: "brevo" as const, brevoKey: "xkeysib-k", brevoSender: "avisos@miranova.com", brevoSenderName: null };
  assert.equal(panelBrevoReady(panel), true);
  const env = effectiveEnv(panel, { GMAIL_USER: "vercel@gmail.com", GMAIL_APP_PASSWORD: "x" });
  assert.equal(emailProvider(env), "brevo");
  assert.equal(env.BREVO_SENDER, "avisos@miranova.com");
  // elegido Gmail en Ajustes: Brevo guardado no cuenta
  assert.equal(emailProvider(effectiveEnv({ ...panel, provider: "gmail" }, {})), "gmail");
  // Brevo elegido pero incompleto: no usa la cuenta de Gmail del panel
  assert.equal(emailProvider(effectiveEnv({ ...panel, brevoKey: null }, {})), null);
});

test("errores de Brevo en español", () => {
  assert.match(explainSendError("brevo", "Key not found", "401"), /clave API/);
  assert.match(explainSendError("brevo", "Sending has been rejected because the sender you used avisos@x.com is not valid. Validate your sender or authenticate your domain", "400"), /remitente avisos@x\.com/);
  assert.equal(explainSendError("brevo", "otro", "500"), "Brevo: otro");
});
