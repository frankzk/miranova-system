// Qué puede ver cada llave de asistente (Grok, Claude…) por MCP. Se activan de a poco desde Ajustes ›
// Integraciones › Asistentes. Ninguna incluye el nombre, el teléfono
// ni el correo del cliente final; su dirección solo va en `direcciones`, que por eso viene apagada.

export const ASSISTANT_SCOPES = [
  { id: "avisos", label: "Avisos de Problemas en gestión", hint: "Leer los avisos del día para cada grupo de WhatsApp y marcarlos enviados" },
  { id: "direcciones", label: "Direcciones incompletas", hint: "Leer los avisos de direcciones por corregir para cada grupo de WhatsApp y marcarlos enviados. Incluye la dirección del pedido y, si el cliente ya recibió antes, la de ese pedido; sin nombre ni teléfono" },
  { id: "despachos", label: "Despachos a bodegas", hint: "Leer el reporte de órdenes por despachar de cada bodega (Orden, Fecha y Guía) con su grupo de WhatsApp, y marcarlo enviado" },
  { id: "pedidos", label: "Pedidos", hint: "Buscar un pedido por número o guía (estado, historial, productos) y contar pedidos por estado. Sin datos del cliente final" },
  { id: "tiendas", label: "Tiendas", hint: "Buscar una tienda: pedidos de hoy, 7 y 30 días, entregas, salud y su producto más pedido" },
  { id: "traslados", label: "Traslados", hint: "Traslados entre bodegas (en camino, llegadas, merma y dañadas) y lo que falta por enviar" },
  { id: "consultas", label: "Contestar en grupos de tiendas", hint: "Decir cómo van los pedidos (estado, guía, fechas y atrasos), solo los de las tiendas del grupo de WhatsApp donde preguntan. Va solo en su llave: no se combina con los demás" },
] as const;

export type AssistantScope = (typeof ASSISTANT_SCOPES)[number]["id"];

export const DEFAULT_SCOPES: AssistantScope[] = ["avisos"];

export const isAssistantScope = (v: unknown): v is AssistantScope => ASSISTANT_SCOPES.some((s) => s.id === v);

/**
 * El asistente que habla con las tiendas no puede tener a mano lo de las demás: `consultas` va solo en su
 * llave. Los otros permisos ven la operación completa, sin límite por tienda.
 */
export const SOLO_SCOPE: AssistantScope = "consultas";
export const SOLO_MSG = `«Contestar en grupos de tiendas» va solo en su llave: los demás permisos ven datos de todas las tiendas. Crea una llave aparte.`;
export const mixesSolo = (values: readonly unknown[]) => values.includes(SOLO_SCOPE) && values.some((v) => isAssistantScope(v) && v !== SOLO_SCOPE);

/** Permisos válidos, sin repetir y en el orden de la lista. Si trae `consultas`, solo queda ese. */
export const cleanScopes = (values: readonly unknown[]): AssistantScope[] =>
  values.includes(SOLO_SCOPE) ? [SOLO_SCOPE] : ASSISTANT_SCOPES.map((s) => s.id).filter((id) => values.includes(id));

export const scopeLabel = (id: string) => ASSISTANT_SCOPES.find((s) => s.id === id)?.label ?? id;
