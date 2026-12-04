-- Rollback for 20261204150000_signup_completed_once_per_account.sql
-- Removes the once-per-account check and its index. No data is removed:
-- signup_completed rows already written stay, and any row the migration's
-- dedupe step relabelled keeps `session_id = 'server:signup:dup'` (it was a
-- duplicate; the label keeps it distinguishable). After this rollback the
-- app's onboarding action still writes at most one row per first onboarding
-- with consent (it reads onboarded_at before the RPC), but the database no
-- longer refuses a second row, another account's row, or sets the surface
-- label. The app's later-visit repair (signup-completed-actions.ts) would
-- then be held only by its device marker: disable it (or roll the app back)
-- together with this rollback.

begin;

drop trigger if exists trg_pilot_events_signup_completed on public.pilot_events;
drop function if exists public.pilot_events_signup_completed_guard();
drop index if exists public.uq_pilot_events_signup_completed_once;

commit;
