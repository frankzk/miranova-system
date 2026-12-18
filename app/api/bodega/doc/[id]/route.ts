import type { NextRequest } from "next/server";
import { authorizeRoute } from "@/lib/auth";
import { getBodegaEntry } from "@/lib/bodega-data";
import { db } from "@/lib/supabase";
import { signedTransferRead } from "@/lib/transfers-data";

// Un archivo de un traslado para la persona de una bodega: las fotos de evidencia de SU bodega y el manifiesto
// de los traslados que van a su bodega. Nada más (ni fotos de otras bodegas ni otros documentos). Redirige a un
// enlace firmado de Storage de pocos minutos.

const TTL_S = 600;
const gone = () => Response.json({ error: "No existe" }, { status: 404 });

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await authorizeRoute();
  if (user instanceof Response) return user;
  if (!user.permissions.includes("bodega") || !user.point_ids.length) return Response.json({ error: "Sin permiso de Bodega" }, { status: 403 });
  const id = (await params).id;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return gone();
  const { data } = await db().from("transfer_documents").select("transfer_id, dest_id, kind, storage_path").eq("id", id).maybeSingle();
  const doc = data as { transfer_id: string; dest_id: string | null; kind: string; storage_path: string } | null;
  if (!doc) return gone();
  let allowed = false;
  if (doc.kind === "photo" && doc.dest_id) {
    // foto de evidencia: solo la de una bodega suya, de un traslado que ya salió
    allowed = !!(await getBodegaEntry(doc.transfer_id, doc.dest_id, user.point_ids));
  } else if (doc.kind === "manifest") {
    // manifiesto: de un traslado con productos para alguna de sus bodegas
    for (const p of user.point_ids) {
      if (await getBodegaEntry(doc.transfer_id, p, user.point_ids)) { allowed = true; break; }
    }
  }
  // mismo 404 para lo que no existe y lo que no es suyo: no delata qué hay
  if (!allowed) return gone();
  const url = await signedTransferRead(doc.storage_path, TTL_S);
  return new Response(null, { status: 302, headers: { Location: url, "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" } });
}
