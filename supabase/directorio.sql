-- Archivo: /supabase/directorio.sql
-- Directorio (CRM) del administrador: clientes, proveedores y compradores
-- potenciales, con el estado de la relación y la bitácora de cada contacto.
-- Ejecutar COMPLETO en el editor SQL de Supabase (después de schema.sql).
-- Es re-ejecutable (IF NOT EXISTS / OR REPLACE / DROP IF EXISTS) y no toca
-- ninguna otra tabla. schema.sql trae este mismo bloque (sección 7) para las
-- instalaciones nuevas: si cambias uno, cambia el otro.
--
-- Los contactos NO se guardan en el repositorio (es público): se crean desde
-- la página /directorio o con un script privado que no se versiona.

-- ============================================================
-- Tablas
-- ============================================================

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

-- ============================================================
-- Triggers
-- ============================================================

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

-- ============================================================
-- Seguridad: todo el directorio es solo del admin
-- ============================================================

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
