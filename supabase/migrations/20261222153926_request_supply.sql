-- Solicitudes: cómo se atiende cada producto pedido, y la unión real con lo que lo cubre. Hasta ahora una solicitud
-- se relacionaba con su orden de producción solo porque el nombre del producto se parecía. Una fila por producto de
-- la solicitud: se produce con el laboratorio (con su orden), se importa (con su importación) o ya está todo en
-- Guatemala. `hub_units` son las que ya había en Guatemala y `units` las que cubre la orden o la importación: se
-- produce o se importa solo lo que falta, se junta todo en Guatemala y recién ahí sale el traslado.
-- Tabla nueva: no cambia ninguna solicitud, orden ni importación que ya exista.
set local lock_timeout = '5s';

create table if not exists public.request_supply (
  id              uuid primary key default gen_random_uuid(),
  request_id      uuid not null references public.store_requests(id) on delete cascade,
  product_key     text not null,                        -- nombre del producto sin mayúsculas ni tildes
  mode            text not null check (mode in ('lab', 'import', 'stock')),
  lab_purchase_id uuid references public.lab_purchases(id) on delete cascade,
  import_id       uuid references public.imports(id) on delete cascade,
  hub_units       integer not null default 0 check (hub_units >= 0),
  units           integer not null default 0 check (units >= 0),
  decided_by      uuid references public.app_users(id) on delete set null,
  decided_at      timestamptz not null default now(),
  unique (request_id, product_key),
  check ((mode = 'lab') = (lab_purchase_id is not null)),
  check ((mode = 'import') = (import_id is not null)),
  check ((mode = 'stock') = (units = 0))
);
create index if not exists request_supply_lab_idx on public.request_supply (lab_purchase_id) where lab_purchase_id is not null;
create index if not exists request_supply_import_idx on public.request_supply (import_id) where import_id is not null;

alter table public.request_supply enable row level security;
