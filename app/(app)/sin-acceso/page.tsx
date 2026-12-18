import Link from "next/link";
import { IconLock } from "@/components/icons";
import { requireUser } from "@/lib/auth";
import { homeFor, isExternal, isPermission, permissionLabel } from "@/lib/permissions";

export const metadata = { title: "Sin acceso" };

export default async function NoAccessPage({ searchParams }: { searchParams: Promise<{ p?: string }> }) {
  // un externo también puede caer aquí (p. ej. si le quitan su bodega): vuelve a su sección, no a Inicio
  const user = await requireUser({ allowExternal: true });
  const { p } = await searchParams;
  const section = isPermission(p) ? permissionLabel(p) : null;
  return (
    <div className="page page-narrow">
      <section className="panel">
        <div className="empty no-access">
          <span className="no-access-icon" aria-hidden><IconLock /></span>
          <h3>{section ? `No tienes acceso a ${section}` : "No tienes acceso a esta sección"}</h3>
          <p>Si lo necesitas, pídele a quien administra Usuarios que te active ese permiso.</p>
          <Link className="btn" href={homeFor(user)}>{isExternal(user) ? "Volver a mis traslados" : "Ir a Inicio"}</Link>
        </div>
      </section>
    </div>
  );
}
