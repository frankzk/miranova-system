-- El producto se define antes de decidir cómo se atiende, y una orden de producción puede llevar varios productos.
--   request_products.kind:  cómo se hace un producto nuevo: 'lab' (lo produce el laboratorio) o 'import' (se importa);
--                           null = todavía no se define (o ya existe y está vinculado con el de Drop).
--   request_products.specs: sus características (contenido, frasco, etiqueta, colores, vencimiento, descripción…).
--   lab_purchases: una orden con varios productos es una fila por producto con el mismo group_id; line es su número.
--     request_type / requested_by: tipo de solicitud y quién la pidió · store_name: tienda, si es exclusivo de una
--     product_id, specs, photo_path: el producto y sus características tal como se pidieron en esa orden
--     confirmed_at / confirmed_by: cuándo la confirmó el laboratorio (desde ahí un cambio va en una orden nueva)
-- Solo agrega columnas: las órdenes y los productos que ya existen quedan igual.

set lock_timeout = '5s';

alter table public.request_products
  add column if not exists kind  text,
  add column if not exists specs jsonb not null default '{}'::jsonb;

do $$ begin
  alter table public.request_products add constraint request_products_kind_check check (kind in ('lab', 'import'));
exception when duplicate_object then null;
end $$;

alter table public.lab_purchases
  add column if not exists group_id     uuid,
  add column if not exists line         integer not null default 1,
  add column if not exists request_type text,
  add column if not exists requested_by text,
  add column if not exists store_name   text,
  add column if not exists product_id   uuid references public.request_products(id) on delete set null,
  add column if not exists specs        jsonb not null default '{}'::jsonb,
  add column if not exists photo_path   text,
  add column if not exists confirmed_at timestamptz,
  add column if not exists confirmed_by uuid references public.app_users(id) on delete set null;

do $$ begin
  alter table public.lab_purchases add constraint lab_purchases_line_check check (line > 0);
exception when duplicate_object then null;
end $$;

create index if not exists lab_purchases_group_idx on public.lab_purchases (group_id) where group_id is not null;
create index if not exists lab_purchases_product_idx on public.lab_purchases (product_id) where product_id is not null;
