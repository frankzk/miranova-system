-- Usuarios de bodega: externos (Mario, Alex, Kris, Majo…) que entran al panel solo a registrar lo que
-- llega a su bodega en los traslados, con conteo y foto de evidencia.
--   app_users.point_ids:            las bodegas (transfer_points) donde ese usuario registra llegadas. Solo
--                                   cuenta con el permiso "bodega" (lib/permissions.ts).
--   transfer_documents.dest_id:     a qué bodega pertenece una foto de evidencia de la llegada (null: el
--                                   documento es del traslado entero, como el manifiesto).
--   transfer_arrivals.stocked_at:   cuándo Miranova ingresó ese inventario en Drop. Hasta entonces la bodega
--                                   puede corregir su conteo; después, solo Miranova.
-- También pasa "Bodega de Moi" a llamarse "Altamira" (el laboratorio), como se le dice en la operación.

set lock_timeout = '5s';

alter table public.app_users add column if not exists point_ids uuid[] not null default '{}';

alter table public.transfer_documents add column if not exists dest_id uuid references public.transfer_points(id) on delete set null;
create index if not exists transfer_documents_dest_idx on public.transfer_documents (transfer_id, dest_id) where dest_id is not null;

alter table public.transfer_arrivals add column if not exists stocked_at timestamptz;
alter table public.transfer_arrivals add column if not exists stocked_by uuid references public.app_users(id) on delete set null;

update public.transfer_points set name = 'Altamira', updated_at = now() where code = 'moi_gt' and name = 'Bodega de Moi';
