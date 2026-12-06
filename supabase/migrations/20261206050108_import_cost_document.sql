-- Importaciones: el costo de nacionalización que se registra al subir su comprobante ("Pago de impuestos"
-- o "Pago de servicios / traslado") queda ligado a ese documento. Si se borra el comprobante, se va su costo.

set lock_timeout = '5s';

alter table public.import_costs
  add column if not exists document_id uuid references public.import_documents(id) on delete cascade;
create index if not exists import_costs_document_idx on public.import_costs (document_id) where document_id is not null;
