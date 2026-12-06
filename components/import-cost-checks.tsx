import Link from "next/link";
import type { CostCheck } from "@/lib/imports";
import { IconCheck } from "./icons";

/**
 * Los tres costos de una importación (producto, envío y nacionalización): verde con check si ya está
 * registrado, naranja si ya debería estar y falta, gris si todavía no toca. Cada uno lleva a `href`
 * (donde se cargan los costos).
 */
export function CostChecks({ checks, href, className }: { checks: readonly CostCheck[]; href: string; className?: string }) {
  return (
    <ul className={className ? `im-check ${className}` : "im-check"} aria-label="Costos registrados">
      <li className="t"><span>Costos</span></li>
      {checks.map((c) => (
        <li key={c.id} data-done={c.done || undefined} data-due={(!c.done && c.due) || undefined}>
          {c.done ? (
            <span title={`${c.label}: registrado`}><IconCheck aria-hidden /> {c.label}</span>
          ) : (
            <Link href={href} title={c.due ? c.missing : `${c.label}: todavía no toca registrarlo`}>
              <span className="o" aria-hidden /> {c.label}<span className="sr-only"> ({c.due ? "falta" : "todavía no toca"})</span>
            </Link>
          )}
        </li>
      ))}
    </ul>
  );
}
