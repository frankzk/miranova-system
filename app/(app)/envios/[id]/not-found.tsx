import Link from "next/link";

/** Un traslado que no existe, se canceló o no sale de la bodega de quien lo abre. */
export default function DispatchNotFound() {
  return (
    <div className="page page-narrow">
      <section className="panel">
        <div className="empty">
          <h3>Ese traslado no está entre tus envíos</h3>
          <p>Puede que se haya cancelado o que salga de otra bodega.</p>
          <Link className="btn" href="/envios">Volver a mis envíos</Link>
        </div>
      </section>
    </div>
  );
}
