-- =====================================================================
-- MootCourt AI: permission fix
-- Run this once in Supabase: Dashboard → SQL Editor → New query → Run.
-- Safe to run more than once. It only adds permissions; no data is changed.
-- =====================================================================
grant usage on schema public to authenticated, service_role;

-- Signed-in users: the law library is read-only
grant select on public.law_sections to authenticated;

-- Signed-in users: their own cases, trials, messages and objections
grant select, insert, update, delete
  on public.cases, public.case_chunks, public.trials, public.messages, public.objections
  to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;

-- The seed scripts (secret key) need full access to load the law library
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;
