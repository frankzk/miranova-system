"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { chooseDropProduct, saveProductSpecs } from "@/app/(app)/requests/[id]/product-actions";
import { searchDropProducts, startRequestPhotoUpload } from "@/app/(app)/requests/actions";
import { putSigned, shrinkPhoto } from "@/lib/client-upload";
import { BOTTLES, DEFAULT_EXPIRY, LAB_FIELDS, listText, missingSpecs, parseSpecs, type ProductKind, type ProductSpecs, type ProductState } from "@/lib/product-specs";
import { requestPhotoProblem, type DropProductRef } from "@/lib/store-requests";
import { IconSearch, IconUpload } from "./icons";
import { useSheet } from "./side-sheet";

// El paso «Producto» de una solicitud: es uno que ya existe en Drop (se elige y se sigue) o es nuevo, y entonces se
// llenan todas sus características antes de decidir cómo se atiende.

type Match = { account_id: string; external_id: string; name: string; image_url: string | null; account_name: string };
type Msg = { ok: boolean; msg: string } | null;
const Note = ({ m }: { m: Msg }) => (m ? <p className="im-msg" data-ok={m.ok} role={m.ok ? "status" : "alert"}>{m.msg}</p> : null);

/** Una opción de Drop para elegir: su foto, su nombre y su país. */
function DropOption({ p, busy, onPick }: { p: Match; busy: boolean; onPick: (p: Match) => void }) {
  return (
    <button type="button" className="rq-drop-result" disabled={busy} onClick={() => onPick(p)}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {p.image_url ? <img src={p.image_url} alt="" loading="lazy" /> : <span className="rq-thumb-empty" aria-hidden />}
      <span className="grow"><b>{p.name}</b><span className="sub">{p.account_name}</span></span>
      <span className="ps-pick" aria-hidden>Es este</span>
    </button>
  );
}

/** Buscar en el catálogo de Drop, de a poco mientras se escribe. */
export function DropSearch({ busy, onPick }: { busy: boolean; onPick: (p: Match) => void }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ term: string; list: DropProductRef[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const turn = useRef(0);
  const term = q.trim();
  useEffect(() => {
    const n = ++turn.current;
    if (term.length < 2) return;
    const t = setTimeout(async () => {
      const r = await searchDropProducts(term).catch(() => null);
      if (n !== turn.current) return;
      setErr(!r ? "No se pudo buscar. Revisa la conexión e inténtalo de nuevo." : r.ok ? null : r.msg);
      if (r?.ok) setFound({ term, list: r.results });
    }, 300);
    return () => clearTimeout(t);
  }, [term]);
  return (
    <div className="ps-search">
      <label className="input-icon">
        <IconSearch />
        <input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)} maxLength={80} autoComplete="off" placeholder="Busca por nombre o código" aria-label="Buscar en Drop" />
      </label>
      <div className="rq-drop-results" aria-live="polite">
        {term.length >= 2 && (found?.term !== term && !err ? <p className="rs-note">Buscando…</p>
          : found?.list.length ? found.list.slice(0, 12).map((p) => <DropOption key={`${p.account_id}${p.external_id}`} p={p} busy={busy} onPick={onPick} />)
          : !err && <p className="rs-note">No aparece en Drop con ese nombre. Los exclusivos suelen estar abreviados, como «K.P.E».</p>)}
        {err && <p className="im-msg" data-ok="false" role="alert">{err}</p>}
      </div>
    </div>
  );
}

/**
 * Las características de un producto. Con `kind` es un producto nuevo: lo obligatorio va marcado y, si falta algo, se
 * guarda igual pero no queda definido. Sin `kind`, son las de uno que ya existe: se llena lo que se sepa.
 */
export function SpecEditor({ name, kind, specs, photo, onSaved }: { name: string; kind: ProductKind | null; specs: ProductSpecs; photo: string | null; onSaved?: () => void }) {
  const router = useRouter();
  const sheet = useSheet();
  const uid = useId();
  const [v, setV] = useState<ProductSpecs>(() => ({ ...(kind === "import" ? {} : { expiry: DEFAULT_EXPIRY }), ...specs }));
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const [state, setState] = useState<Msg>(null);
  const [busy, start] = useTransition();
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  const hasPhoto = !!file || !!photo;
  const missing = kind ? missingSpecs(kind, parseSpecs(v), hasPhoto) : [];
  const set = (k: keyof ProductSpecs) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value }));
  const lack = (k: keyof ProductSpecs) => (kind && tried && !parseSpecs(v)[k] ? true : undefined);

  function pick(f: File | null) {
    if (!f) return;
    const problem = requestPhotoProblem(f.type, f.name, f.size);
    if (problem) return setState({ ok: false, msg: problem });
    setState(null);
    setFile(f);
    setPreview(URL.createObjectURL(f));
  }
  function save(complete: boolean) {
    if (complete && missing.length) {
      setTried(true);
      return setState({ ok: false, msg: `Falta ${listText(missing)}.` });
    }
    start(async () => {
      try {
        let photo_path: string | null = null;
        if (file) {
          const small = await shrinkPhoto(file);
          const up = await startRequestPhotoUpload(small.name, small.type, small.size);
          if (!up.ok) return setState(up);
          await putSigned(up.url, small, up.type);
          photo_path = up.path;
        }
        const r = await saveProductSpecs({ name, kind, specs: v, photo_path });
        setState(r);
        if (!r.ok) return;
        setFile(null);
        router.refresh();
        onSaved?.();
        if (complete || !kind) sheet?.close();
      } catch {
        setState({ ok: false, msg: "No se pudo guardar. Revisa tu conexión e inténtalo de nuevo." });
      }
    });
  }
  const star = kind ? <span className="ps-star" aria-hidden> *</span> : null;
  const text = (k: keyof ProductSpecs, label: string, hint: string) => (
    <label className="field" key={k}>
      <span>{label}{star}</span>
      <input className="input" value={v[k] ?? ""} onChange={set(k)} maxLength={160} autoComplete="off" placeholder={hint} aria-required={!!kind} aria-invalid={lack(k)} />
    </label>
  );
  return (
    <div className="ps-specs" role="group" aria-label={`Características de ${name}`}>
      <div className="ps-grid">
        <label className="ps-photo" data-lack={(kind && tried && !hasPhoto) || undefined}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {preview || photo ? <img src={preview ?? photo!} alt={`Foto de ${name}`} /> : <span><IconUpload aria-hidden /> Subir foto del producto{star}</span>}
          {(preview || photo) && <em>Cambiar foto</em>}
          <input id={`${uid}-photo`} type="file" className="sr-only" accept="image/jpeg,image/png,image/webp" aria-label="Foto del producto" onChange={(e) => { pick(e.target.files?.[0] ?? null); e.target.value = ""; }} />
        </label>
        {kind === "import" ? (
          <div className="ps-import">
            <label className="field">
              <span>Descripción{star}</span>
              <textarea className="input" rows={3} value={v.description ?? ""} onChange={set("description")} maxLength={1000} placeholder="Qué es, medidas, tallas, colores y cuántas piezas trae" aria-required aria-invalid={lack("description")} />
            </label>
            <label className="field">
              <span>Enlace o referencia del proveedor <span className="hint">opcional</span></span>
              <input className="input" value={v.link ?? ""} onChange={set("link")} maxLength={500} autoComplete="off" placeholder="https://… o el código del proveedor" />
            </label>
          </div>
        ) : (
          <div className="ps-fields">
            {LAB_FIELDS.map((f) => f.id === "bottle" ? (
              <label className="field" key={f.id}>
                <span>{f.label}{star}</span>
                <select className="select" value={v.bottle ?? ""} onChange={set("bottle")} aria-required={!!kind} aria-invalid={lack("bottle")}>
                  <option value="">{f.hint}</option>
                  {[...new Set([...(v.bottle ? [v.bottle] : []), ...BOTTLES])].map((b) => <option key={b} value={b}>{b}</option>)}
                </select>
              </label>
            ) : text(f.id, f.label, f.hint))}
          </div>
        )}
      </div>
      <label className="field">
        <span>Observaciones <span className="hint">opcional</span></span>
        <textarea className="input ps-notes" rows={2} value={v.notes ?? ""} onChange={set("notes")} maxLength={1000} placeholder={kind === "import" ? "Algo más que deba saber quien lo compra" : "Etiqueta, color de tapa y otros detalles para el laboratorio"} />
      </label>
      <Note m={state} />
      <div className="rs-actions">
        <button type="button" className="btn btn-primary" onClick={() => save(true)} disabled={busy} aria-busy={busy || undefined}>{busy ? "Guardando…" : kind ? "Guardar el producto" : "Guardar características"}</button>
        {kind && missing.length > 0 && <button type="button" className="btn" onClick={() => save(false)} disabled={busy}>Guardar y completar después</button>}
      </div>
    </div>
  );
}

/** Un producto de la solicitud que todavía no se sabe exactamente cuál es: se elige uno que existe o se crea. */
export function ProductStep({ name, what, alike }: { name: string; what: ProductState; alike: Match[] }) {
  const router = useRouter();
  const uid = useId();
  const [is, setIs] = useState<"old" | "new" | null>(what.source === "new" ? "new" : alike.length ? "old" : null);
  const [kind, setKind] = useState<ProductKind | null>(what.kind);
  const [state, setState] = useState<Msg>(null);
  const [busy, start] = useTransition();
  const choose = (p: Match) => start(async () => {
    const r = await chooseDropProduct({ name, target: { account_id: p.account_id, external_id: p.external_id } }).catch(() => ({ ok: false, msg: "No se pudo guardar. Revisa tu conexión e inténtalo de nuevo." }));
    setState(r);
    if (r.ok) router.refresh();
  });
  return (
    <div className="rs-form">
      <div>
        <label className="rs-opt">
          <input type="radio" name={`${uid}-is`} checked={is === "old"} onChange={() => setIs("old")} />
          <span><b>Ya existe</b><span>Está en Drop, aunque sea con otro nombre. Se elige y se sigue.</span></span>
        </label>
        {is === "old" && (
          <div className="rs-fill">
            {alike.length > 0 && (
              <div className="ps-alike">
                <p className="rs-note">{alike.length === 1 ? "Este se parece:" : "Estos se parecen:"}</p>
                {alike.map((p) => <DropOption key={`${p.account_id}${p.external_id}`} p={p} busy={busy} onPick={choose} />)}
              </div>
            )}
            <DropSearch busy={busy} onPick={choose} />
          </div>
        )}
      </div>
      <div>
        <label className="rs-opt">
          <input type="radio" name={`${uid}-is`} checked={is === "new"} onChange={() => setIs("new")} />
          <span><b>Es un producto nuevo</b><span>Se llenan sus características. Sin todas, no se puede producir ni importar.</span></span>
        </label>
        {is === "new" && (
          <div className="rs-fill">
            <div className="ps-kind" role="radiogroup" aria-label="Cómo se consigue">
              {([["lab", "Lo produce el laboratorio"], ["import", "Se importa"]] as const).map(([k, label]) => (
                <label key={k} data-on={kind === k || undefined}><input type="radio" name={`${uid}-kind`} className="sr-only" checked={kind === k} onChange={() => setKind(k)} />{label}</label>
              ))}
            </div>
            {kind && <SpecEditor key={kind} name={name} kind={kind} specs={what.specs} photo={what.photo} />}
          </div>
        )}
      </div>
      <Note m={state} />
    </div>
  );
}

/** «Elegir otro»: si se eligió mal cuál es el producto en Drop. */
export function UnchooseProduct({ name }: { name: string }) {
  const router = useRouter();
  const [state, setState] = useState<Msg>(null);
  const [busy, start] = useTransition();
  return (
    <div className="rs-undo">
      <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => start(async () => {
        const r = await chooseDropProduct({ name, target: null }).catch(() => ({ ok: false, msg: "No se pudo cambiar. Inténtalo de nuevo." }));
        if (r.ok) router.refresh(); else setState(r);
      })}>{busy ? "Un momento…" : "Elegir otro"}</button>
      <Note m={state} />
    </div>
  );
}
