-- Devoluciones pendientes: pedidos «No entregado» cuyo producto salió de la bodega (hay salida en los
-- movimientos de inventario de Drop) y no ha vuelto (no hay ORDER_RETURN de esa orden). Es la lista para
-- reclamarle a la paquetera que devuelva cada paquete.
--   rows:    una fila por pedido pendiente, sin datos del cliente final (el reclamo va por guía).
--   typical: cuánto tardan en volver las devoluciones de cada cuenta y bodega (mediana y percentil 90 de
--            los últimos 90 días): el plazo normal contra el que se mide cada pendiente (lib/returns.ts).
--   unknown: por cuenta, los no entregados sin ningún movimiento de inventario guardado (el historial
--            de ese producto empieza después del pedido): no se puede saber si volvieron.
-- La fecha de «No entregado» sale de la línea de tiempo de la orden. Requiere orders.warehouse.

create or replace function public.pending_returns(p_account uuid default null)
returns jsonb
language sql stable
set search_path = public
as $$
  with failed as (
    select o.id, o.account_id, o.external_id, o.dropshipper, o.carrier, o.tracking_number, o.tracking_url, o.warehouse, o.ordered_at,
      coalesce((
        select min((e->>'occurredAt')::timestamptz)
        from jsonb_array_elements(case when jsonb_typeof(o.raw->'orderInfo'->'statusTimeline') = 'array' then o.raw->'orderInfo'->'statusTimeline' else '[]'::jsonb end) e
        where e->>'status' in ('7', '8')
      ), o.updated_at) as failed_at,
      mv.dispatched, mv.returned_at
    from orders o
    left join lateral (
      select bool_or(m.reason in ('ORDER_DISPATCH', 'DISPATCH')) as dispatched,
        min(m.occurred_at) filter (where m.reason = 'ORDER_RETURN') as returned_at
      from stock_movements m
      where m.account_id = o.account_id and m.order_number = o.external_id
    ) mv on true
    where o.status_code in ('7', '8') and (p_account is null or o.account_id = p_account)
  ),
  typical as (
    select account_id, warehouse, count(*)::int as n,
      round((percentile_cont(0.5) within group (order by extract(epoch from (returned_at - failed_at)) / 86400))::numeric, 1) as p50,
      round((percentile_cont(0.9) within group (order by extract(epoch from (returned_at - failed_at)) / 86400))::numeric, 1) as p90
    from failed
    where returned_at >= failed_at and failed_at > now() - interval '90 days'
    group by account_id, warehouse
  )
  select jsonb_build_object(
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', f.id, 'account_id', f.account_id, 'external_id', f.external_id, 'dropshipper', f.dropshipper, 'carrier', f.carrier,
        'tracking_number', f.tracking_number, 'tracking_url', f.tracking_url, 'warehouse', f.warehouse, 'ordered_at', f.ordered_at,
        'failed_at', f.failed_at,
        'items', coalesce((select jsonb_agg(jsonb_build_object('name', i.product_name, 'qty', i.quantity) order by i.position) from order_items i where i.order_id = f.id), '[]'::jsonb)
      ) order by f.failed_at)
      from failed f where f.returned_at is null and f.dispatched
    ), '[]'::jsonb),
    'typical', coalesce((select jsonb_agg(to_jsonb(t)) from typical t), '[]'::jsonb),
    'unknown', coalesce((
      select jsonb_object_agg(u.account_id, u.n)
      from (select account_id, count(*)::int as n from failed where returned_at is null and dispatched is not true group by account_id) u
    ), '{}'::jsonb)
  );
$$;

revoke all on function public.pending_returns(uuid) from public, anon, authenticated;
grant execute on function public.pending_returns(uuid) to service_role;
