-- NetConnect Pro SaaS Phase 4: tenant runtime defaults and per-ISP business settings.
-- Requires Phase 1-3 reviewed and applied. Take a fresh database backup first.
-- This migration preserves the existing Wancome settings row (id=1) and records.

begin;

-- Stop rather than guessing tenant ownership if rows were created between
-- Phase 1 and Phase 4 without a tenant_id. Resolve any such rows manually first.
do $$
declare
  t text;
  n bigint;
begin
  foreach t in array array['plans','customers','payments','invoices','business_settings'] loop
    execute format('select count(*) from public.%I where tenant_id is null', t) into n;
    if n > 0 then
      raise exception 'Phase 4 stopped: % row(s) in % have no tenant_id. Assign them to the correct ISP before retrying.', n, t;
    end if;
  end loop;
end $$;

alter table public.plans alter column tenant_id set not null;
alter table public.customers alter column tenant_id set not null;
alter table public.payments alter column tenant_id set not null;
alter table public.invoices alter column tenant_id set not null;
alter table public.business_settings alter column tenant_id set not null;

-- The legacy table forced every ISP to use id=1. Keep the existing primary key,
-- but allow additional generated IDs and enforce one settings row per tenant.
alter table public.business_settings drop constraint if exists business_settings_id_check;
create sequence if not exists public.business_settings_id_seq;
select setval(
  'public.business_settings_id_seq',
  greatest(coalesce((select max(id) from public.business_settings), 1), 1),
  true
);
alter table public.business_settings
  alter column id set default nextval('public.business_settings_id_seq');

create unique index if not exists business_settings_one_row_per_tenant
  on public.business_settings (tenant_id);

-- Automatically attach the signed-in user's tenant to new business records.
-- An explicitly supplied tenant_id is left for RLS to validate; updates cannot
-- move records between organizations.
create or replace function public.assign_record_tenant()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_tenant uuid;
begin
  if tg_op = 'UPDATE' then
    new.tenant_id := old.tenant_id;
    return new;
  end if;

  if new.tenant_id is null then
    select p.organization_id into v_tenant
    from public.profiles p
    where p.id = auth.uid();

    if v_tenant is null then
      raise exception 'Your account is not assigned to an ISP organization.';
    end if;
    new.tenant_id := v_tenant;
  end if;
  return new;
end;
$$;

revoke all on function public.assign_record_tenant() from public, anon, authenticated;

do $$
declare
  t text;
begin
  foreach t in array array['plans','customers','payments','invoices','business_settings'] loop
    execute format('drop trigger if exists assign_current_tenant on public.%I', t);
    execute format('drop trigger if exists assign_record_tenant on public.%I', t);
    execute format(
      'create trigger assign_record_tenant before insert or update on public.%I for each row execute function public.assign_record_tenant()',
      t
    );
  end loop;
end $$;

-- Package names are unique within an ISP, not globally across the SaaS.
alter table public.plans drop constraint if exists plans_name_key;
create unique index if not exists plans_tenant_name_unique
  on public.plans (tenant_id, name);

-- Ensure related records cannot point to another ISP's plan/customer.
create unique index if not exists plans_id_tenant_unique
  on public.plans (id, tenant_id);
create unique index if not exists customers_id_tenant_unique
  on public.customers (id, tenant_id);
create unique index if not exists payments_id_tenant_unique
  on public.payments (id, tenant_id);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'customers_plan_same_tenant_fkey') then
    alter table public.customers
      add constraint customers_plan_same_tenant_fkey
      foreign key (plan_id, tenant_id)
      references public.plans (id, tenant_id)
      on delete restrict;
  end if;

  if not exists (select 1 from pg_constraint where conname = 'payments_customer_same_tenant_fkey') then
    alter table public.payments
      add constraint payments_customer_same_tenant_fkey
      foreign key (customer_id, tenant_id)
      references public.customers (id, tenant_id)
      on delete cascade;
  end if;

  if not exists (select 1 from pg_constraint where conname = 'invoices_customer_same_tenant_fkey') then
    alter table public.invoices
      add constraint invoices_customer_same_tenant_fkey
      foreign key (customer_id, tenant_id)
      references public.customers (id, tenant_id)
      on delete cascade;
  end if;

  if not exists (select 1 from pg_constraint where conname = 'invoices_payment_same_tenant_fkey') then
    alter table public.invoices
      add constraint invoices_payment_same_tenant_fkey
      foreign key (payment_id, tenant_id)
      references public.payments (id, tenant_id);
  end if;
end $$;

-- Prevent an ISP admin from writing logos into another ISP's storage folder.
-- Wancome may continue to access legacy root-level logo objects; all new uploads
-- use the organization UUID as their first folder.
drop policy if exists "logos admin write" on storage.objects;
drop policy if exists "tenant logos admin write" on storage.objects;
drop policy if exists "tenant logos write" on storage.objects;
create policy "tenant logos write" on storage.objects
for all to authenticated
using (
  bucket_id = 'logos'
  and public.is_admin()
  and (
    (storage.foldername(name))[1] = public.current_tenant_id()::text
    or (
      coalesce(array_length(storage.foldername(name), 1), 0) = 0
      and exists (
        select 1 from public.isp_organizations o
        where o.id = public.current_tenant_id() and o.slug = 'wancome'
      )
    )
  )
)
with check (
  bucket_id = 'logos'
  and public.is_admin()
  and (
    (storage.foldername(name))[1] = public.current_tenant_id()::text
    or (
      coalesce(array_length(storage.foldername(name), 1), 0) = 0
      and exists (
        select 1 from public.isp_organizations o
        where o.id = public.current_tenant_id() and o.slug = 'wancome'
      )
    )
  )
);

-- Each approved ISP receives its own settings row automatically.
create or replace function public.create_isp_business_settings()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.business_settings
    (tenant_id, business_name, currency)
  values
    (new.id, new.business_name, 'PKR')
  on conflict (tenant_id) do nothing;
  return new;
end;
$$;

revoke all on function public.create_isp_business_settings() from public, anon, authenticated;
drop trigger if exists create_isp_business_settings on public.isp_organizations;
create trigger create_isp_business_settings
after insert on public.isp_organizations
for each row execute function public.create_isp_business_settings();

-- Backfill missing settings for all organizations. Existing Wancome row is updated
-- only with its tenant_id in Phase 1 and is not overwritten here.
insert into public.business_settings (tenant_id, business_name, currency)
select o.id, o.business_name, 'PKR'
from public.isp_organizations o
where not exists (
  select 1 from public.business_settings s where s.tenant_id = o.id
)
on conflict (tenant_id) do nothing;

commit;

-- Checks (run after migration):
-- select o.slug, s.id, s.business_name from public.isp_organizations o
-- left join public.business_settings s on s.tenant_id = o.id order by o.slug;
-- select count(*) from public.customers where tenant_id is null;
-- select count(*) from public.payments where tenant_id is null;
-- select count(*) from public.invoices where tenant_id is null;
