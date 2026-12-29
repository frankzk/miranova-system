-- Lo que pidió el equipo en «Observaciones de las pruebas del sistema v1»:
--   lab_deliveries.through_qty: de esa entrega, las unidades que siguen a El Salvador sin contarse en Guatemala.
--   lab_deliveries.partial_reason: por qué el laboratorio entregó menos de lo pedido.
--   lab_deliveries.landed_at: cuándo avisó la bodega que ya le llegó (antes de contarla).
--   lab_deliveries.late_arrival: llegó después de las 3 pm, así que se cuenta al día siguiente.
--   lab_deliveries.counted_on: el día en que se contó (la llegada sigue en received_at).
--   lab_deliveries.replace_mode: qué se hace con lo que faltó o llegó dañado: reponerlo ya (now), en la siguiente
--     orden (next) o no cobrarlo ni producirlo (waived). Sin decidir, null.
-- No cambia ni borra nada de lo que ya está guardado.

set lock_timeout = '5s';

alter table public.lab_deliveries
  add column if not exists through_qty    integer not null default 0,
  add column if not exists partial_reason text,
  add column if not exists landed_at      timestamptz,
  add column if not exists late_arrival   boolean not null default false,
  add column if not exists counted_on     date,
  add column if not exists replace_mode   text check (replace_mode in ('now', 'next', 'waived')),
  add column if not exists replace_by     uuid references public.app_users(id) on delete set null,
  add column if not exists replace_at     timestamptz;
