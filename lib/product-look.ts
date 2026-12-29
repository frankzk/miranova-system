import "server-only";
import { orderPhotoUrl } from "./lab-purchases";
import { hasLabSpecs, type ProductSpecs } from "./product-specs";
import type { Order } from "./production-data";
import { dropImages } from "./production-data";
import { norm } from "./store-requests";
import { listRequestProducts } from "./store-requests-data";
import { plainName } from "./transfers";

// Cómo se ve cada producto, para mostrar su foto al lado de su nombre en todas las secciones: la que se le subió en
// Solicitudes, la del producto de Drop con el que se unió o la que tiene en Drop con ese mismo nombre. Y sus
// características guardadas, para los que ya existen y se piden otra vez.

export type Look = { image: string | null; specs: ProductSpecs };
/** Si algo no se puede leer, se sigue sin foto: nunca detiene la página. */
export async function productLook(names: readonly string[]): Promise<(name: string) => Look> {
  const wanted = [...new Set(names.map(plainName))];
  if (!wanted.length) return () => ({ image: null, specs: {} });
  const created = new Map((await listRequestProducts().catch(() => [])).map((p) => [norm(p.name), p]));
  const own = (name: string) => { const p = created.get(norm(name)); return p?.photo ?? p?.linked?.image_url ?? null; };
  const drop = await dropImages(wanted.filter((n) => !own(n)));
  return (raw) => {
    const name = plainName(raw);
    return { image: own(name) ?? drop.get(name) ?? null, specs: created.get(norm(name))?.specs ?? {} };
  };
}

/** La foto y las características de los productos de unas órdenes: las que se pidieron o, si no llevaban, las guardadas. */
export async function orderLook(orders: readonly Order[]): Promise<(o: Order) => Look> {
  const lacking = orders.filter((o) => !o.photo_path || !hasLabSpecs(o.specs ?? {}));
  const look = await productLook(lacking.map((o) => o.product));
  return (o) => {
    const saved = look(o.product);
    return { image: orderPhotoUrl(o) ?? saved.image, specs: hasLabSpecs(o.specs ?? {}) ? o.specs ?? {} : saved.specs };
  };
}
