-- Candado de envío de los traslados: para marcar uno como enviado hace falta el manifiesto, lo que costó con
-- su comprobante, la fecha estimada de llegada y una foto de la carga.
--   transfer_documents.kind: se agregan "cargo" (foto de la carga al salir) y "cost" (comprobante de un costo).
--   transfer_costs.document_id: el comprobante de esa línea de costo (un documento "cost" del mismo traslado).

set lock_timeout = '5s';

alter table public.transfer_documents drop constraint if exists transfer_documents_kind_check;
alter table public.transfer_documents add constraint transfer_documents_kind_check check (kind in ('manifest', 'photo', 'other', 'cargo', 'cost'));

alter table public.transfer_costs add column if not exists document_id uuid references public.transfer_documents(id) on delete set null;
