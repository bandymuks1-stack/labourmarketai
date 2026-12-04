-- ════════════════════════════════════════════════════════════════════════
-- 20261204150000 — signup_completed: one completed registration, ONE row.
--
-- OWNER REQUIREMENT (2026-12-04): a really completed registration is counted
-- exactly once, whatever the browser, device, re-login or page refresh, and
-- withdrawing / giving analytics consent again must not change the count.
--
-- DEFINITION. A registration is complete when the account finishes its first
-- onboarding: `complete_onboarding` (0006, current definition in production)
-- sets `profiles.onboarded_at = coalesce(onboarded_at, now())`, i.e. once per
-- account. The app's onboarding server action (lib/auth/actions.ts →
-- lib/telemetry/signup-completed.ts) writes the `signup_completed` row through
-- the EXISTING telemetry path (recordTelemetryEvent, the person's own session,
-- RLS `pilot_events_insert`) right after that RPC. No browser emits it any more.
--
-- WHAT THIS MIGRATION ADDS (additive; no table, column, policy or grant on
-- pilot_events changes; no existing row is read out, changed or removed):
--   1. A partial UNIQUE index: at most one `signup_completed` row per account
--      among rows written by the server path (`session_id = 'server:signup'`).
--      Rows written before this migration (browser-emitted, various session
--      ids) are outside its predicate, so it builds over existing history.
--   2. A BEFORE INSERT trigger, only for `event_name = 'signup_completed'`,
--      that refuses the row unless
--        - it names an account (profile_id not null; RLS already pins it to
--          auth.uid() for a non-admin caller),
--        - that account's onboarding completed within the last 15 minutes
--          (so it can be written only at the moment of completion, never for
--          an old account, never before onboarding),
--        - no earlier `signup_completed` row exists for the account (history
--          included: an account counted by the old browser path is not
--          counted again);
--      and then sets `session_id = 'server:signup'` (so every accepted row is
--      under the unique index) and `metadata.surface` from the account's FIRST
--      auth identity provider, from the closed set email | google |
--      linkedin_oidc | facebook (removed otherwise). The caller's surface is
--      never trusted.
--   Two concurrent inserts for one account both pass the existence check; the
--   unique index rejects the second (23505).
--
-- SECURITY DEFINER, on purpose: the trigger must see pilot_events history
-- (SELECT is admin-only, 0020) and auth.identities, neither of which the
-- inserting person may read. It reads ONLY: profiles.onboarded_at of the
-- inserting row's own account, the provider of that account's oldest
-- identity, and the existence of that account's signup_completed rows. It
-- returns nothing to the caller but the (possibly refused) row itself, writes
-- nothing else, runs no dynamic SQL, pins search_path, and is not executable
-- by any client role (trigger functions need no EXECUTE grant).
--
-- DATA SCOPE. The row stays what 0020 allows: pseudonymous profile_id,
-- bounded columns, allowlisted metadata. The only value this migration adds
-- to a row is the closed-set `surface` label. No e-mail, name or identity id
-- is copied anywhere.
--
-- Carries NO human-gate annotation: RED class (SECURITY DEFINER + trigger +
-- REVOKE), awaiting the owner's approval. Apply via Supabase MCP
-- apply_migration only, never `supabase db push`.
-- Regression: supabase/tests/20261204150000_signup_completed_once_per_account_regression.sql
-- ROLLBACK: supabase/rollbacks/20261204150000_signup_completed_once_per_account.down.sql
--   (drop trigger, function and index; rows already written stay).
-- ════════════════════════════════════════════════════════════════════════

-- @plan-cache-proof: n/a — a uniqueness constraint only; no RPC or reader filters by it.
-- 1. One server-path signup_completed row per account.
create unique index if not exists uq_pilot_events_signup_completed_once
  on public.pilot_events (profile_id)
  where event_name = 'signup_completed' and session_id = 'server:signup';

-- 2. The insert check.
create or replace function public.pilot_events_signup_completed_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_onboarded_at timestamptz;
  v_provider     text;
begin
  if new.profile_id is null then
    raise exception 'signup_completed_requires_account'
      using errcode = 'P0001';
  end if;

  select p.onboarded_at into v_onboarded_at
    from public.profiles p
   where p.id = new.profile_id;
  if v_onboarded_at is null
     or v_onboarded_at < now() - interval '15 minutes'
     or v_onboarded_at > now() + interval '1 minute' then
    raise exception 'signup_completed_not_at_onboarding'
      using errcode = 'P0001';
  end if;

  if exists (
    select 1 from public.pilot_events e
     where e.profile_id = new.profile_id
       and e.event_name = 'signup_completed'
  ) then
    raise exception 'signup_completed_already_recorded'
      using errcode = '23505';
  end if;

  new.session_id := 'server:signup';

  select i.provider into v_provider
    from auth.identities i
   where i.user_id = new.profile_id
   order by i.created_at asc nulls last, i.id asc
   limit 1;

  new.metadata := coalesce(new.metadata, '{}'::jsonb) - 'surface';
  if v_provider in ('email', 'google', 'linkedin_oidc', 'facebook') then
    new.metadata := new.metadata || jsonb_build_object('surface', v_provider);
  end if;

  return new;
end
$$;

comment on function public.pilot_events_signup_completed_guard() is
  'signup_completed once per account, only at onboarding completion; surface from the first auth identity. 20261204150000.';

revoke all on function public.pilot_events_signup_completed_guard() from public;
revoke all on function public.pilot_events_signup_completed_guard() from anon;
revoke all on function public.pilot_events_signup_completed_guard() from authenticated;

drop trigger if exists trg_pilot_events_signup_completed on public.pilot_events;
create trigger trg_pilot_events_signup_completed
  before insert on public.pilot_events
  for each row
  when (new.event_name = 'signup_completed')
  execute function public.pilot_events_signup_completed_guard();

-- ROLLBACK (also as supabase/rollbacks/20261204150000_signup_completed_once_per_account.down.sql):
--   drop trigger if exists trg_pilot_events_signup_completed on public.pilot_events;
--   drop function if exists public.pilot_events_signup_completed_guard();
--   drop index if exists public.uq_pilot_events_signup_completed_once;
