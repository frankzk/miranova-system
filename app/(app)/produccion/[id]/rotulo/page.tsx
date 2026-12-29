import Link from "next/link";
import { notFound } from "next/navigation";
import { PrintButton } from "@/components/print-button";
import { requireLab } from "@/lib/auth";
import { fmtInt, todayIn } from "@/lib/format";
import { isDay, orderBase } from "@/lib/lab-purchases";
import { producesAt } from "@/lib/permissions";
import { boxLabels, visibleToLab } from "@/lib/production";
import { getOrder, listLabOrders } from "@/lib/production-data";
import { dayLabel } from "@/lib/transfers";
import { listPoints } from "@/lib/transfers-data";
import "../../../bodega/bodega.css";
import "../../produccion.css";

export const metadata = { title: "Rótulo de las cajas" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Label = { key: string; code: string; product: string; number: number | null; units: number; lot: string; boxes: number; expires_on: string | null; dest: string; day: string };

/** Lo que se va escribiendo en la entrega, antes de registrarla: viene en el enlace, sin confiar en su forma. */
function readDraft(raw: string): { o: string; u: number; l: string; b: number; v: string | null; d: string; s: string | null }[] {
  let list: unknown;
  try { list = JSON.parse(raw); } catch { return []; }
  if (!Array.isArray(list)) return [];
  const str = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, 60) : ""), int = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v > 0 && v < 10_000_000 ? v : 0);
  return list.slice(0, 40).flatMap((x: Record<string, unknown>) => {
    const r = { o: str(x?.o), u: int(x?.u), l: str(x?.l), b: int(x?.b), v: isDay(str(x?.v)) ? str(x?.v) : null, d: str(x?.d), s: isDay(str(x?.s)) ? str(x?.s) : null };
    return UUID.test(r.o) && r.u && r.b && r.l ? [r] : [];
  });
}

/**
 * Rótulos de una entrega: uno por caja ("Caja 3 de 10"), con la orden, el producto, el lote, las unidades y a dónde va.
 * Se imprime o se guarda como PDF desde el navegador; al imprimir solo salen los rótulos. Una entrega puede llevar varios
 * productos: salen los de todos.
 */
export default async function LabelPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [user, { id }, sp] = await Promise.all([requireLab(), params, searchParams]);
  if (!UUID.test(id)) notFound();
  const order = await getOrder(id);
  if (!order || !producesAt(user, order.lab_point_id) || !visibleToLab(order, order.has_spec)) notFound();
  const q = (k: string) => String(Array.isArray(sp[k]) ? sp[k][0] : sp[k] ?? "");
  const [points, mine] = await Promise.all([listPoints(), listLabOrders(user.point_ids)]);
  const pointName = (pid: string) => points.find((p) => p.id === pid)?.name ?? "Bodega";
  // antes de registrar la entrega, con lo que se va escribiendo: para pegar el rótulo y que salga en la foto
  const draft = readDraft(q("borrador")).flatMap((x, i): Label[] => {
    const o = mine.find((y) => y.id === x.o);
    return o ? [{ key: `${i}`, code: o.code ?? "", product: o.product, number: null, units: x.u, lot: x.l, boxes: x.b, expires_on: x.v, dest: pointName(x.d), day: x.s ?? todayIn() }] : [];
  });
  const ids = q("e").split(",").filter((x) => UUID.test(x));
  const found = mine.flatMap((o) => o.deliveries.map((d) => ({ o, d }))).filter(({ o, d }) => (ids.length ? ids.includes(d.id) : o.id === order.id && d.id === order.deliveries.at(-1)?.id));
  const labels: Label[] = draft.length ? draft : found.map(({ o, d }) => ({
    // solo el total: la cortesía la ven Miranova y el laboratorio en su orden
    key: d.id, code: o.code ?? "", product: o.product, number: d.number, units: d.qty + d.courtesy_qty, lot: d.lot, boxes: d.boxes, expires_on: d.expires_on, dest: pointName(d.dest_point_id), day: d.dispatched_at,
  }));
  if (!labels.length) notFound();
  const lab = pointName(order.lab_point_id ?? "");
  const boxes = labels.reduce((s, l) => s + l.boxes, 0);
  const cards = labels.flatMap((l) => boxLabels(l).map((b) => ({ ...l, ...b, id: `${l.key}-${b.n}` })));

  return (
    <div className="page page-narrow bd-page">
      <div className="pr-no-print">
        <p className="bd-back"><Link href={`/produccion/${order.id}`}>← {orderBase(order.code) ?? "La orden"}</Link></p>
        {draft.length ? (
          <div className="banner" data-tone="info" role="status">
            <span><b>La entrega todavía no está registrada.</b> Imprime un rótulo para cada caja ({fmtInt(boxes)}), pégalo y tómale la foto. Después vuelve a la otra pestaña y registra la entrega.</span>
          </div>
        ) : (
          <div className="banner" data-tone="success" role="status">
            <span><b>Entrega registrada{labels.length > 1 ? `: ${[...new Set(labels.map((l) => l.product))].join(", ")}` : ""}.</b> Si todavía te falta algún rótulo, imprímelo aquí: es uno para cada caja ({fmtInt(boxes)}).</span>
          </div>
        )}
        <div className="bd-card-actions">
          <PrintButton />
          {!draft.length && <Link className="btn" href={`/produccion/${order.id}`}>Volver a la orden</Link>}
        </div>
        {boxes > cards.length && <p className="bd-hint">Se muestran {fmtInt(cards.length)} rótulos de {fmtInt(boxes)}: hasta 200 por producto.</p>}
      </div>

      <div className="pr-labels">
        {cards.map((l) => (
          <article className="pr-label" key={l.id} aria-label={`Rótulo de ${l.product}, caja ${l.n} de ${l.of}`}>
            <div className="pr-label-top"><b>MIRANOVA</b><span>{l.code}</span></div>
            <h2>{l.product}</h2>
            <dl>
              <div><dt>Lote</dt><dd>{l.lot}</dd></div>
              <div><dt>{l.number ? "Entrega" : "Sale"}</dt><dd>{l.number ? `${l.number} · ` : ""}{dayLabel(l.day)}</dd></div>
              <div><dt>Va a</dt><dd>{l.dest}</dd></div>
              <div><dt>De</dt><dd>{lab}</dd></div>
              <div><dt>Unidades de la entrega</dt><dd>{fmtInt(l.units)}</dd></div>
              {l.expires_on && <div><dt>Vence</dt><dd>{dayLabel(l.expires_on)}</dd></div>}
            </dl>
            <div className="pr-label-box"><span>Caja</span><b>{l.n} de {fmtInt(l.of)}</b></div>
          </article>
        ))}
      </div>
    </div>
  );
}
