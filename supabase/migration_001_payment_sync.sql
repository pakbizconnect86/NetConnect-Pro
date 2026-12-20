-- Migration 001: recalculate customer payment status and invoice status when a payment is
-- deleted (or moved to another month). Safe to run more than once.
-- Run in the Supabase SQL Editor on an existing database. New installs already get this from schema.sql.
begin;

-- Payment sync. The customer's payment_status follows their most recent billing month
-- (or 'Pending' when no payments are left). An invoice follows the payment for its month:
-- its status and amount are copied from the payment, and when that payment is deleted or
-- moved to another month the invoice is unlinked and returns to 'Pending'.
create or replace function public.refresh_customer_payment_status(p_customer_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_status text;
begin
  select status into v_status from public.payments
   where customer_id = p_customer_id order by payment_month desc limit 1;
  update public.customers set payment_status = coalesce(v_status, 'Pending')
   where id = p_customer_id and payment_status is distinct from coalesce(v_status, 'Pending');
end $$;

create or replace function public.after_payment_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE'
     or (tg_op = 'UPDATE' and (old.customer_id is distinct from new.customer_id or old.payment_month is distinct from new.payment_month)) then
    -- the old payment no longer covers its old customer/month
    update public.invoices set payment_id = null, status = 'Pending'
     where payment_id = old.id or (customer_id = old.customer_id and billing_month = old.payment_month);
  end if;
  if tg_op in ('UPDATE', 'DELETE') then
    perform public.refresh_customer_payment_status(old.customer_id);
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    update public.invoices set payment_id = new.id, amount = new.amount, status = new.status
     where customer_id = new.customer_id and billing_month = new.payment_month;
    perform public.refresh_customer_payment_status(new.customer_id);
  end if;
  return null;
end $$;

drop trigger if exists payments_after_change on public.payments;
create trigger payments_after_change after insert or update or delete on public.payments
  for each row execute function public.after_payment_change();

revoke all on function public.refresh_customer_payment_status(uuid) from public, anon, authenticated;
revoke all on function public.after_payment_change() from public, anon, authenticated;

-- Repair existing data affected by the old trigger.
-- 0) Release stale links (an invoice pointing at a payment from a different customer or month).
update public.invoices i set payment_id = null
 where i.payment_id is not null
   and not exists (select 1 from public.payments p where p.id = i.payment_id and p.customer_id = i.customer_id and p.payment_month = i.billing_month);

-- 1) Invoices follow the payment for their billing month (links it if the link was lost).
update public.invoices i
   set payment_id = p.id, amount = p.amount, status = p.status
  from public.payments p
 where p.customer_id = i.customer_id and p.payment_month = i.billing_month
   and (i.payment_id is distinct from p.id or i.amount <> p.amount or i.status <> p.status);

-- 2) Invoices whose payment no longer exists cannot be Paid or Overdue: back to Pending.
update public.invoices i
   set payment_id = null, status = 'Pending'
 where not exists (select 1 from public.payments p where p.customer_id = i.customer_id and p.payment_month = i.billing_month)
   and (i.payment_id is not null or i.status <> 'Pending');

-- 3) Customers that have payments take the status of their latest billing month.
--    Customers with no payments are left as they are.
update public.customers c
   set payment_status = l.status
  from (select distinct on (customer_id) customer_id, status from public.payments order by customer_id, payment_month desc) l
 where l.customer_id = c.id and c.payment_status is distinct from l.status;

commit;
