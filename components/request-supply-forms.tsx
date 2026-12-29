"use client";

import { useRouter } from "next/navigation";
import { useActionState, useState, useTransition } from "react";
import { decideSupply, resumeRequest, undoSupply, type DecideState } from "@/app/(app)/requests/[id]/actions";
import { HOLD_REASONS } from "@/lib/request-flow";
import { norm } from "@/lib/store-requests";
import type { Candidate } from "@/lib/request-page-data";
import { OrderBuilder, type BuilderProps, type DecideLine } from "./order-builder";
import { SubmitButton } from "./submit-button";

const fmt = (v: number) => v.toLocaleString("en-US");
const whole = (v: string) => {
  const raw = v.trim().replace(/[,\s]/g, "");
  return !raw ? 0 : /^\d+$/.test(raw) ? Number(raw) : NaN;
};
type Mode = "lab" | "import" | "stock" | "hold" | "drop";

export type DecideProps = Omit<BuilderProps, "id" | "lines"> & {
  id: string;
  /** Los productos de la solicitud que faltan por decidir. */
  lines: DecideLine[];
  canOrder: boolean;
  canImport: boolean;
  /** La solicitud tiene más productos: en espera o descartar vale para toda la solicitud. */
  several: boolean;
  /** Solo dejar en espera o descartar: mientras no se sabe qué producto es. */
  onlyStop?: boolean;
};

/**
 * «Cómo se atiende»: producir todo en una sola orden, importar, usar lo que ya está en Guatemala, dejar en espera o
 * descartar. Los datos de cada opción salen justo debajo de la que se elige.
 */
export function DecideForm(p: DecideProps) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [state, setState] = useState<DecideState>(null);
  // lo más probable: lo que se definió del producto (se importa o se produce) o algo abierto con ese mismo nombre
  const exact = (c: Candidate, l: DecideLine) => norm(c.product) === norm(l.product);
  const [mode, setMode] = useState<Mode | null>(() => {
    if (p.onlyStop) return null;
    if (p.canImport && p.lines.every((l) => l.what.kind === "import" || l.imports.some((c) => exact(c, l)))) return "import";
    return p.canOrder && p.lines.some((l) => l.what.kind === "lab" || l.orders.some((c) => exact(c, l))) ? "lab" : null;
  });
  const [at, setAt] = useState(() => Math.max(0, p.lines.findIndex((l) => l.what.kind === "import")));
  const line = p.lines[Math.min(at, p.lines.length - 1)] as DecideLine | undefined;
  const [hub, setHub] = useState<string | null>(null);
  const guess = Math.max(0, Math.min(line?.suggested ?? 0, (line?.units ?? 1) - 1));
  const has = whole(hub ?? String(guess));
  const lack = Number.isNaN(has) ? line?.units ?? 0 : Math.max(0, (line?.units ?? 0) - has);
  const open = line?.imports ?? [];
  const fits = open.filter((c) => c.free >= lack);
  const [join, setJoin] = useState<string | null>(null);
  const joined = join !== null && (join === "new" || fits.some((c) => c.id === join)) ? join : fits.find((c) => line && exact(c, line))?.id ?? "new";

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (mode === "drop" && !window.confirm("¿Descartar la solicitud? La puedes recuperar después.")) return;
    const form = new FormData(e.currentTarget);
    start(async () => {
      const r = await decideSupply(form).catch(() => null);
      if (!r?.ok) return setState(r ?? { ok: false, msg: "No se pudo guardar. Revisa tu conexión e inténtalo de nuevo." });
      setState(r);
      setAt(0);
      setHub(null);
      setJoin(null);
      router.refresh();
    });
  }

  // función y no componente: así los campos no se vuelven a montar (ni pierden el foco) cada vez que se escribe
  const send = (label: string, kind = "btn btn-primary") => (
    <>
      {state && !state.ok && <p className="im-msg" data-ok="false" role="alert">{state.msg}</p>}
      <button type="submit" className={kind} disabled={busy} aria-busy={busy || undefined}>{busy ? "Guardando…" : label}</button>
    </>
  );
  const option = (id: Mode, title: string, hint: string, body: React.ReactNode, off = false) => (
    <div>
      <label className="rs-opt" data-off={off || undefined}>
        <input type="radio" name={`mode-${p.id}`} value={id} checked={mode === id} disabled={off} onChange={() => { setMode(id); setState(null); setJoin(null); }} />
        <span><b>{title}</b><span>{hint}</span></span>
      </label>
      {mode === id && (id === "lab" ? <div className="rs-fill">{body}</div> : (
        <form className="rs-fill" onSubmit={submit}>
          <input type="hidden" name="id" value={p.id} />
          <input type="hidden" name="mode" value={id} />
          <input type="hidden" name="product" value={line?.product ?? ""} />
          {body}
        </form>
      ))}
    </div>
  );
  // importar y usar lo que ya hay se deciden producto por producto
  const which = p.lines.length > 1 && (
    <label className="field">
      <span>¿Qué producto?</span>
      <select className="select" value={at} onChange={(e) => { setAt(Number(e.target.value)); setHub(null); setJoin(null); setState(null); }}>
        {p.lines.map((l, i) => <option key={l.product} value={i}>{l.product} · {fmt(l.units)} u.</option>)}
      </select>
      <small>Los demás siguen por decidir.</small>
    </label>
  );

  const stops = <>
    {option("hold", "Dejar en espera", "Falta envase, un requerimiento o está en prueba.", <>
      <label className="field">
        <span>Motivo</span>
        <select className="select" name="hold_reason" defaultValue="" required>
          <option value="" disabled>Elige el motivo…</option>
          {HOLD_REASONS.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
        </select>
      </label>
      <label className="field"><span>Nota <span className="hint">si hace falta</span></span><input className="input" name="hold_note" maxLength={300} placeholder="Qué se espera y de quién" /></label>
      {p.several && <p className="rs-note">Queda en espera toda la solicitud, con todos sus productos.</p>}
      {send("Dejar en espera")}
    </>)}
    {option("drop", "Descartar", "No se va a atender.", <>
      <label className="field"><span>Por qué se descarta</span><input className="input" name="drop_reason" maxLength={200} /></label>
      {p.several && <p className="rs-note">Se descarta toda la solicitud, con todos sus productos.</p>}
      {send("Descartar la solicitud", "btn btn-danger")}
    </>)}
  </>;
  if (p.onlyStop || !line) return <div className="rs-form">{stops}</div>;

  return (
    <div className="rs-form" role="group" aria-label="Cómo se atiende">
      {option("lab", "Producir con el laboratorio", p.canOrder ? "Una orden puede llevar varios productos." : "Lo hace quien lleva Compras.",
        <OrderBuilder {...p} key={p.lines.map((l) => `${l.product}:${l.units}`).join("|")} />, !p.canOrder)}
      {option("import", "Importar", p.canImport ? "Lo que se trae de afuera. La aduana y los costos siguen en su pantalla." : "Lo hace quien lleva Compras.", <>
        {which}
        {(line.inHub ?? 0) > 0 || guess > 0 ? <label className="field">
          <span>¿Cuántas se usan de las que ya hay en Drop Guatemala?</span>
          <input className="input rs-num" name="hub_units" inputMode="numeric" value={hub ?? String(guess)} onChange={(e) => setHub(e.target.value)} />
          <small>
            {Number.isNaN(has) ? "Escribe un número entero (0 si no hay)."
              : has >= line.units ? "Ya están todas: elige «Ya está todo en Guatemala»."
              : has > 0 ? `Se usan esas ${fmt(has)} y se importan solo las ${fmt(lack)} que faltan. Se juntan en Guatemala y sale un solo traslado.`
              : "Si hay algunas, solo se pide lo que falta."}
            {line.inHub !== null && ` En Drop Guatemala aparecen ${fmt(line.inHub)} u. disponibles.`}
            {line.suggested !== null && ` El aviso de inventario propuso usar ${fmt(line.suggested)}.`}
          </small>
        </label> : <input type="hidden" name="hub_units" value="0" />}
        {open.length > 0 && (
          <fieldset className="rs-join">
            <legend>Ya hay {open.length === 1 ? "una importación abierta" : "importaciones abiertas"} de este producto</legend>
            {open.map((c) => (
              <label className="rs-opt" key={c.id} data-off={c.free < lack || undefined}>
                <input type="radio" name="join" value={c.id} checked={joined === c.id} disabled={c.free < lack} onChange={() => setJoin(c.id)} />
                <span><b>Sumarla a {c.code}</b>{!exact(c, line) && <span>Es de «{c.product}»: revisa que sea el mismo.</span>}<span>{c.free < lack ? `Le quedan ${fmt(c.free)} u. sin solicitud y aquí faltan ${fmt(lack)}.` : `Es de ${fmt(c.total)} u. y le quedan ${fmt(c.free)} sin solicitud${c.date ? `. Llega el ${shortDay(c.date)}` : ""}.`}</span></span>
              </label>
            ))}
            <label className="rs-opt">
              <input type="radio" name="join" value="new" checked={joined === "new"} onChange={() => setJoin("new")} />
              <span><b>Crear una importación nueva</b></span>
            </label>
          </fieldset>
        )}
        {joined === "new" && (
          <label className="field">
            <span>Llegada estimada a Guatemala <span className="hint">opcional</span></span>
            <input className="input rs-num" type="date" name="eta" min={p.today} />
          </label>
        )}
        {send(joined === "new" ? "Crear la importación" : "Sumarla a la importación")}
      </>, !p.canImport)}
      {option("stock", "Ya está todo en Guatemala", "No se produce ni se importa nada.", <>
        {which}
        <p className="rs-note">{line.away ? `Pasa directo a lo que hay por enviar: ${line.away}.` : `Las ${fmt(line.units)} u. son para Guatemala: con esto ya queda atendida.`}{line.inHub !== null && ` En Drop Guatemala aparecen ${fmt(line.inHub)} u. disponibles.`}</p>
        {line.inHub !== null && line.inHub < line.units && <p className="rs-note rs-warn">Son menos de las {fmt(line.units)} pedidas. Si falta una parte, elige producir o importar.</p>}
        {send(line.away ? "Pasar a envíos" : "Usar lo que ya hay")}
      </>)}
      {stops}
    </div>
  );
}

const shortDay = (d: string) => new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString("es-HN", { day: "numeric", month: "short", timeZone: "UTC" }).replace(/\./g, "");

/** «Cambiar»: volver a decidir un producto mientras no haya salido nada. La orden o la importación no se borra. */
export function UndoSupplyForm({ id, product, code }: { id: string; product: string; code: string | null }) {
  const [state, run] = useActionState(undoSupply, null);
  return (
    <form action={run} className="rs-undo" onSubmit={(e) => {
      if (!window.confirm(code ? `¿Decidir de nuevo cómo se atiende? ${code} no se borra: si ya no va, cancélala en su página.` : "¿Decidir de nuevo cómo se atiende?")) e.preventDefault();
    }}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="product" value={product} />
      <SubmitButton className="btn btn-ghost btn-sm" pending="Cambiando…">Cambiar</SubmitButton>
      {state && !state.ok && <p className="im-msg" data-ok="false" role="alert">{state.msg}</p>}
    </form>
  );
}

/** Retomar una solicitud en espera o recuperar una descartada. */
export function ResumeForm({ id, label }: { id: string; label: string }) {
  const [state, run] = useActionState(resumeRequest, null);
  return (
    <form action={run}>
      <input type="hidden" name="id" value={id} />
      <SubmitButton className="btn btn-primary" pending="Un momento…">{label}</SubmitButton>
      {state && !state.ok && <p className="im-msg" data-ok="false" role="alert">{state.msg}</p>}
    </form>
  );
}
