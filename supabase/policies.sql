-- NetConnect Pro: row level security. Run after schema.sql.

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin')
$$;
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

-- No access for signed-out visitors, now or for tables added later
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on sequences from anon;
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;

-- Internal trigger/helper functions must not be callable through the API
revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.after_payment_change() from public, anon, authenticated;
revoke all on function public.refresh_customer_payment_status(uuid) from public, anon, authenticated;

alter table public.profiles enable row level security;
alter table public.customers enable row level security;
alter table public.plans enable row level security;
alter table public.payments enable row level security;
alter table public.invoices enable row level security;
alter table public.business_settings enable row level security;

-- Business tables: admins only
do $$
declare t text;
begin
  foreach t in array array['customers', 'plans', 'payments', 'invoices', 'business_settings'] loop
    execute format('drop policy if exists "admin full access" on public.%I', t);
    execute format('create policy "admin full access" on public.%I for all to authenticated using (public.is_admin()) with check (public.is_admin())', t);
  end loop;
end $$;

-- Profiles: each user reads their own row and may change only their own name (never the role)
drop policy if exists "read own profile" on public.profiles;
create policy "read own profile" on public.profiles for select to authenticated using (id = auth.uid());
drop policy if exists "update own profile" on public.profiles;
create policy "update own profile" on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());
revoke insert, update, delete on public.profiles from authenticated;
grant update (full_name) on public.profiles to authenticated;

-- Logo storage (public read, admin write)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('logos', 'logos', true, 1048576, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update set public = true, file_size_limit = 1048576, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists "logos admin write" on storage.objects;
create policy "logos admin write" on storage.objects for all to authenticated
  using (bucket_id = 'logos' and public.is_admin()) with check (bucket_id = 'logos' and public.is_admin());
