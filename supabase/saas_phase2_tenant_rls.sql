-- NetConnect Pro SaaS Phase 2: tenant-aware Row Level Security.
-- IMPORTANT: Do not run until the Phase 1 preparation migration has been run
-- successfully AND every existing row has a non-null tenant_id.
-- This replaces the old global admin policies with per-organization policies.
-- Take a fresh Supabase backup first.

begin;

-- Resolve the signed-in user's organization without exposing profile rows.
create or replace function public.current_tenant_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select p.organization_id
  from public.profiles p
  where p.id = auth.uid()
  limit 1
$$;

revoke all on function public.current_tenant_id() from public, anon;
grant execute on function public.current_tenant_id() to authenticated;

-- A user can only see the organization assigned to their own profile.
alter table public.isp_organizations enable row level security;
drop policy if exists "organization members read own organization" on public.isp_organizations;
create policy "organization members read own organization"
on public.isp_organizations
for select
to authenticated
using (id = public.current_tenant_id());

-- Replace legacy global-admin policies with tenant-scoped policies.
do $$
declare
  t text;
begin
  foreach t in array array['plans','customers','payments','invoices','business_settings'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "admin full access" on public.%I', t);
    execute format('drop policy if exists "tenant admin full access" on public.%I', t);
    execute format(
      'create policy "tenant admin full access" on public.%I for all to authenticated using (tenant_id = public.current_tenant_id() and public.is_admin()) with check (tenant_id = public.current_tenant_id() and public.is_admin())',
      t
    );
  end loop;
end $$;

-- Ensure a profile cannot change its own organization or role via the API.
alter table public.profiles enable row level security;
drop policy if exists "read own profile" on public.profiles;
create policy "read own profile"
on public.profiles for select to authenticated
using (id = auth.uid());

drop policy if exists "update own profile" on public.profiles;
create policy "update own profile"
on public.profiles for update to authenticated
using (id = auth.uid())
with check (id = auth.uid());

revoke insert, update, delete on public.profiles from authenticated;
grant update (full_name) on public.profiles to authenticated;

commit;

-- Verification: signed in as the Wancome admin, confirm these counts match
-- the existing Wancome records. Also create a second test organization/user
-- in a staging project and verify that it sees zero Wancome records.
--
-- SELECT
--   (SELECT count(*) FROM public.customers) AS visible_customers,
--   (SELECT count(*) FROM public.payments) AS visible_payments,
--   (SELECT count(*) FROM public.invoices) AS visible_invoices,
--   public.current_tenant_id() AS active_tenant;
--
-- This RLS phase alone does NOT onboard new ISPs. Registration, master-admin
-- approval, tenant-aware settings, and subscription controls are later phases.
