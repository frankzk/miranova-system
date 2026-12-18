import { SettingsSubnav } from "@/components/settings-subnav";
import { PageHead } from "@/components/ui";
import { IconPlus } from "@/components/icons";
import { SideSheet } from "@/components/side-sheet";
import { EditUserForm, NewUserForm, ResetPasswordForm } from "@/components/user-forms";
import { requirePermission } from "@/lib/auth";
import { emailStatus } from "@/lib/email";
import { isEmailAddress } from "@/lib/email-config";
import { fmtAgo } from "@/lib/format";
import { can, effectivePermissions, permissionLabel, PERMISSION_KEYS, type Permission } from "@/lib/permissions";
import { countryByCode } from "@/lib/countries";
import { isLabPoint, isReceivingPoint } from "@/lib/transfers";
import { listPoints } from "@/lib/transfers-data";
import { listUsers, type AppUser } from "@/lib/users";
import { createUserAction, resetPasswordAction, updateUserAction } from "./actions";
import "./users.css";

export const metadata = { title: "Usuarios" };

export default async function UsersPage() {
  const me = await requirePermission("users");
  const [users, mail, points] = await Promise.all([listUsers(), emailStatus(), listPoints().catch(() => [])]);
  const option = (p: (typeof points)[number]) => ({ id: p.id, name: p.name, country: countryByCode(p.country)?.name ?? p.country });
  // bodegas activas donde alguien registra llegadas (también la de Guatemala: recibe lo del laboratorio y las
  // importaciones): para el permiso de Bodega
  const bodegas = points.filter((p) => p.active && isReceivingPoint(p)).map(option);
  // la bodega de cada laboratorio: para el permiso de Laboratorio
  const labs = points.filter((p) => p.active && isLabPoint(p)).map(option);
  // bodegas de origen activas: para quien arma y envía los traslados desde ahí (permiso de Envíos)
  const origins = points.filter((p) => p.is_origin && p.active).map((p) => ({ id: p.id, name: p.name, country: countryByCode(p.country)?.name ?? p.country }));
  const pointName = new Map(points.map((p) => [p.id, p.name]));
  // con el correo configurado (Ajustes → Correo), la contraseña temporal se puede enviar por correo
  const canMail = Boolean(mail.provider);
  // permisos que este administrador no tiene: no puede darlos ni quitarlos
  const lockedPerms: Permission[] = PERMISSION_KEYS.filter((p) => !can(me, p));
  const active = users.filter((u) => u.active).length;

  return (
    <div className="page">
      <SettingsSubnav current="users" accounts={can(me, "accounts")} users email={me.is_owner} />
      <PageHead
        title="Usuarios"
        sub={<>{active} {active === 1 ? "usuario activo" : "usuarios activos"} · cada uno entra con su usuario y ve solo lo que tiene marcado</>}
        actions={
          <SideSheet triggerClass="btn btn-primary" trigger={<><IconPlus /> Nuevo usuario</>} title="Nuevo usuario" sub="Entrará con una contraseña temporal y la cambiará al primer ingreso.">
            <div className="section">
              <NewUserForm action={createUserAction} lockedPerms={lockedPerms} canMakeOwner={me.is_owner} canMail={canMail} bodegas={bodegas} origins={origins} labs={labs} />
            </div>
          </SideSheet>
        }
      />

      <section className="panel" aria-label="Usuarios del panel">
        <ul className="users-list">
          {users.map((u) => (
            <UserRow key={u.id} u={u} me={me} lockedPerms={lockedPerms} canMail={canMail} bodegas={bodegas} origins={origins} labs={labs} pointName={pointName} />
          ))}
        </ul>
      </section>

      <p className="footnote">
        Tras 5 intentos fallidos, un usuario queda bloqueado 15 minutos. Al restablecer una contraseña o desactivar un usuario se cierran sus
        sesiones abiertas. Solo un dueño puede editar a otro dueño, y quien administra usuarios solo puede dar los permisos que él mismo tiene.
      </p>
    </div>
  );
}

function UserRow({ u, me, lockedPerms, canMail, bodegas, origins, labs, pointName }: {
  u: AppUser; me: { id: string; is_owner: boolean }; lockedPerms: Permission[]; canMail: boolean; bodegas: { id: string; name: string; country: string }[];
  origins: { id: string; name: string; country: string }[]; labs: { id: string; name: string; country: string }[]; pointName: Map<string, string>;
}) {
  const places = u.point_ids.map((id) => pointName.get(id) ?? "bodega borrada").join(", ") || "sin asignar";
  const self = u.id === me.id;
  const editable = !u.is_owner || me.is_owner;
  const perms = effectivePermissions(u);
  return (
    <li className="user-row" data-inactive={!u.active || undefined}>
      <span className="avatar" aria-hidden>{initials(u.name)}</span>
      <div className="who">
        <span className="name">
          {u.name}
          {self && <span className="you">tú</span>}
        </span>
        <span className="meta">
          {u.username} · {u.last_login_at ? `último ingreso ${fmtAgo(u.last_login_at)}` : "aún no ha entrado"}
        </span>
      </div>
      <div className="perms">
        {u.is_owner ? (
          <span className="pill" data-tone="accent">Dueño · todo</span>
        ) : perms.length === 0 ? (
          <span className="muted">Solo Inicio</span>
        ) : (
          perms.map((p) => <span key={p} className="tag">{p === "bodega" ? `Bodega: ${places}` : p === "envios" ? `Envíos: desde ${places}` : p === "laboratorio" ? `Laboratorio: ${places}` : permissionLabel(p)}</span>)
        )}
      </div>
      <div className="state">
        {!u.active ? (
          <span className="pill">Desactivado</span>
        ) : u.must_change_password ? (
          <span className="pill" data-tone="warning">Contraseña temporal</span>
        ) : (
          <span className="pill" data-tone="success">Activo</span>
        )}
      </div>
      <div className="act">
        {editable ? (
          <SideSheet triggerClass="btn btn-sm" trigger="Editar" title={u.name} sub={<>{u.username}{u.is_owner && " · Dueño"}</>}>
            <div className="section">
              <h3>Permisos y estado</h3>
              <EditUserForm
                action={updateUserAction}
                user={{ id: u.id, name: u.name, username: u.username, permissions: u.permissions, is_owner: u.is_owner, active: u.active, point_ids: u.point_ids }}
                lockedPerms={lockedPerms}
                canMakeOwner={me.is_owner}
                self={self}
                bodegas={bodegas}
                origins={origins}
                labs={labs}
              />
            </div>
            {!self && (
              <div className="section">
                <h3>Restablecer contraseña</h3>
                <p className="sheet-note">
                  {canMail && isEmailAddress(u.username)
                    ? <>Pon una contraseña temporal y se la enviamos por correo a {u.name.split(" ")[0]}; al entrar deberá cambiarla.</>
                    : <>Pon una contraseña temporal y compártela con {u.name.split(" ")[0]}; al entrar deberá cambiarla.</>}
                </p>
                <ResetPasswordForm action={resetPasswordAction} userId={u.id} mailTo={canMail && isEmailAddress(u.username) ? u.username : null} />
              </div>
            )}
          </SideSheet>
        ) : (
          <span className="muted" title="Solo un dueño puede editar a otro dueño">—</span>
        )}
      </div>
    </li>
  );
}

const initials = (name: string) =>
  name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("") || "?";
