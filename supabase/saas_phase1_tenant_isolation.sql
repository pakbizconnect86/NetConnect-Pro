-- NetConnect Pro SaaS Phase 1: tenant-isolation foundation.
-- SAFE PREPARATION ONLY: this file is NOT run automatically by Vercel.
-- Take a Supabase backup before running. Run once in Supabase SQL Editor.
-- This keeps all existing Wancome records and assigns them to one organization.
-- Public ISP registration and additional organizations are intentionally NOT enabled yet.

begin;

create table if not exists public.isp_organizations (
  id uuid primary key default gen_random_uuid(),
  business_name text not null check (length(trim(business_name)) > 0),
  slug text not null unique,
  status text not null default 'approved' check (status in ('pending','approved','rejected','suspended')),
  owner_user_id uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles add column if not exists organization_id uuid;
alter table public.profiles
  add constraint profiles_organization_id_fkey
  foreign key (organization_id) references public.isp_organizations(id) on delete restrict;

alter table public.plans add column if not exists tenant_id uuid;
alter table public.customers add column if not exists tenant_id uuid;
alter table public.payments add column if not exists tenant_id uuid;
alter table public.invoices add column if not exists tenant_id uuid;
alter table public.business_settings add column if not exists tenant_id uuid;

do $$
declare
  v_owner uuid;
  v_org uuid;
  v_name text;
begin
  select id into v_owner
  from public.profiles
  where role = 'admin'
  order by created_at
  limit 1;

  if v_owner is null then
    raise exception 'No existing admin profile found. Stop and contact support; no tenant data was changed.';
  end if;

  select coalesce(nullif(trim(business_name), ''), 'Wancome')
    into v_name
  from public.business_settings
  where id = 1;

  v_name := coalesce(v_name, 'Wancome');

  insert into public.isp_organizations (business_name, slug, owner_user_id, status)
  values (v_name, 'wancome', v_owner, 'approved')
  on conflict (slug) do nothing;

  select id into v_org from public.isp_organizations where slug = 'wancome';

  update public.profiles set organization_id = v_org
  where organization_id is null;

  update public.plans set tenant_id = v_org where tenant_id is null;
  update public.customers set tenant_id = v_org where tenant_id is null;
  update public.payments set tenant_id = v_org where tenant_id is null;
  update public.invoices set tenant_id = v_org where tenant_id is null;
  update public.business_settings set tenant_id = v_org where tenant_id is null;
end $$;

alter table public.profiles
  add constraint profiles_organization_id_not_null check (organization_id is not null) not valid;
alter table public.plans
  add constraint plans_tenant_id_not_null check (tenant_id is not null) not valid;
alter table public.customers
  add constraint customers_tenant_id_not_null check (tenant_id is not null) not valid;
alter table public.payments
  add constraint payments_tenant_id_not_null check (tenant_id is not null) not valid;
alter table public.invoices
  add constraint invoices_tenant_id_not_null check (tenant_id is not null) not valid;
alter table public.business_settings
  add constraint business_settings_tenant_id_not_null check (tenant_id is not null) not valid;

alter table public.profiles validate constraint profiles_organization_id_not_null;
alter table public.plans validate constraint plans_tenant_id_not_null;
alter table public.customers validate constraint customers_tenant_id_not_null;
alter table public.payments validate constraint payments_tenant_id_not_null;
alter table public.invoices validate constraint invoices_tenant_id_not_null;
alter table public.business_settings validate constraint business_settings_tenant_id_not_null;

create index if not exists profiles_organization_id_idx on public.profiles (organization_id);
create index if not exists plans_tenant_id_idx on public.plans (tenant_id);
create index if not exists customers_tenant_id_idx on public.customers (tenant_id);
create index if not exists payments_tenant_id_idx on public.payments (tenant_id);
create index if not exists invoices_tenant_id_idx on public.invoices (tenant_id);
create index if not exists business_settings_tenant_id_idx on public.business_settings (tenant_id);

create or replace function public.current_tenant_id()
returns uuid
language sql stable security definer
set search_path = public
as $$
  select organization_id
  from public.profiles
  where id = auth.uid()
  limit 1
$$;

create or replace function public.is_admin()
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid()
      and role = 'admin'
      and organization_id is not null
  )
$$;

revoke all on function public.current_tenant_id() from public, anon;
grant execute on function public.current_tenant_id() to authenticated;
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

alter table public.isp_organizations enable row level security;
drop policy if exists "organization members read own organization" on public.isp_organizations;
create policy "organization members read own organization"
on public.isp_organizations for select to authenticated
using (id = public.current_tenant_id());

-- Each ISP's admin can access only rows belonging to their own organization.
do $$
declare t text;
begin
  foreach t in array array['plans','customers','payments','invoices','business_settings'] loop
    execute format('drop policy if exists "admin full access" on public.%I', t);
    execute format('drop policy if exists "tenant admin full access" on public.%I', t);
    execute format(
      'create policy "tenant admin full access" on public.%I for all to authenticated using (tenant_id = public.current_tenant_id() and public.is_admin()) with check (tenant_id = public.current_tenant_id() and public.is_admin())',
      t
    );
  end loop;
end $$;

commit;

-- Verification (run separately after the migration):
-- select o.business_name, o.slug, count(c.id) as customer_count
-- from public.isp_organizations o
-- left join public.customers c on c.tenant_id = o.id
-- group by o.id, o.business_name, o.slug;
--
-- IMPORTANT NEXT PHASE:
-- 1) update all frontend queries/inserts to use the signed-in user's tenant_id;
-- 2) redesign the single-row business_settings id=1 constraint for one settings row per ISP;
-- 3) replace the current first-user-admin signup trigger with approved ISP onboarding;
-- 4) add a separate master-admin approval console and subscription lifecycle;
-- 5) test cross-tenant isolation before enabling customer registration.
