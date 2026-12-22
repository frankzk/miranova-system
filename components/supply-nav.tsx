import { can, comprasViews, type Grantee } from "@/lib/permissions";
import { supplyCounts } from "@/lib/supply-counts";
import { SupplyTabs, type SupplyTabItem } from "./supply-tabs";

/** Las pestañas de Abastecimiento que ve este usuario: cada quien, solo las que su permiso abre. */
export function supplyItems(user: Grantee): SupplyTabItem[] {
  const v = comprasViews(user);
  return [
    ...(can(user, "requests") ? [{ href: "/requests", label: "Solicitudes", tab: "requests" as const }] : []),
    ...(v.transfers ? [{ href: "/imports/transfers", label: "Traslados", tab: "transfers" as const }] : []),
    ...(v.labs ? [{ href: "/imports/labs", label: "Producción", tab: "labs" as const }] : []),
    ...(v.imports ? [{ href: "/imports", label: "Importaciones", tab: "imports" as const }] : []),
    ...(v.transfers ? [{ href: "/imports/ingresos", label: "Entrada a Drop", tab: "entry" as const }] : []),
    ...(v.suppliers ? [{ href: "/imports/suppliers", label: "Proveedores" }] : []),
    ...(v.suppliers && can(user, "money") ? [{ href: "/imports/reports", label: "Reportes" }] : []),
  ];
}

/** Título de una página de la sección: «Abastecimiento», o el de la página si el usuario solo ve esa. */
export const supplyTitle = (user: Grantee, own: string) => (supplyItems(user).length > 1 ? "Abastecimiento" : own);

/**
 * Las pestañas de Abastecimiento, cada una con sus casos abiertos: todo lo que se pide, se produce, se importa, se
 * envía y entra a Drop, en una sola sección. Quien solo ve una de ellas no necesita la barra.
 */
export function SupplyNav({ user }: { user: Grantee }) {
  const items = supplyItems(user);
  if (items.length < 2) return null;
  return <SupplyTabs items={items} counts={supplyCounts(user)} />;
}
