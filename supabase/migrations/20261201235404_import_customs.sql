-- Aduana de cada importación: el paso del trámite en que va (lo actualiza quien lo hace, con el permiso
-- "Importaciones: aduana") y los comprobantes de sus dos pagos: impuestos y servicios o traslado.
alter table public.imports
  add column if not exists customs_stage text,
  add column if not exists customs_at timestamptz;

alter table public.imports drop constraint if exists imports_customs_stage_check;
alter table public.imports add constraint imports_customs_stage_check
  check (customs_stage is null or customs_stage in (
    'notified', 'docs_sent', 'duca_ok', 'tax_due', 'tax_paid', 'selective', 'released', 'nationalized'
  ));

alter table public.import_documents drop constraint if exists import_documents_kind_check;
alter table public.import_documents add constraint import_documents_kind_check
  check (kind in ('invoice', 'proforma', 'payment', 'tracking', 'packing', 'customs', 'customs_tax', 'customs_fee', 'photo', 'other'));
