import Link from "next/link";

/** Una importación que no existe, todavía no viene en camino o no llega a la bodega de quien la abre. */
export default function HubImportNotFound() {
  return (
    <div className="page page-narrow">
      <section className="panel">
        <div className="empty">
          <h3>Esa importación no está disponible para tu bodega</h3>
          <p>Puede que todavía no venga en camino o que llegue a otro país.</p>
          <Link className="btn" href="/bodega">Volver a mis recepciones</Link>
        </div>
      </section>
    </div>
  );
}
