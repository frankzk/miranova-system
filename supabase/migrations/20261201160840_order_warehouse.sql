-- La bodega que despacha cada pedido, como columna propia. Drop lo dice en cada orden
-- (`hasBoxfulProducts`): el producto está guardado en Boxful o en la dirección propia del proveedor.
-- En El Salvador son dos bodegas (Boxful y la de Alex) y hay que separar los pedidos por despachar de
-- cada una; en los demás países todo sale de Boxful. En los últimos 60 días ninguna orden mezcla
-- productos de las dos bodegas, así que el dato de la orden basta.
--   orders.warehouse: 'boxful' | 'vendor' (dirección propia) | null si la plataforma no lo informa.
--   transfer_points.drop_warehouse: qué pedidos de Drop despacha esa bodega; le da nombre a la bodega
--     de cada pedido en Órdenes y en su Excel (lib/warehouses.ts).
-- Como orders.store_id (0040), la columna se calcula del `raw`: agregarla reescribe la tabla una vez.

set lock_timeout = '5s';

alter table public.orders add column if not exists warehouse text
  generated always as (case raw->>'hasBoxfulProducts' when 'true' then 'boxful' when 'false' then 'vendor' end) stored;

alter table public.transfer_points add column if not exists drop_warehouse text
  check (drop_warehouse in ('boxful', 'vendor'));

update public.transfer_points set drop_warehouse = 'vendor' where code = 'alex_sv' and drop_warehouse is null;
update public.transfer_points set drop_warehouse = 'boxful' where code in ('boxful_sv', 'boxful_gt') and drop_warehouse is null;
