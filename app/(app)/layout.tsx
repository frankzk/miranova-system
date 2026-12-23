import { AppFrame, type ExternalLink, type SideAccount } from "@/components/app-frame";
import { requireUser } from "@/lib/auth";
import { can, homeFor, isExternal, permissionFlags } from "@/lib/permissions";
import { listAccounts } from "@/lib/accounts";
import { fmtAgo } from "@/lib/format";
import { getScope } from "@/lib/scope";
import { db } from "@/lib/supabase";
import { hubPoint } from "@/lib/production";
import { groupById } from "@/lib/status";
import { listPoints } from "@/lib/transfers-data";
import { trackablePoints } from "@/lib/warehouse-tracking";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  // cambiar la contraseña temporal se hace dentro del panel (Mi cuenta), por eso se permite aquí;
  // cada página vuelve a exigir su permiso y la contraseña ya cambiada
  const user = await requireUser({ allowPasswordChange: true, allowExternal: true });
  // un externo (la persona de una bodega) no ve cuentas ni órdenes: su marco va sin nada de eso
  const external = isExternal(user);
  const accounts = external ? [] : await listAccounts();
  // lo que ve un externo: su sección y, si su bodega es la de Guatemala, los movimientos de esa bodega (solo ver)
  const externalNav: ExternalLink[] = [];
  if (external) {
    if (user.permissions.includes("bodega")) externalNav.push({ href: "/bodega", label: "Mis recepciones" });
    if (user.permissions.includes("envios")) externalNav.push({ href: "/envios", label: "Mis envíos" });
    if (user.permissions.includes("laboratorio")) externalNav.push({ href: "/produccion", label: "Producción" });
    if ((user.permissions.includes("bodega") || user.permissions.includes("envios")) && user.point_ids.length) {
      const points = await listPoints().catch(() => []);
      // la persona de una bodega propia trabaja en Drop: aquí ve lo que le falta allá (solo ver)
      if (user.permissions.includes("bodega") && trackablePoints(points).some((p) => user.point_ids.includes(p.id))) externalNav.push({ href: "/pendientes", label: "Pendientes en Drop" });
      const hub = hubPoint(points);
      if (hub && user.point_ids.includes(hub.id)) externalNav.push({ href: "/movimientos", label: "Movimientos de la bodega" });
    }
  }
  const scope = await getScope(accounts);

  // contador de órdenes con problemas para la navegación (mismo número que Inicio y la pestaña)
  let count = 0;
  if (can(user, "orders")) {
    let q = db()
      .from("orders")
      .select("id", { count: "exact", head: true })
      .in("status_code", groupById("problem")!.codes);
    if (scope.account) q = q.eq("account_id", scope.account);
    count = (await q).count ?? 0;
  }

  // estado de sincronización de cada cuenta: solo para quien administra Cuentas
  const admin = can(user, "accounts");
  const side: SideAccount[] = accounts.map((a) => ({
    id: a.id,
    name: a.name,
    tone: !admin ? "neutral" : !a.enabled ? "neutral" : a.last_sync_ok === false ? "danger" : a.last_sync_ok ? "success" : "warning",
    meta: !admin ? "" : !a.enabled ? "Pausada" : a.last_sync_ok === false ? "Error al sincronizar" : `Sincronizado ${fmtAgo(a.last_sync_at)}`,
  }));

  return (
    <AppFrame
      accounts={side}
      scopeId={scope.account ?? null}
      scopeLabel={scope.label}
      attention={count}
      perms={permissionFlags(user)}
      user={{ name: user.name, username: user.username }}
      locked={user.must_change_password}
      external={external}
      home={homeFor(user)}
      externalNav={externalNav}
    >
      {children}
    </AppFrame>
  );
}
