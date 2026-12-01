import { NextResponse, type NextRequest } from "next/server";
import { authorizeRoute } from "@/lib/auth";
import { listAccounts } from "@/lib/accounts";
import { classifyReturns, isReturnState, returnExportRows } from "@/lib/returns";
import { pendingReturns } from "@/lib/returns-data";
import { getScope } from "@/lib/scope";
import { listPoints } from "@/lib/transfers-data";
import { isWarehouse, warehouseLabel } from "@/lib/warehouses";
import { buildXlsx, XLSX_TYPE } from "@/lib/xlsx";

// Devoluciones pendientes en Excel (`format=xlsx`) o CSV, con los filtros de la página y la cuenta activa:
// la lista para reclamarle a la paquetera. Una fila por guía, sin datos del cliente final.

const esc = (v: unknown) => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",;\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export async function GET(req: NextRequest) {
  const user = await authorizeRoute("orders", "export");
  if (user instanceof Response) return user;
  const q = req.nextUrl.searchParams;
  const state = [q.get("state")].find(isReturnState);
  const warehouse = [q.get("warehouse")].find(isWarehouse);
  const carrier = q.get("carrier")?.trim() || undefined;

  const accounts = await listAccounts();
  const scope = await getScope(accounts);
  const [data, points] = await Promise.all([pendingReturns(scope.account), listPoints()]);
  const accountOf = new Map(accounts.map((a) => [a.id, a]));
  const list = classifyReturns(data ?? { rows: [], typical: [] })
    .filter((r) => (!state || r.state === state) && (!warehouse || r.warehouse === warehouse) && (!carrier || r.carrier === carrier));
  const { columns, rows } = returnExportRows(list, {
    account: (id) => accountOf.get(id) ?? null,
    bodega: (r) => warehouseLabel(points, r.warehouse, accountOf.get(r.account_id)?.country),
  });
  const stamp = new Date().toISOString().slice(0, 10);

  if (q.get("format") === "xlsx") {
    return new NextResponse(Buffer.from(buildXlsx([{ name: "Devoluciones pendientes", columns, rows }])), {
      headers: { "content-type": XLSX_TYPE, "content-disposition": `attachment; filename="devoluciones-pendientes-${stamp}.xlsx"`, "cache-control": "no-store" },
    });
  }
  const lines = [columns.map((c) => esc(c.header)).join(","), ...rows.map((r) => r.map(esc).join(","))];
  return new NextResponse("﻿" + lines.join("\r\n"), {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="devoluciones-pendientes-${stamp}.csv"` },
  });
}
