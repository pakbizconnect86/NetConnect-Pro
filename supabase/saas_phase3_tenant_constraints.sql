-- SUPERSEDED DRAFT: DO NOT RUN THIS FILE.
-- Its safe functionality is included in saas_phase4_tenant_runtime.sql.
-- Follow the ordered Phase 1, Phase 2, Phase 3 onboarding, and Phase 4 runtime
-- migration sequence documented in README.md. Running this old draft can create
-- duplicate tenant triggers and conflicting settings-table key designs.

-- NetConnect Pro SaaS Phase 3: tenant-safe inserts and tenant-scoped constraints.
-- PREREQUISITES: Phase 1 and Phase 2 migrations must already have been reviewed
-- and successfully applied in a BACKUP/STAGING database.
-- This file is NOT safe to run before those prerequisites.
--
-- This phase does not create ISP accounts or enable public registration.
-- It preserves the existing Wancome rows and lets the existing app continue
-- using settings id=1 once the tenant-aware frontend is deployed.

begin;

-- Refuse to proceed if any legacy row was missed during tenant assignment.
do $$
declare
  v_missing bigint;
begin
  select
    (select count(*) from public.plans where tenant_id is null) +
    (select count(*) from public.customers where tenant_id is null) +
    (select count(*) from public.payments where tenant_id is null) +
    (select count(*) from public.invoices where tenant_id is null) +
    (select count(*) from public.business_settings where tenant_id is null)
  into v_missing;

  if v_missing > 0 then
    raise exception 'Phase 3 stopped: % rows have no tenant_id. Complete Phase 1 and verify the data first.', v_missing;
  end if;
end $$;

-- A package name is unique inside an ISP, not across the entire SaaS platform.
alter table public.plans drop constraint if exists plans_name_key;
alter table public.plans
  add constraint plans_tenant_name_unique unique (tenant_id, name);

-- Every ISP can have its own settings row with id=1.
-- Keep the existing id=1 check; make the primary key tenant-aware.
alter table public.business_settings
  alter column tenant_id set not null;
alter table public.business_settings
  drop constraint if exists business_settings_pkey;
alter table public.business_settings
  add constraint business_settings_pkey primary key (id, tenant_id);

-- Tenant IDs are assigned by the database from the authenticated profile.
-- A client cannot create a row for another ISP or move a row to another ISP.
create or replace function public.assign_current_tenant()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_tenant uuid;
begin
  if auth.uid() is null then
    -- Trusted SQL/service-role operations may explicitly manage tenant_id.
    return new;
  end if;

  v_tenant := public.current_tenant_id();
  if v_tenant is null then
    raise exception 'No ISP organization is assigned to this account.';
  end if;

  if tg_op = 'INSERT' then
    if new.tenant_id is not null and new.tenant_id <> v_tenant then
      raise exception 'You cannot create records for another ISP.';
    end if;
    new.tenant_id := v_tenant;
  else
    if old.tenant_id <> v_tenant then
      raise exception 'You cannot edit records belonging to another ISP.';
    end if;
    if new.tenant_id is distinct from old.tenant_id then
      raise exception 'An ISP record cannot be moved to another organization.';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function public.assign_current_tenant() from public, anon, authenticated;

do $$
declare
  t text;
begin
  foreach t in array array['plans','customers','payments','invoices','business_settings'] loop
    execute format('drop trigger if exists assign_current_tenant on public.%I', t);
    execute format(
      'create trigger assign_current_tenant before insert or update on public.%I for each row execute function public.assign_current_tenant()',
      t
    );
  end loop;
end $$;

-- Logo uploads are stored in an organization-specific folder.
-- Public reads remain enabled because invoice branding uses public logo URLs.
drop policy if exists "logos admin write" on storage.objects;
create policy "tenant logos admin write"
on storage.objects for all to authenticated
using (
  bucket_id = 'logos'
  and (storage.foldername(name))[1] = public.current_tenant_id()::text
  and public.is_admin()
)
with check (
  bucket_id = 'logos'
  and (storage.foldername(name))[1] = public.current_tenant_id()::text
  and public.is_admin()
);

-- All tenant-owned tables must reject rows without a tenant after migration.
alter table public.plans alter column tenant_id set not null;
alter table public.customers alter column tenant_id set not null;
alter table public.payments alter column tenant_id set not null;
alter table public.invoices alter column tenant_id set not null;

commit;

-- Verification (run while signed in as the Wancome admin):
-- select public.current_tenant_id() as active_tenant;
-- select count(*) from public.customers;
-- select id, tenant_id, business_name from public.business_settings;
--
-- Do not onboard a second ISP until the frontend has been updated and
-- cross-tenant isolation has been tested with two separate test accounts.
