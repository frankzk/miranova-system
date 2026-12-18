"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect, useState } from "react";
import { buildTransfer, registerTransferDocument, removeTransferDocument, updateTransferLine } from "@/app/(app)/imports/transfers/actions";
import type { DispatchGroup } from "@/lib/envios";
import { IMPORT_FILE_ACCEPT } from "@/lib/imports";
import { accepts, TRANSFER_CARRIERS } from "@/lib/transfers";
import { IconClose, IconImage, IconUpload } from "./icons";
import { SubmitButton } from "./submit-button";
import { uploadTransferFile } from "./transfer-forms";

// Formularios de "Mis envíos": lo que usa quien despacha desde una bodega de origen para armar un traslado con
// lo ya repartido y subirle el manifiesto y las fotos de la carga. Pensados para el celular y la computadora.
// El costo con su comprobante y "Marcar como enviado" usan los mismos formularios que Compras.

const num = (v: string) => (/^\d[\d,\s]*$/.test(v.trim()) ? Number(v.replace(/[,\s]/g, "")) : null);
const fmt = (n: number) => n.toLocaleString("en-US");

/**
 * Armar un traslado a un país con lo que falta enviar desde su bodega: qué productos salen juntos, cuántas
 * unidades de cada uno (hasta lo que Miranova repartió) y a qué bodega va cada uno.
 */
export function DispatchBuildForm({ group, countryName }: { group: DispatchGroup; countryName: string }) {
  const [state, run] = useActionState(buildTransfer, null);
  const options = (r: DispatchGroup["rows"][number]) => (r.dest_id ? group.dests.filter((d) => d.id === r.dest_id) : group.dests.filter((d) => accepts(d, r.kind)));
  const [on, setOn] = useState<Record<string, boolean>>(() => Object.fromEntries(group.rows.map((r) => [r.source, true])));
  const [qty, setQty] = useState<Record<string, string>>(() => Object.fromEntries(group.rows.map((r) => [r.source, String(r.pending)])));
  const [destOf, setDestOf] = useState<Record<string, string>>(() => Object.fromEntries(group.rows.map((r) => [r.source, options(r)[0]?.id ?? ""])));

  const chosen = group.rows.filter((r) => on[r.source]);
  const units = chosen.reduce((s, r) => s + (num(qty[r.source]) ?? 0), 0);
  const problemOf = (r: DispatchGroup["rows"][number]): string | null => {
    const n = num(qty[r.source]);
    if (n === null || n < 1) return "Escribe cuántas unidades salen.";
    if (n > r.pending) return `Lo más que puedes enviar son ${fmt(r.pending)} (lo que Miranova repartió a ${countryName}).`;
    if (!destOf[r.source]) return "Ninguna bodega de ese país recibe este producto: avísale a Miranova.";
    return null;
  };
  const blocked = chosen.some((r) => problemOf(r));
  const allOn = chosen.length === group.rows.length;

  return (
    <form action={run} className="bd-form">
      <input type="hidden" name="origin_id" value={group.origin_id} />
      <input type="hidden" name="dest_country" value={group.country} />

      <section className="bd-step" aria-labelledby="ev-what">
        <div className="bd-step-head">
          <h2 id="ev-what"><span className="bd-n" aria-hidden>1</span> Qué sale en este traslado</h2>
          {group.rows.length > 1 && (
            <button type="button" className="btn btn-sm" onClick={() => setOn(Object.fromEntries(group.rows.map((r) => [r.source, !allOn])))}>{allOn ? "Quitar todos" : "Marcar todos"}</button>
          )}
        </div>
        <ul className="ev-build">
          {group.rows.map((r) => {
            const opts = options(r);
            const problem = on[r.source] ? problemOf(r) : null;
            return (
              <li key={r.source} data-off={!on[r.source] || undefined}>
                <label className="ev-build-check">
                  <input type="checkbox" name="source" value={r.source} checked={on[r.source]} onChange={(e) => setOn((cur) => ({ ...cur, [r.source]: e.target.checked }))} />
                  <span>
                    <b>{r.product}</b>
                    <span>{r.kind === "maquila" ? "Maquilado" : "Importado"} · {r.from} · faltan enviar {fmt(r.pending)}</span>
                  </span>
                </label>
                <div className="ev-build-fields">
                  <label className="field">
                    <span>Unidades</span>
                    <input
                      className="input" name={`qty_${r.source}`} inputMode="numeric" pattern="[0-9][0-9,]*" autoComplete="off" disabled={!on[r.source]}
                      value={qty[r.source]} onChange={(e) => { const v = e.target.value; setQty((cur) => ({ ...cur, [r.source]: v })); }} aria-label={`Unidades de ${r.product}`}
                    />
                  </label>
                  <label className="field">
                    <span>Va a la bodega</span>
                    {opts.length > 1 ? (
                      <select className="select" name={`dest_${r.source}`} disabled={!on[r.source]} value={destOf[r.source]} onChange={(e) => { const v = e.target.value; setDestOf((cur) => ({ ...cur, [r.source]: v })); }}>
                        {opts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                      </select>
                    ) : (
                      <>
                        <input type="hidden" name={`dest_${r.source}`} value={destOf[r.source]} />
                        <span className="ev-fixed">{opts[0]?.name ?? "Sin bodega"}</span>
                      </>
                    )}
                  </label>
                </div>
                {problem && <p className="fu-msg" data-ok="false" role="alert">{problem}</p>}
              </li>
            );
          })}
        </ul>
      </section>

      <section className="bd-step" aria-labelledby="ev-who">
        <div className="bd-step-head">
          <h2 id="ev-who"><span className="bd-n" aria-hidden>2</span> Quién lo lleva</h2>
          <span className="bd-hint">Opcional: lo puedes poner al enviarlo</span>
        </div>
        <input className="input ev-carrier" name="carrier" list="ev-carriers" maxLength={60} placeholder="Castañeda, Raulito…" aria-labelledby="ev-who" />
        <datalist id="ev-carriers">{TRANSFER_CARRIERS.map((c) => <option key={c} value={c} />)}</datalist>
      </section>

      <p className="bd-hint">Queda “Preparando”. Después le subes el manifiesto, la foto de la carga y el costo, y lo marcas como enviado.</p>

      <div className="bd-submit">
        {state && !state.ok && <p className="fu-msg" data-ok="false" role="alert">{state.msg}</p>}
        {!chosen.length && <p className="bd-hint">Marca al menos un producto.</p>}
        <SubmitButton className="btn btn-primary bd-save" pending="Armando…" disabled={!chosen.length || blocked}>
          Armar traslado a {countryName}{chosen.length > 0 && !blocked ? ` · ${fmt(units)} u.` : ""}
        </SubmitButton>
      </div>
    </form>
  );
}

export type DispatchDoc = { id: string; filename: string | null };

/**
 * Los archivos de una clase de un traslado que se prepara: el manifiesto (PDF, foto o Excel, en lista) o las
 * fotos de la carga (en cuadrícula). Se suben de inmediato; cada uno se puede quitar mientras no salga.
 */
export function DispatchFiles({ transferId, kind, docs }: { transferId: string; kind: "manifest" | "cargo"; docs: DispatchDoc[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(0);
  const [msg, setMsg] = useState<string | null>(null);
  const photos = kind === "cargo";

  async function add(files: File[]) {
    setMsg(null);
    for (const f of files.slice(0, 10)) {
      setBusy((n) => n + 1);
      try {
        const up = await uploadTransferFile(transferId, kind, f);
        if (!up.ok) { setMsg(up.msg); continue; }
        const reg = await registerTransferDocument(transferId, up.path, kind, f.name);
        if (!reg.ok) setMsg(reg.msg);
      } catch {
        setMsg("No se pudo subir. Revisa tu conexión e inténtalo de nuevo.");
      } finally {
        setBusy((n) => n - 1);
      }
    }
    router.refresh();
  }

  async function drop(id: string) {
    setMsg(null);
    const form = new FormData();
    form.set("doc_id", id);
    const r = await removeTransferDocument(null, form).catch(() => ({ ok: false, msg: "No se pudo quitar. Inténtalo de nuevo." }));
    if (r && !r.ok) return setMsg(r.msg);
    router.refresh();
  }

  const input = (
    <input
      type="file" accept={photos ? "image/jpeg,image/png,image/webp" : IMPORT_FILE_ACCEPT} multiple hidden disabled={busy > 0}
      onChange={(e) => { add(Array.from(e.target.files ?? [])); e.target.value = ""; }}
    />
  );

  return (
    <>
      {photos ? (
        <ul className="bd-photos">
          {docs.map((d, i) => (
            <li key={d.id}>
              <a href={`/api/transfers/doc/${d.id}`} target="_blank" rel="noreferrer" aria-label={`Ver la foto ${i + 1} de la carga`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/api/transfers/doc/${d.id}`} alt={`Foto ${i + 1} de la carga`} loading="lazy" />
              </a>
              <button type="button" className="bd-photo-x" onClick={() => drop(d.id)} aria-label={`Quitar la foto ${i + 1}`}><IconClose /></button>
            </li>
          ))}
          {busy > 0 && <li className="bd-photo-busy" aria-live="polite"><span className="spinner" aria-hidden /> Subiendo…</li>}
          <li>
            <label className="bd-photo-add">
              <IconImage />
              <span>{docs.length ? "Agregar otra" : "Tomar o elegir foto"}</span>
              {input}
            </label>
          </li>
        </ul>
      ) : (
        <>
          {docs.length > 0 && (
            <ul className="ev-files">
              {docs.map((d, i) => (
                <li key={d.id}>
                  <a href={`/api/transfers/doc/${d.id}`} target="_blank" rel="noreferrer">{d.filename ?? `Manifiesto ${i + 1}`}</a>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => drop(d.id)}>Quitar</button>
                </li>
              ))}
            </ul>
          )}
          <label className="btn ev-upload">
            <IconUpload /> {busy > 0 ? "Subiendo…" : docs.length ? "Subir otro archivo" : "Subir el manifiesto"}
            {input}
          </label>
        </>
      )}
      {msg && <p className="fu-msg" data-ok="false" role="alert">{msg}</p>}
    </>
  );
}

/** Cambiar cuántas unidades salen de un producto del traslado (hasta lo que Miranova repartió a ese país). */
export function DispatchLineQty({ transferId, itemId, qty, label }: { transferId: string; itemId: string; qty: number; label: string }) {
  const [open, setOpen] = useState(false);
  const [state, run] = useActionState(updateTransferLine, null);
  useEffect(() => {
    if (state?.ok) setOpen(false);
  }, [state]);
  if (!open) return <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(true)}>Cambiar unidades</button>;
  return (
    <form action={run} className="ev-qty">
      <input type="hidden" name="id" value={transferId} />
      <input type="hidden" name="item_id" value={itemId} />
      <input className="input" name="qty" inputMode="numeric" pattern="[0-9][0-9,]*" defaultValue={qty} required autoFocus aria-label={`Unidades de ${label}`} />
      <SubmitButton className="btn btn-primary btn-sm" pending="…">Guardar</SubmitButton>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(false)}>Cancelar</button>
      {state && !state.ok && <p className="fu-msg" data-ok="false" role="alert">{state.msg}</p>}
    </form>
  );
}
