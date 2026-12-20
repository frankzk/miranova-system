-- Equivalencias entre países confirmadas a mano (lib/coverage.ts): con qué producto de Drop Guatemala se une un
-- producto de otro país cuando no se llaman igual. hub_external_id vacío: alguien marcó que no tiene equivalente.
-- Sirve para que una alerta de inventario sepa si Guatemala tiene ese producto para mandarlo.

create table if not exists public.product_links (
  account_id          uuid not null references public.accounts(id) on delete cascade,
  product_external_id text not null,
  hub_external_id     text,
  decided_by          uuid references public.app_users(id) on delete set null,
  decided_at          timestamptz not null default now(),
  primary key (account_id, product_external_id)
);

alter table public.product_links enable row level security;
