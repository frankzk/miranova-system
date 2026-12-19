-- Entrada del inventario en Drop. Cuando una bodega cuenta lo que recibió, Miranova ingresa esas unidades en
-- Drop; el panel lo comprueba solo con las entradas de mercadería que registra Drop (stock_movements) y avisa
-- si a las 2 horas de recibido todavía no aparecen (lib/drop-entry.ts).
--   transfer_arrivals.drop_seen_at / drop_units:  cuándo registró Drop la entrada de lo que recibió esa bodega
--                                                 y de cuántas unidades. Lo anota la sincronización; al verla,
--                                                 también marca la llegada como ingresada (stocked_at).
--   lab_deliveries.drop_seen_at / drop_units:     lo mismo para las entregas del laboratorio que recibe la
--                                                 bodega de Guatemala.
--   drop_entry_notices:                           recepciones de las que ya se mandó el correo de las 2 horas
--                                                 (una sola vez por recepción). key: "tr:<traslado>:<bodega>",
--                                                 "lab:<entrega>" o "imp:<importación>".
-- Solo agrega: no cambia nada de lo que ya existe.

set lock_timeout = '5s';

alter table public.transfer_arrivals add column if not exists drop_seen_at timestamptz;
alter table public.transfer_arrivals add column if not exists drop_units integer;

alter table public.lab_deliveries add column if not exists drop_seen_at timestamptz;
alter table public.lab_deliveries add column if not exists drop_units integer;

create table if not exists public.drop_entry_notices (
  key     text primary key check (char_length(key) between 1 and 200),
  sent_at timestamptz not null default now()
);

-- igual que las demás tablas del panel: solo entra el servidor con la llave de servicio
alter table public.drop_entry_notices enable row level security;
