-- Devoluciones pendientes: lo que dice el rastreo propio de Xpress (lib/tracking-xpress.ts). Drop no informa la
-- devolución hasta que la bodega la registra; Xpress sí dice cuándo empezó el regreso y cuándo la entregó.
--   carrier_returns: una fila por pedido revisado, sin datos del cliente final.
--     token: código del enlace público de Xpress de esa guía (null: la guía no tiene rastreo).
--     return_requested_at + returned_at: devuelta. returned_at solo: marca de antes, no prueba nada.
--   returns_to_track(limit): las guías que toca revisar, las más atrasadas primero.
--   pending_returns: igual que antes, con `track` en cada fila (null si no se ha revisado).

set lock_timeout = '5s';

create table if not exists public.carrier_returns (
  order_id            uuid primary key references public.orders(id) on delete cascade,
  account_id          uuid not null references public.accounts(id) on delete cascade,
  tracking_number     text not null,
  token               text,
  status              text,
  status_at           timestamptz,
  return_requested_at timestamptz,
  returned_at         timestamptz,
  return_place        text,
  checked_at          timestamptz not null default now(),
  error               text
);
create index if not exists carrier_returns_account_idx on public.carrier_returns (account_id);
alter table public.carrier_returns enable row level security;

-- Cada cuánto: 12 horas; 6 si la última vez falló; 3 días si la guía no tiene rastreo o el pedido es de hace más
-- de 60 días. La que ya consta devuelta (con sus dos pasos) no se vuelve a mirar.
create or replace function public.returns_to_track(p_limit integer default 80)
returns table (order_id uuid, account_id uuid, tracking_number text, token text)
language sql stable
set search_path = public
as $$
  select o.id, o.account_id, o.tracking_number, case when t.tracking_number = o.tracking_number then t.token end
  from orders o
  join accounts a on a.id = o.account_id and a.enabled
  left join carrier_returns t on t.order_id = o.id
  where o.status_code in ('7', '8') and lower(btrim(o.carrier)) = 'xpress' and o.tracking_number ~ '^[0-9]{5,12}$'
    and o.ordered_at > now() - interval '180 days'
    and (
      t.order_id is null
      or t.tracking_number <> o.tracking_number
      or ((t.return_requested_at is null or t.returned_at is null)
        and t.checked_at < now() - case
          when t.error is not null then interval '6 hours'
          when t.token is null or o.ordered_at < now() - interval '60 days' then interval '3 days'
          else interval '12 hours' end)
    )
    and exists (select 1 from stock_movements m where m.account_id = o.account_id and m.order_number = o.external_id and m.reason in ('ORDER_DISPATCH', 'DISPATCH'))
    and not exists (select 1 from stock_movements m where m.account_id = o.account_id and m.order_number = o.external_id and m.reason = 'ORDER_RETURN')
  order by t.checked_at nulls first, o.ordered_at desc
  limit greatest(0, least(p_limit, 500));
$$;

revoke all on function public.returns_to_track(integer) from public, anon, authenticated;
grant execute on function public.returns_to_track(integer) to service_role;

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
        'track', (
          select jsonb_build_object('status', t.status, 'status_at', t.status_at, 'return_requested_at', t.return_requested_at,
            'returned_at', t.returned_at, 'return_place', t.return_place, 'checked_at', t.checked_at)
          from carrier_returns t where t.order_id = f.id and t.tracking_number = f.tracking_number
        ),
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
