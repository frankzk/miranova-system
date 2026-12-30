-- La cortesía de una entrega del laboratorio se reparte entre los países desde que se registra: la de Honduras va con lo
-- directo y la de El Salvador pasa por Guatemala sin contarse, igual que lo pedido.
--   lab_deliveries.through_courtesy: de courtesy_qty, las unidades que siguen a El Salvador sin contarse en Guatemala.
-- No cambia ni borra nada de lo que ya está guardado.

set lock_timeout = '5s';

alter table public.lab_deliveries
  add column if not exists through_courtesy integer not null default 0;
