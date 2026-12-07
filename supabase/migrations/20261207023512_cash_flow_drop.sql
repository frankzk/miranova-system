-- Flujo de caja: lo que Drop pagó cada día en cada cuenta (desde p_from, en la moneda de la cuenta y en
-- su zona horaria) y lo que todavía no se cobra, para lo que viene:
--   unpaid:          entregado y sin pagar.
--   flight:          por despachar, en ruta o con novedad, de pedidos de los últimos 30 días.
--   stale:           lo mismo de pedidos de hace más de 30 días (probablemente detenido).
--   delivered/failed: pedidos de hace 7 a 60 días entregados y no entregados (tasa de entrega).
-- Los montos son vendor_net: lo que Drop le paga al proveedor (ya sin su comisión ni el fulfillment).

set lock_timeout = '5s';

create or replace function public.cash_flow_drop(p_from date)
returns jsonb
language sql
stable
set search_path = public
as $$
  with f as (
    select f.account_id, f.grp, coalesce(f.paid, false) as paid, f.paid_at, f.ordered_at, f.vendor_net, a.timezone
    from public.order_facts f join public.accounts a on a.id = f.account_id
    where not coalesce(a.catalog_only, false)
  )
  select jsonb_build_object(
    'paid', coalesce((
      select jsonb_agg(jsonb_build_object('d', d, 'a', account_id, 'n', n, 'v', v))
      from (
        select (paid_at at time zone timezone)::date as d, account_id, count(*) as n, round(sum(coalesce(vendor_net, 0)), 2) as v
        from f where paid and paid_at >= p_from - interval '1 day'
        group by 1, 2
      ) r where d >= p_from), '[]'::jsonb),
    'open', coalesce((
      select jsonb_agg(o) from (
        select jsonb_build_object(
          'a', account_id,
          'unpaid', round(coalesce(sum(vendor_net) filter (where grp = 'delivered' and not paid), 0), 2),
          'unpaid_n', count(*) filter (where grp = 'delivered' and not paid),
          'flight', round(coalesce(sum(vendor_net) filter (where grp in ('dispatch', 'transit', 'problem') and ordered_at >= now() - interval '30 days'), 0), 2),
          'flight_n', count(*) filter (where grp in ('dispatch', 'transit', 'problem') and ordered_at >= now() - interval '30 days'),
          'stale', round(coalesce(sum(vendor_net) filter (where grp in ('dispatch', 'transit', 'problem') and ordered_at < now() - interval '30 days'), 0), 2),
          'stale_n', count(*) filter (where grp in ('dispatch', 'transit', 'problem') and ordered_at < now() - interval '30 days'),
          'delivered', count(*) filter (where grp = 'delivered' and ordered_at between now() - interval '60 days' and now() - interval '7 days'),
          'failed', count(*) filter (where grp = 'failed' and ordered_at between now() - interval '60 days' and now() - interval '7 days')) as o
        from f group by account_id) s), '[]'::jsonb)
  )
$$;

revoke all on function public.cash_flow_drop(date) from public, anon, authenticated;
grant execute on function public.cash_flow_drop(date) to service_role;
