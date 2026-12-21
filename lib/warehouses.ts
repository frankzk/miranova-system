// La bodega que despacha cada pedido. Drop lo informa por orden (`hasBoxfulProducts`, que la base guarda en
// orders.warehouse): el producto sale de la bodega de Drop o de la dirección propia del proveedor (en
// El Salvador, la Bodega de Alex). El nombre visible sale de Compras › Traslados › Bodegas: la bodega del
// país marcada con ese tipo («En Drop despacha»); sin ninguna, o con varias, el nombre genérico.

import { countryByCode } from "./countries.ts";

export const WAREHOUSES = [
  // el id es el que manda Drop; para nosotros es la bodega de Drop
  { id: "boxful", label: "Bodega Drop", hint: "Pedidos de productos guardados en la bodega de Drop" },
  { id: "vendor", label: "Bodega propia", hint: "Pedidos de productos guardados en la dirección del proveedor" },
] as const;
export type Warehouse = (typeof WAREHOUSES)[number]["id"];
export const isWarehouse = (v: unknown): v is Warehouse => WAREHOUSES.some((w) => w.id === v);

export type WarehousePoint = { name: string; country: string; active: boolean; drop_warehouse?: string | null };

/**
 * Nombre de la bodega que despacha ese tipo de pedido. Con país, la de ese país; sin país (todas las
 * cuentas juntas), solo si hay una sola bodega de ese tipo. Si no se puede saber cuál es, el genérico.
 */
export function warehouseLabel(points: readonly WarehousePoint[], warehouse: string | null | undefined, country?: string | null): string | null {
  if (!isWarehouse(warehouse)) return null;
  const own = points.filter((p) => p.active && p.drop_warehouse === warehouse && (!country || p.country === country));
  return own.length === 1 ? own[0].name : WAREHOUSES.find((w) => w.id === warehouse)!.label;
}

/**
 * Nombre de la bodega en un país, siempre con algo que la distinga: la de ese país marcada con ese tipo o,
 * sin una sola, el genérico con el país ("Bodega Drop Honduras").
 */
export function warehouseName(points: readonly WarehousePoint[], warehouse: Warehouse | null, country: string): string {
  const countryName = countryByCode(country)?.name ?? country;
  if (!warehouse) return `Bodega sin identificar ${countryName}`;
  const own = points.filter((p) => p.active && p.drop_warehouse === warehouse && p.country === country);
  return own.length === 1 ? own[0].name : `${WAREHOUSES.find((w) => w.id === warehouse)!.label} ${countryName}`;
}
