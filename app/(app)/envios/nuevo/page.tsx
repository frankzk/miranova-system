import Link from "next/link";
import { redirect } from "next/navigation";
import { DispatchBuildForm } from "@/components/envios-forms";
import { PageHead } from "@/components/ui";
import { requireDispatch } from "@/lib/auth";
import { countryByCode } from "@/lib/countries";
import { dispatchBoard } from "@/lib/envios-data";
import { fmtInt } from "@/lib/format";
import "../../bodega/bodega.css";
import "../envios.css";

export const metadata = { title: "Armar traslado" };

/** Armar un traslado a un país con lo que falta enviar desde una de sus bodegas (?c=HN&o=<bodega de origen>). */
export default async function NewDispatchPage({ searchParams }: { searchParams: Promise<{ c?: string; o?: string }> }) {
  const [user, { c, o }] = await Promise.all([requireDispatch(), searchParams]);
  const { pending } = await dispatchBoard(user.point_ids);
  const group = pending.find((g) => g.country === (c ?? "").toUpperCase() && (!o || g.origin_id === o));
  // nada que ya pueda salir a ese país (o ya lo armó otra persona): de vuelta a la lista
  if (!group?.rows.length) redirect("/envios");
  const country = countryByCode(group.country)?.name ?? group.country;

  return (
    <div className="page page-narrow bd-page">
      <p className="bd-back"><Link href="/envios">← Mis envíos</Link></p>
      <PageHead title={`Traslado a ${country}`} sub={<>Sale de <b>{group.origin}</b> · {group.rows.length} {group.rows.length === 1 ? "producto" : "productos"} por enviar · {fmtInt(group.units)} u.</>} />
      <DispatchBuildForm group={group} countryName={country} />
    </div>
  );
}
