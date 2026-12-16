-- Archivo: /supabase/schema.sql
-- Esquema completo de Stocki: tablas, funciones, vista de catálogo, RLS,
-- Storage, datos semilla y el directorio (CRM) del admin. Ejecutar COMPLETO
-- en el editor SQL de Supabase.
-- El script es re-ejecutable: usa IF NOT EXISTS / OR REPLACE / DROP IF EXISTS.

-- ============================================================
-- 1. TABLAS
-- ============================================================

create table if not exists public.categories (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  slug       text not null unique,
  created_at timestamptz not null default now()
);

-- profiles extiende auth.users; el rol define los permisos de escritura.
create table if not exists public.profiles (
  id         uuid primary key references auth.users (id) on delete cascade,
  full_name  text,
  phone      text,
  role       text not null default 'buyer' check (role in ('buyer', 'seller', 'admin')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- seller_id es NULL solo en los productos semilla (catálogo "de la casa").
create table if not exists public.products (
  id               uuid primary key default gen_random_uuid(),
  seller_id        uuid references public.profiles (id) on delete set null,
  category_id      uuid references public.categories (id) on delete set null,
  title            text not null check (char_length(title) between 3 and 150),
  description      text not null default '',
  price            numeric(14, 2) not null check (price >= 0),
  cost_price       numeric(14, 2) check (cost_price >= 0),
  stock            integer not null default 0 check (stock >= 0),
  images           text[] not null default '{}',
  free_shipping    boolean not null default false,
  source           text not null default 'manual' check (source in ('manual', 'dropi')),
  dropi_product_id text,
  active           boolean not null default true,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

-- buyer_id es NULL en las compras de invitado (sin cuenta). Esas órdenes las
-- crea create_guest_order() y se consultan/pagan con un token secreto del que
-- aquí solo se guarda el hash SHA-256: quien lea la fila no puede usarlo.
create table if not exists public.orders (
  id               uuid primary key default gen_random_uuid(),
  buyer_id         uuid references public.profiles (id) on delete cascade,
  guest_token_hash text,
  status           text not null default 'pendiente'
                   check (status in ('pendiente', 'pagada', 'enviada', 'entregada', 'cancelada')),
  total            numeric(14, 2) not null check (total >= 0),
  shipping_address jsonb not null default '{}'::jsonb,
  payment_gateway  text check (payment_gateway in ('bold', 'mercadopago')),
  -- Resultado del despacho automático a Dropi (id de orden del proveedor, etc.)
  fulfillment      jsonb,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

-- Instalaciones previas a la compra de invitado: se adapta la tabla existente
alter table public.orders alter column buyer_id drop not null;
alter table public.orders add column if not exists guest_token_hash text;

-- Toda orden pertenece a una cuenta o tiene un token de invitado
alter table public.orders drop constraint if exists orders_buyer_or_guest;
alter table public.orders add constraint orders_buyer_or_guest
  check (buyer_id is not null or guest_token_hash is not null);

-- Snapshot de título/precio por ítem: el historial sobrevive a ediciones del
-- producto. seller_id habilita el futuro reparto de cobros por vendedor.
create table if not exists public.order_items (
  id         uuid primary key default gen_random_uuid(),
  order_id   uuid not null references public.orders (id) on delete cascade,
  product_id uuid references public.products (id) on delete set null,
  seller_id  uuid references public.profiles (id) on delete set null,
  title      text not null,
  unit_price numeric(14, 2) not null check (unit_price >= 0),
  quantity   integer not null check (quantity > 0),
  subtotal   numeric(14, 2) not null check (subtotal >= 0),
  created_at timestamptz not null default now()
);

create table if not exists public.payments (
  id                 uuid primary key default gen_random_uuid(),
  order_id           uuid not null references public.orders (id) on delete cascade,
  gateway            text not null check (gateway in ('bold', 'mercadopago')),
  external_reference text,
  amount             numeric(14, 2) not null default 0,
  status             text not null default 'pendiente'
                     check (status in ('pendiente', 'aprobado', 'rechazado', 'reembolsado')),
  webhook_payload    jsonb,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

-- Prevista para la etapa de cobros independientes por vendedor.
-- Antes de usarla en producción, cifrar credentials con Supabase Vault.
create table if not exists public.seller_payment_accounts (
  id          uuid primary key default gen_random_uuid(),
  seller_id   uuid not null references public.profiles (id) on delete cascade,
  gateway     text not null check (gateway in ('bold', 'mercadopago')),
  credentials jsonb not null default '{}'::jsonb,
  active      boolean not null default false,
  created_at  timestamptz not null default now(),
  unique (seller_id, gateway)
);

-- Carrito persistente del usuario autenticado (los invitados usan localStorage).
create table if not exists public.cart_items (
  user_id    uuid not null references public.profiles (id) on delete cascade,
  product_id uuid not null references public.products (id) on delete cascade,
  quantity   integer not null check (quantity > 0),
  primary key (user_id, product_id)
);

-- Índices para las rutas de consulta más frecuentes
create index if not exists idx_products_seller on public.products (seller_id);
create index if not exists idx_products_category on public.products (category_id);
create index if not exists idx_products_active on public.products (active);
create index if not exists idx_orders_buyer on public.orders (buyer_id);
create index if not exists idx_order_items_order on public.order_items (order_id);
create index if not exists idx_order_items_seller on public.order_items (seller_id);
create index if not exists idx_payments_order on public.payments (order_id);
create unique index if not exists idx_payments_gateway_ref
  on public.payments (gateway, external_reference)
  where external_reference is not null;

-- ============================================================
-- 2. FUNCIONES AUXILIARES
-- ============================================================

-- SECURITY DEFINER: consultan profiles/orders/order_items sin activar RLS,
-- lo que evita la recursión infinita entre políticas que se referencian.
create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin'
  );
$$;

create or replace function public.is_seller()
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role in ('seller', 'admin')
  );
$$;

create or replace function public.is_order_buyer(p_order_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.orders
    where id = p_order_id and buyer_id = auth.uid()
  );
$$;

-- Solo para el INSERT de order_items: la orden debe seguir pendiente y sin
-- ningún intento de pago registrado (evita inflar órdenes ya cobradas o en
-- proceso de cobro con ítems no pagados).
create or replace function public.is_pending_order_of_buyer(p_order_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.orders o
    where o.id = p_order_id
      and o.buyer_id = auth.uid()
      and o.status = 'pendiente'
      and not exists (select 1 from public.payments p where p.order_id = o.id)
  );
$$;

create or replace function public.is_seller_of_order(p_order_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.order_items
    where order_id = p_order_id and seller_id = auth.uid()
  );
$$;

-- updated_at automático
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_profiles_updated on public.profiles;
create trigger trg_profiles_updated before update on public.profiles
  for each row execute function public.set_updated_at();

drop trigger if exists trg_products_updated on public.products;
create trigger trg_products_updated before update on public.products
  for each row execute function public.set_updated_at();

drop trigger if exists trg_orders_updated on public.orders;
create trigger trg_orders_updated before update on public.orders
  for each row execute function public.set_updated_at();

drop trigger if exists trg_payments_updated on public.payments;
create trigger trg_payments_updated before update on public.payments
  for each row execute function public.set_updated_at();

-- Crea el perfil automáticamente al registrarse un usuario
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  insert into public.profiles (id, full_name)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', split_part(new.email, '@', 1))
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Regla de roles: un usuario solo puede subirse de buyer a seller; los demás
-- cambios exigen admin, secret key (service role) o el editor SQL del dashboard.
-- OJO: se compara session_user, NO current_user. Dentro de una función
-- SECURITY DEFINER current_user es siempre el dueño de la función (postgres),
-- así que con current_user esta regla dejaba pasar a cualquiera. session_user
-- es quien abrió la conexión: 'authenticator' para la API, 'postgres' para el
-- editor SQL.
create or replace function public.enforce_role_rules()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if new.role is distinct from old.role then
    if (select auth.role()) = 'service_role'
       or session_user in ('postgres', 'supabase_admin')
       or public.is_admin()
       or (old.role = 'buyer' and new.role = 'seller' and auth.uid() = old.id) then
      return new;
    end if;
    raise exception 'Cambio de rol no permitido';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_profiles_role_guard on public.profiles;
create trigger trg_profiles_role_guard before update on public.profiles
  for each row execute function public.enforce_role_rules();

-- Guarda de columnas y transiciones de orders: el comprador solo puede
-- cancelar (nunca tocar total/fulfillment/dirección tras crear la orden), y
-- nadie marca enviada/entregada sin pago confirmado.
create or replace function public.enforce_order_rules()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_privileged boolean;
begin
  -- session_user y no current_user: ver la nota en enforce_role_rules()
  v_privileged := (select auth.role()) = 'service_role'
                  or session_user in ('postgres', 'supabase_admin')
                  or public.is_admin();

  if not v_privileged then
    if new.total is distinct from old.total
       or new.buyer_id is distinct from old.buyer_id
       or new.guest_token_hash is distinct from old.guest_token_hash
       or new.fulfillment is distinct from old.fulfillment
       or new.shipping_address is distinct from old.shipping_address
       or new.payment_gateway is distinct from old.payment_gateway then
      raise exception 'Solo puedes cancelar tu orden; el resto de campos no se pueden modificar';
    end if;
  end if;

  if old.status = 'pendiente' and new.status in ('enviada', 'entregada') then
    raise exception 'La orden no puede marcarse % sin un pago confirmado', new.status;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_orders_guard on public.orders;
create trigger trg_orders_guard before update on public.orders
  for each row execute function public.enforce_order_rules();

-- Confirmación de pago: SOLO la invoca el webhook (secret key). Idempotente:
-- únicamente transiciona pendiente -> pagada y descuenta stock una sola vez.
create or replace function public.mark_order_paid(p_order_id uuid)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare
  v_item record;
begin
  -- Defensa en profundidad: los ítems deben cuadrar con el total cobrado;
  -- si alguien manipuló la orden, no se confirma nada.
  if (select coalesce(sum(subtotal), 0) from public.order_items where order_id = p_order_id)
     is distinct from (select total from public.orders where id = p_order_id) then
    raise warning 'mark_order_paid: total inconsistente para la orden %', p_order_id;
    return false;
  end if;

  update public.orders
  set status = 'pagada'
  where id = p_order_id and status = 'pendiente';

  if not found then
    return false;
  end if;

  for v_item in
    select product_id, quantity
    from public.order_items
    where order_id = p_order_id and product_id is not null
  loop
    update public.products
    set stock = greatest(stock - v_item.quantity, 0)
    where id = v_item.product_id;
  end loop;

  return true;
end;
$$;

revoke execute on function public.mark_order_paid(uuid) from public, anon, authenticated;
grant execute on function public.mark_order_paid(uuid) to service_role;

-- ------------------------------------------------------------
-- Compra de invitado (sin cuenta)
-- ------------------------------------------------------------
-- Un visitante sin sesión no puede escribir en orders (RLS exige buyer_id =
-- auth.uid()). Su orden la crea create_guest_order(), que valida todo en el
-- servidor y devuelve un token secreto; con ese token la consulta
-- (get_guest_order) y la paga (Edge Function payments-create).

create or replace function public.hash_guest_token(p_token text)
returns text
language sql immutable
as $$
  select encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex');
$$;

-- p_items: [{ "product_id": uuid, "quantity": n }]. Los precios, títulos y el
-- total salen SIEMPRE de products: lo que mande el navegador no se usa.
create or replace function public.create_guest_order(
  p_items    jsonb,
  p_shipping jsonb,
  p_gateway  text
)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_uuid_re  constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_shipping jsonb;
  v_line     record;
  v_lines    jsonb := '[]'::jsonb;
  v_total    numeric(14, 2) := 0;
  v_token    text;
  v_order_id uuid;
begin
  if p_gateway is null or p_gateway not in ('bold', 'mercadopago') then
    raise exception 'Selecciona un método de pago válido';
  end if;

  -- Datos de envío: solo las claves conocidas y recortadas (la llamada es
  -- anónima, así que no se guarda nada que no se espere).
  v_shipping := jsonb_build_object(
    'full_name',  btrim(coalesce(p_shipping ->> 'full_name', '')),
    'email',      lower(btrim(coalesce(p_shipping ->> 'email', ''))),
    'phone',      btrim(coalesce(p_shipping ->> 'phone', '')),
    'address',    btrim(coalesce(p_shipping ->> 'address', '')),
    'city',       btrim(coalesce(p_shipping ->> 'city', '')),
    'department', btrim(coalesce(p_shipping ->> 'department', '')),
    'notes',      btrim(coalesce(p_shipping ->> 'notes', ''))
  );
  if exists (
    select 1 from jsonb_each_text(v_shipping) as field
    where field.key <> 'notes' and field.value = ''
  ) then
    raise exception 'Completa todos los datos de envío';
  end if;
  if (v_shipping ->> 'email') !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
    raise exception 'Ingresa un correo electrónico válido';
  end if;
  if exists (
    select 1 from jsonb_each_text(v_shipping) as field
    where char_length(field.value) > 500
  ) then
    raise exception 'Uno de los datos de envío es demasiado largo';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'El carrito está vacío';
  end if;
  if jsonb_array_length(p_items) > 50 then
    raise exception 'Demasiados productos en una sola orden';
  end if;
  -- Se valida el formato ANTES de convertir a uuid/integer más abajo
  if exists (
    select 1 from jsonb_array_elements(p_items) as elem
    where coalesce(elem ->> 'product_id', '') !~* v_uuid_re
       or coalesce(elem ->> 'quantity', '') !~ '^[1-9][0-9]{0,3}$'
  ) then
    raise exception 'El carrito tiene un producto inválido';
  end if;

  for v_line in
    select requested.product_id, requested.quantity,
           p.id as found_id, p.title, p.price, p.stock, p.seller_id
    from (
      select (elem ->> 'product_id')::uuid as product_id,
             sum((elem ->> 'quantity')::integer)::integer as quantity
      from jsonb_array_elements(p_items) as elem
      group by 1
    ) as requested
    left join public.products p on p.id = requested.product_id and p.active
    order by requested.product_id
  loop
    if v_line.found_id is null then
      raise exception 'Un producto del carrito ya no está disponible';
    end if;
    if v_line.stock < v_line.quantity then
      raise exception 'Stock insuficiente para "%"', v_line.title;
    end if;
    v_total := v_total + v_line.price * v_line.quantity;
    -- Se guarda la línea tal como se validó: total e ítems salen del mismo dato
    v_lines := v_lines || jsonb_build_object(
      'product_id', v_line.product_id,
      'seller_id',  v_line.seller_id,
      'title',      v_line.title,
      'unit_price', v_line.price,
      'quantity',   v_line.quantity
    );
  end loop;

  -- 244 bits aleatorios (dos UUID v4); en la base solo queda su hash
  v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');

  insert into public.orders
    (buyer_id, guest_token_hash, status, total, shipping_address, payment_gateway)
  values
    (null, public.hash_guest_token(v_token), 'pendiente', v_total, v_shipping, p_gateway)
  returning id into v_order_id;

  insert into public.order_items
    (order_id, product_id, seller_id, title, unit_price, quantity, subtotal)
  select v_order_id,
         (line ->> 'product_id')::uuid,
         (line ->> 'seller_id')::uuid,
         line ->> 'title',
         (line ->> 'unit_price')::numeric,
         (line ->> 'quantity')::integer,
         (line ->> 'unit_price')::numeric * (line ->> 'quantity')::integer
  from jsonb_array_elements(v_lines) as line;

  return jsonb_build_object('id', v_order_id, 'access_token', v_token, 'total', v_total);
end;
$$;

-- Devuelve la orden de invitado (con sus ítems y el estado del último intento
-- de pago) solo si el token coincide; en cualquier otro caso devuelve NULL.
create or replace function public.get_guest_order(p_order_id uuid, p_token text)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object(
    'id', o.id,
    'status', o.status,
    'total', o.total,
    'payment_gateway', o.payment_gateway,
    'shipping_address', o.shipping_address,
    'created_at', o.created_at,
    'order_items', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', i.id, 'title', i.title, 'unit_price', i.unit_price,
          'quantity', i.quantity, 'subtotal', i.subtotal, 'product_id', i.product_id
        ) order by i.title, i.id
      )
      from public.order_items i
      where i.order_id = o.id
    ), '[]'::jsonb),
    'last_payment_status', (
      select p.status from public.payments p
      where p.order_id = o.id
      order by p.created_at desc
      limit 1
    )
  )
  from public.orders o
  where o.id = p_order_id
    and o.buyer_id is null
    and o.guest_token_hash = public.hash_guest_token(p_token);
$$;

revoke execute on function public.create_guest_order(jsonb, jsonb, text) from public;
revoke execute on function public.get_guest_order(uuid, text) from public;
grant execute on function public.create_guest_order(jsonb, jsonb, text) to anon, authenticated, service_role;
grant execute on function public.get_guest_order(uuid, text) to anon, authenticated, service_role;

-- ============================================================
-- 3. VISTA PÚBLICA DE CATÁLOGO
-- ============================================================
-- Vista con semántica DEFINER (intencional, pese al aviso del linter):
-- expone SOLO columnas seguras de productos activos + nombre del vendedor.
-- Así cost_price y dropi_product_id nunca llegan al navegador de terceros.

create or replace view public.catalog_products as
select
  p.id,
  p.title,
  p.description,
  p.price,
  p.stock,
  p.images,
  p.free_shipping,
  p.source,
  p.category_id,
  c.name  as category_name,
  c.slug  as category_slug,
  p.seller_id,
  coalesce(pr.full_name, 'Stocki') as seller_name,
  p.created_at
from public.products p
left join public.categories c on c.id = p.category_id
left join public.profiles pr on pr.id = p.seller_id
where p.active = true;

grant select on public.catalog_products to anon, authenticated;

-- ============================================================
-- 4. ROW LEVEL SECURITY
-- ============================================================

alter table public.categories enable row level security;
alter table public.profiles enable row level security;
alter table public.products enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.payments enable row level security;
alter table public.seller_payment_accounts enable row level security;
alter table public.cart_items enable row level security;

-- --- categories: lectura pública, escritura solo admin
drop policy if exists "categories_public_read" on public.categories;
create policy "categories_public_read" on public.categories
  for select using (true);

drop policy if exists "categories_admin_write" on public.categories;
create policy "categories_admin_write" on public.categories
  for all using (public.is_admin()) with check (public.is_admin());

-- --- profiles: cada quien ve/edita el suyo; admin todo
drop policy if exists "profiles_select_own_or_admin" on public.profiles;
create policy "profiles_select_own_or_admin" on public.profiles
  for select using (id = auth.uid() or public.is_admin());

drop policy if exists "profiles_update_own_or_admin" on public.profiles;
create policy "profiles_update_own_or_admin" on public.profiles
  for update using (id = auth.uid() or public.is_admin())
  with check (id = auth.uid() or public.is_admin());

-- --- products: la navegación pública usa la vista catalog_products.
--     El acceso directo a la tabla es solo del dueño o del admin.
drop policy if exists "products_select_owner_or_admin" on public.products;
create policy "products_select_owner_or_admin" on public.products
  for select using (seller_id = auth.uid() or public.is_admin());

drop policy if exists "products_insert_seller" on public.products;
create policy "products_insert_seller" on public.products
  for insert with check (seller_id = auth.uid() and public.is_seller());

drop policy if exists "products_update_owner_or_admin" on public.products;
create policy "products_update_owner_or_admin" on public.products
  for update using (seller_id = auth.uid() or public.is_admin())
  with check (seller_id = auth.uid() or public.is_admin());

drop policy if exists "products_delete_owner_or_admin" on public.products;
create policy "products_delete_owner_or_admin" on public.products
  for delete using (seller_id = auth.uid() or public.is_admin());

-- --- orders
drop policy if exists "orders_select_involved" on public.orders;
create policy "orders_select_involved" on public.orders
  for select using (
    buyer_id = auth.uid()
    or public.is_admin()
    or public.is_seller_of_order(id)
  );

drop policy if exists "orders_insert_buyer_pending" on public.orders;
create policy "orders_insert_buyer_pending" on public.orders
  for insert with check (
    buyer_id = auth.uid() and status = 'pendiente' and fulfillment is null
  );

-- El comprador solo puede cancelar una orden aún pendiente
drop policy if exists "orders_update_buyer_cancel" on public.orders;
create policy "orders_update_buyer_cancel" on public.orders
  for update using (buyer_id = auth.uid() and status = 'pendiente')
  with check (buyer_id = auth.uid() and status in ('pendiente', 'cancelada'));

drop policy if exists "orders_update_admin" on public.orders;
create policy "orders_update_admin" on public.orders
  for update using (public.is_admin()) with check (public.is_admin());

-- --- order_items
drop policy if exists "order_items_select_involved" on public.order_items;
create policy "order_items_select_involved" on public.order_items
  for select using (
    seller_id = auth.uid()
    or public.is_admin()
    or public.is_order_buyer(order_id)
  );

-- El ítem debe pertenecer a una orden pendiente del comprador SIN pagos en
-- curso, y su seller_id debe coincidir con el dueño real del producto
-- (validado vía la vista, que no está sujeta al RLS de products).
-- Nota: order_items.seller_id va calificado; sin calificar se resolvería
-- contra cp.seller_id y la comparación sería una tautología.
drop policy if exists "order_items_insert_buyer" on public.order_items;
create policy "order_items_insert_buyer" on public.order_items
  for insert with check (
    public.is_pending_order_of_buyer(order_id)
    and exists (
      select 1 from public.catalog_products cp
      where cp.id = product_id
        and cp.seller_id is not distinct from order_items.seller_id
    )
  );

-- --- payments: solo lectura para el comprador involucrado y el admin.
--     Sin políticas de escritura: únicamente la secret key (webhooks) escribe.
drop policy if exists "payments_select_involved" on public.payments;
create policy "payments_select_involved" on public.payments
  for select using (public.is_admin() or public.is_order_buyer(order_id));

-- --- seller_payment_accounts: cada vendedor gestiona la suya; admin todo
drop policy if exists "spa_select_owner_or_admin" on public.seller_payment_accounts;
create policy "spa_select_owner_or_admin" on public.seller_payment_accounts
  for select using (seller_id = auth.uid() or public.is_admin());

drop policy if exists "spa_insert_owner" on public.seller_payment_accounts;
create policy "spa_insert_owner" on public.seller_payment_accounts
  for insert with check (seller_id = auth.uid() and public.is_seller());

drop policy if exists "spa_update_owner_or_admin" on public.seller_payment_accounts;
create policy "spa_update_owner_or_admin" on public.seller_payment_accounts
  for update using (seller_id = auth.uid() or public.is_admin())
  with check (seller_id = auth.uid() or public.is_admin());

drop policy if exists "spa_delete_owner_or_admin" on public.seller_payment_accounts;
create policy "spa_delete_owner_or_admin" on public.seller_payment_accounts
  for delete using (seller_id = auth.uid() or public.is_admin());

-- --- cart_items: estrictamente personal
drop policy if exists "cart_items_all_own" on public.cart_items;
create policy "cart_items_all_own" on public.cart_items
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ============================================================
-- 5. STORAGE: bucket product-images
-- ============================================================
-- Lectura pública; escritura solo para vendedores dentro de su carpeta
-- (la ruta de cada archivo empieza por su auth.uid()).

insert into storage.buckets (id, name, public)
values ('product-images', 'product-images', true)
on conflict (id) do update set public = true;

drop policy if exists "stocki_product_images_read" on storage.objects;
create policy "stocki_product_images_read" on storage.objects
  for select using (bucket_id = 'product-images');

drop policy if exists "stocki_product_images_insert" on storage.objects;
create policy "stocki_product_images_insert" on storage.objects
  for insert to authenticated with check (
    bucket_id = 'product-images'
    and public.is_seller()
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "stocki_product_images_update" on storage.objects;
create policy "stocki_product_images_update" on storage.objects
  for update to authenticated using (
    bucket_id = 'product-images'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "stocki_product_images_delete" on storage.objects;
create policy "stocki_product_images_delete" on storage.objects
  for delete to authenticated using (
    bucket_id = 'product-images'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- ============================================================
-- 6. DATOS SEMILLA (4 categorías, 7 productos de Instagram)
-- ============================================================
-- Catálogo de la casa publicado en Instagram (@stocki.col). Todos empiezan
-- AGOTADOS (stock 0, precio 0): la web muestra "Agotado" en lugar del precio.
-- Una base que ya tenía los productos de demostración se migra con
-- supabase/catalogo-instagram.sql (mismos productos).

insert into public.categories (name, slug) values
  ('Tecnología', 'tecnologia'),
  ('Hogar', 'hogar'),
  ('Belleza y cuidado personal', 'belleza-cuidado-personal'),
  ('Vehículos', 'vehiculos')
on conflict (slug) do nothing;

do $$
begin
  if not exists (select 1 from public.products) then
    insert into public.products
      (title, description, category_id, price, stock, images, free_shipping, created_at)
    select
      v.title,
      v.description,
      c.id,
      0,
      0,
      v.images,
      false,
      now() - make_interval(secs => v.orden)
    from (values
  (1, 'Cesto para ropa sucia de 2 compartimentos',
   'Cesto organizador con dos compartimentos (Dark Laundry / Light Laundry) para separar la ropa oscura de la clara desde que te la quitas. Estructura metálica en X, bolsa de tela y asas para llevarlo hasta la lavadora.',
   'hogar',
   array['https://stocki.site/assets/products/ig-cesto-ropa-1.webp',
         'https://stocki.site/assets/products/ig-cesto-ropa-2.webp',
         'https://stocki.site/assets/products/ig-cesto-ropa-3.webp']),
  (2, 'Kit de herramientas para el hogar con maletín',
   'Kit completo para reparaciones de la casa en un maletín compacto: martillo, alicate, alicate de punta, llave ajustable, nivel, flexómetro de 3 m, pelacables, destornillador con puntas intercambiables, destornilladores de precisión, llaves hexagonales, bisturí y tornillos con chazos.',
   'hogar',
   array['https://stocki.site/assets/products/ig-kit-herramientas-1.webp',
         'https://stocki.site/assets/products/ig-kit-herramientas-2.webp',
         'https://stocki.site/assets/products/ig-kit-herramientas-3.webp']),
  (3, 'Limpiador eléctrico de brochas de maquillaje',
   'Lava tus brochas de maquillaje sin esfuerzo: ponlas en la tapa, agrega agua con jabón y enciende el limpiador con un toque. Las brochas giran dentro del vaso y quedan limpias, lo que también ayuda a cuidar tu piel.',
   'belleza-cuidado-personal',
   array['https://stocki.site/assets/products/ig-limpiador-brochas-1.webp',
         'https://stocki.site/assets/products/ig-limpiador-brochas-2.webp',
         'https://stocki.site/assets/products/ig-limpiador-brochas-3.webp']),
  (4, 'Cinturón térmico para cólicos menstruales',
   'Cinturón con almohadilla de calor y masaje para aliviar los cólicos menstruales. Se maneja con dos botones en el frente y su correa se ajusta a la cintura para que puedas seguir con tu día.',
   'belleza-cuidado-personal',
   array['https://stocki.site/assets/products/ig-cinturon-colicos-1.webp',
         'https://stocki.site/assets/products/ig-cinturon-colicos-2.webp',
         'https://stocki.site/assets/products/ig-cinturon-colicos-3.webp']),
  (5, 'Licuadora portátil tipo botella',
   'Licuadora portátil en forma de botella para preparar jugos, batidos y smoothies donde estés. Vaso transparente, tapa con correa para llevarla y cuchillas de cuatro aspas. Colores: morado, azul y rosado.',
   'hogar',
   array['https://stocki.site/assets/products/ig-licuadora-portatil-1.webp',
         'https://stocki.site/assets/products/ig-licuadora-portatil-2.webp',
         'https://stocki.site/assets/products/ig-licuadora-portatil-3.webp']),
  (6, 'AirPods 3 – Audífonos inalámbricos',
   'Audífonos inalámbricos AirPods 3 con estuche de carga. Se conectan por Bluetooth a tu celular para escuchar música y contestar llamadas.',
   'tecnologia',
   array['https://stocki.site/assets/products/ig-airpods-3-1.webp',
         'https://stocki.site/assets/products/ig-airpods-3-2.webp',
         'https://stocki.site/assets/products/ig-airpods-3-3.webp']),
  (7, 'Luz LED ojo de ángel de alta potencia para moto',
   'Exploradora LED tipo ojo de ángel para moto: doble foco LED de alta potencia rodeado por un aro de luz. Ilumina mejor tu camino y le da un estilo único a tu moto.',
   'vehiculos',
   array['https://stocki.site/assets/products/ig-ojo-de-angel-1.webp',
         'https://stocki.site/assets/products/ig-ojo-de-angel-2.webp',
         'https://stocki.site/assets/products/ig-ojo-de-angel-3.webp'])
    ) as v(orden, title, description, category_slug, images)
    join public.categories c on c.slug = v.category_slug;
  end if;
end $$;

-- Las fotos de demostración se alojan en el propio sitio (/assets/products).
-- Antes apuntaban a picsum.photos, un servicio externo que dejó de responder:
-- esto corrige las filas que aún guarden esas URL (se puede re-ejecutar).
update public.products
set images = array(
  select regexp_replace(
           listed.url,
           '^https://picsum\.photos/seed/((stocki|dropi)-[a-z0-9-]+)/.*$',
           'https://stocki.site/assets/products/\1.webp')
  from unnest(images) with ordinality as listed(url, orden)
  order by listed.orden
)
where array_to_string(images, ' ') like '%https://picsum.photos/seed/%';

-- ============================================================
-- 7. DIRECTORIO (CRM) DEL ADMIN
-- ============================================================
-- Contactos comerciales del dueño (clientes, proveedores y compradores),
-- el estado de cada relación y su bitácora. Solo los ve el admin.
-- Mismo bloque que supabase/directorio.sql, que sirve para agregarlo a una
-- base que ya existía: si cambias uno, cambia el otro.

-- --- Tablas

-- Rubros de los contactos (gorras, belleza, suplementos…). Son distintos de
-- las categorías públicas de la tienda y solo los ve el admin.
create table if not exists public.crm_categories (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (char_length(btrim(name)) between 2 and 60),
  slug       text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  created_at timestamptz not null default now()
);

-- kind: quién es (cliente, proveedor o comprador).
-- status: en qué vas con él; cada cambio queda en crm_activities.
-- phones: números normalizados (+57…); la página arma los enlaces de WhatsApp.
create table if not exists public.crm_contacts (
  id              uuid primary key default gen_random_uuid(),
  kind            text not null default 'proveedor'
                  check (kind in ('cliente', 'proveedor', 'comprador')),
  status          text not null default 'por_contactar'
                  check (status in ('por_contactar', 'contactado', 'interesado', 'negociando',
                                    'activo', 'en_pausa', 'descartado')),
  priority        text not null default 'media' check (priority in ('alta', 'media', 'baja')),
  business_name   text not null check (char_length(btrim(business_name)) between 2 and 120),
  legal_name      text not null default '' check (char_length(legal_name) <= 160),
  contact_name    text not null default '' check (char_length(contact_name) <= 120),
  contact_role    text not null default '' check (char_length(contact_role) <= 120),
  description     text not null default '' check (char_length(description) <= 2000),
  phones          text[] not null default '{}' check (cardinality(phones) <= 10),
  email           text not null default '' check (char_length(email) <= 160),
  website         text not null default '' check (char_length(website) <= 300),
  instagram       text not null default '' check (char_length(instagram) <= 300),
  facebook        text not null default '' check (char_length(facebook) <= 300),
  tiktok          text not null default '' check (char_length(tiktok) <= 300),
  address         text not null default '' check (char_length(address) <= 300),
  mall            text not null default '' check (char_length(mall) <= 160),
  unit            text not null default '' check (char_length(unit) <= 120),
  sector          text not null default '' check (char_length(sector) <= 120),
  city            text not null default 'Bogotá D.C.' check (char_length(city) <= 120),
  tags            text[] not null default '{}' check (cardinality(tags) <= 30),
  source          text not null default '' check (char_length(source) <= 300),
  next_step       text not null default '' check (char_length(next_step) <= 300),
  follow_up_on    date check (follow_up_on between date '2000-01-01' and date '2099-12-31'),
  notes           text not null default '' check (char_length(notes) <= 10000),
  last_contact_at timestamptz,
  created_by      uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create table if not exists public.crm_contact_categories (
  contact_id  uuid not null references public.crm_contacts (id) on delete cascade,
  category_id uuid not null references public.crm_categories (id) on delete cascade,
  primary key (contact_id, category_id)
);

-- Bitácora: notas, llamadas, visitas… y los cambios de estado (kind 'estado',
-- los escribe el trigger de abajo).
create table if not exists public.crm_activities (
  id         uuid primary key default gen_random_uuid(),
  contact_id uuid not null references public.crm_contacts (id) on delete cascade,
  kind       text not null default 'nota'
             check (kind in ('nota', 'llamada', 'whatsapp', 'visita', 'correo', 'reunion', 'estado')),
  body       text not null default '' check (char_length(body) <= 4000),
  old_status text,
  new_status text,
  author_id  uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);

create index if not exists idx_crm_contacts_kind on public.crm_contacts (kind);
create index if not exists idx_crm_contacts_status on public.crm_contacts (status);
create index if not exists idx_crm_contact_categories_category on public.crm_contact_categories (category_id);
create index if not exists idx_crm_activities_contact on public.crm_activities (contact_id, created_at desc);

-- --- Triggers

drop trigger if exists trg_crm_contacts_updated on public.crm_contacts;
create trigger trg_crm_contacts_updated before update on public.crm_contacts
  for each row execute function public.set_updated_at();

-- Cada cambio de estado queda en la bitácora con el antes y el después
create or replace function public.crm_log_status_change()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.status is distinct from old.status then
    insert into public.crm_activities (contact_id, kind, old_status, new_status)
    values (new.id, 'estado', old.status, new.status);
  end if;
  return new;
end;
$$;

drop trigger if exists trg_crm_contacts_status on public.crm_contacts;
create trigger trg_crm_contacts_status after update of status on public.crm_contacts
  for each row execute function public.crm_log_status_change();

-- "Último contacto" = la llamada, WhatsApp, visita, correo o reunión más
-- reciente de la bitácora. Se recalcula al registrar, corregir o borrar una
-- (las notas y los cambios de estado no cuentan como contacto). Un reintento
-- de la página puede corregir el tipo de una entrada ya guardada (UPDATE).
create or replace function public.crm_sync_last_contact()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_kinds constant text[] := array['llamada', 'whatsapp', 'visita', 'correo', 'reunion'];
  v_ids   uuid[] := '{}';
  v_id    uuid;
  v_last  timestamptz;
begin
  if tg_op in ('DELETE', 'UPDATE') then
    if old.kind = any (v_kinds) then
      v_ids := array_append(v_ids, old.contact_id);
    end if;
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    if new.kind = any (v_kinds) then
      v_ids := array_append(v_ids, new.contact_id);
    end if;
  end if;

  foreach v_id in array v_ids loop
    select max(a.created_at) into v_last
    from public.crm_activities a
    where a.contact_id = v_id
      and a.kind = any (v_kinds);

    update public.crm_contacts
    set last_contact_at = v_last
    where id = v_id
      and last_contact_at is distinct from v_last;
  end loop;
  return null;
end;
$$;

drop trigger if exists trg_crm_activities_last_contact on public.crm_activities;
create trigger trg_crm_activities_last_contact after insert or delete or update of kind, contact_id on public.crm_activities
  for each row execute function public.crm_sync_last_contact();

-- --- Seguridad: todo el directorio es solo del admin

alter table public.crm_categories enable row level security;
alter table public.crm_contacts enable row level security;
alter table public.crm_contact_categories enable row level security;
alter table public.crm_activities enable row level security;

-- Sin sesión no hay acceso ni siquiera a la tabla; con sesión, RLS deja
-- pasar únicamente al admin.
revoke all on public.crm_categories, public.crm_contacts,
              public.crm_contact_categories, public.crm_activities from anon;
grant select, insert, update, delete on public.crm_categories, public.crm_contacts,
              public.crm_contact_categories, public.crm_activities to authenticated, service_role;

drop policy if exists "crm_categories_admin_all" on public.crm_categories;
create policy "crm_categories_admin_all" on public.crm_categories
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "crm_contacts_admin_all" on public.crm_contacts;
create policy "crm_contacts_admin_all" on public.crm_contacts
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "crm_contact_categories_admin_all" on public.crm_contact_categories;
create policy "crm_contact_categories_admin_all" on public.crm_contact_categories
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "crm_activities_admin_all" on public.crm_activities;
create policy "crm_activities_admin_all" on public.crm_activities
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- ============================================================
-- 8. POST-INSTALACIÓN (manual)
-- ============================================================
-- Tras registrar tu usuario en la web, conviértelo en admin y reclama los
-- productos semilla ejecutando (reemplaza el correo):
--
--   update public.profiles set role = 'admin'
--   where id = (select id from auth.users where email = 'TU_CORREO_ADMIN');
--
--   update public.products set seller_id =
--     (select id from auth.users where email = 'TU_CORREO_ADMIN')
--   where seller_id is null;
