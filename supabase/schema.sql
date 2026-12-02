-- Diario de Obra · Supabase + Clerk (Third-Party Auth)
--
-- Antes de ejecutar este archivo:
-- 1) Clerk Dashboard → setup/supabase → activa la integración y copia el dominio.
-- 2) Supabase Dashboard → Authentication → Sign In / Providers → Clerk → pega el dominio.
-- 3) Ejecuta este SQL completo.
--
-- Los IDs de usuario son los de Clerk (texto, p. ej. user_xxx), no UUID de auth.users.
-- La primera cuenta que entre quedará como jefe de obra si no existe ningún jefe.
-- También puedes promover manualmente:
--   update public.profiles set role = 'admin' where username = 'jefe';

create extension if not exists pgcrypto;

-- ID del usuario autenticado en Clerk.
create or replace function public.clerk_user_id()
returns text language sql stable as $$
  select nullif(auth.jwt() ->> 'sub', '')
$$;

create or replace function public.jwt_username()
returns text language sql stable as $$
  select coalesce(auth.jwt() ->> 'preferred_username', auth.jwt() ->> 'username', '')
$$;

create or replace function public.jwt_full_name()
returns text language sql stable as $$
  select coalesce(
    nullif(trim(concat_ws(' ', auth.jwt() ->> 'given_name', auth.jwt() ->> 'family_name')), ''),
    nullif(auth.jwt() ->> 'name', ''),
    nullif(auth.jwt() ->> 'preferred_username', ''),
    ''
  )
$$;

revoke all on function public.clerk_user_id() from public;
revoke all on function public.jwt_username() from public;
revoke all on function public.jwt_full_name() from public;
grant execute on function public.clerk_user_id() to authenticated;
grant execute on function public.jwt_username() to authenticated;
grant execute on function public.jwt_full_name() to authenticated;

create table if not exists public.profiles (
  id text primary key,
  username text not null,
  full_name text not null default '',
  role text not null default 'manager' check (role in ('admin', 'manager')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Migración desde el esquema anterior basado en email. El acceso ya no usa correo.
alter table public.profiles add column if not exists username text;
do $$ begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'profiles' and column_name = 'email'
  ) then
    update public.profiles p
      set username = migrated.username
      from (
        select id,
          lower(split_part(email, '@', 1)) ||
            case when count(*) over (partition by lower(split_part(email, '@', 1))) > 1
              then '-' || row_number() over (partition by lower(split_part(email, '@', 1)) order by created_at, id)
              else '' end as username
        from public.profiles
        where email is not null and email <> ''
      ) migrated
      where p.id = migrated.id and (p.username is null or btrim(p.username) = '');
    alter table public.profiles alter column email drop not null;
    alter table public.profiles alter column email set default '';
  end if;
end $$;
update public.profiles set username = 'usuario-' || left(id, 8)
  where username is null or btrim(username) = '';
alter table public.profiles alter column username set not null;
create unique index if not exists profiles_username_key on public.profiles (lower(username));

create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  code text not null default '',
  location text not null default '',
  active boolean not null default true,
  created_by text references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.project_members (
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id text not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (project_id, user_id)
);

create table if not exists public.companies (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  name text not null,
  trade text not null default '',
  contact text not null default '',
  phone text not null default '',
  color text not null default '#8e153c',
  active boolean not null default true,
  created_by text references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, name)
);

create table if not exists public.daily_entries (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  work_date date not null,
  company_id uuid not null references public.companies(id) on delete restrict,
  workers integer not null check (workers >= 0 and workers <= 20000),
  tasks text not null check (char_length(trim(tasks)) > 0),
  incidents text not null default '',
  -- Cada equipo: { id, name, workers, tasks, incidents }.
  teams jsonb not null default '[]'::jsonb,
  created_by text references public.profiles(id) on delete set null,
  updated_by text references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, work_date, company_id)
);

create index if not exists daily_entries_project_date_idx on public.daily_entries(project_id, work_date desc);
create index if not exists project_members_user_idx on public.project_members(user_id);
create index if not exists companies_project_idx on public.companies(project_id);

-- Crea/actualiza el perfil del usuario Clerk en su primer acceso.
-- El primer usuario del sistema se convierte en jefe de obra.
drop function if exists public.jwt_email();
drop function if exists public.bootstrap_profile(text, text);
create or replace function public.bootstrap_profile(
  p_username text default '',
  p_full_name text default ''
)
returns public.profiles
language plpgsql security definer set search_path = public as $$
declare
  uid text := public.clerk_user_id();
  existing public.profiles;
  admin_count integer;
  assigned_role text := 'manager';
  clean_username text := lower(coalesce(nullif(trim(p_username), ''), nullif(public.jwt_username(), ''), ''));
  clean_name text := coalesce(nullif(trim(p_full_name), ''), nullif(public.jwt_full_name(), ''), '');
begin
  if uid is null then
    raise exception 'Sesión de Clerk no válida';
  end if;

  select * into existing from public.profiles where id = uid;
  if found then
    update public.profiles
      set username = coalesce(nullif(clean_username, ''), username),
          full_name = case when full_name = '' then clean_name else full_name end
      where id = uid
      returning * into existing;
    return existing;
  end if;

  -- Evita que dos primeros accesos simultáneos generen dos administradores.
  perform pg_advisory_xact_lock(hashtext('diario_obra_bootstrap_admin'));
  select count(*) into admin_count from public.profiles where role = 'admin' and active = true;
  if admin_count = 0 then assigned_role := 'admin'; end if;

  if clean_username = '' then
    clean_username := 'usuario-' || left(uid, 8);
  end if;
  insert into public.profiles (id, username, full_name, role, active)
  values (uid, clean_username, clean_name, assigned_role, true)
  on conflict (id) do update
    set username = excluded.username,
        full_name = case when profiles.full_name = '' then excluded.full_name else profiles.full_name end
  returning * into existing;
  return existing;
end;
$$;

revoke all on function public.bootstrap_profile(text, text) from public;
grant execute on function public.bootstrap_profile(text, text) to authenticated;

-- Funciones de autorización. SECURITY DEFINER evita recursión en las políticas RLS.
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles
    where id = public.clerk_user_id() and role = 'admin' and active = true
  );
$$;

create or replace function public.has_project_access(target_project uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles p
    where p.id = public.clerk_user_id() and p.active = true
      and (
        p.role = 'admin'
        or exists (
          select 1 from public.project_members pm
          where pm.project_id = target_project and pm.user_id = public.clerk_user_id()
        )
      )
  );
$$;

revoke all on function public.is_admin() from public;
revoke all on function public.has_project_access(uuid) from public;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.has_project_access(uuid) to authenticated;

create or replace function public.touch_updated_at()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create or replace function public.touch_entry_audit()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at = now();
  new.updated_by = public.clerk_user_id();
  return new;
end;
$$;

drop trigger if exists profiles_touch on public.profiles;
create trigger profiles_touch before update on public.profiles for each row execute function public.touch_updated_at();
drop trigger if exists projects_touch on public.projects;
create trigger projects_touch before update on public.projects for each row execute function public.touch_updated_at();
drop trigger if exists companies_touch on public.companies;
create trigger companies_touch before update on public.companies for each row execute function public.touch_updated_at();
drop trigger if exists entries_touch on public.daily_entries;
create trigger entries_touch before update on public.daily_entries for each row execute function public.touch_entry_audit();

alter table public.profiles enable row level security;
alter table public.projects enable row level security;
alter table public.project_members enable row level security;
alter table public.companies enable row level security;
alter table public.daily_entries enable row level security;

-- Perfiles: cada usuario ve el suyo; el jefe/administrador ve todos.
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated
  using (id = public.clerk_user_id() or public.is_admin());
drop policy if exists profiles_insert on public.profiles;
drop policy if exists profiles_update on public.profiles;
drop policy if exists profiles_delete on public.profiles;

-- Obras.
drop policy if exists projects_select on public.projects;
create policy projects_select on public.projects for select to authenticated
  using (public.is_admin() or public.has_project_access(id));
drop policy if exists projects_insert on public.projects;
create policy projects_insert on public.projects for insert to authenticated
  with check (public.is_admin());
drop policy if exists projects_update on public.projects;
create policy projects_update on public.projects for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists projects_delete on public.projects;
create policy projects_delete on public.projects for delete to authenticated
  using (public.is_admin());

-- Asignaciones.
drop policy if exists members_select on public.project_members;
create policy members_select on public.project_members for select to authenticated
  using (public.is_admin() or user_id = public.clerk_user_id());
drop policy if exists members_insert on public.project_members;
create policy members_insert on public.project_members for insert to authenticated
  with check (public.is_admin());
drop policy if exists members_delete on public.project_members;
create policy members_delete on public.project_members for delete to authenticated
  using (public.is_admin());

-- Industriales.
drop policy if exists companies_select on public.companies;
create policy companies_select on public.companies for select to authenticated
  using (public.has_project_access(project_id));
drop policy if exists companies_insert on public.companies;
create policy companies_insert on public.companies for insert to authenticated
  with check (public.has_project_access(project_id));
drop policy if exists companies_update on public.companies;
create policy companies_update on public.companies for update to authenticated
  using (public.has_project_access(project_id)) with check (public.has_project_access(project_id));
drop policy if exists companies_delete on public.companies;
create policy companies_delete on public.companies for delete to authenticated
  using (public.is_admin());

-- Partes diarios.
drop policy if exists entries_select on public.daily_entries;
create policy entries_select on public.daily_entries for select to authenticated
  using (public.has_project_access(project_id));
drop policy if exists entries_insert on public.daily_entries;
create policy entries_insert on public.daily_entries for insert to authenticated
  with check (public.has_project_access(project_id) and created_by = public.clerk_user_id());
drop policy if exists entries_update on public.daily_entries;
create policy entries_update on public.daily_entries for update to authenticated
  using (public.has_project_access(project_id)) with check (public.has_project_access(project_id));
drop policy if exists entries_delete on public.daily_entries;
create policy entries_delete on public.daily_entries for delete to authenticated
  using (public.has_project_access(project_id) and (public.is_admin() or created_by = public.clerk_user_id()));

-- Permisos de tabla: RLS sigue decidiendo qué filas son accesibles.
grant usage on schema public to authenticated;
grant select on public.profiles to authenticated;
grant select, insert, update, delete on public.projects to authenticated;
grant select, insert, delete on public.project_members to authenticated;
grant select, insert, update, delete on public.companies to authenticated;
grant select, insert, update, delete on public.daily_entries to authenticated;

-- Migración segura para instalaciones con la versión de equipos.
alter table public.daily_entries add column if not exists teams jsonb not null default '[]'::jsonb;
alter table public.daily_entries drop constraint if exists daily_entries_teams_array;
alter table public.daily_entries add constraint daily_entries_teams_array check (jsonb_typeof(teams) = 'array');
alter table public.daily_entries drop constraint if exists daily_entries_workers_check;
alter table public.daily_entries add constraint daily_entries_workers_check check (workers >= 0 and workers <= 20000);
