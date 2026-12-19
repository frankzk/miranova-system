"use server";

import { revalidatePath } from "next/cache";
import { authorizeAction } from "@/lib/auth";
import { advanceDropEntries } from "@/lib/drop-entry-data";

// Compras › Entrada a Drop: comprobar ya (sin esperar la próxima sincronización) si lo que contaron las bodegas
// aparece como entrada de mercadería en Drop.

export type EntryFormState = { ok: boolean; msg: string } | null;

/**
 * Vuelve a comparar las recepciones pendientes con lo último que se leyó de Drop y marca las que ya entraron.
 * No lee Drop en ese momento: eso lo hace la sincronización, cada 10 minutos.
 */
export async function checkDropEntries(_prev: EntryFormState, _form: FormData): Promise<EntryFormState> {
  const auth = await authorizeAction("imports");
  if (!auth.ok) return auth;
  let marked: number;
  try {
    marked = await advanceDropEntries();
  } catch (e) {
    return { ok: false, msg: `No se pudo comprobar: ${e instanceof Error ? e.message : "error inesperado"}` };
  }
  for (const path of ["/imports/ingresos", "/imports/transfers", "/imports/labs", "/bodega", "/"]) revalidatePath(path);
  return {
    ok: true,
    msg: marked
      ? `${marked === 1 ? "1 recepción quedó marcada" : `${marked} recepciones quedaron marcadas`} como ingresada en Drop.`
      : "Nada nuevo: con lo último que se leyó de Drop, ninguna recepción pendiente tiene su entrada completa.",
  };
}
