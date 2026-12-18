import type { NextRequest } from "next/server";
import { authorizeRoute } from "@/lib/auth";
import { signedRead } from "@/lib/imports-data";
import { hubPoint } from "@/lib/production";
import { db } from "@/lib/supabase";
import { listPoints } from "@/lib/transfers-data";

// Una foto de una importación para la bodega de Guatemala que la recibe: solo las fotos (su evidencia), y solo
// de importaciones que llegan a su país. Ningún otro documento (facturas, pagos, aduana). Redirige a un enlace
// firmado de Storage de pocos minutos.

const TTL_S = 600;
const gone = () => Response.json({ error: "No existe" }, { status: 404 });

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await authorizeRoute();
  if (user instanceof Response) return user;
  if (!user.permissions.includes("bodega") || !user.point_ids.length) return Response.json({ error: "Sin permiso de Bodega" }, { status: 403 });
  const id = (await params).id;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return gone();
  const hub = hubPoint(await listPoints());
  if (!hub || !user.point_ids.includes(hub.id)) return gone();
  const { data } = await db().from("import_documents").select("import_id, kind, storage_path").eq("id", id).maybeSingle();
  const doc = data as { import_id: string; kind: string; storage_path: string } | null;
  if (!doc || doc.kind !== "photo") return gone();
  const { data: imp } = await db().from("imports").select("dest_country").eq("id", doc.import_id).maybeSingle();
  if ((imp as { dest_country: string } | null)?.dest_country !== hub.country) return gone();
  const url = await signedRead(doc.storage_path, TTL_S).catch(() => null);
  if (!url) return gone();
  return new Response(null, { status: 302, headers: { Location: url, "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" } });
}
