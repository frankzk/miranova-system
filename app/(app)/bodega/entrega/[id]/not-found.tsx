import Link from "next/link";

/** Una entrega que no existe, se quitó o no va a la bodega de quien la abre. */
export default function LabDeliveryNotFound() {
  return (
    <div className="page page-narrow">
      <section className="panel">
        <div className="empty">
          <h3>Esa entrega no está disponible para tu bodega</h3>
          <p>Puede que el laboratorio la haya quitado o que vaya a otra bodega.</p>
          <Link className="btn" href="/bodega">Volver a mis recepciones</Link>
        </div>
      </section>
    </div>
  );
}
