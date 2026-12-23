import "server-only";
import { db } from "./supabase";
import { refreshSynced } from "./synced-cache";
import { isXpressToken, parseXpress, xpressToken, type XpressTrack } from "./tracking-xpress";

// Rastreo de Xpress de las devoluciones pendientes (tabla carrier_returns). En cada sincronización se revisan
// unas cuantas, las que hace más tiempo no se miran (función returns_to_track: decide cuáles y cada cuánto).

const PER_RUN = 80;
const AT_ONCE = 4;
const RUN_MS = 40_000;
const TIMEOUT_MS = 12_000;
/** Con tantos fallos en una vuelta el servicio está caído: se deja para la siguiente. */
const MAX_FAILURES = 8;

type Due = { order_id: string; account_id: string; tracking_number: string; token: string | null };
const EMPTY = { status: null, status_at: null, return_requested_at: null, returned_at: null, return_place: null };

async function get(url: string, who: string): Promise<Response> {
  const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`${who} respondió ${res.status}.`);
  return res;
}

async function findToken(number: string): Promise<string | null> {
  const res = await get(`https://tracking.goboxful.com/?shipment=${encodeURIComponent(number)}`, "Boxful");
  return xpressToken(await res.text());
}

async function readTrack(token: string): Promise<XpressTrack | null> {
  const input = encodeURIComponent(JSON.stringify({ 0: { json: { token } } }));
  const res = await get(`https://xpress.facilitoerp.com/api/trpc/tnt.tracking.getByToken?batch=1&input=${input}`, "Xpress");
  return parseXpress(await res.json());
}

/** Revisa las guías que tocan. Un fallo se anota en su guía y no borra lo que ya se sabía de ella. */
export async function refreshXpressReturns(deadline: number): Promise<{ checked: number; failed: number }> {
  const { data, error } = await db().rpc("returns_to_track", { p_limit: PER_RUN });
  if (error) {
    if (error.code === "PGRST202" || error.code === "42883") return { checked: 0, failed: 0 }; // falta la migración
    throw error;
  }
  const queue = (data ?? []) as Due[];
  const until = Math.min(deadline, Date.now() + RUN_MS);
  let checked = 0;
  let failed = 0;

  const save = async (d: Due, patch: Record<string, unknown>) => {
    const { error: e } = await db().from("carrier_returns").upsert(
      { order_id: d.order_id, account_id: d.account_id, tracking_number: d.tracking_number, checked_at: new Date().toISOString(), ...patch },
      { onConflict: "order_id" },
    );
    if (e) throw e;
  };
  const check = async (d: Due) => {
    let patch: Record<string, unknown>;
    try {
      const known = isXpressToken(d.token) ? d.token : null;
      let token = known ?? await findToken(d.tracking_number);
      let track = token ? await readTrack(token) : null;
      if (!track && known) {
        token = await findToken(d.tracking_number); // el enlace guardado ya no sirve: puede haber otro
        track = token && token !== known ? await readTrack(token) : null;
      }
      if (track) patch = { ...track, token, error: null };
      else if (known) patch = { error: "Xpress ya no muestra esta guía." }; // queda lo último que se supo
      else patch = { ...EMPTY, token: null, error: null };
    } catch (e) {
      failed++;
      // sin código guardado, lo que hubiera en la fila es de otra guía del mismo pedido: se borra
      patch = { ...(d.token ? {} : { ...EMPTY, token: null }), error: e instanceof Error ? e.message : String(e) };
    }
    await save(d, patch);
    checked++;
  };
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    while (queue.length && Date.now() < until && failed < MAX_FAILURES) await check(queue.shift()!);
  }));
  if (checked > failed) refreshSynced();
  return { checked, failed };
}
