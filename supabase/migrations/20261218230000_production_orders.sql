-- Órdenes de producción con el laboratorio (Altamira). La compra a laboratorio (lab_purchases) pasa a ser la
-- orden: lleva su código, el laboratorio que la produce, la respuesta de viabilidad y sus entregas parciales.
--   lab_purchases.code: OP-2026-001… (las compras de antes no tienen)
--   lab_purchases.lab_point_id: la bodega del laboratorio (un punto de traslados); sus usuarios ven la orden
--   lab_purchases.viability: pending (sin respuesta) · yes · no; la anota Miranova, con nota y fecha prometida
--   lab_deliveries: cada entrega del laboratorio (unidades, cortesía, lote, cajas) y a qué bodega va. Las que van
--     a Guatemala las recibe esa bodega aquí mismo (received_*); las directas a otro país crean un traslado
--     (transfer_id) y se reciben como cualquier traslado.
--   lab_documents: ficha técnica de la orden (spec), fotos de las cajas de una entrega (boxes) y fotos de
--     evidencia de su recepción (evidence). Los archivos van al bucket transfer-files, bajo el id de la orden.
--   lab_events: historial de la orden.

set lock_timeout = '5s';

alter table public.lab_purchases
  add column if not exists code           text,
  add column if not exists lab_point_id   uuid references public.transfer_points(id) on delete set null,
  add column if not exists viability      text not null default 'pending',
  add column if not exists viability_note text,
  add column if not exists viability_at   timestamptz,
  add column if not exists viability_by   uuid references public.app_users(id) on delete set null,
  add column if not exists promised_at    date;

do $$ begin
  alter table public.lab_purchases add constraint lab_purchases_viability_check check (viability in ('pending', 'yes', 'no'));
exception when duplicate_object then null;
end $$;

create unique index if not exists lab_purchases_code_key on public.lab_purchases (code) where code is not null;

alter table public.lab_purchases drop constraint if exists lab_purchases_status_check;
alter table public.lab_purchases add constraint lab_purchases_status_check
  check (status in ('requested', 'in_progress', 'transit', 'arrived', 'cancelled'));

create table if not exists public.lab_deliveries (
  id                 uuid primary key default gen_random_uuid(),
  purchase_id        uuid not null references public.lab_purchases(id) on delete cascade,
  number             integer not null check (number > 0),
  qty                integer not null check (qty > 0),
  courtesy_qty       integer not null default 0 check (courtesy_qty >= 0),
  lot                text not null,
  boxes              integer not null check (boxes > 0),
  expires_on         date,
  dest_point_id      uuid not null references public.transfer_points(id),
  dispatched_at      date not null,
  eta                date,
  carrier            text,
  note               text,
  transfer_id        uuid references public.transfers(id) on delete set null,
  created_by         uuid references public.app_users(id) on delete set null,
  created_at         timestamptz not null default now(),
  received_at        date,
  received_qty       integer check (received_qty >= 0),
  damaged_qty        integer not null default 0 check (damaged_qty >= 0),
  courtesy_received  integer not null default 0 check (courtesy_received >= 0),
  received_note      text,
  received_by        uuid references public.app_users(id) on delete set null,
  received_logged_at timestamptz,
  stocked_at         timestamptz,
  stocked_by         uuid references public.app_users(id) on delete set null,
  unique (purchase_id, number),
  check (received_qty is null or damaged_qty <= received_qty)
);
create index if not exists lab_deliveries_dest_idx on public.lab_deliveries (dest_point_id);
create index if not exists lab_deliveries_transfer_idx on public.lab_deliveries (transfer_id) where transfer_id is not null;
alter table public.lab_deliveries enable row level security;

create table if not exists public.lab_documents (
  id           uuid primary key default gen_random_uuid(),
  purchase_id  uuid not null references public.lab_purchases(id) on delete cascade,
  delivery_id  uuid references public.lab_deliveries(id) on delete cascade,
  kind         text not null check (kind in ('spec', 'boxes', 'evidence')),
  storage_path text not null unique,
  filename     text,
  content_type text not null,
  size_bytes   bigint,
  uploaded_by  uuid references public.app_users(id) on delete set null,
  created_at   timestamptz not null default now()
);
create index if not exists lab_documents_purchase_idx on public.lab_documents (purchase_id);
create index if not exists lab_documents_delivery_idx on public.lab_documents (delivery_id) where delivery_id is not null;
alter table public.lab_documents enable row level security;

create table if not exists public.lab_events (
  id          uuid primary key default gen_random_uuid(),
  purchase_id uuid not null references public.lab_purchases(id) on delete cascade,
  note        text not null,
  by_user     uuid references public.app_users(id) on delete set null,
  at          timestamptz not null default now()
);
create index if not exists lab_events_purchase_idx on public.lab_events (purchase_id, at desc);
alter table public.lab_events enable row level security;
