import Link from "next/link";
import { fmtInt } from "@/lib/format";
import { handCount, passing, replaceMode, type DeliveryView, type HandCount } from "@/lib/production";
import type { Light } from "@/lib/schedule";

// Piezas de las secciones de quienes trabajan con el producto (laboratorio, bodegas y quien despacha): el producto con
// su foto y su nombre grande, el semáforo (solo verde o rojo), los filtros por estado y las cantidades de un conteo.

/** La foto de un producto, o su espacio vacío. */
export function Thumb({ src, name, size }: { src?: string | null; name: string; size?: "lg" }) {
  // eslint-disable-next-line @next/next/no-img-element
  return src ? <img className="wh-thumb" data-size={size} src={src} alt={`Foto de ${name}`} loading="lazy" /> : <span className="wh-thumb" data-size={size} aria-hidden />;
}

/** Un producto: su foto, su nombre en grande y debajo lo que haya que decir de él. */
export function ProductLine({ name, image, units, unit = "u.", size, variant, children, aside }: { size?: "lg"; name: string; image?: string | null; units?: number; unit?: string; variant?: string | null; children?: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <div className="wh-prod">
      <Thumb src={image} name={name} size={size} />
      <div className="grow">
        <b className="wh-name">{name}{variant && <span className="bd-variant">{variant}</span>}</b>
        {children && <span className="wh-sub">{children}</span>}
      </div>
      {aside ?? (units !== undefined && <span className="wh-units">{fmtInt(units)} <small>{unit}</small></span>)}
    </div>
  );
}

/** El semáforo: verde a tiempo, rojo pasado. */
export const LightPill = ({ light }: { light: Light | null }) => (light ? <span className="wh-light" data-ok={light.ok}><i aria-hidden />{light.text}{!/a tiempo|demorado/i.test(light.text) && <span className="sr-only">{light.ok ? " (a tiempo)" : " (atrasado)"}</span>}</span> : null);

export type StateTab = { id: string; label: string; count: number; late?: boolean };
/** Los estados, uno a la vez, con cuántos hay en cada uno. */
export function StateTabs({ tabs, current, href }: { tabs: StateTab[]; current: string; href: (id: string) => string }) {
  return (
    <nav className="wh-tabs" aria-label="Estados">
      {tabs.map((t) => <Link key={t.id} href={href(t.id)} aria-current={t.id === current ? "page" : undefined} scroll={false}>{t.label} <span className="c" data-late={t.late || undefined}>{fmtInt(t.count)}</span></Link>)}
    </nav>
  );
}

/** Buscar por nombre de producto o código, sin salir del estado en el que está. */
export function FindBox({ action, q, keep }: { action: string; q: string; keep: Record<string, string> }) {
  return (
    <form className="wh-find" action={action} role="search">
      {Object.entries(keep).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <input className="input" type="search" name="q" defaultValue={q} placeholder="Busca un producto o un código" aria-label="Buscar" autoComplete="off" />
      <button className="btn" type="submit">Buscar</button>
      {q && <Link className="btn btn-ghost" href={`${action}?${new URLSearchParams(keep)}`}>Ver todo</Link>}
    </form>
  );
}

/**
 * El conteo de una entrega como lo ve Miranova: lo que entró en buen estado y, en rojo, lo dañado y lo que faltó; aparte
 * la cortesía (no se paga) y lo que siguió a El Salvador sin contarse.
 */
export function ReceptionCount({ d }: { d: Pick<DeliveryView, "qty" | "courtesy_qty" | "through_qty" | "through_courtesy" | "reception" | "replace_mode"> }) {
  const c = handCount(d);
  if (!c) return null;
  const bad = c.damaged > 0 || c.missing > 0, through = passing(d), mode = replaceMode(d.replace_mode);
  return (
    <div className="wh-result">
      <dl className="wh-counts">
        <div data-tone="good"><dt>En buen estado</dt><dd>{fmtInt(c.good)}</dd></div>
        <div data-tone={c.damaged ? "bad" : undefined}><dt>Dañadas</dt><dd>{fmtInt(c.damaged)}</dd></div>
        <div data-tone={c.missing ? "bad" : undefined}><dt>Faltantes</dt><dd>{fmtInt(c.missing)}</dd></div>
        {c.extra > 0 && <div><dt>Sobraron</dt><dd>{fmtInt(c.extra)}</dd></div>}
        {bad && <div data-tone="bad"><dt>{mode ? mode.label : "Por reponer"}</dt><dd>{fmtInt(c.replace)}</dd></div>}
      </dl>
      <p className="wh-sub">
        {bad ? "" : "Llegó completo. "}Contó {fmtInt(c.received)} de {fmtInt(c.sent)} u.{d.reception!.courtesy > (d.through_courtesy ?? 0) && `, con ${fmtInt(d.reception!.courtesy - (d.through_courtesy ?? 0))} de cortesía que no se pagan.`}
        {through > 0 && ` ${fmtInt(through)} siguieron a El Salvador sin contarse aquí.`}
      </p>
    </div>
  );
}

/** Las cantidades de un conteo, cada una con su nombre: lo dañado, lo que falta y lo que hay que reponer, en rojo. */
export function CountFacts({ c, sentBy, at, replace = "Por reponer" }: { c: HandCount; sentBy: string; at: string; replace?: string }) {
  const rows: [string, number, "bad" | "good" | null][] = [
    [`Enviadas por ${sentBy}`, c.sent, null], [`Llegaron a ${at}`, c.received, null],
    ["Dañadas", c.damaged, c.damaged ? "bad" : null], ["Faltantes", c.missing, c.missing ? "bad" : null], ...(c.extra ? [["Sobraron", c.extra, null] as [string, number, null]] : []),
    ["En buen estado", c.good, "good"], ...(c.replace ? [[replace, c.replace, "bad"] as [string, number, "bad"]] : []),
  ];
  return <dl className="wh-counts">{rows.map(([k, v, tone]) => <div key={k} data-tone={tone ?? undefined}><dt>{k}</dt><dd>{fmtInt(v)}</dd></div>)}</dl>;
}
