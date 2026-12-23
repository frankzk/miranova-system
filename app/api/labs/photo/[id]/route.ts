import { authorizeRoute } from "@/lib/auth";
import { can, producesAt } from "@/lib/permissions";
import { visibleToLab } from "@/lib/production";
import { signedPhotoRead } from "@/lib/store-requests-data";
import { db } from "@/lib/supabase";

// Foto del producto de una orden de producción, tal como se pidió. La ve Compras y el laboratorio de esa orden (si ya
// la puede ver) y la bodega que recibe una entrega suya. Es privada: se sirve con un enlace firmado de Storage que vence.

const TTL_S = 3600;
// mismo 404 para lo que no existe y lo que no es suyo: no delata qué hay
const gone = () => Response.json({ error: "No existe" }, { status: 404 });

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await authorizeRoute();
  if (user instanceof Response) return user;
  const full = can(user, "imports") || can(user, "imports_view");
  const lab = user.permissions.includes("laboratorio"), bodega = user.permissions.includes("bodega");
  if (!full && !lab && !bodega) return Response.json({ error: "Sin permiso de Compras" }, { status: 403 });
  const id = (await params).id;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return gone();
  const { data } = await db().from("lab_purchases").select("lab_point_id, status, photo_path").eq("id", id).maybeSingle();
  const order = data as { lab_point_id: string | null; status: string; photo_path: string | null } | null;
  if (!order?.photo_path) return gone();
  if (!full && bodega) {
    const { data: ds } = await db().from("lab_deliveries").select("dest_point_id, transfer_id").eq("purchase_id", id);
    const mine = ((ds ?? []) as { dest_point_id: string; transfer_id: string | null }[]).some((d) => !d.transfer_id && user.point_ids.includes(d.dest_point_id));
    if (order.status === "cancelled" || !mine) return gone();
  } else if (!full) {
    const { data: spec } = await db().from("lab_documents").select("id").eq("purchase_id", id).eq("kind", "spec").limit(1);
    if (!producesAt(user, order.lab_point_id) || !visibleToLab({ status: order.status as never }, (spec ?? []).length > 0)) return gone();
  }
  const url = await signedPhotoRead(order.photo_path, TTL_S).catch(() => null);
  if (!url) return gone();
  return new Response(null, { status: 302, headers: { Location: url, "Cache-Control": `private, max-age=${TTL_S - 600}`, "Referrer-Policy": "no-referrer" } });
}
