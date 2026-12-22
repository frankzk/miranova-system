"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense, use, useEffect, useRef } from "react";
import type { SupplyCounts, SupplyTab } from "@/lib/supply-counts";

export type SupplyTabItem = { href: string; label: string; tab?: SupplyTab };

/** Cuántos casos abiertos tiene la pestaña. Llega después que la página, para no hacerla esperar. */
function Count({ counts, tab }: { counts: Promise<SupplyCounts>; tab: SupplyTab }) {
  const n = use(counts)[tab];
  if (n === undefined) return null;
  return <span className="c" data-zero={!n || undefined}>{n.toLocaleString("en-US")}<span className="sr-only"> {n === 1 ? "caso abierto" : "casos abiertos"}</span></span>;
}

export function SupplyTabs({ items, counts }: { items: SupplyTabItem[]; counts: Promise<SupplyCounts> }) {
  const path = usePathname();
  const nav = useRef<HTMLElement>(null);
  // en el teléfono no caben todas: la pestaña actual queda a la vista
  useEffect(() => {
    const on = nav.current?.querySelector<HTMLElement>("[aria-current=page]");
    if (on && nav.current) nav.current.scrollLeft = on.offsetLeft - nav.current.offsetLeft - 32;
  }, [path]);
  return (
    <nav className="segmented subnav supply-nav" aria-label="Abastecimiento" ref={nav}>
      {items.map((i) => (
        <Link key={i.href} href={i.href} aria-current={path === i.href || (i.href !== "/imports" && path.startsWith(`${i.href}/`)) ? "page" : undefined}>
          {i.label}
          {i.tab && <Suspense fallback={<span className="c" aria-hidden="true">·</span>}><Count counts={counts} tab={i.tab} /></Suspense>}
        </Link>
      ))}
    </nav>
  );
}
