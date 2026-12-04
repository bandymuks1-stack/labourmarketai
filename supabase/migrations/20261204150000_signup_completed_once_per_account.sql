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
-- account. The app writes the `signup_completed` row through the EXISTING
-- telemetry path (recordTelemetryEvent, the person's own session, RLS
-- `pilot_events_insert`), and ONLY when the person has given analytics
-- consent (the Cookie Policy promise "usage measurement only with your
-- consent"): at onboarding completion (lib/auth/actions.ts), or, when that
-- write was lost or consent came later, once at a later visit inside the
-- window below (lib/telemetry/signup-completed-actions.ts). No browser emits
-- the event itself any more.
--
-- APPLY ORDER (see the PR body):
--   1. PR #4003's migration 20261204070000 first: it makes
--      `profiles.onboarded_at` server-controlled (set once by onboarding; the
--      signed-in user can neither set, change nor clear it). This trigger
--      trusts onboarded_at as "the moment onboarding completed"; there is no
--      other server-only signal of completion, so it relies on #4003 for it.
--   2. This migration.
--   3. Then the app deploy (merge). Applied in that order the dedupe step
--      below finds nothing; it exists so that a deploy which ran first can
--      never block the unique index.
--
-- WHAT THIS MIGRATION DOES (no table, column, policy or grant on
-- pilot_events changes; no row is removed):
--   0. DEDUPE (non-destructive). If server-path rows were written before this
--      migration (deploy before migration), the later duplicates per account
--      are relabelled `session_id = 'server:signup:dup'`, so the unique index
--      below can be built. The earliest row per account keeps its label. Only
--      `signup_completed` rows with `session_id = 'server:signup'` can be
--      touched; nothing else is changed.
--   1. A partial UNIQUE index: at most one `signup_completed` row per account
--      among rows written by the server path (`session_id = 'server:signup'`).
--      Rows written before (browser-emitted, other session ids) are outside
--      its predicate.
--   2. A BEFORE INSERT trigger, only for `event_name = 'signup_completed'`,
--      that refuses the row unless
--        - FIRST, before anything is read: the row names an account and it is
--          the caller's own (`auth.uid()`), or the caller is a privileged
--          server role (service_role, or a direct database session with no
--          request JWT). No caller can learn anything about another
--          account's onboarding or history from the answer;
--        - the account's onboarding completed within the last 7 days (the
--          window of the later-visit repair; never an old account, never
--          before onboarding);
--        - no earlier `signup_completed` row exists for the account (history
--          included: an account counted by the old browser path is not
--          counted again).
--      EVERY refusal raises the same generic error ('signup_completed_refused',
--      P0001), so the reason is not an oracle either.
--      An accepted row gets `session_id = 'server:signup'` (so it is under the
--      unique index) and `metadata.surface` from the account's FIRST auth
--      identity provider, from the closed set email | google | linkedin_oidc |
--      facebook (removed otherwise). The caller's surface is never trusted.
--   Two concurrent inserts for one account both pass the existence check; the
--   unique index rejects the second (23505).
--
-- WHY 7 DAYS. The row's created_at is when it is written and the funnel
-- buckets by week; one week keeps a repaired or later-consented row at worst
-- in the next weekly bucket, and the trigger never accepts a row for an
-- account onboarded long ago. Withdrawing and giving consent again inside the
-- window cannot add a second row (existence check + unique index).
--
-- SECURITY DEFINER, on purpose: the trigger must see pilot_events history
-- (SELECT is admin-only, 0020) and auth.identities, neither of which the
-- inserting person may read. It reads ONLY data of the caller's OWN account
-- (checked first): profiles.onboarded_at, the provider of the oldest
-- identity, and the existence of signup_completed rows. It returns nothing to
-- the caller but the (possibly refused) row itself, writes nothing else, runs
-- no dynamic SQL, pins search_path, and is not executable by any client role
-- (trigger functions need no EXECUTE grant).
--
-- DATA SCOPE. The row stays what 0020 allows: pseudonymous profile_id,
-- bounded columns, allowlisted metadata. The only value this migration adds
-- to a row is the closed-set `surface` label. No e-mail, name or identity id
-- is copied anywhere.
--
-- Carries NO human-gate annotation: RED class (SECURITY DEFINER + trigger +
-- REVOKE + a guarded UPDATE), awaiting the owner's approval. Apply via
-- Supabase MCP apply_migration only, never `supabase db push`.
-- Regression: supabase/tests/20261204150000_signup_completed_once_per_account_regression.sql
--   and the dedupe case (…_dedupe_before.sql, then this file, then …_dedupe_after.sql).
-- ROLLBACK: supabase/rollbacks/20261204150000_signup_completed_once_per_account.down.sql
--   (drop trigger, function and index; rows already written stay, relabelled
--   duplicates keep their 'server:signup:dup' label).
-- ════════════════════════════════════════════════════════════════════════

-- 0. Dedupe server-path rows written before this migration (normally none).
update public.pilot_events e
   set session_id = 'server:signup:dup'
 where e.event_name = 'signup_completed'
   and e.session_id = 'server:signup'
   and e.id in (
     select d.id
       from (
         select p.id,
                row_number() over (partition by p.profile_id order by p.created_at asc, p.id asc) as rn
           from public.pilot_events p
          where p.event_name = 'signup_completed'
            and p.session_id = 'server:signup'
       ) d
      where d.rn > 1
   );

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
  v_uid          uuid := auth.uid();
  v_role         text := auth.role();
  v_onboarded_at timestamptz;
  v_provider     text;
begin
  -- FIRST, before any read: the caller's own account, or a privileged server
  -- role (service_role, or a direct session without a request JWT).
  -- NULL-safe (lib/guards/null-safe-authorization-guards.test.ts): allowed
  -- only when the expression is proven TRUE; a NULL caller id is a refusal.
  if new.profile_id is null
     or not coalesce(
       new.profile_id = v_uid
       or (v_uid is null and coalesce(v_role, 'service_role') = 'service_role'),
       false
     ) then
    raise exception 'signup_completed_refused' using errcode = 'P0001';
  end if;

  select p.onboarded_at into v_onboarded_at
    from public.profiles p
   where p.id = new.profile_id;
  if v_onboarded_at is null
     or v_onboarded_at < now() - interval '7 days'
     or v_onboarded_at > now() + interval '1 minute' then
    raise exception 'signup_completed_refused' using errcode = 'P0001';
  end if;

  if exists (
    select 1 from public.pilot_events e
     where e.profile_id = new.profile_id
       and e.event_name = 'signup_completed'
  ) then
    raise exception 'signup_completed_refused' using errcode = 'P0001';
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
  'signup_completed once per account: own account only (checked first), within 7 days of onboarding, one generic refusal; surface from the first auth identity. 20261204150000.';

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
--   (the dedupe relabel stays: relabelled rows are duplicates, and the
--   'server:signup:dup' label keeps them distinguishable.)
