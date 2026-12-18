"use client";

import { IconPrinter } from "./icons";

/** Abre el diálogo de impresión del navegador (desde ahí también se guarda como PDF). */
export function PrintButton({ children = "Imprimir o guardar PDF", className = "btn btn-primary" }: { children?: React.ReactNode; className?: string }) {
  return (
    <button type="button" className={className} onClick={() => window.print()}>
      <IconPrinter /> {children}
    </button>
  );
}
