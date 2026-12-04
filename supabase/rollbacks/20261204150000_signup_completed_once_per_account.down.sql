-- Rollback for 20261204150000_signup_completed_once_per_account.sql
-- Removes the once-per-account check and its index. No data is removed:
-- signup_completed rows already written stay. After this rollback the app's
-- onboarding action still writes one row per first onboarding (it reads
-- onboarded_at before the RPC), but the database no longer refuses a second
-- row or sets the surface label.

begin;

drop trigger if exists trg_pilot_events_signup_completed on public.pilot_events;
drop function if exists public.pilot_events_signup_completed_guard();
drop index if exists public.uq_pilot_events_signup_completed_once;

commit;
