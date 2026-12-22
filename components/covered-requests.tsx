import Link from "next/link";
import { fmtInt } from "@/lib/format";
import type { Share } from "@/lib/request-page-data";

/** A qué solicitudes cubre una orden o una importación, con cuántas unidades; cada una abre su página. */
export function CoveredRequests({ shares, className = "sub" }: { shares: Share[] | undefined; className?: string }) {
  if (!shares?.length) return null;
  return (
    <span className={`cov ${className}`}>
      Para {shares.map((s, i) => <span key={s.key}>{i > 0 && ", "}<Link className="link" href={`/requests/${s.request_id}`}>{s.who}</Link> {fmtInt(s.units)}</span>)}
    </span>
  );
}
