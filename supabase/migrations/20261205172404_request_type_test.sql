-- Tipo de solicitud "Testeo" ('test'): una tienda o un cliente potencial pide unas unidades para
-- probar el producto antes de pedirlo en firme. Solo amplía los valores admitidos; nada cambia en
-- las solicitudes que ya existen.

set lock_timeout = '5s';

alter table public.store_requests drop constraint if exists store_requests_request_type_check;
alter table public.store_requests add constraint store_requests_request_type_check
  check (request_type in ('product', 'test', 'maquila', 'development'));
