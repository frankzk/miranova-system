import type { NextRequest } from "next/server";
import { authorizeRoute } from "@/lib/auth";
import { can, dispatchesFrom } from "@/lib/permissions";
import { db } from "@/lib/supabase";
import { signedTransferRead } from "@/lib/transfers-data";

// Documento de un traslado (manifiesto, foto de la carga, comprobantes, fotos de llegada): revisa el permiso y
// redirige a un enlace firmado de Storage de pocos minutos. ?dl=1 lo baja como archivo.
//   Compras (o solo ver): todos los documentos; el comprobante de un costo trae montos, así que "solo ver"
//   lo abre únicamente si además tiene Dinero.
//   Quien despacha (permiso de Envíos): los de los traslados que salen de su bodega de origen, menos las fotos
//   de evidencia de las bodegas que reciben.

const TTL_S = 600;
const gone = () => Response.json({ error: "No existe" }, { status: 404 });

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await authorizeRoute();
  if (user instanceof Response) return user;
  const full = can(user, "imports") || can(user, "imports_view");
  if (!full && !user.permissions.includes("envios")) return Response.json({ error: "Sin permiso de Compras" }, { status: 403 });
  const id = (await params).id;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return gone();
  const { data } = await db().from("transfer_documents").select("transfer_id, kind, storage_path, filename").eq("id", id).maybeSingle();
  const doc = data as { transfer_id: string; kind: string; storage_path: string; filename: string | null } | null;
  if (!doc) return gone();
  if (full && doc.kind === "cost" && !can(user, "imports") && !can(user, "money")) return gone();
  if (!full) {
    // mismo 404 para lo que no existe y lo que no es suyo: no delata qué hay
    const { data: t } = await db().from("transfers").select("origin_id").eq("id", doc.transfer_id).maybeSingle();
    const origin = (t as { origin_id: string } | null)?.origin_id;
    if (!origin || !dispatchesFrom(user, origin) || doc.kind === "photo") return gone();
  }
  const dl = req.nextUrl.searchParams.get("dl") === "1";
  const url = await signedTransferRead(doc.storage_path, TTL_S, dl ? (doc.filename ?? "documento").replace(/[^\w.\- ]+/g, "_") : undefined);
  return new Response(null, { status: 302, headers: { Location: url, "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" } });
}
