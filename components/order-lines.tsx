import Link from "next/link";
import { fmtInt } from "@/lib/format";
import type { Order } from "@/lib/production-data";

/** Los productos de una orden que lleva varios, para pasar de uno a otro. `base`: la sección desde la que se mira. */
export function OrderLines({ orders, current, base }: { orders: Order[]; current?: string; base: "/produccion" | "/imports/labs" }) {
  return (
    <ul className="pr-lines">
      {orders.map((o) => {
        const p = o.progress;
        const state = o.status === "cancelled" ? "cancelada" : p.complete ? "completa" : p.to_replace ? `${fmtInt(p.to_replace)} por reponer` : !p.dispatched ? "" : p.pending ? `faltan ${fmtInt(p.pending)}` : "en camino";
        return (
          <li key={o.id}>
            <Link href={`${base}/${o.id}`} aria-current={o.id === current ? "page" : undefined}>
              <span className="grow"><b>{o.product}</b>{state && <span className="sub"> · {state}</span>}</span>
              <span className="pr-lines-n">{fmtInt(p.requested)} u.</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
