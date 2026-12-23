-- NetConnect Pro SaaS Phase 6: enforce trial and paid subscription expiry.
-- STAGING ONLY until a production backup, restore rehearsal, and migration review exist.
-- Apply after Phase 1-5 and the subscription tables/payment workflow are present.
-- This migration does not alter subscription records or customer/business data.

begin;

-- Enforce that every subscription payment belongs to the same organization
-- as the referenced subscription. The existing single-column FK only proves
-- that the subscription exists; it does not prove tenant ownership matches.
-- Adding these constraints validates existing rows and aborts this transaction
-- without partial changes if any mismatched or duplicate data is found.
do $phase6$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.isp_subscriptions'::regclass
      and conname = 'isp_subscriptions_id_organization_id_key'
  ) then
    alter table public.isp_subscriptions
      add constraint isp_subscriptions_id_organization_id_key
      unique (id, organization_id);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.isp_subscription_payments'::regclass
      and conname = 'isp_subscription_payments_subscription_org_fkey'
  ) then
    alter table public.isp_subscription_payments
      add constraint isp_subscription_payments_subscription_org_fkey
      foreign key (subscription_id, organization_id)
      references public.isp_subscriptions (id, organization_id)
      on delete restrict;
  end if;
end $phase6$;

-- A tenant has access only while grandfathered, inside its trial, or inside
-- a paid period. Missing subscription rows and missing end dates fail closed.
create or replace function public.current_tenant_subscription_access()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles p
    join public.isp_subscriptions s
      on s.organization_id = p.organization_id
    where p.id = auth.uid()
      and p.organization_id is not null
      and (
        s.grandfathered is true
        or (
          s.status = 'trialing'
          and s.trial_ends_at is not null
          and s.trial_ends_at > now()
        )
        or (
          s.status = 'active'
          and s.current_period_end is not null
          and s.current_period_end > now()
        )
      )
  );
$$;

revoke all on function public.current_tenant_subscription_access() from public, anon;
grant execute on function public.current_tenant_subscription_access() to authenticated;

-- Replace the Phase 2 tenant-admin policy on core ISP business data.
-- The tenant boundary and admin role remain mandatory; subscription access is
-- an additional condition for both reads and writes.
do $$
declare
  t text;
begin
  foreach t in array array['plans','customers','payments','invoices','business_settings'] loop
    execute format('drop policy if exists "tenant admin full access" on public.%I', t);
    execute format(
      'create policy "tenant admin full access" on public.%I for all to authenticated using (tenant_id = public.current_tenant_id() and public.is_admin() and public.current_tenant_subscription_access()) with check (tenant_id = public.current_tenant_id() and public.is_admin() and public.current_tenant_subscription_access())',
      t
    );
  end loop;
end $$;

commit;

-- Read-only verification (run after applying):
-- select public.current_tenant_subscription_access();
-- select tablename, policyname, cmd
-- from pg_policies
-- where schemaname = 'public'
--   and tablename in ('plans','customers','payments','invoices','business_settings')
--   and policyname = 'tenant admin full access'
-- order by tablename;
--
-- Test with dedicated staging accounts only:
-- 1. Grandfathered Wancome: customer/dashboard access remains available.
-- 2. Active subscription with future current_period_end: access remains available.
-- 3. Trialing subscription with future trial_ends_at: access remains available.
-- 4. Trialing subscription with past trial_ends_at: core data reads/writes are denied.
-- 5. Active subscription with past current_period_end: core data reads/writes are denied.
-- 6. Expired tenant can still open subscription.html and submit a renewal payment.
-- 7. Confirm a second tenant cannot read or write the first tenant's records.
-- Do not simulate expiry on real Wancome data. Use disposable staging tenants only.
