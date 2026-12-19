import "server-only";
import { countryByCode } from "./countries";
import { appUrl, sendEmail } from "./email";
import { loadPanelEmail } from "./email-settings";
import { todayHN } from "./format";
import { digestImports } from "./imports-data";
import { inventoryStatus, inventorySupply } from "./inventory-data";
import { productSurges } from "./product-surge-data";
import { parseRecipients, restockDigest, type Digest } from "./restock-digest";
import { listLateTransfers } from "./transfers-data";
import { listLateEntries } from "./drop-entry-data";

export type DigestRun =
  | { ok: true; sent: boolean; to: string[]; counts: Digest["counts"]; reason?: string; id?: string }
  | { ok: false; error: string; counts?: Digest["counts"] };

/** A quién le llega el resumen: lo de Ajustes → Correo; si está vacío, RESTOCK_DIGEST_TO de Vercel. */
export async function digestRecipients(): Promise<string[]> {
  const panel = await loadPanelEmail().catch(() => null);
  return panel?.digestTo.length ? panel.digestTo : parseRecipients(process.env.RESTOCK_DIGEST_TO);
}

/**
 * Arma el resumen de "qué pedir hoy" de todas las cuentas y lo envía.
 * Sin nada que pedir no se envía (salvo `force`, para probar la configuración).
 */
export async function runRestockDigest({ force = false }: { force?: boolean } = {}): Promise<DigestRun> {
  const to = await digestRecipients();
  if (!to.length) return { ok: false, error: "Falta a quién enviarle el resumen: agrégalo en Ajustes → Correo." };
  const today = todayHN();
  const at = Date.now();
  const [rows, supply, imports, surges, transfers, entries] = await Promise.all([
    inventoryStatus(), inventorySupply(), digestImports(),
    // productos que se dispararon: si falla, el resumen sale igual sin esa sección
    productSurges().catch((e) => (console.error("restock-digest: product_surges", e), [])),
    // traslados demorados: si falla, el resumen sale igual sin esa sección
    listLateTransfers(today).catch((e) => (console.error("restock-digest: late_transfers", e), [])),
    // recepciones sin entrar a Drop: si falla, el resumen sale igual sin esa sección
    listLateEntries(at).catch((e) => (console.error("restock-digest: late_entries", e), [])),
  ]);
  const digest = restockDigest(rows, supply, today, appUrl(), imports, (c) => countryByCode(c)?.name ?? c, surges, transfers, entries, at);
  if (digest.empty && !force) return { ok: true, sent: false, to, counts: digest.counts, reason: "Nada que pedir hoy, ni importaciones que mirar, ni traslados demorados, ni recepciones sin entrar a Drop." };
  const res = await sendEmail({ to, subject: digest.subject, html: digest.html, text: digest.text });
  if (!res.ok) return { ok: false, error: res.error, counts: digest.counts };
  return { ok: true, sent: true, to, counts: digest.counts, id: res.id };
}
