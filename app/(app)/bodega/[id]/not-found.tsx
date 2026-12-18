import Link from "next/link";

/** Un traslado que no existe, todavía no sale o no va a la bodega de quien lo abre. */
export default function BodegaTransferNotFound() {
  return (
    <div className="page page-narrow">
      <section className="panel">
        <div className="empty">
          <h3>Ese traslado no está disponible para tu bodega</h3>
          <p>Puede que todavía no haya salido, que se haya cancelado o que vaya a otra bodega.</p>
          <Link className="btn" href="/bodega">Volver a mis recepciones</Link>
        </div>
      </section>
    </div>
  );
}
