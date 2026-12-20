-- Migration 002: security hardening. Safe to run more than once.
-- Functions in the public schema can be called through the API by default. These are internal
-- trigger and helper functions, so nobody needs to call them directly.
revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

-- Tables and sequences created later must not be open to signed-out visitors either.
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on sequences from anon;
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
