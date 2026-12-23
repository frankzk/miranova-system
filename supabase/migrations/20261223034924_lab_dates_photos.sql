-- Lo que pidió el equipo después de probar con Altamira y con la bodega de Guatemala:
--   lab_purchases.promised_first / promised_reason / promised_moved_at: el laboratorio puede cambiar la entrega
--     prometida; queda la fecha que había puesto Miranova, por qué la cambió y cuándo.
--   lab_documents.kind: una entrega lleva la foto de la caja abierta (box_open) y la de la caja sellada con su rótulo
--     (box_sealed). Las fotos de antes siguen como 'boxes'.
--   lab_documents.storage_path: una misma foto puede ser la evidencia de varias entregas contadas a la vez.
--   store_requests.closed_with: las entradas a Drop con las que se cerró una solicitud, para no usar una dos veces.
--   transfer_items.courtesy_qty: de las unidades de esa línea, cuántas son de cortesía, para verlas aparte y en el total.
-- No cambia ni borra nada de lo que ya está guardado.

set lock_timeout = '5s';

alter table public.lab_purchases
  add column if not exists promised_first    date,
  add column if not exists promised_reason   text,
  add column if not exists promised_moved_at timestamptz;

alter table public.lab_documents drop constraint if exists lab_documents_kind_check;
alter table public.lab_documents add constraint lab_documents_kind_check check (kind in ('spec', 'boxes', 'box_open', 'box_sealed', 'evidence'));

alter table public.lab_documents drop constraint if exists lab_documents_storage_path_key;
create unique index if not exists lab_documents_path_delivery_idx
  on public.lab_documents (storage_path, coalesce(delivery_id, '00000000-0000-0000-0000-000000000000'::uuid));

alter table public.store_requests add column if not exists closed_with jsonb;

alter table public.transfer_items add column if not exists courtesy_qty integer not null default 0;
