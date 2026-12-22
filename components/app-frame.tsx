"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { IconAccounts, IconBox, IconChart, IconChevronDown, IconHome, IconLogout, IconMenu, IconMoney, IconOrders, IconShip, IconStore, IconTarget, IconTrend } from "./icons";
import type { Permission, PermissionFlags } from "@/lib/permissions";
import { setScopeAction } from "@/lib/scope-actions";
import { NavPending } from "./nav-pending";

export type SideAccount = { id: string; name: string; tone: "success" | "danger" | "neutral" | "warning"; meta: string };

// cada sección solo aparece con su permiso (la página igual lo vuelve a revisar)
const NAV: { href: string; label: string; icon: typeof IconHome; perm?: Permission; alsoPerm?: readonly Permission[]; match: (p: string) => boolean }[] = [
  { href: "/", label: "Inicio", icon: IconHome, match: (p: string) => p === "/" },
  { href: "/business", label: "Negocio", icon: IconChart, perm: "business", match: (p: string) => p.startsWith("/business") },
  { href: "/delivery-rates", label: "Tasas de entrega", icon: IconChart, perm: "business", match: (p: string) => p.startsWith("/delivery-rates") },
  { href: "/opportunities", label: "Oportunidades", icon: IconTarget, perm: "opportunities", match: (p: string) => p.startsWith("/opportunities") },
  { href: "/orders", label: "Órdenes", icon: IconOrders, perm: "orders", match: (p: string) => p.startsWith("/orders") },
  { href: "/stores", label: "Tiendas", icon: IconStore, perm: "stores", match: (p: string) => p.startsWith("/stores") },
  { href: "/products", label: "Productos", icon: IconBox, perm: "products", match: (p: string) => p.startsWith("/products") },
  {
    href: "/requests", label: "Abastecimiento", icon: IconShip, perm: "requests", alsoPerm: ["imports", "imports_view", "imports_only", "imports_only_view", "imports_customs"],
    match: (p: string) => p.startsWith("/requests") || p.startsWith("/imports"),
  },
  { href: "/money", label: "Dinero", icon: IconMoney, perm: "money", match: (p: string) => p.startsWith("/money") },
  { href: "/reconciliation", label: "Conciliación bancaria", icon: IconMoney, perm: "reconciliation", match: (p: string) => p.startsWith("/reconciliation") },
  { href: "/profit/costs", label: "Costos de productos", icon: IconBox, perm: "product_costs", match: (p: string) => p.startsWith("/profit/costs") },
  { href: "/profit/prices", label: "Precios comerciales", icon: IconMoney, perm: "product_prices", match: (p: string) => p.startsWith("/profit/prices") },
  { href: "/profit", label: "Rentabilidad", icon: IconTrend, perm: "profit", match: (p: string) => p === "/profit" },
  { href: "/profit/statement", label: "Estado de resultados", icon: IconTrend, perm: "statement", match: (p: string) => p.startsWith("/profit/statement") || p.startsWith("/profit/expenses") },
  { href: "/profit/cash", label: "Flujo de caja", icon: IconMoney, perm: "statement", match: (p: string) => p.startsWith("/profit/cash") },
];

/** Abastecimiento entra a la primera pestaña que ve la persona; quien solo tiene Importaciones ve ese nombre. */
const supplyEntry = (perms: PermissionFlags) =>
  perms.requests ? { href: "/requests", label: "Abastecimiento" }
    : perms.imports || perms.imports_view ? { href: "/imports/transfers", label: "Abastecimiento" }
      : { href: "/imports", label: "Importaciones" };

const initials = (name: string) =>
  name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("") || "?";

/** Una sección del menú de un externo (la persona de una bodega, quien despacha o el laboratorio). */
export type ExternalLink = { href: string; label: string };

function Brand({ href = "/" }: { href?: string }) {
  return (
    <Link href={href} className="brand" aria-label={href === "/" ? "Miranova, ir a Inicio" : "Miranova, ir a mi sección"}>
      <span className="brand-mark" aria-hidden>M</span>
      <span className="brand-name">Miranova</span>
    </Link>
  );
}

export function AppFrame({
  accounts,
  scopeId,
  scopeLabel,
  attention,
  perms,
  user,
  locked,
  external = false,
  home = "/",
  externalNav = [],
  children,
}: {
  accounts: SideAccount[];
  scopeId: string | null;
  scopeLabel: string;
  attention: number;
  perms: PermissionFlags;
  user: { name: string; username: string };
  /** Debe cambiar la contraseña temporal: sin menú hasta hacerlo. */
  locked: boolean;
  /** Externo (la persona de una bodega o quien despacha): solo su sección, sin cuentas ni el resto del menú. */
  external?: boolean;
  /** A dónde entra este usuario (su sección, si es externo). */
  home?: string;
  /** Las secciones que ve un externo, en su orden (la primera es la suya). */
  externalNav?: ExternalLink[];
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const externalItems: typeof NAV = externalNav.map((n) => ({ ...n, icon: IconShip, match: (p: string) => p.startsWith(n.href) }));
  const [open, setOpen] = useState(false);
  const scopeRef = useRef<HTMLDetailsElement>(null);
  const topScopeRef = useRef<HTMLDetailsElement>(null);

  // cerrar menú y selectores al navegar
  useEffect(() => {
    setOpen(false);
    scopeRef.current?.removeAttribute("open");
    topScopeRef.current?.removeAttribute("open");
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  // al cambiar de cuenta se vuelve a la misma sección, sin la orden abierta (acción del servidor:
  // navegación del cliente, sin recargar toda la página)
  const menu = (
    <div className="scope-menu" role="menu">
      <form action={setScopeAction}>
        <input type="hidden" name="next" value={pathname} />
        <button type="submit" name="account" value="" role="menuitem" aria-current={!scopeId}>
          Todas las cuentas
        </button>
        <div className="sep" />
        {accounts.map((a) => (
          <button key={a.id} type="submit" name="account" value={a.id} role="menuitem" aria-current={scopeId === a.id}>
            <span>{a.name}</span>
            <span className="dot" data-tone={a.tone} aria-hidden />
          </button>
        ))}
      </form>
    </div>
  );

  return (
    <div className="app" data-nav={open ? "open" : "closed"}>
      <header className="topbar">
        <button className="btn btn-ghost btn-icon" onClick={() => setOpen(true)} aria-label="Abrir menú" aria-expanded={open}>
          <IconMenu />
        </button>
        <Brand href={external ? home : "/"} />
        <span className="grow" />
        {external ? null : accounts.length > 1 ? (
          <details className="scope scope-top" ref={topScopeRef}>
            <summary aria-label={`Cuenta activa: ${scopeLabel}. Cambiar`}>
              <span className="grow">{scopeLabel}</span>
              <IconChevronDown />
            </summary>
            {menu}
          </details>
        ) : (
          <span className="tag">{scopeLabel}</span>
        )}
      </header>

      {open && <button className="nav-scrim" aria-label="Cerrar menú" onClick={() => setOpen(false)} />}

      <aside className="sidebar" aria-label="Navegación principal">
        <Brand href={external ? home : "/"} />

        {accounts.length > 1 && (
          <details className="scope" ref={scopeRef}>
            <summary aria-label={`Cuenta activa: ${scopeLabel}. Cambiar`}>
              <span className="grow">{scopeLabel}</span>
              <IconChevronDown />
            </summary>
            {menu}
          </details>
        )}

        <nav className="nav">
          {[
            ...(external ? externalItems : NAV),
            // Ajustes: cuentas de plataformas y usuarios, según lo que la persona pueda administrar
            ...(!external && (perms.accounts || perms.users)
              ? [{ href: perms.accounts ? "/settings" : "/settings/users", label: "Ajustes", icon: IconAccounts, match: (p: string) => p.startsWith("/settings") }]
              : []),
          ].filter((n) => !locked && (!("perm" in n) || !n.perm || perms[n.perm as Permission] || ("alsoPerm" in n && !!n.alsoPerm && n.alsoPerm.some((p) => perms[p])))).map((n) => (n.href === "/requests" ? { ...n, ...supplyEntry(perms) } : n)).map(({ href, label, icon: Icon, match }) => (
            <Link key={href} href={href} aria-current={match(pathname) ? "page" : undefined}>
              <Icon />
              {label}
              <NavPending />
              {href === "/orders" && attention > 0 && (
                <span className="count" title="Órdenes con problemas">{attention}</span>
              )}
            </Link>
          ))}
        </nav>

        {accounts.length > 0 && perms.accounts && !locked && (
          <div className="side-section">
            <div className="side-label">Sincronización</div>
            <div className="side-accounts">
              {accounts.map((a) => (
                <Link key={a.id} href="/settings">
                  <span className="dot" data-tone={a.tone} aria-hidden />
                  <span className="name">{a.name}</span>
                  <span className="meta">{a.meta}</span>
                </Link>
              ))}
            </div>
          </div>
        )}

        <div className="sidebar-foot">
          <Link href="/account" className="side-user" aria-current={pathname.startsWith("/account") ? "page" : undefined} title="Mi cuenta: cambiar contraseña">
            <span className="avatar" aria-hidden>{initials(user.name)}</span>
            <span className="who">
              <span className="name">{user.name}</span>
              <span className="meta">{user.username} · Mi cuenta</span>
            </span>
          </Link>
          <form method="post" action="/api/logout">
            <button type="submit">
              <IconLogout />
              Cerrar sesión
            </button>
          </form>
        </div>
      </aside>

      <main className="main" id="main">{children}</main>
    </div>
  );
}
