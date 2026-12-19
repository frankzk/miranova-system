"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/**
 * Vistas de Compras: importaciones, laboratorios, traslados, la entrada a Drop de lo recibido, proveedores y (con
 * permiso de Dinero) los reportes.
 * Cada usuario ve las que su permiso abre (comprasViews): con "Compras (solo ver)", importaciones y traslados;
 * con "Importaciones", solo importaciones (y entonces no hace falta la barra).
 */
export function ImportsSubnav({ money, views }: { money: boolean; views: { imports: boolean; transfers: boolean; labs: boolean; suppliers: boolean } }) {
  const path = usePathname();
  const items = [
    ...(views.imports ? [{ href: "/imports", label: "Importaciones" }] : []),
    ...(views.labs ? [{ href: "/imports/labs", label: "Laboratorios" }] : []),
    ...(views.transfers ? [{ href: "/imports/transfers", label: "Traslados" }] : []),
    ...(views.transfers ? [{ href: "/imports/ingresos", label: "Entrada a Drop" }] : []),
    ...(views.suppliers ? [{ href: "/imports/suppliers", label: "Proveedores" }] : []),
    ...(money && views.suppliers ? [{ href: "/imports/reports", label: "Reportes" }] : []),
  ];
  if (items.length < 2) return null;
  return (
    <nav className="segmented subnav" aria-label="Vista de compras">
      {items.map((i) => (
        <Link key={i.href} href={i.href} aria-current={path === i.href || (i.href !== "/imports" && path.startsWith(`${i.href}/`)) ? "page" : undefined}>
          {i.label}
        </Link>
      ))}
    </nav>
  );
}
