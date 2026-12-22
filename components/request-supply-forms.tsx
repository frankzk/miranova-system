"use client";

import { useRouter } from "next/navigation";
import { useActionState, useId, useState, useTransition } from "react";
import { decideSupply, resumeRequest, undoSupply, type DecideState } from "@/app/(app)/requests/[id]/actions";
import { IMPORT_FILE_ACCEPT, importFileProblem } from "@/lib/imports";
import { SPEC_REQUIRED } from "@/lib/production";
import { HOLD_REASONS } from "@/lib/request-flow";
import { norm } from "@/lib/store-requests";
import type { Candidate } from "@/lib/request-page-data";
import { sendSpec } from "./production-forms";
import { SubmitButton } from "./submit-button";

const fmt = (v: number) => v.toLocaleString("en-US");
const whole = (v: string) => {
  const raw = v.trim().replace(/[,\s]/g, "");
  return !raw ? 0 : /^\d+$/.test(raw) ? Number(raw) : NaN;
};
type Mode = "lab" | "import" | "stock" | "hold" | "drop";

/** Lo que hace falta saber de un producto para decidir cómo se atiende. */
export type DecideProps = {
  id: string;
  product: string;
  /** Unidades pedidas y lo que va a otros países, ya dicho: "250 u. a Honduras y 150 u. a El Salvador". */
  units: number;
  away: string;
  /** Lo que aparece en Drop Guatemala y lo que propuso el aviso de inventario. */
  inHub: number | null;
  suggested: number | null;
  orders: Candidate[];
  imports: Candidate[];
  labName: string;
  canOrder: boolean;
  canImport: boolean;
  today: string;
  /** La solicitud tiene más productos: en espera o descartar vale para toda la solicitud. */
  several: boolean;
};

/**
 * «Cómo se atiende» un producto: producirlo, importarlo, usar lo que ya está en Guatemala, dejarlo en espera o
 * descartarlo. Los datos de cada opción salen justo debajo de la que se elige, y crear la orden se hace aquí mismo.
 */
export function DecideForm(p: DecideProps) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [state, setState] = useState<DecideState>(null);
  // si hay algo abierto con ese mismo nombre, lo más probable es sumarse a eso; si solo se parece, se elige a mano
  const exact = (c: Candidate) => norm(c.product) === norm(p.product);
  const [mode, setMode] = useState<Mode | null>(p.canOrder && p.orders.some(exact) ? "lab" : p.canImport && p.imports.some(exact) ? "import" : null);
  const guess = Math.min(p.suggested ?? 0, p.units - 1);
  const [hub, setHub] = useState(String(Math.max(0, guess)));
  const has = whole(hub);
  const lack = Number.isNaN(has) ? p.units : Math.max(0, p.units - has);
  const open = mode === "import" ? p.imports : p.orders;
  const fits = open.filter((c) => c.free >= lack);
  const [join, setJoin] = useState<string | null>(null);
  const joined = join !== null && (join === "new" || fits.some((c) => c.id === join)) ? join : fits.find(exact)?.id ?? "new";
  const [file, setFile] = useState<File | null>(null);
  const uid = useId();

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!mode) return setState({ ok: false, msg: "Elige cómo se atiende." });
    const fresh = mode === "lab" && joined === "new";
    if (SPEC_REQUIRED && fresh && !file) return setState({ ok: false, msg: `Adjunta la ficha técnica: sin ella, ${p.labName} no ve la orden.` });
    const problem = fresh && file ? importFileProblem(file.type, file.name, file.size) : null;
    if (problem) return setState({ ok: false, msg: problem });
    if (mode === "drop" && !window.confirm("¿Descartar la solicitud? La puedes recuperar después.")) return;
    const form = new FormData(e.currentTarget);
    start(async () => {
      const r = await decideSupply(form).catch(() => null);
      if (!r?.ok) return setState(r ?? { ok: false, msg: "No se pudo guardar. Revisa tu conexión e inténtalo de nuevo." });
      // la orden ya existe: si la ficha no sube, queda el botón para subirla en el paso de Producción
      if (r.order_id && file) await sendSpec(r.order_id, file);
      setState(r);
      router.refresh();
    });
  }

  // función y no componente: así los campos no se vuelven a montar (ni pierden el foco) cada vez que se escribe
  const option = (id: Mode, title: string, hint: string, body: React.ReactNode, off = false) => (
    <div className="rs-option" key={id}>
      <label className="rs-opt" data-off={off || undefined}>
        <input type="radio" name="mode" value={id} checked={mode === id} disabled={off} onChange={() => { setMode(id); setState(null); setJoin(null); }} />
        <span><b>{title}</b><span>{hint}</span></span>
      </label>
      {mode === id && <div className="rs-fill">{body}</div>}
    </div>
  );

  const stock = (
    <label className="field">
      <span>¿Cuántas ya hay en Guatemala?</span>
      <input className="input rs-num" name="hub_units" inputMode="numeric" value={hub} onChange={(e) => setHub(e.target.value)} />
      <small>
        {Number.isNaN(has) ? "Escribe un número entero (0 si no hay)."
          : has >= p.units ? "Ya están todas: elige «Ya está todo en Guatemala»."
          : has > 0 ? `Se usan esas ${fmt(has)} y ${mode === "import" ? "se importan" : "se producen"} solo las ${fmt(lack)} que faltan. Se juntan en Guatemala y sale un solo traslado.`
          : "Si hay algunas, solo se pide lo que falta."}
        {p.inHub !== null && ` En Drop Guatemala aparecen ${fmt(p.inHub)} u. disponibles.`}
        {p.suggested !== null && ` El aviso de inventario propuso usar ${fmt(p.suggested)}.`}
      </small>
    </label>
  );
  const choose = (what: "orden" | "importación") => open.length > 0 && (
    <fieldset className="rs-join">
      <legend>Ya hay {open.length === 1 ? `una ${what} abierta` : `${what === "orden" ? "órdenes abiertas" : "importaciones abiertas"}`} de este producto</legend>
      {open.map((c) => (
        <label className="rs-opt" key={c.id} data-off={c.free < lack || undefined}>
          <input type="radio" name="join" value={c.id} checked={joined === c.id} disabled={c.free < lack} onChange={() => setJoin(c.id)} />
          <span><b>Sumarla a {c.code}</b>{!exact(c) && <span>Es de «{c.product}»: revisa que sea el mismo.</span>}<span>{c.free < lack ? `Le quedan ${fmt(c.free)} u. sin solicitud y aquí faltan ${fmt(lack)}.` : `Es de ${fmt(c.total)} u. y le quedan ${fmt(c.free)} sin solicitud${c.date ? `. ${what === "orden" ? "Prometida para el" : "Llega el"} ${shortDay(c.date)}` : ""}.`}</span></span>
        </label>
      ))}
      <label className="rs-opt">
        <input type="radio" name="join" value="new" checked={joined === "new"} onChange={() => setJoin("new")} />
        <span><b>Crear una {what} nueva</b></span>
      </label>
    </fieldset>
  );
  const send = (label: string, kind = "btn btn-primary") => (
    <>
      {state && !state.ok && <p className="im-msg" data-ok="false" role="alert">{state.msg}</p>}
      <button type="submit" className={kind} disabled={busy} aria-busy={busy || undefined}>{busy ? "Guardando…" : label}</button>
    </>
  );

  return (
    <form onSubmit={submit} className="rs-form" aria-label={`Cómo se atiende ${p.product}`}>
      <input type="hidden" name="id" value={p.id} />
      <input type="hidden" name="product" value={p.product} />
      {option("lab", "Producir con el laboratorio", p.canOrder ? "Crea la orden aquí mismo o súmala a una que ya está abierta." : "Lo hace quien lleva Compras.", <>
        {stock}
        {choose("orden")}
        {joined === "new" && <>
          <div className="rs-two">
            <label className="field">
              <span>Unidades a producir</span>
              <input key={lack} className="input rs-num" name="produce" inputMode="numeric" defaultValue={lack || ""} />
              <small>Pueden ser más de las {fmt(lack)} que faltan: el resto queda sin repartir.</small>
            </label>
            <label className="field">
              <span>Entrega prometida</span>
              <input className="input" type="date" name="promised_at" min={p.today} />
            </label>
          </div>
          <div className="field">
            <span id={`${uid}-spec`}>Ficha técnica{!SPEC_REQUIRED && <> <span className="hint">opcional</span></>}</span>
            <label className="btn rs-file">
              {file ? `Cambiar: ${file.name}` : "Adjuntar la ficha técnica"}
              <input type="file" className="sr-only" accept={IMPORT_FILE_ACCEPT} aria-labelledby={`${uid}-spec`} onChange={(e) => { setFile(e.target.files?.[0] ?? null); setState(null); }} />
            </label>
            <small>El documento o la foto que le dice a {p.labName} qué producir: fórmula, presentación, envase y etiqueta. {SPEC_REQUIRED ? "Sin ella no ve la orden." : "Puedes crear la orden sin ella y subirla después."}</small>
          </div>
        </>}
        {send(joined === "new" ? "Crear la orden" : "Sumarla a la orden")}
      </>, !p.canOrder)}
      {option("import", "Importar", p.canImport ? "Lo que se trae de afuera. La aduana y los costos siguen en su pantalla." : "Lo hace quien lleva Compras.", <>
        {stock}
        {choose("importación")}
        {joined === "new" && (
          <label className="field">
            <span>Llegada estimada a Guatemala <span className="hint">opcional</span></span>
            <input className="input rs-num" type="date" name="eta" min={p.today} />
          </label>
        )}
        {send(joined === "new" ? "Crear la importación" : "Sumarla a la importación")}
      </>, !p.canImport)}
      {option("stock", "Ya está todo en Guatemala", "No se produce ni se importa nada.", <>
        <p className="rs-note">{p.away ? `Pasa directo a lo que hay por enviar: ${p.away}.` : `Las ${fmt(p.units)} u. son para Guatemala: con esto la solicitud termina.`}{p.inHub !== null && ` En Drop Guatemala aparecen ${fmt(p.inHub)} u. disponibles.`}</p>
        {p.inHub !== null && p.inHub < p.units && <p className="rs-note rs-warn">Son menos de las {fmt(p.units)} pedidas. Si falta una parte, elige producir o importar.</p>}
        {send(p.away ? "Pasar a envíos" : "Terminar la solicitud")}
      </>)}
      {option("hold", "Dejar en espera", "Falta envase, un requerimiento o está en prueba.", <>
        <label className="field">
          <span>Motivo</span>
          <select className="select" name="hold_reason" defaultValue="">
            <option value="" disabled>Elige el motivo…</option>
            {HOLD_REASONS.map((h) => <option key={h.id} value={h.id}>{h.label}</option>)}
          </select>
        </label>
        <label className="field"><span>Nota <span className="hint">si hace falta</span></span><input className="input" name="hold_note" maxLength={300} placeholder="Qué se espera y de quién" /></label>
        {p.several && <p className="rs-note">Queda en espera toda la solicitud, con todos sus productos.</p>}
        {send("Poner en espera")}
      </>)}
      {option("drop", "Descartar", "No se va a atender.", <>
        <label className="field"><span>Por qué se descarta</span><input className="input" name="drop_reason" maxLength={200} /></label>
        {p.several && <p className="rs-note">Se descarta toda la solicitud, con todos sus productos.</p>}
        {send("Descartar la solicitud")}
      </>)}
      {!mode && state && !state.ok && <p className="im-msg" data-ok="false" role="alert">{state.msg}</p>}
    </form>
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
