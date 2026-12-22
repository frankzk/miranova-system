-- Alertas de inventario: un tercer nivel, "Por agotarse" (low), para los productos que no venden lo suficiente para una
-- alerta pero a las tiendas les queda para pocos días (lib/stock-alerts.ts). Solo amplía la regla: no cambia ninguna
-- alerta guardada.
set local lock_timeout = '5s';

alter table public.stock_alerts drop constraint if exists stock_alerts_urgency_check;
alter table public.stock_alerts add constraint stock_alerts_urgency_check check (urgency in ('very_urgent', 'urgent', 'low'));
