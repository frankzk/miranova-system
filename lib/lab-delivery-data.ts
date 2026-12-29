import "server-only";
import type { LabDeliveryLine } from "@/components/lab-delivery";
import { sameOrder } from "./lab-purchases";
import { orderLook } from "./product-look";
import { deliveryPlan, specMissing } from "./production";
import { listOrders, type Order } from "./production-data";
import { orderDestinations } from "./request-supply-data";
import type { TransferPoint } from "./transfers";

// Lo que el laboratorio puede mandar en una entrega: todos los productos de la orden que faltan y, si quedó algo por
// reponer de otra orden, también eso.

/** De otras órdenes del mismo laboratorio, las que tienen algo por reponer: se puede mandar junto con esta. */
export async function owedElsewhere(order: Pick<Order, "id" | "group_id" | "lab_point_id">, all?: readonly Order[]): Promise<Order[]> {
  const list = all ?? (await listOrders());
  return list.filter((o) => o.id !== order.id && !(order.group_id && o.group_id === order.group_id) && o.lab_point_id === order.lab_point_id && o.status !== "cancelled" && !specMissing(o.has_spec)
    && o.progress.to_replace > 0 && o.progress.pending === o.progress.to_replace);
}

/** Los productos para el formulario de una entrega, con lo que va a cada destino ya propuesto. */
export async function deliveryLines(order: Order, points: readonly TransferPoint[]): Promise<LabDeliveryLine[]> {
  const all = await listOrders();
  const group = sameOrder(all, order).filter((o) => o.status !== "cancelled" && o.progress.pending > 0);
  const extra = await owedElsewhere(order, all);
  const look = await orderLook([...group, ...extra]);
  return Promise.all([...group, ...extra].map(async (o): Promise<LabDeliveryLine> => ({
    id: o.id, code: o.code ?? "Orden", product: o.product, image: look(o).image, plan: deliveryPlan(o, await orderDestinations(o, points)), to_replace: o.progress.to_replace, extra: extra.includes(o),
  })));
}
