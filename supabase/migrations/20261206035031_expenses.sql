-- Rentabilidad › Gastos: los gastos del negocio que no son costo del producto (sueldos, publicidad,
-- bodega, software, contador…), para el estado de resultados mensual.
--   spent_on:  día del gasto; si se repite, el mes desde el que cuenta.
--   recurring: se repite cada mes (un sueldo, un alquiler) hasta el mes de `ends_on` (null = sigue).
--   currency:  moneda en que se pagó; se pasa a dólares con el tipo de cambio de la plataforma.
--   country:   país al que corresponde (HN, GT, SV, CR…); null = general, de todo el negocio.

set lock_timeout = '5s';

create table if not exists public.expenses (
  id          uuid primary key default gen_random_uuid(),
  spent_on    date not null,
  category    text not null check (category in ('payroll', 'ads', 'rent', 'logistics', 'software', 'services', 'taxes', 'bank', 'other')),
  description text not null check (length(btrim(description)) between 1 and 160),
  amount      numeric(14,2) not null check (amount > 0),
  currency    text not null default 'USD' check (currency in ('USD', 'GTQ', 'HNL', 'CRC')),
  country     text check (country is null or country ~ '^[A-Z]{2}$'),
  recurring   boolean not null default false,
  ends_on     date,
  notes       text,
  created_by  uuid references public.app_users(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint expenses_ends_after_start check (ends_on is null or ends_on >= spent_on),
  constraint expenses_ends_only_recurring check (recurring or ends_on is null)
);
create index if not exists expenses_spent_on_idx on public.expenses (spent_on desc);

alter table public.expenses enable row level security;
