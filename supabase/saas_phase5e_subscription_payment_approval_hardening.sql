-- NetConnect Pro SaaS Phase 5E: harden subscription payment approval.
-- STAGING FIRST. Replaces the audited review RPC without changing its signature or ACL.
-- Approval now requires an active plan and exact amount/currency match for the
-- selected monthly/yearly price. Rejections remain available for pending requests.
-- No existing payment or subscription rows are modified by applying this migration.

begin;

create or replace function public.review_isp_subscription_payment(
  p_payment_id uuid,
  p_decision text,
  p_admin_note text default null
)
returns void
language plpgsql
security definer
set search_path to 'public', 'auth'
as $phase5e$
declare
  v_payment public.isp_subscription_payments%rowtype;
  v_plan public.subscription_plans%rowtype;
  v_expected_amount numeric;
  v_now timestamptz := now();
begin
  if auth.uid() is null or not public.is_platform_admin() then
    raise exception 'Platform admin access required';
  end if;

  if p_decision is null or p_decision not in ('approve', 'reject') then
    raise exception 'Invalid decision';
  end if;

  select *
    into v_payment
    from public.isp_subscription_payments
   where id = p_payment_id
   for update;

  if not found then
    raise exception 'Payment request not found';
  end if;

  if v_payment.status is distinct from 'pending' then
    raise exception 'Only pending payments can be reviewed';
  end if;

  if p_decision = 'approve' then
    if v_payment.billing_interval not in ('monthly', 'yearly') then
      raise exception 'Invalid billing interval';
    end if;

    select *
      into v_plan
      from public.subscription_plans
     where id = v_payment.plan_id
       and is_active = true
     for share;

    if not found then
      raise exception 'Selected plan is missing or inactive';
    end if;

    if v_payment.currency is distinct from v_plan.currency then
      raise exception 'Payment currency does not match the selected plan';
    end if;

    v_expected_amount := case
      when v_payment.billing_interval = 'yearly' then v_plan.yearly_price
      else v_plan.monthly_price
    end;

    if v_payment.amount is distinct from v_expected_amount then
      raise exception 'Payment amount does not match the selected plan price';
    end if;

    update public.isp_subscriptions
       set plan_id = v_payment.plan_id,
           status = 'active',
           billing_interval = v_payment.billing_interval,
           starts_at = coalesce(starts_at, v_now),
           current_period_start = v_now,
           current_period_end = case
             when v_payment.billing_interval = 'yearly'
               then v_now + interval '1 year'
             else v_now + interval '1 month'
           end,
           updated_at = v_now
     where id = v_payment.subscription_id
       and organization_id = v_payment.organization_id
       and grandfathered = false;

    if not found then
      raise exception 'Matching non-grandfathered subscription not found';
    end if;
  end if;

  update public.isp_subscription_payments
     set status = case
           when p_decision = 'approve' then 'approved'
           else 'rejected'
         end,
         reviewed_by = auth.uid(),
         reviewed_at = v_now,
         admin_note = p_admin_note,
         updated_at = v_now
   where id = p_payment_id;
end;
$phase5e$;

commit;

-- Read-only verification:
-- select p.oid::regprocedure, pg_get_functiondef(p.oid), p.prosecdef,
--        p.proconfig, p.proacl
-- from pg_proc p
-- join pg_namespace n on n.oid = p.pronamespace
-- where n.nspname = 'public'
--   and p.proname = 'review_isp_subscription_payment';
--
-- Test on staging with disposable data:
-- 1. Exact active-plan amount/currency: approval succeeds.
-- 2. Wrong amount or currency: approval fails and request remains pending.
-- 3. Inactive/missing plan: approval fails and request remains pending.
-- 4. Reject a pending request: rejection succeeds without activating subscription.
-- 5. Re-review an approved/rejected request: fails.
-- 6. Non-platform-admin invocation: fails.
-- Do not apply to production until backup/restore and all launch gates pass.
