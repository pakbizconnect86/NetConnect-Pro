-- NetConnect Pro SaaS: read-only structural verification.
-- Run after Phase 1-4 migrations. These checks do not replace testing with
-- two separate authenticated ISP owner accounts through the actual website.

-- 1. Every ISP should have exactly one settings row.
select o.slug, o.business_name, o.status, s.id as settings_id, s.business_name as settings_business_name
from public.isp_organizations o
left join public.business_settings s on s.tenant_id = o.id
order by o.created_at;

-- 2. No business records may be missing tenant ownership.
select
  (select count(*) from public.plans where tenant_id is null) as plans_without_tenant,
  (select count(*) from public.customers where tenant_id is null) as customers_without_tenant,
  (select count(*) from public.payments where tenant_id is null) as payments_without_tenant,
  (select count(*) from public.invoices where tenant_id is null) as invoices_without_tenant,
  (select count(*) from public.business_settings where tenant_id is null) as settings_without_tenant;

-- 3. RLS must be enabled on every tenant-owned business table.
select tablename, rowsecurity
from pg_tables
where schemaname = 'public'
  and tablename in ('isp_organizations','plans','customers','payments','invoices','business_settings')
order by tablename;

-- 4. Review active policies and confirm the business-table policies are tenant-scoped.
select tablename, policyname, cmd, qual, with_check
from pg_policies
where schemaname = 'public'
  and tablename in ('isp_organizations','plans','customers','payments','invoices','business_settings','platform_admins','isp_signup_requests')
order by tablename, policyname;

-- 5. Tenant-safe relationship constraints should exist.
select conrelid::regclass as table_name, conname
from pg_constraint
where conname in (
  'customers_plan_same_tenant_fkey',
  'payments_customer_same_tenant_fkey',
  'invoices_customer_same_tenant_fkey',
  'invoices_payment_same_tenant_fkey'
)
order by table_name, conname;

-- MANUAL AUTHENTICATED TESTS (must be done in the website, not as SQL Editor owner):
-- A. Sign in as Wancome admin and note current customer/package/payment/invoice counts.
-- B. Create a separate test ISP owner, submit an application, approve it from
--    /platform-admin.html, then sign in as that owner.
-- C. Verify the new owner sees only their own empty dashboard and settings.
-- D. Create a test package/customer/payment/invoice and upload a logo.
-- E. Sign back in as Wancome and confirm none of the test ISP records are visible.
-- F. Sign in as test ISP and confirm no Wancome records are visible.
-- G. Attempt to edit a known foreign record UUID through the API; RLS must deny it.
-- Do not onboard paying ISPs until all checks pass and a backup restore is tested.
