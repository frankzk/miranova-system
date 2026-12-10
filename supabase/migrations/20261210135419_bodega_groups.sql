-- Grupos de WhatsApp para los mensajes que el panel (o un asistente como GrokBot) manda a cada equipo:
--   bodega_groups:         el grupo de cada bodega (equipo operativo de Boxful o la bodega propia) para el reporte
--                          de Órdenes › Despachos a bodegas. `key` es país-bodega de lib/dispatch-report.ts
--                          ("SV-vendor" = Bodega de Alex, "HN-boxful" = Boxful Honduras).
--   dispatch_report_sends: cada reporte de despachos marcado enviado (a mano o por el asistente).
--   store_contacts.whatsapp_group_name: el nombre del grupo de soporte con cada tienda, tal cual se ve en WhatsApp.

set lock_timeout = '5s';

create table if not exists public.bodega_groups (
  key         text primary key check (key ~ '^[A-Z]{2}-(boxful|vendor|none)$'),
  group_name  text check (group_name is null or length(btrim(group_name)) between 1 and 120),
  group_url   text,                     -- https://chat.whatsapp.com/<código>
  group_code  text,                     -- el <código>
  email       text,                     -- correo del equipo de la bodega (opcional)
  updated_at  timestamptz not null default now(),
  updated_by  text                      -- nombre del usuario
);

alter table public.bodega_groups enable row level security;
revoke all on public.bodega_groups from public, anon, authenticated;
grant all on public.bodega_groups to service_role;

create table if not exists public.dispatch_report_sends (
  id          uuid primary key default gen_random_uuid(),
  bodega_key  text not null,
  bodega_name text not null,
  orders      integer not null default 0 check (orders >= 0),
  sent_at     timestamptz not null default now(),
  sent_via    text not null check (sent_via in ('mcp', 'panel')),
  sent_by     text                      -- nombre de la llave del asistente o del usuario
);

create index if not exists dispatch_report_sends_key_idx on public.dispatch_report_sends (bodega_key, sent_at desc);

alter table public.dispatch_report_sends enable row level security;
revoke all on public.dispatch_report_sends from public, anon, authenticated;
grant all on public.dispatch_report_sends to service_role;

alter table public.store_contacts add column if not exists whatsapp_group_name text
  check (whatsapp_group_name is null or length(btrim(whatsapp_group_name)) between 1 and 120);
