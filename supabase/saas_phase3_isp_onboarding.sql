-- NetConnect Pro SaaS Phase 3: ISP application and platform approval workflow.
-- Additive only. Requires Phase 1 and Phase 2 migrations to have been reviewed
-- and applied successfully. Do NOT run on production until a fresh backup exists.
-- This migration does not create tenant dashboards or enable cross-tenant access.

begin;

create table if not exists public.platform_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.platform_admins enable row level security;
drop policy if exists "platform admins read own membership" on public.platform_admins;
create policy "platform admins read own membership"
  on public.platform_admins for select to authenticated
  using (user_id = auth.uid());

-- Preserve the existing Wancome owner as the initial platform operator.
-- This is intentionally based on the organization created in Phase 1.
insert into public.platform_admins (user_id)
select owner_user_id
from public.isp_organizations
where slug = 'wancome'
on conflict (user_id) do nothing;

create table if not exists public.isp_signup_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  business_name text not null check (length(trim(business_name)) between 2 and 100),
  requested_slug text not null,
  status text not null default 'pending'
    check (status in ('pending','approved','rejected')),
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  rejection_note text,
  organization_id uuid references public.isp_organizations(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint isp_signup_slug_format check (requested_slug ~ '^[a-z0-9]([a-z0-9-]{1,38}[a-z0-9])?$')
);

create index if not exists isp_signup_requests_status_created_idx
  on public.isp_signup_requests (status, created_at desc);

-- Prevent two pending applications from reserving the same ISP web ID.
create unique index if not exists isp_signup_pending_slug_unique
  on public.isp_signup_requests (requested_slug)
  where status = 'pending';

alter table public.isp_signup_requests enable row level security;
drop policy if exists "applicants read own request" on public.isp_signup_requests;
create policy "applicants read own request"
  on public.isp_signup_requests for select to authenticated
  using (user_id = auth.uid());

drop policy if exists "platform admins read all requests" on public.isp_signup_requests;
create policy "platform admins read all requests"
  on public.isp_signup_requests for select to authenticated
  using (exists (select 1 from public.platform_admins pa where pa.user_id = auth.uid()));

create or replace function public.submit_isp_signup_request(
  p_business_name text,
  p_requested_slug text
) returns uuid
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_user uuid := auth.uid();
  v_request uuid;
  v_name text := trim(coalesce(p_business_name, ''));
  v_slug text := lower(trim(coalesce(p_requested_slug, '')));
begin
  if v_user is null then raise exception 'Please sign in before submitting an application.'; end if;
  if length(v_name) < 2 or length(v_name) > 100 then
    raise exception 'Business name must be between 2 and 100 characters.';
  end if;
  if v_slug !~ '^[a-z0-9]([a-z0-9-]{1,38}[a-z0-9])?$' then
    raise exception 'Use a 3–40 character web ID with lowercase letters, numbers or hyphens.';
  end if;
  if exists (select 1 from public.profiles p where p.id = v_user and p.organization_id is not null) then
    raise exception 'This account already belongs to an ISP organization.';
  end if;
  if exists (select 1 from public.isp_signup_requests r where r.user_id = v_user and r.status = 'pending') then
    raise exception 'Your ISP application is already pending review.';
  end if;
  if exists (select 1 from public.isp_organizations o where o.slug = v_slug) then
    raise exception 'This ISP web ID is already in use.';
  end if;

  insert into public.isp_signup_requests (user_id, business_name, requested_slug, status)
  values (v_user, v_name, v_slug, 'pending')
  on conflict (user_id) do update
    set business_name = excluded.business_name,
        requested_slug = excluded.requested_slug,
        status = 'pending',
        reviewed_by = null,
        reviewed_at = null,
        rejection_note = null,
        organization_id = null,
        updated_at = now()
  returning id into v_request;

  return v_request;
end;
$$;

create or replace function public.review_isp_signup_request(
  p_request_id uuid,
  p_decision text,
  p_rejection_note text default null
) returns uuid
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_request public.isp_signup_requests%rowtype;
  v_org uuid;
begin
  if auth.uid() is null or not exists (
    select 1 from public.platform_admins pa where pa.user_id = auth.uid()
  ) then
    raise exception 'Only a platform administrator can review ISP applications.';
  end if;
  if p_decision not in ('approve','reject') then
    raise exception 'Decision must be approve or reject.';
  end if;

  select * into v_request
  from public.isp_signup_requests
  where id = p_request_id
  for update;

  if not found then raise exception 'Application not found.'; end if;
  if v_request.status <> 'pending' then raise exception 'This application has already been reviewed.'; end if;

  if p_decision = 'reject' then
    update public.isp_signup_requests
    set status = 'rejected',
        reviewed_by = auth.uid(),
        reviewed_at = now(),
        rejection_note = nullif(trim(coalesce(p_rejection_note, '')), ''),
        updated_at = now()
    where id = p_request_id;
    return null;
  end if;

  if exists (select 1 from public.isp_organizations where slug = v_request.requested_slug) then
    raise exception 'The requested ISP web ID is no longer available.';
  end if;

  insert into public.isp_organizations (business_name, slug, status, owner_user_id)
  values (v_request.business_name, v_request.requested_slug, 'approved', v_request.user_id)
  returning id into v_org;

  update public.profiles
  set organization_id = v_org, role = 'admin'
  where id = v_request.user_id;

  if not found then raise exception 'Applicant profile was not found.'; end if;

-- Business settings are intentionally created in the later tenant-settings migration.
  -- The legacy table still enforces id = 1, so inserting here would collide with Wancome.

  update public.isp_signup_requests
  set status = 'approved',
      reviewed_by = auth.uid(),
      reviewed_at = now(),
      organization_id = v_org,
      updated_at = now()
  where id = p_request_id;

  return v_org;
end;
$$;

revoke all on function public.submit_isp_signup_request(text, text) from public, anon;
grant execute on function public.submit_isp_signup_request(text, text) to authenticated;
revoke all on function public.review_isp_signup_request(uuid, text, text) from public, anon;
grant execute on function public.review_isp_signup_request(uuid, text, text) to authenticated;

commit;

-- Manual checks after applying in a staging project:
-- 1. Verify the Wancome owner appears in platform_admins.
-- 2. Sign up a separate test user; submit a request; confirm it can read only its request.
-- 3. Confirm only the platform admin can list/review requests.
-- 4. Approve the test request and verify its profile gets the new organization_id and admin role.
-- 5. Do NOT onboard real ISPs until all frontend queries, business_settings keying,
--    unique constraints, storage policies, and cross-tenant RLS tests are complete.
