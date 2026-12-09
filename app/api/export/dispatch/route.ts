import { NextResponse, type NextRequest } from "next/server";
import { listAccounts } from "@/lib/accounts";
import { authorizeRoute } from "@/lib/auth";
import { dispatchFileName, dispatchSheet } from "@/lib/dispatch-report";
import { dispatchReport } from "@/lib/dispatch-report-data";
import { getScope } from "@/lib/scope";
import { buildXlsx, XLSX_TYPE } from "@/lib/xlsx";

// Órdenes › Despachos a bodegas: el Excel de una bodega (`bodega=SV-vendor`) con Orden, Fecha y Guía de
// sus órdenes por despachar, para mandarlo a su grupo de WhatsApp.

export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const user = await authorizeRoute("orders");
  if (user instanceof Response) return user;
  const key = req.nextUrl.searchParams.get("bodega") ?? "";
  const scope = await getScope(await listAccounts());
  const report = await dispatchReport(scope.account);
  const group = report.groups.find((g) => g.key === key);
  if (!group) return NextResponse.json({ error: "Bodega no encontrada" }, { status: 404 });
  const book = buildXlsx([dispatchSheet(group)]);
  return new NextResponse(Buffer.from(book), {
    headers: {
      "content-type": XLSX_TYPE,
      "content-disposition": `attachment; filename="${dispatchFileName(group.name, report.now)}"`,
      "cache-control": "no-store",
    },
  });
}
