-- NetConnect Pro SaaS Phase 1: SAFE tenant data preparation.
-- This migration is additive only. It does NOT change existing RLS policies,
-- admin functions, signup behavior, or frontend access.
-- Do not enable additional ISP accounts until the frontend and RLS migration
-- have been completed and cross-tenant tests pass.
--
-- BACKUP FIRST. Run once in Supabase SQL Editor after reviewing the backup.

begin;

create table if not exists public.isp_organizations (
  id uuid primary key default gen_random_uuid(),
  business_name text not null check (length(trim(business_name)) > 0),
  slug text not null unique,
  status text not null default 'approved'
    check (status in ('pending','approved','rejected','suspended')),
  owner_user_id uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles
  add column if not exists organization_id uuid
  references public.isp_organizations(id) on delete restrict;

alter table public.plans add column if not exists tenant_id uuid
  references public.isp_organizations(id) on delete restrict;
alter table public.customers add column if not exists tenant_id uuid
  references public.isp_organizations(id) on delete restrict;
alter table public.payments add column if not exists tenant_id uuid
  references public.isp_organizations(id) on delete restrict;
alter table public.invoices add column if not exists tenant_id uuid
  references public.isp_organizations(id) on delete restrict;
alter table public.business_settings add column if not exists tenant_id uuid
  references public.isp_organizations(id) on delete restrict;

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
    raise exception 'No existing admin profile found. Migration stopped without committing changes.';
  end if;

  select coalesce(nullif(trim(business_name), ''), 'Wancome')
    into v_name
  from public.business_settings
  where id = 1;

  v_name := coalesce(v_name, 'Wancome');

  insert into public.isp_organizations (business_name, slug, owner_user_id, status)
  values (v_name, 'wancome', v_owner, 'approved')
  on conflict (slug) do update
    set business_name = excluded.business_name;

  select id into v_org
  from public.isp_organizations
  where slug = 'wancome';

  -- Preserve all existing records; only fill empty tenant references.
  update public.profiles set organization_id = v_org
    where organization_id is null;
  update public.plans set tenant_id = v_org
    where tenant_id is null;
  update public.customers set tenant_id = v_org
    where tenant_id is null;
  update public.payments set tenant_id = v_org
    where tenant_id is null;
  update public.invoices set tenant_id = v_org
    where tenant_id is null;
  update public.business_settings set tenant_id = v_org
    where tenant_id is null;
end $$;

create index if not exists profiles_organization_id_idx
  on public.profiles (organization_id);
create index if not exists plans_tenant_id_idx
  on public.plans (tenant_id);
create index if not exists customers_tenant_id_idx
  on public.customers (tenant_id);
create index if not exists payments_tenant_id_idx
  on public.payments (tenant_id);
create index if not exists invoices_tenant_id_idx
  on public.invoices (tenant_id);
create index if not exists business_settings_tenant_id_idx
  on public.business_settings (tenant_id);

commit;

-- Verify after migration:
-- select business_name, slug, status, owner_user_id
-- from public.isp_organizations;
--
-- select
--   (select count(*) from public.customers where tenant_id is null) as unassigned_customers,
--   (select count(*) from public.payments where tenant_id is null) as unassigned_payments,
--   (select count(*) from public.invoices where tenant_id is null) as unassigned_invoices,
--   (select count(*) from public.plans where tenant_id is null) as unassigned_plans;
--
-- IMPORTANT: This is preparation only, not the final multi-tenant security layer.
-- Do not onboard another ISP yet. Next work must:
-- 1) scope every frontend read/write to the signed-in organization;
-- 2) change business_settings from its current single-row id=1 design;
-- 3) replace global unique constraints with tenant-scoped constraints safely;
-- 4) add tenant-aware RLS policies and a separate platform-owner role;
-- 5) replace first-user-admin signup with approved ISP onboarding;
-- 6) test two separate ISP accounts for cross-tenant data leakage.
