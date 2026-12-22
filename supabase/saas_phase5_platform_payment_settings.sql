-- Platform-wide SaaS payment receiving details (staging first).
create table if not exists public.platform_payment_settings (
  id integer primary key default 1 check (id = 1),
  jazzcash_account_title text,
  jazzcash_number text,
  easypaisa_account_title text,
  easypaisa_number text,
  bank_name text,
  bank_account_title text,
  bank_account_number text,
  bank_iban text,
  payment_instructions text,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

alter table public.platform_payment_settings enable row level security;

drop policy if exists "Authenticated users can view SaaS payment details" on public.platform_payment_settings;
create policy "Authenticated users can view SaaS payment details"
on public.platform_payment_settings for select
to authenticated
using (true);

drop policy if exists "Platform admins can insert SaaS payment details" on public.platform_payment_settings;
create policy "Platform admins can insert SaaS payment details"
on public.platform_payment_settings for insert
to authenticated
with check (public.is_platform_admin());

drop policy if exists "Platform admins can update SaaS payment details" on public.platform_payment_settings;
create policy "Platform admins can update SaaS payment details"
on public.platform_payment_settings for update
to authenticated
using (public.is_platform_admin())
with check (public.is_platform_admin());

grant select, insert, update on public.platform_payment_settings to authenticated;
