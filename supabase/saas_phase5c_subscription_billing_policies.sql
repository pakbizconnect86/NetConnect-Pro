-- NetConnect Pro SaaS Phase 5C: subscription billing table access policies.
-- STAGING ONLY. Review the policies and grants before applying.
-- Reconstructed from the audited staging pg_policies output and existing
-- is_subscription_owner(uuid) / is_platform_admin() helpers.
-- This migration changes permissions/policies only; it does not modify rows.
--
-- Apply after Phase 5B and after confirming both helper functions exist.
-- Phase 6 adds the composite subscription/payment organization foreign key.

begin;

alter table public.subscription_plans enable row level security;
alter table public.isp_subscriptions enable row level security;
alter table public.isp_subscription_payments enable row level security;

-- Plans: signed-in users may see active plans; platform admins may manage all.
drop policy if exists "subscription plans active read" on public.subscription_plans;
create policy "subscription plans active read"
  on public.subscription_plans
  for select
  to authenticated
  using (is_active = true or public.is_platform_admin());

drop policy if exists "subscription plans admin" on public.subscription_plans;
create policy "subscription plans admin"
  on public.subscription_plans
  for all
  to authenticated
  using (public.is_platform_admin())
  with check (public.is_platform_admin());

-- ISP owners may inspect only their own subscription. Platform admins manage all.
drop policy if exists "isp_subscriptions owner read" on public.isp_subscriptions;
create policy "isp_subscriptions owner read"
  on public.isp_subscriptions
  for select
  to authenticated
  using (public.is_subscription_owner(organization_id));

drop policy if exists "isp_subscriptions platform admin" on public.isp_subscriptions;
create policy "isp_subscriptions platform admin"
  on public.isp_subscriptions
  for all
  to authenticated
  using (public.is_platform_admin())
  with check (public.is_platform_admin());

-- ISP owners may read their own payment history and submit pending requests
-- only for a subscription belonging to the same organization. Fully qualify
-- both outer-row columns to avoid ambiguous references inside the EXISTS query.
drop policy if exists "isp_subscription_payments owner read" on public.isp_subscription_payments;
create policy "isp_subscription_payments owner read"
  on public.isp_subscription_payments
  for select
  to authenticated
  using (public.is_subscription_owner(organization_id));

drop policy if exists "isp_subscription_payments owner submit pending" on public.isp_subscription_payments;
create policy "isp_subscription_payments owner submit pending"
  on public.isp_subscription_payments
  for insert
  to authenticated
  with check (
    public.is_subscription_owner(organization_id)
    and submitted_by = auth.uid()
    and status = 'pending'
    and reviewed_by is null
    and reviewed_at is null
    and exists (
      select 1
      from public.isp_subscriptions s
      where s.id = public.isp_subscription_payments.subscription_id
        and s.organization_id = public.isp_subscription_payments.organization_id
    )
  );

drop policy if exists "isp_subscription_payments platform admin" on public.isp_subscription_payments;
create policy "isp_subscription_payments platform admin"
  on public.isp_subscription_payments
  for all
  to authenticated
  using (public.is_platform_admin())
  with check (public.is_platform_admin());

-- RLS remains the row-level boundary; grants only expose these tables to
-- authenticated sessions. No anonymous access is granted.
grant select, insert, update, delete on public.subscription_plans to authenticated;
grant select, insert, update, delete on public.isp_subscriptions to authenticated;
grant select, insert, update, delete on public.isp_subscription_payments to authenticated;

commit;

-- Read-only verification:
-- select tablename, policyname, cmd, roles, qual, with_check
-- from pg_policies
-- where schemaname = 'public'
--   and tablename in ('subscription_plans','isp_subscriptions','isp_subscription_payments')
-- order by tablename, policyname, cmd;
--
-- Test using two dedicated staging ISP-owner accounts and a platform-admin
-- account. Owners must not read/write another tenant's rows or approve payments.
-- Do not apply to production.
