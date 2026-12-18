import Link from "next/link";

/** Una orden que no existe, se canceló, todavía no tiene ficha técnica o es de otro laboratorio. */
export default function LabOrderNotFound() {
  return (
    <div className="page page-narrow">
      <section className="panel">
        <div className="empty">
          <h3>Esa orden no está entre las tuyas</h3>
          <p>Puede que se haya cancelado o que todavía no esté lista para producir.</p>
          <Link className="btn" href="/produccion">Volver a producción</Link>
        </div>
      </section>
    </div>
  );
}
