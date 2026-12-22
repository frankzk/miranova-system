import { NextResponse, type NextRequest } from "next/server";
import { authorizeRoute } from "@/lib/auth";
import { countryByCode } from "@/lib/countries";
import { COVERAGE_STATE, filterCoverage, parseCoverageFilters } from "@/lib/coverage";
import { coverageReport } from "@/lib/stock-alerts-data";
import { buildXlsx, XLSX_TYPE, type Cell } from "@/lib/xlsx";

// Reporte de cobertura en Excel, con los mismos filtros de la página: una fila por producto y país.

const round1 = (n: number | null) => (n === null ? null : Math.round(n * 10) / 10);

export async function GET(req: NextRequest) {
  const user = await authorizeRoute("products", "export");
  if (user instanceof Response) return user;
  const report = await coverageReport();
  const rows = filterCoverage(report.rows, parseCoverageFilters(Object.fromEntries(req.nextUrl.searchParams)));
  const list: Cell[][] = rows.map((r) => [
    r.name, r.code, countryByCode(r.country)?.name ?? r.country, r.bodega, r.stock, r.exclusive, r.idle || null, round1(r.rate), round1(r.daysLeft), r.incoming, r.refs.join(", ") || null,
    round1(r.coverDays), r.point, r.pointDays, COVERAGE_STATE[r.state].label, r.action, r.hub || null,
  ]);
  const book = buildXlsx([
    {
      name: "Cobertura",
      columns: [
        { header: "Producto", width: 44 }, { header: "Código", width: 12 }, { header: "País", width: 14 }, { header: "Bodega", width: 26 }, { header: "Existencia", width: 11 },
        { header: "Privatizadas", width: 12 }, { header: "Privatizadas sin uso", width: 19 }, { header: "Vende por día", width: 13 }, { header: "Días que alcanza", width: 15 }, { header: "Viene en camino", width: 15 },
        { header: "De dónde viene", width: 24 }, { header: "Días con lo que viene", width: 19 }, { header: "Punto de alerta", width: 14 }, { header: "Días del punto", width: 13 },
        { header: "Estado", width: 20 }, { header: "Qué hacer", width: 44 }, { header: "Guatemala puede mandar", width: 22 },
      ],
      rows: list,
    },
  ]);
  const stamp = new Date().toISOString().slice(0, 10);
  return new NextResponse(Buffer.from(book), {
    headers: { "content-type": XLSX_TYPE, "content-disposition": `attachment; filename="cobertura-miranova-${stamp}.xlsx"`, "cache-control": "no-store" },
  });
}
