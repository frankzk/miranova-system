import Link from "next/link";
import { notFound } from "next/navigation";
import { CloseRequest } from "@/components/close-request";
import { CopyText } from "@/components/copy-text";
import { IconCheck } from "@/components/icons";
import { ReplaceForm, SpecUpload } from "@/components/production-forms";
import { DeleteRequestForm, RequestForm, RequestStatusSelect } from "@/components/request-forms";
import { ProductStep, SpecEditor, UnchooseProduct } from "@/components/product-step";
import { SpecsView } from "@/components/product-specs-view";
import { DecideForm, ResumeForm, UndoSupplyForm, type DecideProps } from "@/components/request-supply-forms";
import { SideSheet } from "@/components/side-sheet";
import { ReceptionCount, Thumb } from "@/components/warehouse-ui";
import { requirePermission } from "@/lib/auth";
import { countryByCode } from "@/lib/countries";
import { DROP_APPROVAL_NOTE, pointNeedsDropApproval } from "@/lib/drop-entry";
import { fmtInt, todayIn } from "@/lib/format";
import { statusInfo } from "@/lib/imports";
import { can, IMPORTS_EDIT } from "@/lib/permissions";
import { listText, specsText } from "@/lib/product-specs";
import { deliveryDiff, DIRECT_COUNTRIES, labPoints, movedPromise, replaceMode, sailText, SPEC_REQUIRED, specMissing } from "@/lib/production";
import { productLook, type Look } from "@/lib/product-look";
import { dispatchPoints } from "@/lib/envios";
import { suppliesDrop } from "@/lib/product-surge";
import { holdText, type FlowLeg } from "@/lib/request-flow";
import { closeGroups } from "@/lib/request-close-data";
import { requestPage, type LineView, type RequestPage, type TransferView } from "@/lib/request-page-data";
import { agoText, MIRANOVA, reminderText, stepInfo, whoDoes, whoList, type StepId } from "@/lib/request-steps";
import { addWorkdays, LAB_DAYS, tentative, tentativeText } from "@/lib/schedule";
import { waitingText } from "@/lib/request-supply";
import { requestFormOptions, listRequestProducts, requestCountries } from "@/lib/store-requests-data";
import { formatPhone, whatsappChat } from "@/lib/store-contacts";
import { dropReason, isProspect, isRequestType, norm, requestType } from "@/lib/store-requests";
import { dayLabel, destinationsFor, HUB_COUNTRY, transitText } from "@/lib/transfers";
import { deleteRequest, saveRequest, setRequestStatus } from "../actions";
import "../../imports/imports.css";
import "../../produccion/produccion.css";
import "../../bodega/bodega.css";
import "../requests.css";
import "./request.css";

export const metadata = { title: "Solicitud" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const countryName = (c: string) => countryByCode(c)?.name ?? c;
const names = (l: string[]) => (l.length <= 1 ? l.join("") : `${l.slice(0, -1).join(", ")} y ${l.at(-1)}`);
const total = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);
/** Guatemala primero y los demás en el orden en que se pidieron. */
const inOrder = (cs: string[]) => [...cs].sort((a, b) => Number(b === HUB_COUNTRY) - Number(a === HUB_COUNTRY));

type Row = [React.ReactNode, React.ReactNode];
const Facts = ({ rows }: { rows: Row[] }) => <dl className="rs-facts">{rows.map(([k, v], i) => <div key={i}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
/** Un documento o una foto que ya está, o que todavía falta. */
const Proof = ({ ok = true, children }: { ok?: boolean; children: React.ReactNode }) => (
  <span className="rs-proof" data-ok={ok || undefined}>{ok && <IconCheck aria-hidden />}{children}{!ok && <span className="sr-only"> (falta)</span>}</span>
);

/** La página de una solicitud, de inicio a fin: cada bloque es de una persona. Solo la ve Miranova. */
export default async function RequestDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const [user, { id }] = await Promise.all([requirePermission("requests"), params]);
  if (!UUID.test(id)) notFound();
  const page = await requestPage(id);
  if (!page) notFound();
  const { request: r, journey: j } = page;
  const today = todayIn();
  const [look, options, countries] = await Promise.all([
    productLook(j.lines.map((l) => l.product)),
    listRequestProducts().catch(() => []).then((created) => requestFormOptions(page.requests, created)),
    requestCountries(),
  ]);
  const canOrder = can(user, "imports");
  const canImport = IMPORTS_EDIT.some((p) => can(user, p));
  const legs = j.lines.flatMap((l) => l.legs);
  const several = j.lines.length > 1;
  const who = (step: StepId) => whoDoes(stepInfo(step).role, page.people, page.places);
  const ago = agoText(j.since, today);
  const hold = r.status === "on_hold", dropped = r.status === "dropped", finished = !j.current && !hold && !dropped;
  const at = j.steps.findIndex((s) => s.id === j.current);
  const info = j.current ? stepInfo(j.current) : null;
  const pill = hold ? { tone: "neutral", label: "En espera" } : dropped ? { tone: "neutral", label: "Descartada" } : info ? { tone: info.tone, label: info.pill } : { tone: "success", label: "Terminada" };
  const edit = (trigger: React.ReactNode, triggerClass = "btn") => (
    <SideSheet trigger={trigger} triggerClass={triggerClass} title={r.store_name} sub="Productos, unidades por país, fechas y notas">
      <RequestForm action={saveRequest} v={r} countries={countries} stores={options.stores} prospects={options.prospects} products={options.products} today={today} />
      <div className="section im-recv-photos rs-manual">
        <h3>Estado puesto a mano</h3>
        <p className="sub">Avanza solo con lo que va pasando. Si lo cambias a mano y falta algo, te dice qué falta.</p>
        <RequestStatusSelect key={r.status} action={setRequestStatus} id={r.id} status={r.status} />
      </div>
      <div className="section im-recv-photos"><DeleteRequestForm action={deleteRequest} id={r.id} label={r.store_name} back /></div>
    </SideSheet>
  );
  // para decidir: los productos que faltan y lo que necesita la orden que se arma con ellos
  const undecided = j.lines.filter((l) => !l.decided && !l.inferred);
  const deciding = (onlyStop = false): React.ReactNode => undecided.length === 0 ? null : (
    <DecideForm
      key={undecided.map((l) => `${l.key}:${l.quantity}`).join("|")} id={r.id} onlyStop={onlyStop} canOrder={canOrder} canImport={canImport} several={several} today={today}
      lines={undecided.map((l): DecideProps["lines"][number] => ({
        product: l.product, units: l.quantity, byCountry: l.byCountry, inHub: l.in_hub, suggested: l.suggested, orders: l.orders, imports: l.imports, what: l.what,
        away: say(Object.entries(l.byCountry).filter(([k]) => k !== HUB_COUNTRY).map(([country, units]) => ({ country, units }))),
      }))}
      others={page.others} labs={labPoints(page.points).map((x) => ({ id: x.id, name: x.name }))} countries={countries.map((c) => ({ code: c.code, name: c.name }))} products={options.products}
      requestType={isRequestType(r.request_type) ? r.request_type : "product"} me={user.name} money={can(user, "money")}
    />
  );
  // lo que no pasó por el recorrido del panel se puede cerrar con la entrada que registró Drop
  const closing = j.current && !j.lines.some((l) => l.decided) ? await closeGroups(r, page.requests).catch((e) => (console.error("solicitud: entradas de Drop", e), null)) : null;
  const ctx: BlockCtx = { page, today, canOrder, canImport, several, who, edit, deciding, look };

  return (
    <div className="page im-page rs-page">
      <p className="tr-back"><Link href="/requests">← Solicitudes</Link></p>
      <header className="rs-head">
        <div>
          <h1>{several ? `${j.lines[0].product} y ${j.lines.length - 1} más` : j.lines[0].product}</h1>
          <p>
            Solicitud de {r.store_name} · {fmtInt(r.quantity)} u. · pedida el {dayLabel(r.requested_at)}
            {r.request_type && r.request_type !== "product" && <> · {requestType(r.request_type).label}</>}
          </p>
        </div>
        {edit("Editar")}
      </header>

      <section className="panel rs-now" aria-label="En qué va">
        <div className="rs-now-top">
          <span className="pill" data-tone={pill.tone}>{pill.label}</span>
          {!hold && !dropped && !j.open_ended && <span className="sub">{finished ? `${j.steps.length} de ${j.steps.length} pasos` : `Paso ${at + 1} de ${j.steps.length}`}</span>}
        </div>
        <p className="rs-turn">
          {hold ? <>En espera: <b>{holdText(r) ?? "sin motivo anotado"}</b></>
            : dropped ? <>Se descartó. {dropReason(r) ?? ""}</>
            : j.current ? <>Le toca a <b>{who(j.current)}</b> {!ago ? null : ago === "hoy" ? "desde hoy" : `desde ${ago}`}</>
            : <>Terminada: {fmtInt(legs.reduce((s, l) => s + l.good, 0) || r.quantity)} u. ya están en Drop.</>}
        </p>
        <div className="rs-steps" aria-hidden="true">
          {j.steps.map((s) => <i key={s.id} data-state={s.state} />)}
          {j.open_ended && [0, 1, 2].map((i) => <i key={i} />)}
        </div>
        {closing && (
          <div className="rs-close">
            <SideSheet trigger="Ya está en Drop: cerrar la solicitud" triggerClass="btn btn-sm" title="Cerrar la solicitud" sub="Con la entrada que Drop registró">
              <CloseRequest key={closing.flatMap((g) => g.entries.map((e) => e.key)).join()} id={r.id} groups={closing} countries={Object.fromEntries(countries.map((c) => [c.code, c.name]))} />
            </SideSheet>
          </div>
        )}
        {(hold || dropped) && <ResumeForm id={r.id} label={hold ? "Retomarla" : "Recuperarla"} />}
      </section>

      {!dropped && <Replacements c={ctx} />}

      <div className="rs-grid">
        <div className="rs-side">
          <Progress lines={j.lines} several={several} />
          {!dropped && !finished && <Dates c={ctx} />}
        </div>
        <ol className="rs-flow" aria-label="Pasos de la solicitud">
          {j.steps.map((s, i) => {
            const label = stepInfo(s.id).label;
            const title = <h2>{label} <span className="rs-who">· {who(s.id)}</span></h2>;
            if (s.state === "done") {
              const [line, detail] = DONE[s.id](ctx);
              return (
                <li key={s.id} data-state="done">
                  <span className="rs-dot"><IconCheck aria-hidden /><span className="sr-only">Hecho:</span></span>
                  <details className="rs-done">
                    <summary>{title}<span className="rs-more" aria-hidden="true" /><p>{line}</p></summary>
                    <div className="rs-in">{detail}</div>
                  </details>
                </li>
              );
            }
            if (s.state === "now") {
              return (
                <li key={s.id} data-state="now" id="ahora" aria-current="step">
                  <span className="rs-dot">{i + 1}</span>
                  <div className="panel rs-cur"><div className="rs-cur-top">{title}<span className="sub">{ago === "hoy" ? "desde hoy" : ago}</span></div>{NOW[s.id](ctx)}</div>
                </li>
              );
            }
            return (
              <li key={s.id}>
                <span className="rs-dot">{i + 1}</span>
                <div className="rs-next">{title}<p>{NEXT[s.id]}</p></div>
              </li>
            );
          })}
          {j.open_ended && (
            <li><span className="rs-dot" aria-hidden="true">…</span><div className="rs-next"><h2>Los demás pasos</h2><p>Aparecen según lo que elijas: solo los que esta solicitud necesita.</p></div></li>
          )}
        </ol>
      </div>
    </div>
  );
}

// ─── Avance por país ───

/** Pedidas, enviadas, recibidas y en Drop, por país. Lo de Guatemala no viaja. */
function Progress({ lines, several }: { lines: LineView[]; several: boolean }) {
  const rows = new Map<string, { asked: number; sent: number; got: number; drop: number }>();
  for (const l of lines) {
    for (const c of Object.keys(l.byCountry)) {
      const leg = l.legs.find((x) => x.country === c);
      const cur = rows.get(c) ?? { asked: 0, sent: 0, got: 0, drop: 0 };
      cur.asked += l.byCountry[c];
      cur.sent += leg?.shipped ?? 0;
      cur.got += leg?.good ?? 0;
      cur.drop += Math.min(leg?.entered ?? 0, leg?.good ?? 0);
      rows.set(c, cur);
    }
  }
  const unallocated = lines.reduce((s, l) => s + Math.max(0, l.quantity - total(l.byCountry)), 0);
  const cell = (v: number, end = false) => <td data-zero={!v || undefined} data-end={(end && v > 0) || undefined}>{fmtInt(v)}</td>;
  return (
    <aside className="panel rs-aside" aria-label="Avance por país">
      <table>
        <thead><tr><th scope="col">País</th><th scope="col">Pedidas</th><th scope="col">Enviadas</th><th scope="col">Recibidas</th><th scope="col">En Drop</th></tr></thead>
        <tbody>
          {inOrder([...rows.keys()]).map((c) => {
            const x = rows.get(c)!;
            return (
              <tr key={c}>
                <th scope="row">{countryName(c)}</th><td>{fmtInt(x.asked)}</td>
                {c === HUB_COUNTRY ? <td data-zero><span aria-hidden="true">—</span><span className="sr-only">no viaja</span></td> : cell(x.sent)}
                {cell(x.got)}{cell(x.drop, true)}
              </tr>
            );
          })}
        </tbody>
      </table>
      {unallocated > 0 && <p>{fmtInt(unallocated)} u. todavía no tienen país.</p>}
      {several && <p>Suma los {lines.length} productos de la solicitud.</p>}
    </aside>
  );
}

// ─── Llegada tentativa ───

/** Para cuándo llegaría a cada país lo que falta: lo que ya va en camino, con su fecha; lo demás, según los tiempos acordados. */
function Dates({ c }: { c: BlockCtx }) {
  const lines = c.page.journey.lines, asked = [...new Set(lines.flatMap((l) => Object.keys(l.byCountry)))];
  const rows = inOrder(asked).flatMap((country) => {
    const open = lines.filter((l) => { const leg = l.legs.find((x) => x.country === country); return (l.byCountry[country] ?? 0) > (leg?.arrived ?? 0); });
    if (!open.length) return [];
    const going = c.page.transfers.filter((t) => t.status === "transit" && t.eta && t.dests.some((d) => d.country === country && !d.arrived_at)).sort((a, b) => a.eta!.localeCompare(b.eta!)).at(-1);
    if (going) return [{ country, when: dayLabel(going.eta!), how: (going.shipped_at ?? "") > c.today ? sailText(going.shipped_at!, c.today) : "Ya va en camino" }];
    // cuándo queda listo lo último: lo prometido por el laboratorio, la llegada de la importación o, sin nada pedido, si se pidiera hoy
    const ready = open.map((l) => (l.state?.ready ? c.today : l.order?.promised_at ?? l.import?.eta ?? addWorkdays(c.today, LAB_DAYS))).map((d) => (d < c.today ? c.today : d)).sort().at(-1)!;
    return [{ country, ...tentativeText(tentative(country, c.today, ready)) }];
  });
  if (!rows.length) return null;
  return (
    <aside className="panel rs-aside rs-dates" aria-label="Llegada tentativa">
      <h2>Llegada tentativa</h2>
      <dl className="ob-dates">{rows.map((r) => <div key={r.country}><dt>{countryName(r.country)}</dt><dd><b>{r.when}</b><span>{r.how}</span></dd></div>)}</dl>
      {!lines.some((l) => l.decided || l.inferred) && <p>Si se pide hoy. Se ajusta sola con la entrega prometida.</p>}
    </aside>
  );
}

// ─── Reposición ───

/** Lo que faltó o llegó dañado de sus órdenes: qué se hace con eso. Lo que llegó bueno sigue su camino mientras tanto. */
function Replacements({ c }: { c: BlockCtx }) {
  const rows = c.page.journey.lines.flatMap((l) => (l.order && l.decided ? l.order.deliveries.filter((d) => d.reception && deliveryDiff(d) > 0).map((d) => ({ l, o: l.order!, d })) : []));
  if (!rows.length) return null;
  const open = rows.filter((r) => !r.d.replace_mode);
  return (
    <section className="panel rs-replace" data-open={open.length > 0 || undefined} aria-label="Faltantes y dañadas">
      <h2>{open.length ? "Falta decidir la reposición" : "Faltantes y dañadas"}</h2>
      {rows.map(({ l, o, d }) => (
        <div className="rs-replace-row" key={d.id}>
          <p className="rs-replace-name"><Thumb src={c.look(l.product).image} name={l.product} /><span><b className="wh-name">{l.product}</b><span className="wh-sub">{o.code} · entrega {d.number}, contada el {dayLabel(d.counted_on ?? d.reception!.arrived_at)}</span></span></p>
          <ReceptionCount d={d} />
          {c.canOrder && !(d.replace_mode === "waived" || o.progress.to_replace === 0) ? <ReplaceForm orderId={o.id} deliveryId={d.id} units={deliveryDiff(d)} mode={d.replace_mode ?? null} />
            : <p className="wh-sub">{d.replace_mode === "waived" ? "No se cobra ni se produce." : o.progress.to_replace === 0 ? "Ya se repuso." : `${replaceMode(d.replace_mode)?.label ?? "Compras decide si se repone ya, en la siguiente orden o no se cobra"}.`}</p>}
        </div>
      ))}
      <p className="wh-sub">Lo que llegó en buen estado sigue su camino: no espera a la reposición.</p>
    </section>
  );
}

// ─── Lo que dice cada bloque ───

type BlockCtx = {
  page: RequestPage; today: string; canOrder: boolean; canImport: boolean; several: boolean;
  who: (step: StepId) => string;
  edit: (trigger: React.ReactNode, triggerClass?: string) => React.ReactNode;
  /** Cómo se atienden los productos que faltan; o solo dejarla en espera o descartarla. */
  deciding: (onlyStop?: boolean) => React.ReactNode;
  /** La foto de cada producto. */
  look: (name: string) => Look;
};
type Block = (c: BlockCtx) => React.ReactNode;

const NEXT: Record<StepId, string> = {
  request: "Quién la pide, qué producto y cuántas unidades por país.",
  product: "Se elige el que ya existe o, si es nuevo, se llenan sus características. Sin eso no se sigue.",
  decide: "Ustedes deciden si se produce, se importa o se envía lo que ya hay.",
  production: "El laboratorio registra cada entrega con lote, cajas y foto.",
  import: "La aduana actualiza el estado y sube sus documentos.",
  hub: "La bodega cuenta lo que llegó, con foto. Lo que falta se junta aquí antes de enviar.",
  transfer: "Sale con todo junto en Guatemala, con manifiesto, foto de la carga, costo y fecha de llegada.",
  arrival: "La bodega de cada país cuenta lo que llegó, con foto.",
  entry: "Se ingresa en Drop lo que contó la bodega. En Guatemala y Honduras se llama a Drop para que lo apruebe.",
};

/** El nombre del producto encima de lo suyo, solo si la solicitud tiene varios. */
const Each = ({ lines, several, children }: { lines: LineView[]; several: boolean; children: (l: LineView) => React.ReactNode }) => (
  <>{lines.map((l, i) => <div className="rs-line" data-many={several || undefined} data-even={i % 2 === 1 || undefined} key={l.key}>{several && <h3><span className="pn" data-n={(i % 6) + 1} aria-hidden>{i + 1}</span> {l.product}</h3>}{children(l)}</div>)}</>
);
const away = (c: BlockCtx) => c.page.journey.lines.flatMap((l) => l.legs).filter((l) => l.country !== HUB_COUNTRY);
const say = (legs: { country: string; units: number }[]) => names(legs.map((l) => `${fmtInt(l.units)} u. a ${countryName(l.country)}`));
const codeLink = (l: LineView) =>
  l.order ? <Link href={`/imports/labs/${l.order.id}`}>{l.order.code ?? "la orden"}</Link> : l.import ? <Link href={`/imports/${l.import.id}`}>{l.import.code}</Link> : null;
const transfersOf = (c: BlockCtx, statuses: TransferView["status"][]) => c.page.transfers.filter((t) => statuses.includes(t.status));
/** Los países donde Drop pide aprobación por teléfono, y quién llama. */
const approval = (c: BlockCtx, country: string) => destinationsFor(c.page.points, country).some((p) => suppliesDrop(p.accounts, p.country) && pointNeedsDropApproval(p));
const receivers = (c: BlockCtx, country: string) => {
  const dests = dispatchPoints(c.page.points, country, c.page.places.hub?.id ?? "").filter((p) => p.goods !== "maquila" || p.country !== HUB_COUNTRY);
  // quien despacha elige una de las bodegas del país
  return dests.map((d) => whoDoes("bodega", c.page.people, { ...c.page.places, dests: [d] })).filter((x, i, all) => all.indexOf(x) === i).join(" o ");
};

function Reminder({ c, step }: { c: BlockCtx; step: StepId }) {
  const lines = c.page.journey.lines;
  const texts = lines.flatMap((l) => {
    const pending = l.legs.filter((x) => x.country !== HUB_COUNTRY).filter((x) => step !== "transfer" || !DIRECT_COUNTRIES.includes(x.country)).map((x) => ({ name: countryName(x.country), units: x.allocated - (step === "transfer" ? x.shipped : x.arrived) })).filter((x) => x.units > 0);
    if (step === "production" && l.state?.mode !== "lab") return [];
    if (step === "import" && l.state?.mode !== "import") return [];
    if (step === "hub" && (!l.state || l.state.ready)) return [];
    if ((step === "transfer" || step === "arrival") && !pending.length) return [];
    const text = reminderText(step, step === "transfer" ? names(whoList("dispatch", c.page.people, c.page.places).filter((x) => x !== MIRANOVA)) : c.who(step), {
      product: l.product, code: l.state?.code ?? null, promised: l.order?.promised_at ?? l.import?.eta ?? null, countries: pending,
      units: step === "production" ? l.order?.progress.pending ?? 0 : step === "hub" ? (l.state!.needed - l.state!.counted) : l.state?.needed ?? l.quantity,
    });
    return text ? [text] : [];
  });
  return texts.length ? <div className="rs-actions"><CopyText text={[...new Set(texts)].join("\n\n")} label="Copiar recordatorio para WhatsApp" className="btn" /></div> : null;
}

/** De una orden o una importación: cuánto es de esta solicitud y a quién más cubre. */
function Shares({ l }: { l: LineView }) {
  const all = l.order?.qty_requested ?? l.shares.reduce((s, x) => s + x.units, 0) + l.free;
  const hub = total(l.state?.fromHub ?? {});
  const mine = l.shares.find((s) => s.mine);
  // lo que salió por el reparto de la orden sin ser de una solicitud, para que la cuenta cierre
  const gone = all - l.shares.reduce((s, x) => s + x.units, 0) - l.free;
  return (
    <Facts rows={[
      ...(hub ? [["Ya había en Guatemala", fmtInt(hub)] as Row] : []),
      ...(mine ? [[hub ? <>Lo que faltaba, en {codeLink(l)}</> : <>Parte de esta solicitud en {codeLink(l)}</>, `${fmtInt(mine.units)} de ${fmtInt(all)}`] as Row] : []),
      ...l.shares.filter((s) => !s.mine).map((s): Row => [<>También cubre: <Link href={`/requests/${s.request_id}`}>{s.who}</Link></>, fmtInt(s.units)]),
      ...(gone > 0 ? [["Ya salieron a otros destinos", fmtInt(gone)] as Row] : []),
      ...(l.free > 0 ? [["Sin solicitud, queda para existencia", fmtInt(l.free)] as Row] : []),
    ]} />
  );
}

/** Qué se decidió, en una frase. */
function decision(l: LineView): React.ReactNode {
  if (l.inferred) {
    const codes = [...new Set(l.legs.flatMap((x) => x.codes))];
    return codes.length ? `Se siguió por el nombre del producto: ${names(codes)}` : "Es de antes de esta página: se avanzó a mano";
  }
  const s = l.state!;
  if (s.mode === "stock") return "Ya estaba todo en Guatemala";
  const hub = total(s.fromHub), made = total(s.made);
  const verb = s.mode === "lab" ? "producir" : "importar";
  return <>{hub ? `Usar ${fmtInt(hub)} que ya había y ${verb} ${fmtInt(made)}` : `${verb[0].toUpperCase()}${verb.slice(1)} ${fmtInt(made)}`} · <span className="rs-code">{s.code}</span></>;
}

/** Qué producto es, en una frase. */
function whatIs(l: LineView): string {
  const w = l.what;
  if (w.source === "linked") return norm(w.dropName ?? "") === norm(l.product) ? "Ya existe en Drop" : `Es «${w.dropName}» en Drop`;
  if (w.source === "drop") return "Ya existe en Drop";
  if (w.source === "made") return "Ya se había pedido antes";
  if (w.source === "new" && w.ready) return `Producto nuevo${w.kind === "import" ? ", se importa" : specsText(w.specs) ? ` · ${specsText(w.specs)}` : ""}`;
  return "Es de antes de que existiera este paso";
}

/** Las características de un producto ya definido, para verlas y corregirlas. */
function Defined({ l }: { l: LineView }) {
  const w = l.what;
  const filled = !!w.photo || Object.keys(w.specs).length > 0;
  return (
    <>
      <SpecsView name={l.product} specs={w.specs} photo={w.photo} />
      {!filled && <p>No tiene características guardadas. Si las agregas, el laboratorio las ve en su orden.</p>}
      <div className="rs-actions">
        <SideSheet trigger={filled ? "Editar características" : "Agregar características"} triggerClass="btn btn-sm" title={l.product} sub="Quedan guardadas para la próxima vez que lo pidan">
          <SpecEditor name={l.product} kind={w.source === "new" ? w.kind : null} specs={w.specs} photo={w.photo} />
        </SideSheet>
        {w.source === "linked" && !l.decided && !l.inferred && <UnchooseProduct name={l.product} />}
      </div>
      {l.order?.confirmed_at && <p className="sub">{l.order.code} ya está confirmada: lo que cambies aquí vale para la próxima orden.</p>}
    </>
  );
}

const DONE: Record<StepId, (c: BlockCtx) => [React.ReactNode, React.ReactNode]> = {
  request: (c) => {
    const r = c.page.request;
    return [`${r.store_name} pidió ${fmtInt(r.quantity)} u. el ${dayLabel(r.requested_at)}`, <>
      <Each lines={c.page.journey.lines} several={c.several}>{(l) => <Facts rows={inOrder(Object.keys(l.byCountry)).map((k) => [countryName(k), fmtInt(l.byCountry[k])])} />}</Each>
      {isProspect(r) && (r.contact_phone || r.contact_email) && (
        <p>Cliente potencial{r.owner_name && `: ${r.owner_name}`}. {r.contact_phone && <a className="link" href={whatsappChat(r.contact_phone)} target="_blank" rel="noopener noreferrer">{formatPhone(r.contact_phone)}</a>} {r.contact_email && <a className="link" href={`mailto:${r.contact_email}`}>{r.contact_email}</a>}</p>
      )}
      {r.arrival_at && <p>La quieren para el {dayLabel(r.arrival_at)}.</p>}
      {r.notes && <p className="rs-notes">{r.notes}</p>}
    </>];
  },
  product: (c) => {
    const lines = c.page.journey.lines;
    return [<>{lines.map((l, i) => <span key={l.key}>{i > 0 && "; "}{c.several && `${l.product}: `}{whatIs(l)}</span>)}</>,
      <Each key="d" lines={lines} several={c.several}>{(l) => <Defined l={l} />}</Each>];
  },
  decide: (c) => {
    const lines = c.page.journey.lines;
    const by = lines.map((l) => l.state?.link).find((x) => x?.decided_by);
    return [<>{lines.map((l, i) => <span key={l.key}>{i > 0 && "; "}{c.several && `${l.product}: `}{decision(l)}</span>)}</>, <>
      <Each lines={lines} several={c.several}>{(l) => (
        <>
          {l.order || l.import ? <Shares l={l} /> : l.state?.mode === "stock" ? <p>No hizo falta producir ni importar.</p> : <p>Se pidió antes de que existiera «Cómo se atiende».</p>}
          {l.order && <div className="rs-proofs">{(SPEC_REQUIRED || l.order.has_spec) && <Proof ok={l.order.has_spec}>Ficha técnica</Proof>}{l.order.promised_at && <Proof>Prometida para el {dayLabel(l.order.promised_at)}</Proof>}</div>}
          {l.state && !l.legs.some((x) => x.country !== HUB_COUNTRY && (x.shipped > 0 || x.preparing.length > 0)) && c.page.request.status !== "done" && <UndoSupplyForm id={c.page.request.id} product={l.product} code={l.state.code} />}
        </>
      )}</Each>
      {by?.decided_by && c.page.names[by.decided_by] && <p className="sub">Lo decidió {c.page.names[by.decided_by]} el {dayLabel(by.decided_at.slice(0, 10))}.</p>}
    </>];
  },
  production: (c) => {
    const lines = c.page.journey.lines.filter((l) => l.order);
    return [names(lines.map((l) => `${fmtInt(l.order!.progress.dispatched)} u. de ${l.state!.code}`)) || "Entregado", <Each key="d" lines={lines} several={c.several}>{(l) => <Deliveries l={l} />}</Each>];
  },
  import: (c) => {
    const lines = c.page.journey.lines.filter((l) => l.import);
    return [names(lines.map((l) => `${l.import!.code}: ${statusInfo(l.import!.status).label.toLowerCase()}`)) || "Importado", <Each key="d" lines={lines} several={c.several}>{(l) => <Shares l={l} />}</Each>];
  },
  hub: (c) => {
    const lines = c.page.journey.lines.filter((l) => l.state && l.state.mode !== "stock");
    return [names(lines.map((l) => { const h = total(l.state!.fromHub); return h ? `${fmtInt(total(l.byCountry) - total(l.state!.direct))} u. juntas: ${fmtInt(h)} que ya había y ${fmtInt(l.state!.needed)} que llegaron` : `${fmtInt(l.state!.received)} de ${fmtInt(l.state!.needed)} u. en buen estado`; })) || "Recibido",
      <Each key="d" lines={lines} several={c.several}>{(l) => <Deliveries l={l} received />}</Each>];
  },
  transfer: (c) => {
    const list = transfersOf(c, ["transit", "arrived"]);
    return [list.length ? names(list.map((t) => `${t.code} a ${countryName(t.dest_country)}`)) : "Enviado", <ul key="d" className="rs-list">{list.map((t) => (
      <li key={t.id}>
        <span><Link href={`/imports/transfers/${t.id}`}>{t.code}</Link> · {t.shipped_at ? sailText(t.shipped_at, c.today).toLowerCase() : "salió sin fecha"}{t.carrier && ` · lo lleva ${t.carrier}`}</span>
        <TransferProofs t={t} />
      </li>
    ))}</ul>];
  },
  arrival: (c) => {
    const legs = away(c);
    const short = legs.filter((l) => l.good < Math.min(l.arrived, l.allocated));
    return [legs.length ? legs.map((l) => `${countryName(l.country)} ${fmtInt(l.good)} de ${fmtInt(l.allocated)}`).join(" · ") : "Recibido", <>
      {short.map((l) => <p key={`${l.product}${l.country}`}>En {countryName(l.country)} faltaron o llegaron dañadas {fmtInt(l.allocated - l.good)}{c.several && ` de ${l.product}`}: vale lo que contó la bodega.</p>)}
      <ul className="rs-list">{transfersOf(c, ["transit", "arrived"]).flatMap((t) => t.dests.filter((d) => d.arrived_at).map((d) => (
        <li key={`${t.id}${d.id}`}><span><Link href={`/imports/transfers/${t.id}`}>{t.code}</Link> · {d.name}, el {dayLabel(d.arrived_at!)}</span><Proof ok={t.docs.some((x) => x.kind === "photo")}>Foto de la llegada</Proof></li>
      )))}</ul>
    </>];
  },
  entry: (c) => [`${fmtInt(c.page.journey.lines.flatMap((l) => l.legs).reduce((s, l) => s + l.good, 0) || c.page.request.quantity)} u. disponibles para vender`,
    <Each key="d" lines={c.page.journey.lines} several={c.several}>{(l) => <Facts rows={l.legs.map((x) => [`Drop ${countryName(x.country)}`, fmtInt(x.good)])} />}</Each>],
};

/** Las entregas del laboratorio que llegan a la bodega de Guatemala, con lo que se contó. */
function Deliveries({ l, received = false }: { l: LineView; received?: boolean }) {
  if (!l.order) return l.import?.arrived_at ? <p>Llegó el {dayLabel(l.import.arrived_at)}. <Link className="link" href={`/imports/${l.import.id}`}>Ver {l.import.code}</Link></p> : <Shares l={l} />;
  const list = l.order.deliveries.filter((d) => !received || !d.transfer_id);
  return (
    <>
      {received && total(l.state!.fromHub) > 0 && <p>Se juntaron con las {fmtInt(total(l.state!.fromHub))} que ya había: salen en un solo traslado.</p>}
      <ul className="rs-list">
        {list.map((d) => (
          <li key={d.id}>
            <span><b>Entrega {d.number}</b> · {fmtInt(d.qty)} u.{d.courtesy_qty > 0 && ` y ${fmtInt(d.courtesy_qty)} de cortesía`} · lote {d.lot} · {fmtInt(d.boxes)} {d.boxes === 1 ? "caja" : "cajas"}{d.transfer_id && " · directo"}</span>
            {d.reception ? <ReceptionCount d={d} /> : <span className="sub">{sailText(d.dispatched_at, todayIn())}, {d.landed_at ? "ya llegó y falta contarla" : "todavía sin contar"}{d.partial_reason && ` · el pedido viene incompleto: ${d.partial_reason}`}</span>}
          </li>
        ))}
      </ul>
      {!received && <Shares l={l} />}
    </>
  );
}

const TransferProofs = ({ t }: { t: TransferView }) => (
  <div className="rs-proofs">
    <Proof ok={t.docs.some((d) => d.kind === "manifest")}>Manifiesto</Proof>
    <Proof ok={t.docs.some((d) => d.kind === "cargo")}>Foto de la carga</Proof>
    <Proof ok={t.costed}>Costo con comprobante</Proof>
    <Proof ok={!!t.eta}>{t.eta ? `Llega el ${dayLabel(t.eta)}` : "Fecha de llegada"}</Proof>
  </div>
);

const NOW: Record<StepId, Block> = {
  request: (c) => (
    <>
      <p>Falta decir cuántas unidades van a cada país. Sin eso no se sabe cuánto producir ni a dónde enviar.</p>
      <div className="rs-actions">{c.edit("Repartir por país", "btn btn-primary")}</div>
    </>
  ),
  product: (c) => {
    const lines = c.page.journey.lines;
    const lack = lines.filter((l) => !l.what.ready && !l.decided && !l.inferred);
    return (
      <>
        <p>{lack.length > 1 ? `Falta definir ${lack.length} productos` : "Falta definir exactamente qué producto es"}: así se sabe qué producir o qué importar.</p>
        <Each lines={lines} several={c.several}>{(l) => lack.includes(l) ? (
          <>
            {l.what.kind && l.what.missing.length > 0 && <p className="rs-warn">Quedó a medias: falta {listText(l.what.missing)}.</p>}
            <ProductStep key={`${l.key}:${l.what.kind ?? ""}`} name={l.product} what={l.what} alike={l.alike} />
          </>
        ) : (
          <div className="rs-decided"><span className="ps-ok"><IconCheck aria-hidden /> {whatIs(l)}</span>{l.what.source === "linked" && <UnchooseProduct name={l.product} />}</div>
        )}</Each>
        <div className="rs-actions">
          <SideSheet trigger="Dejar en espera o descartar" triggerClass="btn btn-ghost btn-sm" title={c.page.request.store_name} sub="Si todavía no se puede definir o no se va a atender">
            <div className="ps-stop">{c.deciding(true)}</div>
          </SideSheet>
        </div>
      </>
    );
  },
  decide: (c) => {
    const lines = c.page.journey.lines;
    const done = lines.filter((l) => l.decided || l.inferred), waiting = lines.filter((l) => !l.decided && !l.inferred && l.state);
    return (
      <>
        {done.map((l) => <div className="rs-decided" key={l.key}><span><b>{l.product}</b> · {decision(l)}</span>{l.state && <UndoSupplyForm id={c.page.request.id} product={l.product} code={l.state.code} />}</div>)}
        {waiting.map((l) => <p className="rs-warn" key={l.key}>{c.several && `${l.product}: `}{waitingText(l.state!)}.</p>)}
        {c.deciding()}
      </>
    );
  },
  production: (c) => (
    <>
      <Each lines={c.page.journey.lines.filter((l) => l.order && l.decided)} several={c.several}>{(l) => {
        const o = l.order!, p = o.progress, late = !!o.promised_at && o.promised_at < c.today && p.pending > 0;
        const done = Math.min(p.good + p.in_transit, p.requested);
        return (
          <>
            {specMissing(o.has_spec) && (
              <div className="rs-spec">
                <p><b>Falta la ficha técnica.</b> Mientras no la suban, {c.who("production")} no ve la orden.</p>
                {c.canOrder && <SpecUpload orderId={o.id} first />}
              </div>
            )}
            <p>
              {fmtInt(done)} de {fmtInt(p.requested)} u. entregadas.{o.promised_at && <> <span className={late ? "im-alert-text" : undefined}>Prometida para el {dayLabel(o.promised_at)}{late ? ", ya pasó" : ""}</span>{movedPromise(o) && ` (la cambió ${c.who("production")}, ${movedPromise(o)})`}.</>}
              {p.to_replace > 0 && ` ${fmtInt(p.to_replace)} son reposición de lo que faltó o llegó dañado.`}
              {!o.confirmed_at && o.deliveries.length === 0 && ` ${c.who("production")} todavía no la confirma.`}
            </p>
            <div className="rs-meter" role="img" aria-label={`${fmtInt(done)} de ${fmtInt(p.requested)} unidades`}><i style={{ width: `${Math.min(100, Math.round((done / Math.max(1, p.requested)) * 100))}%` }} /></div>
            {o.deliveries.length > 0 ? <Deliveries l={l} /> : <Shares l={l} />}
          </>
        );
      }}</Each>
      <p className="sub">{c.who("production")} lo registra desde su pantalla. Ve el producto, sus características, las unidades y el reparto por país; nunca la tienda ni el precio.</p>
      <Reminder c={c} step="production" />
    </>
  ),
  import: (c) => (
    <>
      <Each lines={c.page.journey.lines.filter((l) => l.import && l.decided)} several={c.several}>{(l) => (
        <>
          <p>{l.import!.code} va en «{statusInfo(l.import!.status).label}».{l.import!.eta && ` Llegada estimada: ${dayLabel(l.import!.eta)}.`}</p>
          <Shares l={l} />
        </>
      )}</Each>
      <p className="sub">El proveedor, los costos y la aduana siguen en la página de la importación.</p>
      <Reminder c={c} step="import" />
    </>
  ),
  hub: (c) => {
    const lines = c.page.journey.lines.filter((l) => l.state && l.state.mode !== "stock" && !l.state.ready);
    return (
      <>
        <Each lines={lines} several={c.several}>{(l) => {
          const hub = total(l.state!.fromHub);
          return (
            <>
              <p>Va para {c.page.places.hub?.name ?? "la bodega de Guatemala"}. {c.who("hub")} cuenta lo que llegó y lo dañado; lo que falta se calcula solo.</p>
              {hub > 0 && <p>Al contarlas se juntan con las {fmtInt(hub)} que ya había. Hasta entonces, esta solicitud no se puede enviar.</p>}
              <Deliveries l={l} />
            </>
          );
        }}</Each>
        <Reminder c={c} step="hub" />
      </>
    );
  },
  transfer: (c) => {
    const pending = away(c).filter((l) => l.shipped < l.allocated);
    const preparing = transfersOf(c, ["preparing"]);
    return (
      <>
        <Facts rows={pending.map((l) => [<>{countryName(l.country)}{c.several && ` · ${l.product}`}<span className="sub"> · recibe {receivers(c, l.country)}</span></>, <>{fmtInt(l.allocated - l.shipped)} u.{transitText(l.country) && <span className="sub"> · {transitText(l.country)}</span>}</>])} />
        {preparing.length > 0 ? preparing.map((t) => (
          <div className="rs-armed" key={t.id}>
            <p><Link className="link" href={`/imports/transfers/${t.id}`}>{t.code}</Link> ya está armado para {countryName(t.dest_country)}. Para salir necesita:</p>
            <TransferProofs t={t} />
          </div>
        )) : (
          <>
            <p>Ya está todo junto en Guatemala. Sin esto no puede salir:</p>
            <div className="rs-proofs">{["Manifiesto", "Foto de la carga", "Costo con comprobante", "Fecha de llegada"].map((x) => <Proof key={x} ok={false}>{x}</Proof>)}</div>
          </>
        )}
        <p className="sub">{pending.some((l) => !DIRECT_COUNTRIES.includes(l.country)) && <>{names(whoList("dispatch", c.page.people, c.page.places).filter((x) => x !== MIRANOVA))} lo arma desde «Mis envíos» y no puede cambiar las unidades: solo ustedes, en <Link className="link" href="/imports/transfers?s=enviar">Traslados</Link>. </>}{pending.some((l) => DIRECT_COUNTRIES.includes(l.country)) && <>Lo de Honduras lo arman ustedes en <Link className="link" href="/imports/transfers?s=enviar">Traslados</Link>.</>}</p>
        <Reminder c={c} step="transfer" />
      </>
    );
  },
  arrival: (c) => {
    const going = transfersOf(c, ["transit"]);
    return (
      <>
        <Facts rows={going.flatMap((t) => t.dests.filter((d) => !d.arrived_at).map((d): Row => {
          const late = !!t.eta && t.eta < c.today;
          return [<><Link className="link" href={`/imports/transfers/${t.id}`}>{t.code}</Link> · {d.name}</>, <span key="v" className={late ? "im-alert-text" : undefined}>{t.eta ? `${late ? "debía llegar" : "llega"} el ${dayLabel(t.eta)}` : `tarda ${transitText(d.country) ?? "unos días"}`}</span>];
        }))} />
        <p className="sub">La bodega cuenta lo que llegó y sube la foto. Si pasa de la fecha, sale en «Demorados» y en el correo de la mañana.</p>
        <Reminder c={c} step="arrival" />
      </>
    );
  },
  entry: (c) => {
    const left: FlowLeg[] = c.page.journey.lines.flatMap((l) => l.legs).filter((l) => l.entered < l.allocated);
    const calls = [...new Set(left.map((l) => l.country))].filter((k) => approval(c, k));
    return (
      <>
        <p>Ingresen en Drop lo que contó cada bodega:</p>
        <Facts rows={left.map((l) => [`Drop ${countryName(l.country)}${c.several ? ` · ${l.product}` : ""}`, `${fmtInt(l.good)} u.`])} />
        {calls.length > 0 && <p>{DROP_APPROVAL_NOTE} ({names(calls.map(countryName))}).</p>}
        <p className="sub">El panel lo marca solo cuando ve la entrada en Drop. Lo que falta está en <Link className="link" href="/imports/ingresos">Ingresos a Drop</Link>.</p>
      </>
    );
  },
};
