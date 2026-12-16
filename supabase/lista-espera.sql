-- Archivo: /supabase/lista-espera.sql
-- Lista de espera de la portada (pre-lanzamiento): tiendas y ecommerce que
-- quieren entrar en la primera tanda. Ejecutar COMPLETO en el editor SQL de
-- Supabase, después de schema.sql (usa public.is_admin()). Se puede re-ejecutar.
--
-- Seguridad:
--   - Cualquier visitante puede inscribirse, pero no leer, editar ni borrar
--     inscripciones (las suyas tampoco). Solo el admin las lee.
--   - El visitante solo escribe los campos del formulario: id y fecha los pone
--     la base. Cada campo tiene límites de largo y el contacto debe ser un
--     correo o un teléfono.
--   - Sin la casilla de autorización de datos (Ley 1581) no se guarda nada.
-- Los inscritos se ven en Supabase: Table Editor > lista_espera.

create table if not exists public.lista_espera (
  id             uuid primary key default gen_random_uuid(),
  nombre         text not null check (char_length(btrim(nombre)) between 2 and 120),
  tienda         text not null check (char_length(btrim(tienda)) between 2 and 160),
  ciudad         text not null check (char_length(btrim(ciudad)) between 2 and 80),
  -- Correo (algo@dominio.algo) o teléfono (7 a 15 dígitos, con o sin +, espacios o guiones)
  contacto       text not null check (
                   char_length(contacto) <= 160
                   and (
                     contacto ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
                     or (contacto ~ '^[+0-9 ()-]+$'
                         and char_length(regexp_replace(contacto, '[^0-9]', '', 'g')) between 7 and 15)
                   )
                 ),
  interes        text not null check (interes in ('mayor', 'conectar', 'ambas')),
  autoriza_datos boolean not null check (autoriza_datos),
  created_at     timestamptz not null default now()
);

comment on table public.lista_espera is
  'Lista de espera de la portada. interes: mayor = comprar por mayor, conectar = conectar su tienda, ambas.';

create index if not exists idx_lista_espera_created on public.lista_espera (created_at desc);

alter table public.lista_espera enable row level security;

-- Permisos de tabla explícitos (RLS decide además qué filas)
revoke all on public.lista_espera from anon, authenticated;
grant insert (nombre, tienda, ciudad, contacto, interes, autoriza_datos)
  on public.lista_espera to anon, authenticated;
grant select on public.lista_espera to authenticated;
grant all on public.lista_espera to service_role;

drop policy if exists "lista_espera_insert_publico" on public.lista_espera;
create policy "lista_espera_insert_publico" on public.lista_espera
  for insert to anon, authenticated with check (autoriza_datos);

drop policy if exists "lista_espera_admin_lee" on public.lista_espera;
create policy "lista_espera_admin_lee" on public.lista_espera
  for select to authenticated using (public.is_admin());
