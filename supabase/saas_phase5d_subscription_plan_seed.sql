-- NetConnect Pro SaaS Phase 5D: idempotent default subscription plan seed.
-- STAGING FIRST. Inserts only missing plan codes; existing plan rows/prices are
-- deliberately not overwritten. Review pricing before any production use.
-- Values match the staging plan rows confirmed during the project audit.

begin;

insert into public.subscription_plans
  (code, name, monthly_price, yearly_price, max_customers, currency, is_active)
values
  ('starter', 'Starter', 1499.00, 14990.00, 100, 'PKR', true),
  ('professional', 'Professional', 2999.00, 29990.00, 500, 'PKR', true),
  ('enterprise', 'Enterprise', 5999.00, 59990.00, null, 'PKR', true)
on conflict (code) do nothing;

commit;

-- Read-only verification:
-- select code, name, monthly_price, yearly_price, max_customers, currency, is_active
-- from public.subscription_plans
-- where code in ('starter','professional','enterprise')
-- order by monthly_price;
--
-- This migration does not change the price or status of an existing plan.
-- If existing plan rows need price changes, make that a separately approved change.
