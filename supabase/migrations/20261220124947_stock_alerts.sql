-- Alertas de inventario: la etapa previa de Solicitudes (lib/stock-alerts.ts).
--
-- Cada sincronización calcula qué productos de Drop venden fuerte y no tienen existencia (más lo que viene) para
-- esperar una reposición. Cada uno queda aquí como una alerta abierta, con la foto del cálculo, hasta que alguien
-- la confirma (pasa a ser una solicitud a nombre de Miranova) o la descarta con un motivo. Una alerta descartada no
-- vuelve a salir hasta que el producto reciba inventario y se quede corto otra vez.

create table if not exists public.stock_alerts (
  id                  uuid primary key default gen_random_uuid(),
  account_id          uuid not null references public.accounts(id) on delete cascade,
  product_external_id text not null,
  product_name        text not null,
  country             text not null,
  status              text not null default 'open' check (status in ('open', 'confirmed', 'dismissed', 'resolved')),
  urgency             text not null check (urgency in ('very_urgent', 'urgent')),
  -- la foto del cálculo: ritmo, existencia, lo que viene, punto de alerta, traslado y pedido sugeridos
  data                jsonb not null default '{}'::jsonb,
  first_seen_at       timestamptz not null default now(),
  last_seen_at        timestamptz not null default now(),
  -- avisos de las muy urgentes: el correo inmediato y la última repetición
  notified_at         timestamptz,
  reminded_at         timestamptz,
  -- al confirmarla: la solicitud que nació de la alerta
  request_id          uuid references public.store_requests(id) on delete set null,
  -- quién la confirmó o la descartó y cuándo (o cuándo se resolvió sola)
  closed_at           timestamptz,
  closed_by           uuid references public.app_users(id) on delete set null,
  dismiss_reason      text
);

-- una sola alerta abierta por producto de Drop
create unique index if not exists stock_alerts_open on public.stock_alerts (account_id, product_external_id) where status = 'open';
create index if not exists stock_alerts_recent on public.stock_alerts (status, first_seen_at desc);

alter table public.stock_alerts enable row level security;

-- De dónde viene cada producto cuando no lo dice su historial: laboratorio (15 días) o importación (30).
-- Los días se pueden fijar por producto en product_lead_times.
create table if not exists public.product_origins (
  account_id          uuid not null references public.accounts(id) on delete cascade,
  product_external_id text not null,
  origin              text not null check (origin in ('lab', 'import')),
  updated_by          uuid references public.app_users(id) on delete set null,
  updated_at          timestamptz not null default now(),
  primary key (account_id, product_external_id)
);

alter table public.product_origins enable row level security;
