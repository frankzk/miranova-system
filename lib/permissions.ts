// Permisos por usuario: una casilla por sección del panel. Sin base de datos ni Next, para
// usarlo en servidor, en componentes de cliente y en pruebas.

export const PERMISSIONS = [
  { key: "business", label: "Negocio", hint: "Comparación entre países, flujo de tiendas, operación y tasas de entrega" },
  { key: "orders", label: "Órdenes", hint: "Órdenes con datos del cliente, y el aviso de órdenes con problemas" },
  { key: "stores", label: "Tiendas", hint: "Salud de tiendas, ficha de cada tienda, contactos y seguimientos (solo ver)" },
  { key: "stores_edit", label: "Editar tiendas", hint: "Guardar contactos y grupos de WhatsApp, y registrar seguimientos" },
  { key: "products", label: "Productos", hint: "Catálogo, rendimiento, inventario y tienda × producto" },
  { key: "photos", label: "Fotos", hint: "Subir y borrar fotos y videos reales de productos (verlas y descargarlas va con Productos)" },
  { key: "imports", label: "Compras", hint: "En Abastecimiento: traslados, producción, importaciones, entrada a Drop y proveedores. Importaciones y compras a laboratorios: productos, guías, documentos, reparto y estados (costos, precios y pagos, solo con Dinero)" },
  { key: "imports_view", label: "Compras (solo ver)", hint: "En Abastecimiento: ver importaciones y traslados con sus documentos, sin poder cambiar nada (por ejemplo, para Drop). Sin laboratorios ni proveedores; costos y precios, solo con Dinero" },
  { key: "imports_only", label: "Importaciones", hint: "Solo la sección Importaciones: registrar importaciones, sus productos, documentos, recepción y estados. Sin laboratorios, traslados ni proveedores; costos y pagos, solo con Dinero" },
  { key: "imports_only_view", label: "Importaciones (solo ver)", hint: "Solo la sección Importaciones, sin poder cambiar nada. Sin laboratorios, traslados ni proveedores; costos y precios, solo con Dinero" },
  { key: "imports_customs", label: "Importaciones: aduana", hint: "Ver las importaciones con lo pagado y sus costos, actualizar su estado de aduana y adjuntar documentos (guía, DUCA, impuestos y servicios). Sin precios de venta ni márgenes; sin laboratorios, traslados ni proveedores" },
  { key: "bodega", label: "Bodega (recibir traslados)", hint: "Para la persona de una bodega: solo ve los traslados que van a sus bodegas y registra su llegada con conteo y foto. Va solo: al marcarlo se quitan los demás permisos y no ve nada más del panel" },
  { key: "envios", label: "Envíos (armar y enviar traslados)", hint: "Para quien despacha desde una bodega de origen (por ejemplo, Bodega Drop Guatemala): arma traslados con lo ya repartido, sube manifiesto, costo y foto de la carga, y los marca como enviados. Va solo: al marcarlo se quitan los demás permisos y no ve nada más del panel" },
  { key: "laboratorio", label: "Laboratorio (producción)", hint: "Para el laboratorio que produce (Altamira): ve sus órdenes de producción con la ficha técnica y el reparto por país, sin tiendas ni precios, y registra cada entrega con lote, cajas y fotos. Va solo: al marcarlo se quitan los demás permisos y no ve nada más del panel" },
  { key: "requests", label: "Solicitudes", hint: "En Abastecimiento: la lista de solicitudes, la página de cada una y las alertas de inventario. Lo que piden las tiendas (producto, cantidad y países): verlas, cargarlas y cambiar su estado" },
  { key: "opportunities", label: "Oportunidades", hint: "Lista de a quién contactar y qué proponerle" },
  { key: "money", label: "Dinero", hint: "Página Dinero y liquidaciones: lo pendiente de liquidar y lo ya liquidado" },
  { key: "reconciliation", label: "Conciliación bancaria", hint: "Registrar PDFs de Boxful y abonos Mercury; conciliar, revertir y consultar el historial de Mireva y Miranova" },
  { key: "product_costs", label: "Costos de productos", hint: "Crear y editar costos, importación, recolección y traslado; vincular productos por cuenta. No incluye precios comerciales ni utilidades" },
  { key: "product_prices", label: "Precios comerciales", hint: "Consultar y editar precios comunidad y usuarios por cuenta. No incluye costos, márgenes ni utilidades" },
  { key: "profit", label: "Rentabilidad", hint: "Consultar costos, precios, márgenes y utilidad real de lo entregado. La edición requiere Costos de productos o Precios comerciales" },
  { key: "statement", label: "Estado de resultados y caja", hint: "Estado de resultados mensual, flujo de caja y gastos del negocio (sueldos, publicidad, alquiler…): verlos, registrarlos y editarlos" },
  { key: "export", label: "Exportar", hint: "Descargar órdenes, catálogo y solicitudes en Excel o CSV" },
  { key: "accounts", label: "Cuentas", hint: "Cuentas de Drop y Dropi: accesos, sincronización y mantenimiento" },
  { key: "users", label: "Usuarios", hint: "Crear usuarios, cambiar sus permisos y restablecer contraseñas" },
] as const;

export type Permission = (typeof PERMISSIONS)[number]["key"];

export const PERMISSION_KEYS: Permission[] = PERMISSIONS.map((p) => p.key);

export const isPermission = (v: unknown): v is Permission => typeof v === "string" && (PERMISSION_KEYS as string[]).includes(v);

export const permissionLabel = (p: Permission) => PERMISSIONS.find((x) => x.key === p)?.label ?? p;

/** Lo mínimo de un usuario para decidir qué puede hacer. */
export type Grantee = { is_owner: boolean; permissions: readonly string[] };

/** El dueño puede todo; los demás, lo que tengan marcado. */
export function can(u: Grantee | null | undefined, p: Permission): boolean {
  if (!u) return false;
  return u.is_owner || u.permissions.includes(p);
}

/** Cualquiera de estos deja entrar a la sección Importaciones (Compras completo o solo importaciones, editar o ver). */
export const IMPORTS_ANY: Permission[] = ["imports", "imports_view", "imports_only", "imports_only_view", "imports_customs"];
/** Estos dejan registrar y editar importaciones. */
export const IMPORTS_EDIT: Permission[] = ["imports", "imports_only"];

/** Importaciones: "edit" con Compras o Importaciones, "view" con alguno de solo ver, o null. */
export function importsAccess(u: Grantee | null | undefined): "edit" | "view" | null {
  return IMPORTS_EDIT.some((p) => can(u, p)) ? "edit" : IMPORTS_ANY.some((p) => can(u, p)) ? "view" : null;
}

/** Estos dejan actualizar el estado de aduana y adjuntar documentos de una importación. */
export const IMPORTS_CUSTOMS: Permission[] = ["imports", "imports_only", "imports_customs"];
export const customsAccess = (u: Grantee | null | undefined) => IMPORTS_CUSTOMS.some((p) => can(u, p));

/** Lo pagado y los costos de las importaciones (con sus comprobantes): con Dinero o con Importaciones: aduana. Precios de venta y márgenes, solo con Dinero. */
export const importAmounts = (u: Grantee | null | undefined) => can(u, "money") || can(u, "imports_customs");

/** Traslados: "edit" con Compras, "view" con Compras (solo ver), o null (los de solo importaciones no los ven). */
export function transfersAccess(u: Grantee | null | undefined): "edit" | "view" | null {
  return can(u, "imports") ? "edit" : can(u, "imports_view") ? "view" : null;
}

/** Qué vistas de Compras ve: laboratorios, proveedores y reportes solo con Compras completo. */
export function comprasViews(u: Grantee | null | undefined): { imports: boolean; transfers: boolean; labs: boolean; suppliers: boolean } {
  const full = can(u, "imports");
  return { imports: importsAccess(u) !== null, transfers: transfersAccess(u) !== null, labs: full, suppliers: full };
}

/**
 * Al marcar un permiso de Compras en el formulario, quita los que sobran: Compras completo incluye todo;
 * Importaciones incluye su "solo ver"; Compras (solo ver) incluye ver importaciones.
 */
export function toggleImports(sel: Set<string>, k: string, on: boolean): void {
  if (!on) return;
  const drop: Record<string, string[]> = {
    imports: ["imports_view", "imports_only", "imports_only_view"],
    imports_view: ["imports", "imports_only_view"],
    imports_only: ["imports", "imports_only_view"],
    imports_only_view: ["imports", "imports_view", "imports_only", "imports_customs"],
    imports_customs: ["imports_only_view"],
  };
  for (const x of drop[k] ?? []) sel.delete(x);
}

/** Permisos efectivos (el dueño los tiene todos), en el orden de PERMISSIONS. */
export function effectivePermissions(u: Grantee): Permission[] {
  return PERMISSION_KEYS.filter((p) => can(u, p));
}

/** Mapa de booleanos para pasar a componentes de cliente (sin exponer nada más del usuario). */
export type PermissionFlags = Record<Permission, boolean>;
export function permissionFlags(u: Grantee | null | undefined): PermissionFlags {
  return Object.fromEntries(PERMISSION_KEYS.map((p) => [p, can(u, p)])) as PermissionFlags;
}

/** Limpia una lista recibida de un formulario: solo claves conocidas, sin repetir, en orden. */
export function normalizePermissions(values: readonly unknown[]): Permission[] {
  const set = new Set(values.filter(isPermission));
  // los permisos de externo van solos: con uno no queda ningún otro (así no ve el resto del panel), y un
  // externo tiene un solo papel (recibe en su bodega o envía desde la suya)
  const external = EXTERNAL_PERMISSIONS.find((p) => set.has(p));
  if (external && set.size < PERMISSION_KEYS.length) return [external];
  // editar tiendas sin poder verlas no tiene sentido
  if (set.has("stores_edit")) set.add("stores");
  // subir fotos sin ver productos tampoco
  if (set.has("photos")) set.add("products");
  // con Compras completo sobran los demás de Compras; editar importaciones incluye verlas
  if (set.has("imports")) for (const p of ["imports_view", "imports_only", "imports_only_view"] as const) set.delete(p);
  if (set.has("imports_only") || set.has("imports_view") || set.has("imports_customs")) set.delete("imports_only_view");
  return PERMISSION_KEYS.filter((p) => set.has(p));
}

/**
 * Quién puede otorgar qué: un usuario con permiso de Usuarios solo puede dar permisos que él
 * mismo tiene (el dueño, todos). Devuelve los que pidió y no puede otorgar.
 */
export function ungrantable(actor: Grantee, requested: readonly Permission[]): Permission[] {
  return requested.filter((p) => !can(actor, p));
}

/** Página de inicio de un usuario: Inicio es para todos los del equipo. */
export const HOME = "/";

/**
 * Permisos de externos (la persona de una bodega): quien solo tiene de estos no es del equipo, no ve Inicio ni
 * el resto del panel y entra directo a su sección.
 */
export const EXTERNAL_PERMISSIONS: readonly Permission[] = ["bodega", "envios", "laboratorio"];
export const BODEGA_HOME = "/bodega";
export const ENVIOS_HOME = "/envios";
export const LAB_HOME = "/produccion";

/** ¿Es un externo? Tiene permisos y todos son de externo (el dueño nunca lo es). */
export function isExternal(u: Grantee | null | undefined): boolean {
  return !!u && !u.is_owner && u.permissions.length > 0 && u.permissions.every((p) => (EXTERNAL_PERMISSIONS as readonly string[]).includes(p));
}

/** A dónde entra un usuario: el externo, a su sección; los demás, a Inicio. */
export const homeFor = (u: Grantee | null | undefined) =>
  !isExternal(u) ? HOME : u!.permissions.includes("envios") ? ENVIOS_HOME : u!.permissions.includes("laboratorio") ? LAB_HOME : BODEGA_HOME;

/**
 * ¿Registra llegadas en esa bodega? Con el permiso de Bodega y la bodega asignada. El dueño no: él usa
 * Compras › Traslados.
 */
export function receivesAt(u: (Grantee & { point_ids?: readonly string[] }) | null | undefined, pointId: string): boolean {
  return !!u && u.permissions.includes("bodega") && (u.point_ids ?? []).includes(pointId);
}

/** ¿Es de ese laboratorio? Con el permiso de Laboratorio y la bodega del laboratorio asignada. El dueño no: usa Compras. */
export function producesAt(u: (Grantee & { point_ids?: readonly string[] }) | null | undefined, pointId: string | null | undefined): boolean {
  return !!u && !!pointId && u.permissions.includes("laboratorio") && (u.point_ids ?? []).includes(pointId);
}

/**
 * ¿Arma y envía traslados desde esa bodega de origen? Con el permiso de Envíos y la bodega asignada. El dueño
 * no: él usa Compras › Traslados.
 */
export function dispatchesFrom(u: (Grantee & { point_ids?: readonly string[] }) | null | undefined, pointId: string): boolean {
  return !!u && u.permissions.includes("envios") && (u.point_ids ?? []).includes(pointId);
}

/** Usuario: minúsculas, números, punto, guion, guion bajo, "+" y "@" (sirve un correo); de 3 a 80. */
export const USERNAME_RE = /^[a-z0-9._+@-]{3,80}$/;
export const normalizeUsername = (s: string) => s.trim().toLowerCase();

export const MIN_PASSWORD = 8;

/** Reglas mínimas de contraseña; devuelve el problema o null si sirve. */
export function passwordProblem(pw: string, username?: string): string | null {
  if (pw.length < MIN_PASSWORD) return `La contraseña debe tener al menos ${MIN_PASSWORD} caracteres.`;
  if (pw.length > 200) return "La contraseña es demasiado larga.";
  if (username && pw.toLowerCase().includes(username.toLowerCase())) return "La contraseña no puede contener el usuario.";
  if (/^(.)\1+$/.test(pw)) return "La contraseña no puede ser un mismo carácter repetido.";
  return null;
}

/** Ruta interna segura para volver después de entrar ("/..." pero no "//" ni "/\\"). */
export function safeNext(next: string | null | undefined, fallback = "/"): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\") || /[\u0000-\u001f\\]/.test(next)) return fallback;
  if (next.startsWith("/api/") || next.startsWith("/login")) return fallback;
  return next.slice(0, 500);
}
