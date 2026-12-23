"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { closeRequest } from "@/app/(app)/requests/[id]/close-actions";
import { enough, suggested, type CloseGroup } from "@/lib/request-close";
import { DropSearch } from "./product-step";
import { useSheet } from "./side-sheet";
import { chooseDropProduct } from "@/app/(app)/requests/[id]/product-actions";

const fmt = (v: number) => v.toLocaleString("en-US");
const day = (at: string) => new Date(at).toLocaleDateString("es-HN", { day: "numeric", month: "short", year: "numeric", timeZone: "America/Tegucigalpa" }).replace(/\./g, "");

/**
 * Cerrar una solicitud que ya está en Drop: se marca la entrada que Drop registró. Si el producto tiene allá otro
 * nombre, se busca y se elige aquí mismo.
 */
export function CloseRequest({ id, groups, countries }: { id: string; groups: CloseGroup[]; countries: Record<string, string> }) {
  const router = useRouter();
  const sheet = useSheet();
  const [picked, setPicked] = useState<Set<string>>(() => new Set(groups.flatMap(suggested)));
  const [state, setState] = useState<{ ok: boolean; msg: string } | null>(null);
  const [busy, start] = useTransition();
  const name = (c: string) => countries[c] ?? c;
  const got = (g: CloseGroup) => g.entries.filter((e) => picked.has(e.key)).reduce((s, e) => s + e.units, 0);
  const ready = groups.every((g) => enough(g.units, got(g)));
  const toggle = (key: string) => { setState(null); setPicked((p) => { const next = new Set(p); if (!next.delete(key)) next.add(key); return next; }); };
  const close = () => start(async () => {
    const r = await closeRequest({ id, keys: [...picked] }).catch(() => ({ ok: false, msg: "No se pudo guardar. Revisa tu conexión e inténtalo de nuevo." }));
    setState(r);
    if (r.ok) { router.refresh(); sheet?.close(); }
  });
  const choose = (product: string, p: { account_id: string; external_id: string }) => start(async () => {
    const r = await chooseDropProduct({ name: product, target: { account_id: p.account_id, external_id: p.external_id } }).catch(() => ({ ok: false, msg: "No se pudo guardar. Inténtalo de nuevo." }));
    setState(r.ok ? null : r);
    if (r.ok) router.refresh();
  });
  return (
    <div className="cl">
      {groups.map((g) => (
        <section key={`${g.product}|${g.country}`}>
          <h3>{g.product}</h3>
          <p className="sub">Pidieron {fmt(g.units)} u.{g.country && ` para ${name(g.country)}`}</p>
          {g.entries.length > 0 ? (
            <ul>
              {g.entries.map((e) => (
                <li key={e.key}>
                  <label data-off={!!e.used_by || undefined}>
                    <input type="checkbox" checked={picked.has(e.key)} disabled={!!e.used_by} onChange={() => toggle(e.key)} />
                    <span><b>{fmt(e.units)} u.</b> el {day(e.at)}<span className="sub">{e.product} · Drop {name(e.country)}{e.used_by && ` · ya cerró la de ${e.used_by}`}</span></span>
                  </label>
                </li>
              ))}
            </ul>
          ) : <p className="rs-note">No aparece ninguna entrada en Drop con ese nombre desde que lo pidieron.</p>}
          <details open={!g.entries.length}>
            <summary>En Drop tiene otro nombre</summary>
            <DropSearch busy={busy} onPick={(p) => choose(g.product, p)} />
          </details>
        </section>
      ))}
      {state && <p className="im-msg" data-ok={state.ok} role={state.ok ? "status" : "alert"}>{state.msg}</p>}
      <button type="button" className="btn btn-primary" disabled={busy || !ready} onClick={close}>{busy ? "Un momento…" : "Cerrar la solicitud"}</button>
      {!ready && <p className="rs-note">Marca las entradas que cubren lo que pidieron.</p>}
    </div>
  );
}
