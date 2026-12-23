-- NetConnect Pro: read-only export of existing staging subscription billing security/workflow SQL.
-- Run ONLY in the dedicated STAGING Supabase SQL Editor.
-- Every statement is SELECT-only; this script does not modify database objects or rows.
-- Review output before sharing. Do not share customer/user personal data or secrets.

-- 1) RLS status for subscription billing tables.
select n.nspname as schema_name, c.relname as table_name,
       c.relrowsecurity as rls_enabled,
       c.relforcerowsecurity as rls_forced
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname in ('subscription_plans','isp_subscriptions','isp_subscription_payments')
order by c.relname;

-- 2) Exact policies on the three billing tables.
select schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
from pg_policies
where schemaname = 'public'
  and tablename in ('subscription_plans','isp_subscriptions','isp_subscription_payments')
order by tablename, policyname, cmd;

-- 3) Exact definition and security metadata for the payment-review RPC.
select p.oid::regprocedure as function_signature,
       pg_get_functiondef(p.oid) as function_definition,
       p.prosecdef as security_definer,
       p.proconfig as function_settings,
       p.proacl as function_acl
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname = 'review_isp_subscription_payment'
order by p.oid::regprocedure::text;

-- 4) All other public functions that directly mention subscription billing tables.
-- Useful for finding helper/owner-check functions and their exact definitions.
select p.oid::regprocedure as function_signature,
       pg_get_functiondef(p.oid) as function_definition,
       p.prosecdef as security_definer,
       p.proconfig as function_settings,
       p.proacl as function_acl
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.prokind = 'f'
  and (
    pg_get_functiondef(p.oid) ilike '%isp_subscriptions%'
    or pg_get_functiondef(p.oid) ilike '%isp_subscription_payments%'
    or pg_get_functiondef(p.oid) ilike '%subscription_plans%'
  )
order by p.oid::regprocedure::text;

-- 5) Existing plan seed rows (configuration only; no customer data).
select id, code, name, monthly_price, yearly_price, max_customers,
       features, currency, is_active, created_at, updated_at
from public.subscription_plans
order by monthly_price, code;

-- 6) Effective table grants for API roles.
select grantee, table_name, privilege_type
from information_schema.role_table_grants
where table_schema = 'public'
  and table_name in ('subscription_plans','isp_subscriptions','isp_subscription_payments')
  and grantee in ('anon','authenticated','service_role')
order by table_name, grantee, privilege_type;

-- 7) Function execute grants for billing workflow functions.
select p.oid::regprocedure as function_signature,
       coalesce(array_to_string(p.proacl, ', '), '(default ACL)') as function_acl
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'review_isp_subscription_payment',
    'is_subscription_owner',
    'current_tenant_subscription_access'
  )
order by p.oid::regprocedure::text;
