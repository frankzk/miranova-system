-- Avisos de direcciones incompletas a cada tienda por su grupo de WhatsApp, antes de que la paquetera recoja
-- el pedido (lib/address-notices.ts).
--   address_notice_batches: cada aviso armado para un grupo (pedidos y texto) y cuándo se marcó enviado.
--   address_notices: pedidos ya avisados, para no repetirlos.

set lock_timeout = '5s';

create table if not exists public.address_notice_batches (
  id          text primary key,                                 -- hash del grupo y sus pedidos
  group_key   text not null,                                    -- "c:<contacto>" o "s:<cuenta>|<tienda>"
  contact_id  uuid references public.store_contacts(id) on delete set null,
  title       text not null,
  order_ids   uuid[] not null,
  message     text not null,
  created_at  timestamptz not null default now(),
  sent_at     timestamptz,
  sent_via    text check (sent_via in ('mcp', 'panel')),
  sent_by     text                                              -- nombre de la llave o del usuario
);
create index if not exists address_notice_batches_contact_idx on public.address_notice_batches (contact_id);

create table if not exists public.address_notices (
  order_id  uuid primary key references public.orders(id) on delete cascade,
  sent_at   timestamptz not null default now(),
  batch_id  text references public.address_notice_batches(id) on delete set null
);
create index if not exists address_notices_sent_idx on public.address_notices (sent_at desc);
create index if not exists address_notices_batch_idx on public.address_notices (batch_id);

-- Solo el backend (service role) accede.
alter table public.address_notice_batches enable row level security;
alter table public.address_notices        enable row level security;
