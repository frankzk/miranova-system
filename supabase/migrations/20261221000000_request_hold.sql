-- Solicitudes: estado "En espera" con su motivo. Es para lo que todavía no se puede atender (el proveedor no puede
-- producirlo por ahora, se busca envase, falta un requerimiento, el producto está en testeo): no se descarta, se
-- retoma cuando se resuelva. Solo amplía la regla y agrega dos columnas vacías: no cambia ninguna solicitud.
set local lock_timeout = '5s';

alter table public.store_requests drop constraint if exists store_requests_status_check;
alter table public.store_requests add constraint store_requests_status_check
  check (status in ('pending', 'lab_requested', 'gt_received', 'in_progress', 'dest_verified', 'done', 'on_hold', 'dropped'));

alter table public.store_requests add column if not exists hold_reason text;
alter table public.store_requests add column if not exists hold_note text;
alter table public.store_requests drop constraint if exists store_requests_hold_reason_check;
alter table public.store_requests add constraint store_requests_hold_reason_check
  check (hold_reason is null or hold_reason in ('supplier', 'packaging', 'requirement', 'testing', 'other'));
