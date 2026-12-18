import type { NextRequest } from "next/server";
import { authorizeRoute } from "@/lib/auth";
import { can, producesAt } from "@/lib/permissions";
import { visibleToLab } from "@/lib/production";
import { db } from "@/lib/supabase";
import { signedTransferRead } from "@/lib/transfers-data";

// Archivo de una orden de producción (ficha técnica, fotos de las cajas de una entrega, fotos de evidencia de su
// recepción): revisa quién lo pide y redirige a un enlace firmado de Storage de pocos minutos. ?dl=1 lo baja.
//   Compras (o solo ver): todos.
//   El laboratorio: los de las órdenes de su laboratorio que ya puede ver (también la evidencia de la recepción:
//   es con lo que se le pide reponer lo que faltó).
//   La bodega (permiso de Bodega): la ficha técnica y las fotos de las entregas que van a su bodega.

const TTL_S = 600;
// mismo 404 para lo que no existe y lo que no es suyo: no delata qué hay
const gone = () => Response.json({ error: "No existe" }, { status: 404 });

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await authorizeRoute();
  if (user instanceof Response) return user;
  const full = can(user, "imports") || can(user, "imports_view");
  const lab = user.permissions.includes("laboratorio");
  const bodega = user.permissions.includes("bodega");
  if (!full && !lab && !bodega) return Response.json({ error: "Sin permiso de Compras" }, { status: 403 });
  const id = (await params).id;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return gone();
  const { data } = await db().from("lab_documents").select("purchase_id, delivery_id, kind, storage_path, filename").eq("id", id).maybeSingle();
  const doc = data as { purchase_id: string; delivery_id: string | null; kind: string; storage_path: string; filename: string | null } | null;
  if (!doc) return gone();
  if (!full) {
    const { data: o } = await db().from("lab_purchases").select("lab_point_id, status, viability").eq("id", doc.purchase_id).maybeSingle();
    const order = o as { lab_point_id: string | null; status: string; viability: string | null } | null;
    if (!order) return gone();
    let allowed = false;
    if (lab) {
      // con el archivo en la mano la orden tiene al menos un documento; la ficha técnica se comprueba aparte
      const { data: spec } = await db().from("lab_documents").select("id").eq("purchase_id", doc.purchase_id).eq("kind", "spec").limit(1);
      allowed = producesAt(user, order.lab_point_id) && visibleToLab({ status: order.status as never, viability: (order.viability ?? "pending") as never }, (spec ?? []).length > 0);
    } else if (bodega && order.status !== "cancelled") {
      // de las entregas que van a una bodega suya (no las directas a otro país: esas son un traslado)
      const { data: ds } = await db().from("lab_deliveries").select("id, dest_point_id, transfer_id").eq("purchase_id", doc.purchase_id);
      const mine = ((ds ?? []) as { id: string; dest_point_id: string; transfer_id: string | null }[]).filter((d) => !d.transfer_id && user.point_ids.includes(d.dest_point_id));
      allowed = doc.delivery_id ? mine.some((d) => d.id === doc.delivery_id) : mine.length > 0;
    }
    if (!allowed) return gone();
  }
  const dl = req.nextUrl.searchParams.get("dl") === "1";
  // si el archivo ya no está en Storage, es lo mismo que no existir
  const url = await signedTransferRead(doc.storage_path, TTL_S, dl ? (doc.filename ?? "archivo").replace(/[^\w.\- ]+/g, "_") : undefined).catch(() => null);
  if (!url) return gone();
  return new Response(null, { status: 302, headers: { Location: url, "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" } });
}
