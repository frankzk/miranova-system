-- Compras › Traslados: lo que cuesta cada traslado (flete del transportista, trámites de frontera…),
-- para saber el costo real por unidad puesta en el país. Cada línea con su moneda; se pasa a dólares
-- con el tipo de cambio de la plataforma y se reparte entre las unidades del traslado.

set lock_timeout = '5s';

create table if not exists public.transfer_costs (
  id          uuid primary key default gen_random_uuid(),
  transfer_id uuid not null references public.transfers(id) on delete cascade,
  label       text not null check (length(btrim(label)) between 1 and 80),
  amount      numeric(14,2) not null check (amount > 0),
  currency    text not null default 'USD' check (currency in ('USD', 'GTQ', 'HNL', 'CRC')),
  created_by  uuid references public.app_users(id) on delete set null,
  created_at  timestamptz not null default now()
);
create index if not exists transfer_costs_transfer_idx on public.transfer_costs (transfer_id);

alter table public.transfer_costs enable row level security;
