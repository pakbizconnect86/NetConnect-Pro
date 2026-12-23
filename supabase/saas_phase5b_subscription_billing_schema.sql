-- NetConnect Pro SaaS Phase 5B: version-controlled subscription billing schema.
-- STAGING FIRST. Apply after Phase 3 onboarding and before Phase 6 expiry enforcement.
-- This migration creates the three billing tables if absent. Existing rows are preserved.
-- It intentionally does not seed plans, alter subscription/payment rows, or change RLS
-- policies/payment-review functions; those are separate workflow concerns.
--
-- The table definitions below match the audited staging schema as of 2026-12-23.
-- If a table already exists, CREATE TABLE IF NOT EXISTS leaves it untouched.

begin;

create table if not exists public.subscription_plans (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  monthly_price numeric not null check (monthly_price >= 0),
  yearly_price numeric not null check (yearly_price >= 0),
  max_customers integer,
  features jsonb not null default '{}'::jsonb,
  currency text not null default 'PKR',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.isp_subscriptions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null unique
    references public.isp_organizations(id) on delete restrict,
  plan_id uuid references public.subscription_plans(id),
  status text not null
    check (status in ('trialing','pending_payment','active','past_due','expired','cancelled','grandfathered')),
  billing_interval text not null default 'none'
    check (billing_interval in ('none','monthly','yearly')),
  starts_at timestamptz not null default now(),
  trial_started_at timestamptz,
  trial_ends_at timestamptz,
  current_period_start timestamptz,
  current_period_end timestamptz,
  grandfathered boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.isp_subscription_payments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.isp_organizations(id) on delete restrict,
  subscription_id uuid not null
    references public.isp_subscriptions(id) on delete restrict,
  plan_id uuid references public.subscription_plans(id) on delete restrict,
  amount numeric not null check (amount > 0),
  currency text not null default 'PKR',
  billing_interval text not null
    check (billing_interval in ('monthly','yearly')),
  payment_method text not null
    check (payment_method in ('jazzcash','easypaisa','bank_transfer')),
  transaction_reference text not null,
  status text not null default 'pending'
    check (status in ('pending','approved','rejected')),
  submitted_by uuid not null references auth.users(id),
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  admin_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_isp_subscription_payments_plan_id
  on public.isp_subscription_payments (plan_id);

create or replace function public.set_subscription_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists subscription_plans_updated_at on public.subscription_plans;
create trigger subscription_plans_updated_at
before update on public.subscription_plans
for each row execute function public.set_subscription_updated_at();

drop trigger if exists isp_subscriptions_updated_at on public.isp_subscriptions;
create trigger isp_subscriptions_updated_at
before update on public.isp_subscriptions
for each row execute function public.set_subscription_updated_at();

drop trigger if exists isp_subscription_payments_updated_at on public.isp_subscription_payments;
create trigger isp_subscription_payments_updated_at
before update on public.isp_subscription_payments
for each row execute function public.set_subscription_updated_at();

alter table public.subscription_plans enable row level security;
alter table public.isp_subscriptions enable row level security;
alter table public.isp_subscription_payments enable row level security;

commit;

-- Read-only verification after applying:
-- select table_name from information_schema.tables
-- where table_schema = 'public'
--   and table_name in ('subscription_plans','isp_subscriptions','isp_subscription_payments')
-- order by table_name;
-- select tgname from pg_trigger
-- where not tgisinternal
--   and tgrelid in ('public.subscription_plans'::regclass,
--                   'public.isp_subscriptions'::regclass,
--                   'public.isp_subscription_payments'::regclass)
-- order by tgname;
--
-- NOTE: CREATE TABLE IF NOT EXISTS does not reconcile a pre-existing table's
-- definition. The existing staging tables were separately audited against this DDL.
-- Review and apply only to the dedicated staging Supabase project first.
