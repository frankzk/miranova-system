import { headers } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AssistantKeyList, NewAssistantKeyForm } from "@/components/assistant-keys";
import { IntegrationsForm, TrackTestForm } from "@/components/integrations-form";
import { SettingsSubnav } from "@/components/settings-subnav";
import { PageHead } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { integrationStatus } from "@/lib/integrations";
import { can } from "@/lib/permissions";
import { listAssistantKeys } from "@/lib/problem-notices-data";
import { assistantKeyScopesAction, createAssistantKeyAction, revokeAssistantKeyAction, saveIntegrationsAction, testTrackingAction } from "./actions";
import "../../imports/imports.css";
import "./assistants.css";

export const metadata = { title: "Integraciones" };

export default async function IntegrationsPage() {
  const me = await requireUser();
  if (!me.is_owner) redirect("/sin-acceso");
  const [status, keys, h] = await Promise.all([integrationStatus(), listAssistantKeys(), headers()]);
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "miranova-system.vercel.app";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const mcpBase = `${proto}://${host}/api/mcp`;
  const day = (iso: string) => new Date(iso).toLocaleString("es-HN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "America/Tegucigalpa" });
  // paqueteras con clave completa, para probarlas con una guía
  const testable = [
    { id: "dhl", label: "DHL", ok: !!status.dhl.source },
    { id: "fedex", label: "FedEx", ok: !!status.fedex_id.source && !!status.fedex_secret.source },
    { id: "ups", label: "UPS", ok: !!status.ups_id.source && !!status.ups_secret.source },
  ].filter((c) => c.ok);
  return (
    <div className="page page-narrow">
      <SettingsSubnav current="integrations" accounts={can(me, "accounts")} users={can(me, "users")} email />
      <PageHead title="Integraciones" sub="Servicios externos que usa el panel. Las claves se guardan cifradas y nunca se vuelven a mostrar." />
      <section className="panel" aria-labelledby="int-keys">
        <div className="panel-head"><h2 id="int-keys">Claves</h2></div>
        <div className="panel-body">
          <IntegrationsForm action={saveIntegrationsAction} status={status} />
        </div>
      </section>
      {testable.length > 0 && (
        <section className="panel" aria-labelledby="int-test">
          <div className="panel-head"><h2 id="int-test">Probar seguimiento</h2></div>
          <div className="panel-body">
            <TrackTestForm action={testTrackingAction} carriers={testable.map(({ id, label }) => ({ id, label }))} />
          </div>
        </section>
      )}
      <section className="panel" aria-labelledby="int-mcp">
        <div className="panel-head"><h2 id="int-mcp">Asistentes (MCP)</h2></div>
        <div className="panel-body ak-body">
          <p className="ak-intro">
            Para que Grok u otro asistente lea los <Link href="/orders/avisos">avisos de Problemas en gestión</Link>, los mande al grupo de
            cada tienda y los marque enviados, y consulte lo que le habilites (pedidos, tiendas, traslados). Nunca ve el nombre ni el teléfono del cliente
            final; su dirección, solo si le habilitas Direcciones incompletas.
            Para que conteste en los grupos de las tiendas, crea una llave aparte con «Contestar en grupos de tiendas»: solo dice cómo van los pedidos
            de las tiendas de ese grupo, nunca los de otras. El nombre del grupo en la ficha de la tienda tiene que ser igual al de WhatsApp.
            En Grok: <b>grok.com/connectors</b> → Nuevo conector → Personalizado → pega la dirección con la llave.
          </p>
          {keys === null ? (
            <p className="form-error">Falta aplicar la migración de asistentes.</p>
          ) : (
            <>
              <NewAssistantKeyForm action={createAssistantKeyAction} base={mcpBase} />
              <AssistantKeyList
                revoke={revokeAssistantKeyAction}
                scopes={assistantKeyScopesAction}
                keys={keys.map((k) => ({ id: k.id, name: k.name, key_tail: k.key_tail, scopes: k.scopes, created: day(k.created_at), used: k.last_used_at ? day(k.last_used_at) : null, revoked: !!k.revoked_at }))}
              />
            </>
          )}
        </div>
      </section>
      <p className="footnote">
        Con las claves de DHL, FedEx y UPS, sus guías se actualizan solas cada 3 horas directo con cada paquetera (estado, última novedad y
        llegada estimada); con la de 17TRACK, las de cualquier otra paquetera. También se puede pedir al instante con &ldquo;Actualizar ahora&rdquo; en cada importación. Con la de Anthropic, en Documentos aparece “Leer con IA” en las facturas (PDF o foto) para proponer los
        productos, cantidades y precios.
      </p>
    </div>
  );
}
