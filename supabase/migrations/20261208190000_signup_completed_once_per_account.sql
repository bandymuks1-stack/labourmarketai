-- @human-gate-approved — acknowledgement ONLY that this is an intentional RED
-- change (a trigger, an UPDATE inside a DO block / function body). It is NOT the
-- owner's approval: draft PR + needs-human-gate; the owner approves and applies.
-- ════════════════════════════════════════════════════════════════════════
-- 20261208190000 — signup_completed: one completed registration, ONE row.
--
-- OWNER REQUIREMENT (2026-12-04): a really completed registration is counted
-- exactly once, whatever the browser, device, re-login or page refresh, and
-- withdrawing / giving analytics consent again must not change the count.
-- No new analytics system: the row stays a `pilot_events` row and the
-- existing readers count it.
--
-- DEFINITION. A registration is complete when the account finishes its first
-- onboarding: `complete_onboarding` sets `profiles.onboarded_at` once per
-- account. THE CANONICAL ROW of a completed registration is the ONE
-- `signup_completed` row per ACCOUNT (in any environment) written by the
-- recorder below (`session_id = 'server:signup'`), dated at the completion
-- (`created_at = profiles.onboarded_at`), labelled with the environment of
-- the request that wrote it (ENVIRONMENT below).
--
-- LEGACY ROWS ARE NOT CANONICAL. Before this migration the browser wrote
-- `signup_completed` when the person ARRIVED at onboarding, not when they
-- finished it; a person could have such a row and never finish. Those rows
-- (`session_id` not starting with 'server:signup') stay as history, untouched,
-- but: they never block the recorder (a person who arrived before the cutover
-- and finishes now still gets the canonical row), and a reader counts one
-- ONLY for an account whose onboarding completed BEFORE THE CUTOVER
-- (`profiles.onboarded_at` < the recorded cutover, step C; Codex P2). A
-- person who arrived before the cutover (a legacy arrival row) and finishes
-- AFTER it with analytics refused is therefore not counted: after the cutover
-- only the recorder's consented row counts a completion. A relabelled
-- duplicate ('server:signup:dup') never counts.
-- PRE-CUTOVER 'server:signup' LABELS ARE NOT TRUSTED (Codex P1, P2). Before
-- this migration the insert policy let a client choose its own session_id
-- AND its metadata, and no server writer of that label ever existed, so a row
-- labelled 'server:signup' written before the cutover is a client's claim,
-- not the recorder's, whatever mark or date it carries. Step 2 relabels EVERY
-- such row 'server:signup:untrusted' (never counted, never blocks the
-- recorder, so the real completion can still be recorded); the only
-- 'server:signup' rows ever trusted are the ones the recorder wrote while its
-- insert guard stood, kept by id in the cutover row (step C), never by
-- anything a client can write. Readers count a canonical row only for an
-- account whose `profiles.onboarded_at` is set.
-- THE READING (SQL here and lib/telemetry/signup-completed-canonical.ts):
-- ONE completion per account whose `profiles.onboarded_at` is set, synthetic
-- QA accounts excluded:
--   - an account WITH a canonical production row counts at that row's date
--     (its completion); its legacy rows are ignored, so an early arrival row
--     can never hide or move a real completion (Codex P2);
--   - an account WITHOUT a canonical row counts through its legacy
--     production row(s), ONLY when its onboarding completed before the
--     cutover. The SQL 7-day KPI (step 6) dates that count at the account's
--     `onboarded_at`, its completion, like the canonical row (Codex P3,
--     2026-12-05: a legacy row is an ARRIVAL); a reader of one window's rows
--     (the app's admin funnel) sees it at the row's own date.
-- Why the legacy rows of finished accounts still count: no
-- canonical row can be written for a past completion (the consent of that
-- moment is not known on the server), so dropping them would empty every
-- past week; keeping them keeps every past completion of everyone who
-- really finished, and removes only the people who never did. After the cutover no legacy row can be written (step 5),
-- and a legacy row written BEFORE it (an arrival) no longer counts for a
-- completion AFTER it: the cutover is recorded durably (step C), not a date
-- constant in code.
--
-- APPLY ORDER (enforced by step P below, see the PR body):
--   1. PR #4003's migration 20261204130000 first: it makes
--      `profiles.onboarded_at` server-controlled (trigger
--      trg_profiles_onboarded_at_keep: set once by onboarding; the signed-in
--      user can neither set, change nor clear it). The recorder trusts
--      onboarded_at as "the moment onboarding completed" and dates the row by
--      it, so THIS MIGRATION REFUSES TO APPLY WITHOUT THAT TRIGGER.
--   2. THE APP DEPLOY FIRST (merge of this PR, deploy-vps), THEN
--   3. this migration, WITHIN 2 HOURS AFTER THE APP DEPLOY IS HEALTHY
--      (minutes is the plan). Never the other way round: step 5 refuses every insert the old
--      app's browser writer makes, so a migration applied while the old app
--      still runs would lose the completions of that gap with no repair. The
--      new app tolerates the recorder's absence: until this migration is
--      applied its recorder call answers "function not found"
--      (PGRST202 / 42883), which the app classifies as RETRYABLE
--      (lib/telemetry/signup-completed.ts isRetryableSignupCompletedFailure),
--      writes nothing and leaves the later-visit repair pending; once this
--      migration is applied, that repair records the completion of anyone
--      from the gap who returns within 30 days of onboarding, dated at the
--      onboarded_at. A completion of that gap is BEFORE the cutover and has
--      no legacy row (the new app writes none), so the recorder's
--      pre-cutover skip does not apply to it (Codex P1, round 10).
--      THE GAP WINDOW (Codex P2, round 12; narrowed to 2 hours by the
--      coordinator, 2026-12-05): that exception holds only for an
--      onboarding at most 2 HOURS before the cutover (cutover_at -
--      interval '2 hours'). One earlier finished under the old app (with
--      analytics off, so no legacy row) and is 'skipped': consenting after
--      the cutover must not add it to an earlier period. So the migration
--      MUST be applied within 2 hours after the app deploy is healthy
--      (minutes is the plan); a completion of a longer gap older than those
--      2 hours would be skipped.
--      RESIDUALS (inherent, stated): (a) inside those 2 hours the recorder
--      cannot tell a completion on the new app from one on the old app that
--      was still serving: a completion on the OLD app with analytics off
--      (so no legacy row) whose person grants consent later is recorded,
--      dated at its onboarded_at (backdated into the gap); (b) the
--      analytics consent lives only in the person's browser, so the server
--      cannot backfill: a person who completes onboarding in the deploy gap
--      AND never returns within 30 days is not counted. Applying the
--      migration minutes after the deploy keeps both as small as they can be.
--
-- WHAT THIS MIGRATION DOES (no table, column, policy or grant on
-- pilot_events changes; no row is removed):
--   C. THE CUTOVER, recorded once (Codex P2): the one-row table
--      `signup_completed_cutover` (no existing settings table fits: the ones
--      in the schema are per-organization or a closed key set) holds
--      `cutover_at` = the FIRST apply's transaction time (a re-apply keeps
--      it) and `recorder_row_ids` = the ids of the rows the recorder wrote
--      while its guard stood (filled on a re-run with the guard in place and
--      by the rollback, see ROLLBACK). RLS on, no policy, no client grant:
--      only the SECURITY DEFINER readers here read it; the app reads
--      `cutover_at` through the admin-only `signup_completed_cutover_v1()`
--      (step 10).
--   P. PRECONDITION: trigger `trg_profiles_onboarded_at_keep` (PR #4003)
--      must exist, enabled, on public.profiles, calling
--      profiles_onboarded_at_keep_v1(); otherwise the whole migration stops
--      before changing anything.
--   0. GUARD: `ops_product_metrics_v1` must still be the body production runs
--      (md5 1c73da29de1863deefc64c1677afe098 =
--      20261013140000_ops_product_metrics_staff_acceptance_v2.sql, or this
--      migration's own body md5 cddffee16871f6bcdd2f3bf789f9f3ed on a re-run); otherwise
--      the whole migration stops before changing anything.
--   1. `pilot_event_environment_v1(metadata)` — IMMUTABLE, pure: 'production'
--      unless the row carries `deploy_env` <> 'production' or
--      `preview_host = true` ('non_production'). The one environment rule of
--      the canonical row, its unique index and the SQL reader.
--   2. RELABEL AND DEDUPE (non-destructive; only session_id changes), under
--      a BRIEF WRITE LOCK on pilot_events (Codex P1: SHARE ROW EXCLUSIVE,
--      taken before the relabel and held through the index and the trigger
--      to the end of this one transaction; reads go on, writers wait for the
--      seconds the index build takes; lock_timeout 10 s, then the migration
--      aborts with nothing changed and is applied again):
--      a. on EVERY apply, a row labelled 'server:signup' whose id is NOT in
--         the cutover row's `recorder_row_ids` is a client's claim and is
--         relabelled 'server:signup:untrusted', whatever its mark or date
--         (Codex P2: the mark is metadata a client could write while the
--         guard was absent, so it is never a trust signal). On the first
--         apply the list is empty: every pre-cutover row is relabelled. A
--         re-apply after the rollback keeps exactly the rows the recorder
--         wrote before the rollback (their ids, kept by the rollback);
--      b. on every apply, a 'server:signup' row of an account whose
--         `profiles.onboarded_at` is not set is relabelled
--         'server:signup:untrusted' (the recorder never writes one);
--      c. on a re-run (trigger present, only recorder rows), rows that would
--         collide in the index are relabelled 'server:signup:dup'; the
--         earliest per account (any environment) keeps its label.
--      Neither relabelled kind is ever counted or blocks the recorder.
--   3. A partial UNIQUE index on (profile_id) among canonical rows: ONE
--      canonical row per ACCOUNT, whatever its environment (coordinator
--      decision 2026-12-05). So two concurrent calls of the same account,
--      from the same or from two environments and under any isolation
--      level, can never both commit a row: the index itself refuses the
--      second (Codex P3, round 13). A preview / local row is never counted
--      by a production reader.
--   4. THE RECORDER `record_signup_completed_v1(...)`, SECURITY DEFINER, the
--      ONLY way a `signup_completed` row can be written. For the CALLER'S OWN
--      account (auth.uid(); there is no account parameter, so no oracle):
--        - consent: anything but the exact word 'granted' → 'skipped', and
--          nothing is read or written (see CONSENT below);
--        - a synthetic QA account (SYNTHETIC below) → 'skipped', nothing
--          written;
--        - onboarding completed within the last 30 days (the later-visit
--          repair window) → else 'refused' / 'not_onboarded';
--        - onboarding completed BEFORE the recorded cutover (step C) AND a
--          countable legacy row of the account in the same environment →
--          'skipped', nothing written: that completion stays represented by
--          its legacy row, so its reporting week never moves (Codex P2). A
--          pre-cutover onboarding WITHOUT a legacy row (completed in the
--          app-deploy → migration gap) is recorded, dated at onboarded_at
--          (Codex P1, round 10), but ONLY within the GAP WINDOW: an
--          onboarding more than 2 hours before the cutover without a legacy
--          row → 'skipped' (Codex P2, rounds 12 and 13);
--        - THE ROW'S ENVIRONMENT is the environment of THIS request, decided
--          on the server (ENVIRONMENT below). No stored pilot_events row is
--          read as evidence of where the onboarding happened (those rows are
--          client-writable; Codex P2, round 13);
--        - A LATER-VISIT REPAIR (`repaired: true`) from a request outside
--          production → 'skipped', nothing written
--          (coordinator decision 2026-12-05): only a production request may
--          repair, so a preview visit can never create the account's one
--          row and hide a production registration. The immediate onboarding
--          write (no `repaired`) may write a preview-labelled row from a
--          preview request: a preview reader counts it, a production reader
--          never does. RESIDUAL (stated): an onboarding completed on a
--          preview whose immediate write failed and that is repaired later
--          by a production request is recorded (and counted) as production;
--        - a canonical row of the account in ANY environment → 'exists'
--          (one completion, one row), checked under the account's ADVISORY
--          lock (never a lock on the profiles row: Codex P2, round 16; the
--          wait is bounded by the function's lock_timeout, 2 s); the unique
--          index on the account is the backstop;
--        - METADATA IS REBUILT HERE, never taken as sent: the app's metadata
--          allowlist (lib/telemetry/actions.ts ALLOWED_METADATA_KEYS, the
--          same keys, pinned by a guard test), scalar values only, strings
--          ≤ 200 chars, `resolution` a closed set; every other key
--          is stripped. `surface` and the environment keys are never taken
--          from the caller (see ENVIRONMENT below), and neither is any
--          organization attribution (`organization_id`, `org_role`,
--          `billing_subject`): a registration is the person's own, and if an
--          organization is ever attributed to it, the server derives it;
--          nor utm_term, outside the documented campaign keys, from ANY
--          caller input (general metadata included: Codex P2, 2026-12-05);
--        - CAMPAIGN (Codex P5): the account's OWN stored first-touch campaign
--          (auth.users.raw_user_meta_data, the six keys, bounded like
--          lib/telemetry/first-touch-user-metadata.ts) always wins; the
--          caller's campaign (its metadata keys, else p_attribution) is used
--          only when the account has none. `campaign_source` records which:
--          'account' | 'first_touch';
--        - an existing canonical row (any environment) → 'exists'; only when
--          that row is in THIS request's environment and carries NO campaign
--          key does this call's campaign fill it ('attribution_filled'). A
--          campaign already on the row (account or first_touch) is NEVER
--          replaced (Codex P2, round 17): the account metadata is
--          user-editable after onboarding, so it is no evidence of the
--          historical campaign;
--        - a LEGACY row never answers 'exists' (it is not canonical);
--        - otherwise ONE row: created_at = profiles.onboarded_at (the
--          completion, also for the later-visit repair; never later than
--          now()), session_id = 'server:signup', locale bounded, and the
--          route reduced to its template by `pilot_event_route_template_v1`
--          (step 8: path only, no query string or fragment, an invitation or
--          auth token segment replaced by '[token]'), and so is the
--          path-like attribution key `landing_path` (Codex P2);
--          the campaign as above; `surface` from the account's
--          FIRST auth identity (closed set);
--        - THE BYTE CAP is measured on the FINAL metadata, after every
--          server field (environment, `surface`, `repaired`) and the
--          trigger's recorder mark (Codex P3, round 11): ≤ 2048 bytes. Over
--          it the campaign keys are dropped first; still over, only the
--          server fields are kept;
--        - A LATER-VISIT REPAIR (`repaired: true` in p_metadata, set by the
--          app's repair action only) stores `repaired: true`, locale
--          'unknown' (the column is NOT NULL; the app's own "unknown" word)
--          and app_version NULL: the return visit's locale and build are not
--          the registration's (Codex P3, round 11). It can only REMOVE data.
--      A concurrent second call waits on the account's advisory lock (at
--      most 2 s, then a retryable failure; or, as a
--      backstop, loses on the unique index) and then takes the
--      'exists' path above (Codex P2): it may only fill a winner's row that
--      has no campaign, by the same rule as the repair.
--   5. A BEFORE INSERT trigger on `signup_completed` rows (SECURITY INVOKER):
--      ANY insert that does not come from the recorder is refused with one
--      generic error (P0001 'signup_completed_refused'): a client insert, an
--      anonymous insert, a service_role or direct insert. So a client insert
--      can never become canonical, whatever session_id or created_at it sends.
--      For the recorder's own insert it keeps created_at inside
--      [now() - 30 days, now()] and stamps the recorder's mark
--      (metadata.recorder = 'v1', step 2a).
--   6. READER: `ops_product_metrics_v1.signup_completed_7d` counts ACCOUNTS
--      with `profiles.onboarded_at` set whose COUNTED completion (THE
--      READING above: the canonical row's date, else, for an account with a
--      legacy row of an onboarding completed before the cutover, its
--      onboarded_at: every account bucketed by its completion, never by an
--      arrival row's date, Codex P3 2026-12-05) is in the last 7
--      days (was: every row), synthetic QA accounts
--      excluded. The result also carries `signup_completed_definition` =
--      'accounts_v1' (Codex P2, round 15): the app labels the count by that
--      field of the SAME response; a response without it (the old body) is
--      never shown as completed registrations. It also adds
--      `onboarding_completed_7d` (Codex P2, round 16): accounts whose
--      onboarding completed in the last 7 days (profiles.onboarded_at),
--      synthetic QA accounts excluded, an aggregate only and NOT consent-
--      gated; the signup-health alerts read it, never the consent-gated
--      count (a completion without consent would raise a false P1).
--      RESIDUAL (Codex P2, 2026-12-05; stated, no code change):
--      onboarded_at has no environment, so a completion on a PREVIEW
--      deployment (same database) counts too and can mask a production
--      signup-broken alert; same root as the open owner decision on
--      environment trust. Every other metric is byte-identical.
--   7. `is_synthetic_qa_account_v1(email, app_metadata)` — IMMUTABLE, pure,
--      no client role: the app's synthetic QA identity rule in SQL.
--   8. `pilot_event_route_template_v1(route)` — IMMUTABLE, pure, no client
--      role: the stored route of the event (Codex P2: a full invitation URL
--      must not leak its token). Keeps only the path (a URL loses its scheme
--      and its authority: user info, host, port, also scheme-relative
--      '//user:pass@host/'; the query string and the fragment are cut; a
--      segment holding '@' becomes '[token]'), and
--      replaces the segment after /invite/ (and anything after it) and a
--      token-looking segment under /auth/ with '[token]'. The app applies the
--      same rule before sending (lib/telemetry/signup-completed-canonical.ts
--      signupRouteTemplate, pinned by the same cases).
--  10. `signup_completed_cutover_v1()` — SECURITY DEFINER, STABLE,
--      executable by `authenticated`, answers ONLY a platform admin
--      (public.is_admin(); anyone else gets NULL): the recorded `cutover_at`,
--      so the app's admin funnel applies the same legacy rule as the SQL
--      reader. Until this migration is applied the app treats the missing
--      function as an unknown read.
--   9. `signup_completed_synthetic_accounts_v1(ids)` — SECURITY DEFINER,
--      STABLE, executable by `authenticated`, answers ONLY a platform admin
--      (public.is_admin(); anyone else gets no row): which of the given
--      account ids (at most 1000) are synthetic QA identities, by step 7's
--      rule. Ids only, never an address or a marker (Codex P2: the admin
--      funnel's campaign column excludes synthetic accounts the same way as
--      the SQL reader, while lib/admin/conversion-funnel.ts keeps its no-PII
--      contract). Until this migration is applied the app treats the missing
--      function as an unknown read: the column shows "unknown", never a
--      number that might include a QA account.
--
-- SYNTHETIC. Production walks create and onboard QA accounts; a walk must
-- not change the statistics. The rule is the app's own isSyntheticViewer
-- (lib/qa/synthetic-fixture.ts): `app_metadata.qa_synthetic` is boolean
-- true, or the e-mail matches `^qa\.[^@]*@labourmarket\.ai$` (case-insensitive,
-- dots literal: Codex P3), the same pattern, pinned equal by
-- lib/telemetry/signup-completed.test.ts.
-- The recorder skips such an account and the 7-day reader excludes it.
--
-- ENVIRONMENT. All deployments share this one project and one API, and
-- nothing a caller sends through it can prove which deployment called, so
-- SQL cannot know the environment by itself. The rule is ONE-WAY: the row is
-- 'non_production' when the server-only setting `lm.deploy_env` (a database /
-- role setting; a client cannot set it through the API) says so, or when the
-- caller marks it non-production (`deploy_env` 'preview' | 'local', or
-- `preview_host` true — the app's server stamps these from VERCEL_ENV and the
-- request host, lib/telemetry/actions.ts). A caller can therefore only move
-- its own row OUT of production, never INTO it over the setting: a preview
-- build always lands outside production. The stored `deploy_env` is the
-- decided word ('production' | 'preview' | 'local'), not the caller's
-- string. Limit, stated: an account holder who calls the API directly from
-- outside any deployment is indistinguishable from the production app; the
-- most that call can do is count the caller's own, really onboarded
-- account once in production — exactly what the production app does.
-- The canonical row takes the environment of the REQUEST that writes it,
-- and nothing else: no stored pilot_events row (they are client-writable) is
-- evidence of where the onboarding happened (coordinator decision
-- 2026-12-05). A later-visit repair writes only from a production request.
--
-- CONSENT. `p_consent` is the person's own statement about their own row:
-- the analytics choice lives in the person's device storage, so the server
-- cannot verify it. It is the SAME trust as the app path (the app forwards
-- the browser's word, lib/telemetry/signup-completed.ts). It can only
-- REMOVE a count; a forged 'granted' counts the caller's own, really
-- onboarded account once, nothing more.
--
-- SECURITY. The recorder is SECURITY DEFINER because it must read
-- pilot_events (SELECT is admin-only, 0020), profiles.onboarded_at and
-- auth.identities. It reads ONLY the caller's own account, pins search_path,
-- runs no dynamic SQL, returns one closed-set word, and is executable by
-- `authenticated` only (revoked from public / anon). Every caller input is
-- bounded here and can only change the caller's OWN single row. The trigger
-- function reads nothing.
--
-- DATA SCOPE. Rows written: at most one per account, with the
-- columns 0020 allows (pseudonymous profile_id, bounded columns, allowlisted
-- metadata). The only values this migration adds are the closed-set
-- `surface` label, the six first-touch campaign keys of the account's own
-- record (or, as a fallback, of the person's own browser after an explicit
-- analytics yes) and their closed-set `campaign_source`. No e-mail, name
-- or identity id is copied anywhere, and no token rides in the route.
-- The recorder's mark (`recorder` = 'v1') is a constant, not a datum about
-- the person, and a provenance label only, never a trust signal (step 2a).
-- The cutover row holds a timestamp and row ids, no datum about a person. Updates: only the relabel / dedupe of step 2 and the
-- campaign fill of the caller's own canonical row when it has none.
--
-- Carries NO human-gate annotation: RED class (SECURITY DEFINER + trigger +
-- function replace + REVOKE + a guarded UPDATE), awaiting the owner's
-- approval. Apply via Supabase MCP apply_migration only, never
-- `supabase db push`.
-- Regression: supabase/tests/20261208190000_signup_completed_once_per_account_regression.sql
--   and the dedupe case (…_dedupe_before.sql, then this file, then …_dedupe_after.sql).
--   and the two-session race (…_race_a.sql with …_race_b.sql, concurrently).
-- ROLLBACK: supabase/rollbacks/20261208190000_signup_completed_once_per_account.down.sql
--   (it first refuses, changing nothing, unless ops_product_metrics_v1 is
--   still this migration's body, md5 cddffee16871f6bcdd2f3bf789f9f3ed, or
--   already the restored one: a later reader change is never undone blindly;
--   then, while the guard still stands, it adds the ids of every
--   'server:signup' row — all the recorder's, the guard refused every other
--   insert since the cutover — to the cutover row's `recorder_row_ids`;
--   then drops trigger, recorder, guard, the three helpers, the two admin
--   readers and index; restores the 20261013140000 ops_product_metrics_v1
--   body verbatim; rows already written stay, relabelled rows keep their
--   'server:signup:dup' / 'server:signup:untrusted' label.
--   DECISION (the cutover row, Codex P2 2026-12-05): the rollback NEVER
--   deletes the cutover row or drops its table, even when the recorder wrote
--   no row — its `recorder_row_ids` is the ONLY proof a re-apply has that
--   those rows are genuine, and its `cutover_at` stays the first apply's, so
--   a re-apply (`on conflict do nothing`) never moves the legacy rule.)
-- ════════════════════════════════════════════════════════════════════════

-- P. PR #4003's onboarded_at write guard must be in place (apply order).
do $precondition$
begin
  if not exists (
    select 1
      from pg_trigger t
     where t.tgrelid = 'public.profiles'::regclass
       and t.tgname = 'trg_profiles_onboarded_at_keep'
       and not t.tgisinternal
       and t.tgenabled in ('O', 'A')
       and t.tgfoid = coalesce(to_regprocedure('public.profiles_onboarded_at_keep_v1()')::oid, 0)
  ) then
    raise exception 'trigger trg_profiles_onboarded_at_keep (PR #4003, 20261204130000) is missing on public.profiles; apply it first. Migration stopped';
  end if;
end
$precondition$;

-- 0. The reader this migration replaces must be the body production runs.
do $guard$
declare v_md5 text;
begin
  select md5(p.prosrc) into v_md5
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.proname = 'ops_product_metrics_v1';
  -- 1c73…: the 20261013140000 body (production 2026-12-04); cddffee16871f6bcdd2f3bf789f9f3ed: this
  -- migration's own body (a re-run, e.g. the isolated dedupe case).
  if v_md5 is null or v_md5 not in ('1c73da29de1863deefc64c1677afe098', 'cddffee16871f6bcdd2f3bf789f9f3ed') then
    raise exception 'ops_product_metrics_v1 drifted (md5 %), expected 1c73da29de1863deefc64c1677afe098; migration stopped', v_md5;
  end if;
end
$guard$;

-- 1. The environment of a row, as the server stamped it.
create or replace function public.pilot_event_environment_v1(p_metadata jsonb)
returns text
language sql
immutable
parallel safe
set search_path = pg_catalog
as $$
  select case
    when coalesce(p_metadata ->> 'deploy_env', 'production') = 'production'
         and coalesce(p_metadata ->> 'preview_host', 'false') <> 'true'
      then 'production'
    else 'non_production'
  end
$$;

comment on function public.pilot_event_environment_v1(jsonb) is
  'production | non_production of a pilot_events row (server-stamped deploy_env / preview_host). Canonical signup_completed rule. 20261208190000.';

revoke all on function public.pilot_event_environment_v1(jsonb) from public;
revoke all on function public.pilot_event_environment_v1(jsonb) from anon;
revoke all on function public.pilot_event_environment_v1(jsonb) from authenticated;

-- 7 (created before its two users, the recorder and the reader).
-- The app's synthetic QA identity rule (lib/qa/synthetic-fixture.ts
-- isSyntheticViewer), the same marker and the same pattern.
create or replace function public.is_synthetic_qa_account_v1(p_email text, p_app_metadata jsonb)
returns boolean
language sql
immutable
parallel safe
set search_path = pg_catalog
as $$
  select coalesce(p_app_metadata -> 'qa_synthetic' = 'true'::jsonb, false)
      or coalesce(p_email, '') ~* '^qa\.[^@]*@labourmarket\.ai$'
$$;

comment on function public.is_synthetic_qa_account_v1(text, jsonb) is
  'Synthetic QA identity (app_metadata.qa_synthetic = true, or a qa.*@labourmarket.ai address): the app''s isSyntheticViewer rule. signup_completed recorder and reader. 20261208190000.';

revoke all on function public.is_synthetic_qa_account_v1(text, jsonb) from public;
revoke all on function public.is_synthetic_qa_account_v1(text, jsonb) from anon;
revoke all on function public.is_synthetic_qa_account_v1(text, jsonb) from authenticated;

-- 8 (created before its user, the recorder). The stored route: its template,
-- never a token. Same rule as lib/telemetry/signup-completed-canonical.ts
-- signupRouteTemplate.
create or replace function public.pilot_event_route_template_v1(p_route text)
returns text
language plpgsql
immutable
parallel safe
set search_path = pg_catalog
as $$
declare
  v_path text;
  v_seg  text;
  v_prev text := '';
  v_auth boolean := false;
  v_out  text[] := '{}';
begin
  -- Path only: no fragment, no query string, no scheme and no authority
  -- (user info, host, port), also when scheme-relative ('//user:pass@host/';
  -- a backslash counts as a slash, as in a browser; Codex P2, 2026-12-05).
  v_path := split_part(split_part(coalesce(p_route, ''), '#', 1), '?', 1);
  v_path := replace(v_path, chr(92), '/');
  if v_path ~ '^[A-Za-z][A-Za-z0-9+.-]*:' then
    v_path := regexp_replace(v_path, '^[A-Za-z][A-Za-z0-9+.-]*:/*[^/]*', '');
  else
    v_path := regexp_replace(v_path, '^//+[^/]*', '');
  end if;
  foreach v_seg in array string_to_array(v_path, '/') loop
    continue when v_seg = '';
    if v_prev = 'invite' then
      -- /invite/<token>: the token, and anything after it, is the template.
      v_out := v_out || '[token]'::text;
      exit;
    end if;
    if v_auth and v_seg !~ '^[a-z]+(-[a-z]+)*$' then
      -- Under /auth/, a segment that is not a route word looks like a token.
      v_out := v_out || '[token]'::text;
      exit;
    end if;
    if strpos(v_seg, '@') > 0 then
      -- User info or an address: never stored.
      v_out := v_out || '[token]'::text;
      exit;
    end if;
    v_out := v_out || v_seg;
    v_auth := v_auth or v_seg = 'auth';
    v_prev := v_seg;
  end loop;
  return left('/' || array_to_string(v_out, '/'), 240);
end
$$;

comment on function public.pilot_event_route_template_v1(text) is
  'The stored route of a signup_completed row: path only (no query string, fragment, scheme, host or user info); an /invite/ or /auth/ token segment replaced by [token]. 20261208190000.';

revoke all on function public.pilot_event_route_template_v1(text) from public;
revoke all on function public.pilot_event_route_template_v1(text) from anon;
revoke all on function public.pilot_event_route_template_v1(text) from authenticated;

-- THE BRIEF WRITE LOCK (Codex P1). From here to the end of this migration's
-- transaction (the relabel, the dedupe, the unique index and the trigger)
-- no row of pilot_events can be inserted, updated or deleted; reads go on.
-- Without it a client insert labelled 'server:signup' that commits between
-- the relabel and the trigger would keep its label and be read as a
-- completion. SHARE ROW EXCLUSIVE is the smallest mode that blocks every
-- writer (ROW EXCLUSIVE) and keeps SELECT. Telemetry inserts wait for the
-- seconds the index build takes (best-effort by contract). If the lock is
-- not granted within lock_timeout, the whole migration aborts cleanly with
-- nothing changed: apply it again. The file runs as ONE transaction:
-- apply_migration wraps it in one, and the Supabase CLI replay sends it as one
-- pipelined batch (an implicit transaction, which a top-level LOCK TABLE
-- refuses with 25P01). Inside this DO block the lock is legal in both and
-- lives to the end of that transaction. Fail-closed: if the file is ever run
-- statement by statement (no surrounding transaction), the SET LOCAL above it
-- is already gone here, and the block stops the migration instead of taking a
-- lock that would be released at once.
set local lock_timeout = '10s';
do $pilot_events_write_lock$
begin
  if current_setting('lock_timeout') <> '10s' then
    raise exception 'signup_completed migration must run as ONE transaction (lock_timeout not in effect); migration stopped';
  end if;
  lock table public.pilot_events in share row exclusive mode;
end
$pilot_events_write_lock$;

-- C. THE CUTOVER, recorded once (Codex P2), under the lock. `cutover_at`
--    is this transaction's time on the FIRST apply and is never moved by a
--    re-apply; `recorder_row_ids` lists the rows the recorder wrote while
--    its guard stood (the only rows step 2a trusts).
create table if not exists public.signup_completed_cutover (
  singleton        boolean primary key default true check (singleton),
  cutover_at       timestamptz not null default now(),
  recorder_row_ids uuid[] not null default '{}'::uuid[]
);

comment on table public.signup_completed_cutover is
  'signup_completed cutover (one row): cutover_at = first apply of 20261208190000; recorder_row_ids = rows the recorder wrote while its insert guard stood. Read only by SECURITY DEFINER readers. 20261208190000.';

alter table public.signup_completed_cutover enable row level security;
revoke all on table public.signup_completed_cutover from public;
revoke all on table public.signup_completed_cutover from anon;
revoke all on table public.signup_completed_cutover from authenticated;

insert into public.signup_completed_cutover (singleton, cutover_at)
values (true, now())
on conflict (singleton) do nothing;

-- A re-run while the guard stands (trigger present and enabled since the
-- cutover): every 'server:signup' row now was written by the recorder (the
-- guard refused every other insert, and no client role may update
-- pilot_events), so their ids join the trusted list before step 2a.
do $recorder_rows$
begin
  if exists (
    select 1
      from pg_trigger t
     where t.tgrelid = 'public.pilot_events'::regclass
       and t.tgname = 'trg_pilot_events_signup_completed'
       and not t.tgisinternal
       and t.tgenabled in ('O', 'A')
       and t.tgfoid = coalesce(to_regprocedure('public.pilot_events_signup_completed_guard()')::oid, 0)
  ) then
    update public.signup_completed_cutover c
       set recorder_row_ids = array(
             select distinct x.id
               from (select unnest(c.recorder_row_ids) as id
                     union
                     select e.id from public.pilot_events e
                      where e.event_name = 'signup_completed'
                        and e.session_id = 'server:signup') x
              order by x.id);
  end if;
end
$recorder_rows$;

-- 2a. Every row labelled 'server:signup' that is not in the trusted list is
--     a client's claim (Codex P1, P2): the old insert policy let a client
--     choose its session_id AND its metadata, and no server writer of the
--     label existed before, so neither a recorder mark nor a matching date
--     proves anything. On the first apply the list is empty and EVERY
--     pre-cutover row is relabelled 'server:signup:untrusted'; a re-apply
--     after the rollback keeps exactly the recorder's rows the rollback
--     listed. Relabelled, never removed.
--     SET-BASED (Codex P3, round 12): the trusted list is unnested ONCE and
--     joined (an anti-join the planner can hash), never scanned per row, so
--     the step stays linear in rows + ids while it holds the write lock.
update public.pilot_events e
   set session_id = 'server:signup:untrusted'
 where e.event_name = 'signup_completed'
   and e.session_id = 'server:signup'
   and not exists (select 1
                     from public.signup_completed_cutover c
                    cross join lateral unnest(c.recorder_row_ids) as t(id)
                    where t.id = e.id);

-- 2b. Every apply: a canonical label on an account that never finished
--     onboarding is not a completion (the recorder never writes one).
update public.pilot_events e
   set session_id = 'server:signup:untrusted'
 where e.event_name = 'signup_completed'
   and e.session_id = 'server:signup'
   and not exists (select 1 from public.profiles op
                    where op.id = e.profile_id and op.onboarded_at is not null);

-- 2c. Dedupe recorder rows of a re-run (normally none).
update public.pilot_events e
   set session_id = 'server:signup:dup'
 where e.event_name = 'signup_completed'
   and e.session_id = 'server:signup'
   and e.id in (
     select d.id
       from (
         select p.id,
                row_number() over (
                  partition by p.profile_id
                  order by p.created_at asc, p.id asc) as rn
           from public.pilot_events p
          where p.event_name = 'signup_completed'
            and p.session_id = 'server:signup'
       ) d
      where d.rn > 1
   );

-- @plan-cache-proof: n/a — a uniqueness constraint only; no RPC or reader filters by it.
-- 3. One canonical signup_completed row per ACCOUNT (any environment).
--    An index of this name with any other shape (the earlier per-environment
--    draft, never applied to production, or a same-name index that is not
--    unique, lacks the partial predicate, or covers another column; Codex
--    P3, round 21) is dropped and recreated, under the lock above. The
--    EXACT shape is required: unique, valid, on public.pilot_events, the one
--    key column profile_id, no expression, and the partial predicate
--    event_name = 'signup_completed' AND session_id = 'server:signup'
--    (compared as Postgres prints it back, so a different predicate never
--    passes).
do $index_shape$
declare
  v_idx oid := to_regclass('public.uq_pilot_events_signup_completed_once')::oid;
begin
  if v_idx is not null and not exists (
       select 1
         from pg_index i
         join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
        where i.indexrelid = v_idx
          and i.indrelid = 'public.pilot_events'::regclass
          and i.indisunique
          and i.indisvalid
          and i.indnatts = 1
          and i.indnkeyatts = 1
          and i.indexprs is null
          and a.attname = 'profile_id'
          and i.indpred is not null
          and pg_get_expr(i.indpred, i.indrelid)
              = '((event_name = ''signup_completed''::text) AND (session_id = ''server:signup''::text))') then
    drop index public.uq_pilot_events_signup_completed_once;
  end if;
end
$index_shape$;
create unique index if not exists uq_pilot_events_signup_completed_once
  on public.pilot_events (profile_id)
  where event_name = 'signup_completed' and session_id = 'server:signup';

-- 5 (created before the recorder so the recorder's own insert is checked).
create or replace function public.pilot_events_signup_completed_guard()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  -- Only the recorder (record_signup_completed_v1) writes this event: it
  -- runs as the function owner and raises the transaction-local flag around
  -- its own insert. A client role, or anything without the flag, is refused.
  if current_user in ('anon', 'authenticated')
     or coalesce(current_setting('lm.signup_completed_recorder', true), '') <> 'on' then
    raise exception 'signup_completed_refused' using errcode = 'P0001';
  end if;
  new.session_id := 'server:signup';
  -- The recorder's mark: a provenance label, stamped here, never taken from
  -- a caller (the recorder rebuilds the metadata from the allowlist, which
  -- lacks it). NOT a trust signal: step 2a trusts the cutover row's ids only.
  new.metadata := coalesce(new.metadata, '{}'::jsonb) || jsonb_build_object('recorder', 'v1');
  -- The recorder dates the row at the completion (profiles.onboarded_at);
  -- whatever it sends stays inside the 30-day window and never in the future.
  new.created_at := least(greatest(coalesce(new.created_at, now()), now() - interval '30 days'), now());
  return new;
end
$$;

comment on function public.pilot_events_signup_completed_guard() is
  'signup_completed rows only through record_signup_completed_v1; any other insert refused (one generic error). 20261208190000.';

revoke all on function public.pilot_events_signup_completed_guard() from public;
revoke all on function public.pilot_events_signup_completed_guard() from anon;
revoke all on function public.pilot_events_signup_completed_guard() from authenticated;

drop trigger if exists trg_pilot_events_signup_completed on public.pilot_events;
create trigger trg_pilot_events_signup_completed
  before insert on public.pilot_events
  for each row
  when (new.event_name = 'signup_completed')
  execute function public.pilot_events_signup_completed_guard();

-- 4. The recorder.
create or replace function public.record_signup_completed_v1(
  p_consent     text,
  p_route       text,
  p_locale      text,
  p_app_version text,
  p_metadata    jsonb,
  p_attribution jsonb
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
-- Every lock wait inside the call (the account's advisory lock, an index
-- entry of an uncommitted concurrent row) gives up after 2 s (Codex P2,
-- round 16). statement_timeout cannot be set here: it is armed when the
-- calling statement starts, so a value set inside the call does not bound
-- it (measured); the app bounds the whole call (2 s per attempt, 3 s total).
set lock_timeout = '2s'
as $$
declare
  v_uid          uuid := auth.uid();
  v_onboarded_at timestamptz;
  v_meta         jsonb := '{}'::jsonb;
  v_attr         jsonb := '{}'::jsonb;
  v_env          text;
  v_env_word     text;
  v_server_env   text := nullif(current_setting('lm.deploy_env', true), '');
  v_caller_env   text;
  v_row_id       uuid;
  v_row_meta     jsonb;
  v_provider     text;
  v_raced        boolean;
  v_round        int;
  v_key          text;
  v_val          jsonb;
  v_cutover_at   timestamptz;
  v_user_meta    jsonb;
  v_txt          text;
  v_acct         jsonb := '{}'::jsonb;
  v_caller       jsonb := '{}'::jsonb;
  v_campaign     jsonb := '{}'::jsonb;
  v_campaign_src text;
  v_repaired     boolean := false;
  v_completed_now boolean := false;
  v_campaign_repair boolean := true;
  v_created_at   timestamptz;
  v_captured_at  timestamptz;
  v_captured_ok  boolean := false;
  v_server_keys  constant text[] := array['deploy_env', 'preview_host', 'surface', 'repaired'];
  v_campaign_keys constant text[] :=
    array['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'referrer_host', 'landing_path'];
  -- THE REAL CAMPAIGN KEYS (Codex P2, 2026-12-05): a campaign needs at least
  -- one of them. `landing_path` and `referrer_host` are context only: alone
  -- they are not a campaign, never win over a real one and never block a
  -- fill (pinned by lib/telemetry/signup-completed.test.ts).
  v_real_campaign_keys constant text[] :=
    array['utm_source', 'utm_medium', 'utm_campaign', 'utm_content'];
  -- THE APP'S METADATA ALLOWLIST (lib/telemetry/actions.ts
  -- ALLOWED_METADATA_KEYS), minus the keys the server decides here:
  -- `surface` (first auth identity) and `deploy_env` / `preview_host`
  -- (ENVIRONMENT), and minus the organization attribution
  -- (`organization_id`, `org_role`, `billing_subject`), never taken from a
  -- caller for this event (the app does not send it either,
  -- SIGNUP_COMPLETED_DROPPED_KEYS), and minus utm_term (Codex P2,
  -- 2026-12-05): outside the documented campaign keys, so it is stripped
  -- from the caller's general metadata too, not only from the attribution
  -- (a search campaign can fill it with the visitor's own query). Pinned equal by
  -- lib/telemetry/signup-completed.test.ts.
  v_allowed_keys constant text[] := array[
    'trace', 'provider', 'origin', 'draft_type', 'fragment_count',
    'unresolved_unknown_count', 'skill_count', 'cls', 'fcp_ms', 'ttfb_ms',
    'had_selection', 'comment_length', 'result_kind', 'step', 'role_context',
    'intent', 'entity_type', 'success', 'audience', 'cta_id', 'utm_source',
    'utm_medium', 'utm_campaign', 'utm_content', 'referrer_host',
    'landing_path', 'mode', 'candidate_count', 'workspace_type',
    'ref_type', 'ref_id', 'status', 'resolution'];
begin
  -- No explicit yes: nothing is read, nothing is written. The word is the
  -- person's own statement about their own row (see CONSENT in the header).
  if p_consent is distinct from 'granted' then
    return 'skipped';
  end if;
  -- The caller's own account only (NULL-safe: no caller id, no row).
  if v_uid is null then
    return 'refused';
  end if;
  -- A synthetic QA account never counts (SYNTHETIC in the header).
  if exists (select 1 from auth.users u
              where u.id = v_uid
                and public.is_synthetic_qa_account_v1(u.email, u.raw_app_meta_data)) then
    return 'skipped';
  end if;

  -- Server-controlled since PR #4003 (step P checked its write guard).
  select p.onboarded_at into v_onboarded_at
    from public.profiles p
   where p.id = v_uid;
  if v_onboarded_at is null then
    return 'not_onboarded';
  end if;
  -- The later-visit repair window: 30 days (it recovers a completion of the
  -- deploy gap for anyone who returns within a month; APPLY ORDER above).
  if v_onboarded_at < now() - interval '30 days'
     or v_onboarded_at > now() + interval '1 minute' then
    return 'refused';
  end if;
  -- No cutover row (impossible after this file): nothing is written. The
  -- pre-cutover rule itself is decided below, once the environment is known
  -- (it needs the legacy row of THIS environment).
  select c.cutover_at into v_cutover_at from public.signup_completed_cutover c;
  if v_cutover_at is null then
    return 'skipped';
  end if;

  -- The caller's metadata, rebuilt: allowlisted keys, scalars, bounded.
  if jsonb_typeof(p_metadata) = 'object' then
    foreach v_key in array v_allowed_keys loop
      v_val := p_metadata -> v_key;
      continue when v_val is null;
      if v_key = 'resolution' then
        if v_val #>> '{}' in ('deterministic', 'goal', 'llm') and jsonb_typeof(v_val) = 'string' then
          v_meta := v_meta || jsonb_build_object(v_key, v_val);
        end if;
      elsif jsonb_typeof(v_val) = 'string' then
        v_meta := v_meta || jsonb_build_object(v_key, left(v_val #>> '{}', 200));
      elsif jsonb_typeof(v_val) in ('number', 'boolean') then
        v_meta := v_meta || jsonb_build_object(v_key, v_val);
      end if;
    end loop;
    -- The later-visit repair's own mark (Codex P3, round 11): not in the
    -- allowlist; it only blanks the return visit's locale and build below.
    v_repaired := coalesce((p_metadata -> 'repaired') = 'true'::jsonb, false);
    -- THE COMPLETING REQUEST's own mark (Codex P2, 2026-12-05): set by the
    -- onboarding action only when THIS request is the one that completed
    -- onboarding (profiles.onboarded_at was null before its
    -- complete_onboarding). Not in the allowlist, never stored.
    v_completed_now := not v_repaired
                       and coalesce((p_metadata -> 'completed_now') = 'true'::jsonb, false);
    -- One-way environment marker from the caller (non-production only).
    if jsonb_typeof(p_metadata -> 'deploy_env') = 'string'
       and p_metadata ->> 'deploy_env' in ('preview', 'local') then
      v_caller_env := p_metadata ->> 'deploy_env';
    elsif p_metadata -> 'preview_host' = 'true'::jsonb then
      v_caller_env := 'preview';
    end if;
  end if;

  -- ENVIRONMENT (one-way; see the header): the server-only setting first,
  -- then a caller's non-production marker; production otherwise.
  v_env_word := case
    when v_server_env is not null and v_server_env <> 'production'
      then case when v_server_env in ('preview', 'local') then v_server_env else 'preview' end
    when v_caller_env is not null then v_caller_env
    else 'production'
  end;

  -- THE REPAIR IS PRODUCTION-ONLY (coordinator decision 2026-12-05): a
  -- later-visit repair from a preview / local request writes nothing (no
  -- row, no campaign fill), so a preview visit can never create the
  -- account's one row and hide a production registration. The immediate
  -- onboarding write (not `repaired`) still records from any environment.
  if v_repaired and v_env_word <> 'production' then
    return 'skipped';
  end if;

  -- CAMPAIGN (Codex P5, 2026-12-05). The ACCOUNT's own first-touch campaign,
  -- read here from auth.users.raw_user_meta_data (the record the sign-up form
  -- stored; lib/telemetry/first-touch-user-metadata.ts: the same six keys,
  -- strings, control characters and angle brackets removed, trimmed, ≤ 120
  -- characters and ≤ 240 bytes),
  -- always wins over anything the caller sends. Only when the account has
  -- none is the CALLER's first touch used: its campaign keys in the metadata,
  -- else the browser's record (p_attribution). The row records which one it
  -- holds: campaign_source = 'account' | 'first_touch'.
  -- THE REPAIR NEVER READS THE ACCOUNT METADATA (Codex P2, round 21). The
  -- account record is user-editable after onboarding, so at a later-visit
  -- repair it is no evidence of the campaign that brought the account: the
  -- account-preferred choice applies ONLY to the immediate write at
  -- onboarding (the same request as the completion). A repair (`repaired`)
  -- ignores the account record AND the caller's metadata campaign keys (the
  -- app fills those from the same account record), and uses only the
  -- browser's first-touch record (p_attribution) whose capture time
  -- (`captured_at`, ISO 8601) lies inside the account's own registration
  -- window [auth.users.created_at, profiles.onboarded_at]; anything else
  -- leaves the campaign empty (lib/telemetry/signup-completed.ts
  -- firstTouchWithinSignupWindow, the same rule in the app).
  -- ONLY THE COMPLETING REQUEST READS IT (Codex P2, 2026-12-05): a
  -- resubmitted stale onboarding tab is not the completion, so the account
  -- record (which may have gained a campaign after the signup) is no
  -- evidence there either. The account-preferred choice applies only to a
  -- call carrying the completing request's mark (`completed_now`, set by the
  -- onboarding action when onboarded_at was null before its
  -- complete_onboarding) for an onboarding at most 10 minutes old; every
  -- other call takes the repair's campaign rule (no account record, no
  -- caller metadata campaign keys, an in-window first touch only). Its
  -- locale, build and environment rules are unchanged.
  v_campaign_repair := v_repaired
                       or not v_completed_now
                       or v_onboarded_at < now() - interval '10 minutes';
  if v_campaign_repair then
    select u.created_at into v_created_at from auth.users u where u.id = v_uid;
  else
    select u.raw_user_meta_data into v_user_meta from auth.users u where u.id = v_uid;
  end if;
  if v_campaign_repair then
    if jsonb_typeof(p_attribution) = 'object'
       and jsonb_typeof(p_attribution -> 'captured_at') = 'string'
       and length(p_attribution ->> 'captured_at') between 10 and 64
       and (p_attribution ->> 'captured_at') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}' then
      begin
        v_captured_at := (p_attribution ->> 'captured_at')::timestamptz;
      exception when others then
        v_captured_at := null;
      end;
      -- The app compares at millisecond precision (Date.parse).
      v_captured_ok := v_captured_at is not null and v_created_at is not null
                       and v_captured_at >= date_trunc('milliseconds', v_created_at)
                       and v_captured_at <= v_onboarded_at;
    end if;
  elsif jsonb_typeof(v_user_meta) = 'object' then
    foreach v_key in array v_campaign_keys loop
      if jsonb_typeof(v_user_meta -> v_key) = 'string' then
        -- ≤ 120 characters AND ≤ 240 UTF-8 bytes, cut on a character
        -- boundary, then trimmed: the app's capCampaignValue (Codex P3,
        -- 2026-12-05). 120 multibyte characters can be 480 bytes; six such
        -- values were over the 2048-byte row and the campaign was dropped.
        v_txt := left(btrim(regexp_replace(v_user_meta ->> v_key, '[[:cntrl:]<>]', '', 'g')), 120);
        while octet_length(v_txt) > 240 loop
          v_txt := left(v_txt, -1);
        end loop;
        v_val := to_jsonb(btrim(v_txt));
        if length(v_val #>> '{}') > 0 then
          v_acct := v_acct || jsonb_build_object(v_key, v_val);
        end if;
      end if;
    end loop;
  end if;
  if not v_campaign_repair then
    foreach v_key in array v_campaign_keys loop
      if v_meta ? v_key then
        v_caller := v_caller || jsonb_build_object(v_key, v_meta -> v_key);
      end if;
    end loop;
  end if;
  v_meta := v_meta - v_campaign_keys;
  -- The browser's first-touch record: six keys, strings, ≤ 120 chars (on a
  -- repair only with a capture time inside the registration window). Read
  -- when the caller's metadata holds no REAL campaign key (a landing path
  -- alone is not a campaign, Codex P2 2026-12-05).
  if not (v_caller ?| v_real_campaign_keys) and jsonb_typeof(p_attribution) = 'object'
     and (not v_campaign_repair or v_captured_ok) then
    foreach v_key in array v_campaign_keys loop
      if jsonb_typeof(p_attribution -> v_key) = 'string'
         and length(p_attribution ->> v_key) between 1 and 120 then
        v_attr := v_attr || jsonb_build_object(v_key, p_attribution ->> v_key);
      end if;
    end loop;
    if v_attr ?| v_real_campaign_keys or v_caller = '{}'::jsonb then
      v_caller := v_attr;
    end if;
  end if;
  -- A CAMPAIGN NEEDS A REAL CAMPAIGN KEY (Codex P2, 2026-12-05): an account
  -- record holding only a landing path (or a referrer) neither wins over a
  -- caller's real campaign nor gets a campaign_source; such context-only
  -- keys are kept when nothing better exists, and a later call with a real
  -- campaign may still fill the row (the fill path below checks the real
  -- keys only).
  if v_acct ?| v_real_campaign_keys then
    v_campaign := v_acct;
    v_campaign_src := 'account';
  elsif v_caller ?| v_real_campaign_keys then
    v_campaign := v_caller;
    v_campaign_src := 'first_touch';
  elsif v_acct <> '{}'::jsonb then
    v_campaign := v_acct;
  elsif v_caller <> '{}'::jsonb then
    v_campaign := v_caller;
  end if;
  -- A path-like attribution key is stored as its template, the same rule as
  -- the route (Codex P2: a first landing on an invitation link must not keep
  -- its token); the app applies it too (signup-completed-canonical.ts
  -- templatePathAttribution). `referrer_host` is a host, not a path.
  if jsonb_typeof(v_campaign -> 'landing_path') = 'string' then
    v_campaign := v_campaign || jsonb_build_object('landing_path',
                    public.pilot_event_route_template_v1(v_campaign ->> 'landing_path'));
  end if;
  -- `referrer_host` IS A BARE HOST (Codex P2, 2026-12-05): lower-cased and
  -- trimmed, it must be `^[a-z0-9.-]+(:[0-9]+)?$` (no scheme, path, query,
  -- user info or spaces); anything else is dropped, never stored. The app
  -- applies the same rule (signup-completed-canonical.ts bareReferrerHost).
  if v_campaign ? 'referrer_host' then
    if jsonb_typeof(v_campaign -> 'referrer_host') = 'string'
       and lower(btrim(v_campaign ->> 'referrer_host')) ~ '^[a-z0-9.-]+(:[0-9]+)?$' then
      v_campaign := v_campaign || jsonb_build_object('referrer_host',
                      lower(btrim(v_campaign ->> 'referrer_host')));
    else
      v_campaign := v_campaign - 'referrer_host';
    end if;
  end if;
  if v_campaign_src is not null then
    v_campaign := v_campaign || jsonb_build_object('campaign_source', v_campaign_src);
  end if;
  v_meta := v_meta || v_campaign;
  -- (The byte cap is applied to the FINAL metadata, below, after every
  -- server field: Codex P3, round 11.)
  v_meta := v_meta || jsonb_build_object('deploy_env', v_env_word)
            || case when v_env_word = 'production' then '{}'::jsonb
                    else jsonb_build_object('preview_host', true) end;
  v_env := public.pilot_event_environment_v1(v_meta);

  -- PRE-CUTOVER (Codex P2 round 9, narrowed in round 10 by Codex P1). An
  -- onboarding completed BEFORE the recorded cutover that ALREADY has a
  -- countable legacy row in this environment is represented by it (the
  -- readers' legacy rule); a canonical row dated at it would move that
  -- completion to another reporting week → 'skipped', nothing written. One
  -- WITHOUT such a row (it completed in the app-deploy → migration gap: the
  -- new app wrote no legacy row and the recorder did not exist yet) is
  -- recorded below like any other, dated at its onboarded_at (inside the
  -- 30-day window), so the gap is not lost.
  if v_onboarded_at < v_cutover_at
     and exists (select 1
                   from public.pilot_events l
                  where l.profile_id = v_uid
                    and l.event_name = 'signup_completed'
                    and l.session_id not like 'server:signup%'
                    and public.pilot_event_environment_v1(l.metadata) = v_env) then
    return 'skipped';
  end if;
  -- THE GAP IS BOUNDED (Codex P2, rounds 12 and 13): the exception above is
  -- for the app-deploy → migration gap only, which lasts minutes and at most
  -- 2 hours (APPLY ORDER). An onboarding more than the GAP WINDOW (2 hours)
  -- before the cutover is not from that gap: it finished under the old app
  -- with analytics off (so no legacy row), and consenting now must not add
  -- it to an earlier period → 'skipped', nothing written.
  if v_onboarded_at < v_cutover_at - interval '2 hours' then
    return 'skipped';
  end if;

  -- The row's environment is THIS request's (v_env, decided above on the
  -- server, one-way). No stored pilot_events row is read as evidence of
  -- where the onboarding happened: those rows are client-writable (Codex
  -- P2, round 13; coordinator decision 2026-12-05).

  select i.provider into v_provider
    from auth.identities i
   where i.user_id = v_uid
   order by i.created_at asc nulls last, i.id asc
   limit 1;
  if v_provider in ('email', 'google', 'linkedin_oidc', 'facebook') then
    v_meta := v_meta || jsonb_build_object('surface', v_provider);
  end if;
  if v_repaired then
    v_meta := v_meta || jsonb_build_object('repaired', true);
  end if;

  -- THE BYTE CAP on the FINAL metadata (Codex P3, round 11): measured after
  -- every server field and with the mark the trigger adds ({"recorder":
  -- "v1"}), so the stored row never exceeds 2048 bytes. Over it the
  -- campaign keys are dropped first (v_campaign itself stays for the fill
  -- below, which holds its own cap); still over, only the server fields.
  if octet_length((v_meta || jsonb_build_object('recorder', 'v1'))::text) > 2048 then
    v_meta := v_meta - v_campaign_keys - 'campaign_source';
  end if;
  if octet_length((v_meta || jsonb_build_object('recorder', 'v1'))::text) > 2048 then
    select coalesce(jsonb_object_agg(k, v_meta -> k), '{}'::jsonb) into v_meta
      from unnest(v_server_keys) as k
     where v_meta ? k;
  end if;

  -- ONE COMPLETION, ONE ROW, IN ANY ENVIRONMENT (Codex P2, rounds 12 and
  -- 13). An account onboards once; once its canonical row exists in ANY
  -- environment, every later call is about that same completion → 'exists',
  -- nothing written (a row of ANOTHER environment is never filled).
  -- THE ACCOUNT LOCK IS AN ADVISORY LOCK, NOT A ROW LOCK (Codex P2, round
  -- 16, registration-delay): a transaction-scoped advisory lock on the pair
  -- (20261204 = this recorder's namespace, hashtext(account id)) serializes
  -- the recorder calls of one account and NOTHING else. The profiles row is
  -- never locked here, so a stalled recorder can never make onboarding's own
  -- profile writes (the locale, active_role) wait. The wait for the lock is
  -- bounded by the function's lock_timeout (2 s): past it the call fails
  -- (55P03, retryable in the app: the later-visit repair records it). A
  -- hash collision between two accounts only orders their calls. The unique
  -- index on the ACCOUNT stays the backstop under any isolation level (a
  -- REPEATABLE READ caller whose snapshot predates the winner's commit loses
  -- on the index, below).
  perform pg_advisory_xact_lock(20261204, hashtext(v_uid::text));
  if exists (select 1
               from public.pilot_events x
              where x.profile_id = v_uid
                and x.event_name = 'signup_completed'
                and x.session_id = 'server:signup'
                and public.pilot_event_environment_v1(x.metadata) <> v_env) then
    return 'exists';
  end if;

  -- At most two rounds: the second only after losing a race on the unique
  -- index (a backstop: the account lock above already orders the calls), so
  -- the loser takes the same 'exists' path as any later call.
  for v_round in 1 .. 2 loop
    -- Already counted in this environment (the fill path)? Only the
    -- CANONICAL row answers; a legacy browser row (arrival, not completion)
    -- never does.
    select e.id, e.metadata into v_row_id, v_row_meta
      from public.pilot_events e
     where e.profile_id = v_uid
       and e.event_name = 'signup_completed'
       and e.session_id = 'server:signup'
       and public.pilot_event_environment_v1(e.metadata) = v_env
     limit 1;
    if v_row_id is not null then
      -- ONLY A ROW WITHOUT ANY CAMPAIGN KEY may receive one (Codex P2,
      -- round 17). A campaign already on the canonical row is the one known
      -- at the completion and is NEVER replaced: the account metadata is
      -- user-editable after onboarding, so a later repair or raced call must
      -- not rewrite the historical campaign with values added afterwards.
      -- The account-preferred choice applies only when the row is written
      -- the first time (v_campaign above). The same rule for a later repair
      -- and a raced call. "A campaign" is a REAL campaign key (Codex P2,
      -- 2026-12-05): a row holding only a landing path or a referrer has
      -- none, so it may still be filled (its context keys are replaced).
      if v_campaign_src is not null
         and not (v_row_meta ?| v_real_campaign_keys) then
        begin
          update public.pilot_events e
             set metadata = (e.metadata - v_campaign_keys - 'campaign_source') || v_campaign
           where e.id = v_row_id
             -- The same byte cap as a new row (Codex P3 round 10): a fill
             -- that would take the merged metadata over 2048 bytes is
             -- dropped ('exists'), the row is never pushed over it.
             and octet_length(((e.metadata - v_campaign_keys - 'campaign_source') || v_campaign)::text) <= 2048
             and not (e.metadata ?| v_real_campaign_keys);
          if found then
            return 'attribution_filled';
          end if;
        exception when check_violation then
          return 'exists';
        end;
      end if;
      return 'exists';
    end if;
    exit when v_round = 2;

    v_raced := false;
    perform set_config('lm.signup_completed_recorder', 'on', true);
    begin
      insert into public.pilot_events
        (profile_id, created_at, session_id, route, locale, event_name, result, metadata, app_version)
      values
        -- Dated at the completion, not at this call (the later-visit repair
        -- runs up to 30 days after it). The route is its template only.
        (v_uid, least(v_onboarded_at, now()), 'server:signup',
         public.pilot_event_route_template_v1(coalesce(nullif(p_route, ''), '/onboarding')),
         -- A repair's locale and build are the return visit's, not the
         -- registration's: unknown (Codex P3, round 11).
         case when v_repaired then 'unknown' else left(coalesce(nullif(p_locale, ''), 'unknown'), 16) end,
         'signup_completed', 'info', v_meta,
         case when v_repaired then null else left(nullif(p_app_version, ''), 64) end);
    exception when unique_violation then
      -- A concurrent call committed the row first: look it up again.
      v_raced := true;
    end;
    perform set_config('lm.signup_completed_recorder', '', true);
    if not v_raced then
      return 'recorded';
    end if;
  end loop;
  return 'exists';
end
$$;

comment on function public.record_signup_completed_v1(text, text, text, text, jsonb, jsonb) is
  'The one writer of signup_completed: the caller''s own account, explicit consent, within 30 days of onboarding, once per account (unique index on the account; a canonical row in any environment answers exists to every other); dated at onboarded_at; metadata rebuilt from the app allowlist; route and landing_path reduced to their template; recorder mark; one-way environment of the request (server setting, a caller may only downgrade; no stored row is read as evidence); a later-visit repair from a non-production request is skipped; skipped for an onboarding before the cutover that has a legacy row in the same environment (one without is recorded only within 2 hours before the cutover); the final metadata (server fields and recorder mark included) and a campaign fill never exceed 2048 bytes; a later-visit repair stores repaired=true, locale unknown, app_version null; the account''s stored campaign wins over the caller''s only on the immediate onboarding write of the request that completed onboarding (completed_now mark, onboarding at most 10 minutes old; every other call takes the repair campaign rule) (campaign_source account | first_touch); a campaign needs a real campaign key (utm_source, utm_medium, utm_campaign, utm_content): landing_path or referrer_host alone never wins nor blocks a fill; a later-visit repair never reads the account metadata nor the caller''s metadata campaign keys and uses only a first-touch record whose captured_at lies in [auth.users.created_at, onboarded_at]; a later repair or lost race only fills a row without any campaign and never replaces an existing one. 20261208190000.';

revoke all on function public.record_signup_completed_v1(text, text, text, text, jsonb, jsonb) from public;
revoke all on function public.record_signup_completed_v1(text, text, text, text, jsonb, jsonb) from anon;
grant execute on function public.record_signup_completed_v1(text, text, text, text, jsonb, jsonb) to authenticated;

-- 6. The SQL reader: completed registrations = accounts, once each.
create or replace function public.ops_product_metrics_v1()
returns jsonb
language sql
stable
security definer
set search_path = public, auth
as $$
with
people as (
  select u.id,
         u.created_at,
         u.last_sign_in_at,
         case
           when coalesce(u.raw_app_meta_data ->> 'qa_synthetic', '') = 'true'
             or u.email ~* '^qa\.[^@]*@labourmarket\.ai$'
             or u.email ~* '@(example\.(com|org|net)|[^@]*\.invalid|[^@]*\.test|local\.test)$'
             then 'TEST'
           when u.email ~* '@labourmarket\.ai$' or p.active_role = 'admin'
             then 'INTERNAL'
           else 'REAL'
         end as pop,
         coalesce(p.onboarded, false) as onboarded
    from auth.users u
    left join public.profiles p on p.id = u.id
),
orgs as (
  select o.id, o.organization_type, o.created_at,
         case
           when coalesce(o.legal_name, '') || ' ' || coalesce(o.display_name, '')
                ~* '(\mQA[-_ ]SYNTHETIC\M|\[E2E\]|\mE2E[-_ ]FIXTURE\M)' then 'TEST'
           else coalesce((select pp.pop from people pp where pp.id = o.owner_profile_id), 'REAL')
         end as pop
    from public.organizations o
   where o.archived_at is null
),
team_members as (
  select ec.organization_id, count(*) as n
    from public.engagement_contexts ec
   where ec.status = 'active' and ec.relationship_slug = 'employee'
   group by ec.organization_id
),
inv as (
  select i.invitation_type, i.status, i.delivery_status, coalesce(i.open_count, 0) as open_count,
         (i.status = 'pending' and i.expires_at < now()) as expired_open,
         coalesce((select pp.pop from people pp where pp.id = i.inviter_profile_id), 'REAL') as pop
    from public.invitations i
   where i.created_at > now() - interval '90 days'
),
needs as (
  select r.id, r.status, r.created_at,
         coalesce((select o.pop from orgs o where o.id = r.organization_id),
                  (select pp.pop from people pp where pp.id = r.profile_id), 'REAL') as pop
    from public.customer_requests r
),
offers as (
  select t.status, t.request_id, t.offered_at,
         coalesce((select o.pop from orgs o where o.id = t.team_org_id), 'REAL') as pop
    from public.team_demand_offers t
),
events as (
  select e.profile_id, e.event_name, e.created_at
    from public.pilot_events e
   where e.created_at > now() - interval '30 days'
     and coalesce(e.metadata ->> 'deploy_env', 'production') = 'production'
),
active as (
  select pp.pop,
         max(e.created_at) as last_event
    from events e
    join people pp on pp.id = e.profile_id
   group by e.profile_id, pp.pop
),
journal as (
  select j.created_at, j.deleted_at, j.correction_of,
         coalesce((select pp.pop from people pp join public.workers w on w.profile_id = pp.id where w.id = j.worker_id), 'REAL') as pop
    from public.journal_entries j
   where j.created_at > now() - interval '90 days'
),
waiting as (
  select s.submitted_at
    from public.journal_entry_review_submissions s
   where s.submitted_at > now() - interval '90 days'
     and not exists (select 1 from public.journal_entry_confirmations c where c.entry_id = s.entry_id)
)
select jsonb_build_object(
  -- users
  'accounts_total',  (select jsonb_build_object('REAL', count(*) filter (where pop = 'REAL'), 'TEST', count(*) filter (where pop = 'TEST'), 'INTERNAL', count(*) filter (where pop = 'INTERNAL')) from people),
  'signups_7d',      (select jsonb_build_object('REAL', count(*) filter (where pop = 'REAL'), 'TEST', count(*) filter (where pop = 'TEST'), 'INTERNAL', count(*) filter (where pop = 'INTERNAL')) from people where created_at > now() - interval '7 days'),
  'signups_30d',     (select jsonb_build_object('REAL', count(*) filter (where pop = 'REAL'), 'TEST', count(*) filter (where pop = 'TEST'), 'INTERNAL', count(*) filter (where pop = 'INTERNAL')) from people where created_at > now() - interval '30 days'),
  'onboarded_accounts', (select jsonb_build_object('REAL', count(*) filter (where pop = 'REAL'), 'TEST', count(*) filter (where pop = 'TEST'), 'INTERNAL', count(*) filter (where pop = 'INTERNAL')) from people where onboarded),
  'signin_dau',      (select jsonb_build_object('REAL', count(*) filter (where pop = 'REAL'), 'TEST', count(*) filter (where pop = 'TEST'), 'INTERNAL', count(*) filter (where pop = 'INTERNAL')) from people where last_sign_in_at > now() - interval '1 day'),
  'signin_wau',      (select jsonb_build_object('REAL', count(*) filter (where pop = 'REAL'), 'TEST', count(*) filter (where pop = 'TEST'), 'INTERNAL', count(*) filter (where pop = 'INTERNAL')) from people where last_sign_in_at > now() - interval '7 days'),
  'signin_mau',      (select jsonb_build_object('REAL', count(*) filter (where pop = 'REAL'), 'TEST', count(*) filter (where pop = 'TEST'), 'INTERNAL', count(*) filter (where pop = 'INTERNAL')) from people where last_sign_in_at > now() - interval '30 days'),
  'returning_7d',    (select jsonb_build_object('REAL', count(*) filter (where pop = 'REAL'), 'TEST', count(*) filter (where pop = 'TEST'), 'INTERNAL', count(*) filter (where pop = 'INTERNAL')) from people where last_sign_in_at > now() - interval '7 days' and created_at <= now() - interval '7 days'),
  'active_dau',      (select jsonb_build_object('REAL', count(*) filter (where pop = 'REAL'), 'TEST', count(*) filter (where pop = 'TEST'), 'INTERNAL', count(*) filter (where pop = 'INTERNAL')) from active where last_event > now() - interval '1 day'),
  'active_wau',      (select jsonb_build_object('REAL', count(*) filter (where pop = 'REAL'), 'TEST', count(*) filter (where pop = 'TEST'), 'INTERNAL', count(*) filter (where pop = 'INTERNAL')) from active where last_event > now() - interval '7 days'),
  'active_mau',      (select jsonb_build_object('REAL', count(*) filter (where pop = 'REAL'), 'TEST', count(*) filter (where pop = 'TEST'), 'INTERNAL', count(*) filter (where pop = 'INTERNAL')) from active),
  'registration_started_7d', (select count(*) from events where event_name = 'registration_started' and created_at > now() - interval '7 days'),
  -- Every counted account is bucketed by its COMPLETION (Codex P3,
  -- 2026-12-05): the canonical row is dated at onboarded_at, and a legacy
  -- row (an ARRIVAL at onboarding) stands for a completion at the account's
  -- onboarded_at, never at the row's own time.
  'signup_completed_7d',     (select count(*) from (select sc.profile_id, coalesce(min(sc.created_at) filter (where sc.session_id = 'server:signup'), min(op.onboarded_at) filter (where sc.session_id not like 'server:signup%' and op.onboarded_at < (select co.cutover_at from public.signup_completed_cutover co))) as first_at from public.pilot_events sc join public.profiles op on op.id = sc.profile_id and op.onboarded_at is not null where sc.event_name = 'signup_completed' and public.pilot_event_environment_v1(sc.metadata) = 'production' and not exists (select 1 from auth.users su where su.id = sc.profile_id and public.is_synthetic_qa_account_v1(su.email, su.raw_app_meta_data)) group by sc.profile_id) sc1 where sc1.first_at > now() - interval '7 days'),
  -- Which definition signup_completed_7d has, in the SAME response (Codex P2):
  -- the app labels the number by this field, never by a second request.
  'signup_completed_definition', 'accounts_v1',
  -- The signup-health monitor's completion count (Codex P2, round 16): NOT
  -- consent-gated, server-side, an aggregate only — accounts whose
  -- onboarding completed in the window (profiles.onboarded_at, server-
  -- controlled since PR #4003), synthetic QA accounts excluded. The
  -- consent-gated signup_completed_7d can be 0 while people do finish (a
  -- completion without consent), so it never drives the P1 alert.
  -- RESIDUAL (Codex P2, 2026-12-05; stated, no code change): onboarded_at
  -- carries no environment, so an onboarding finished on a PREVIEW
  -- deployment (same database) counts here too and can hold the
  -- signup-broken alert at OK while production registration is broken.
  -- Same root as the open owner decision on environment trust (no trusted
  -- per-deployment credential); closed with that decision, not here.
  -- A FUTURE-DATED onboarded_at is ignored (Codex P2, 2026-12-05): a row
  -- dated past now() + 1 minute (clock skew) is no completion of this week
  -- and would hold the alert at OK for as long as it stays "recent".
  'onboarding_completed_7d', (select count(*) from public.profiles op join auth.users su on su.id = op.id where op.onboarded_at > now() - interval '7 days' and op.onboarded_at <= now() + interval '1 minute' and not public.is_synthetic_qa_account_v1(su.email, su.raw_app_meta_data)),
  'first_real_action_30d',   (select count(*) from events where event_name = 'first_real_action'),
  'organizations_by_type_company', (select jsonb_build_object('REAL', count(*) filter (where pop = 'REAL'), 'TEST', count(*) filter (where pop = 'TEST'), 'INTERNAL', count(*) filter (where pop = 'INTERNAL')) from orgs where organization_type = 'company'),
  'organizations_by_type_agency',  (select jsonb_build_object('REAL', count(*) filter (where pop = 'REAL'), 'TEST', count(*) filter (where pop = 'TEST'), 'INTERNAL', count(*) filter (where pop = 'INTERNAL')) from orgs where organization_type = 'agency'),
  -- teams
  'teams_total',       (select jsonb_build_object('REAL', count(*) filter (where pop = 'REAL'), 'TEST', count(*) filter (where pop = 'TEST'), 'INTERNAL', count(*) filter (where pop = 'INTERNAL')) from orgs where organization_type = 'team'),
  'teams_created_30d', (select jsonb_build_object('REAL', count(*) filter (where pop = 'REAL'), 'TEST', count(*) filter (where pop = 'TEST'), 'INTERNAL', count(*) filter (where pop = 'INTERNAL')) from orgs where organization_type = 'team' and created_at > now() - interval '30 days'),
  'teams_with_member', (select jsonb_build_object('REAL', count(*) filter (where pop = 'REAL'), 'TEST', count(*) filter (where pop = 'TEST'), 'INTERNAL', count(*) filter (where pop = 'INTERNAL')) from orgs o join team_members m on m.organization_id = o.id where o.organization_type = 'team' and m.n >= 1),
  'teams_offerable',   (select jsonb_build_object('REAL', count(*) filter (where pop = 'REAL'), 'TEST', count(*) filter (where pop = 'TEST'), 'INTERNAL', count(*) filter (where pop = 'INTERNAL')) from orgs o join team_members m on m.organization_id = o.id where o.organization_type = 'team' and m.n >= 2),
  'invites', (
    select jsonb_object_agg(k, v) from (
      select scope || '_' || what as k,
             jsonb_build_object('REAL', count(*) filter (where pop = 'REAL' and hit), 'TEST', count(*) filter (where pop = 'TEST' and hit), 'INTERNAL', count(*) filter (where pop = 'INTERNAL' and hit)) as v
        from (
          select s.scope, w.what, i.pop,
                 (s.scope = 'all' or i.invitation_type = 'join_team') and case w.what
                   when 'created' then true
                   when 'emailed' then i.delivery_status = 'sent'
                   when 'link_only' then i.delivery_status = 'not_sent'
                   when 'delivery_failed' then i.delivery_status = 'delivery_failed'
                   when 'opened' then i.open_count > 0
                   when 'accepted' then i.status = 'accepted'
                   when 'declined' then i.status = 'declined'
                   when 'expired_open' then i.expired_open
                 end as hit
            from (values ('all'), ('team')) s(scope)
           cross join (values ('created'), ('emailed'), ('link_only'), ('delivery_failed'), ('opened'), ('accepted'), ('declined'), ('expired_open')) w(what)
           left join inv i on true
        ) x
       group by scope, what
    ) y
  ),
  -- b2b
  'needs_open',       (select jsonb_build_object('REAL', count(*) filter (where pop = 'REAL'), 'TEST', count(*) filter (where pop = 'TEST'), 'INTERNAL', count(*) filter (where pop = 'INTERNAL')) from needs where status = 'submitted'),
  'needs_posted_30d', (select jsonb_build_object('REAL', count(*) filter (where pop = 'REAL'), 'TEST', count(*) filter (where pop = 'TEST'), 'INTERNAL', count(*) filter (where pop = 'INTERNAL')) from needs where status <> 'draft' and created_at > now() - interval '30 days'),
  'team_offers', (
    select jsonb_object_agg(s.st, (select jsonb_build_object('REAL', count(*) filter (where pop = 'REAL'), 'TEST', count(*) filter (where pop = 'TEST'), 'INTERNAL', count(*) filter (where pop = 'INTERNAL')) from offers where status = s.st))
      from (values ('offered'), ('accepted'), ('declined'), ('withdrawn'), ('assigned')) s(st)
  ),
  'need_to_first_offer_hours_p50', (
    select percentile_disc(0.5) within group (order by extract(epoch from (f.first_at - n.created_at)) / 3600.0)
      from needs n
      join (select request_id, min(offered_at) as first_at from offers group by request_id) f on f.request_id = n.id
  ),
  'conversations_started_30d', (select count(*) from public.conversations where created_at > now() - interval '30 days'),
  'service_requests', (
    select jsonb_object_agg(s.st, (
      select jsonb_build_object('REAL', count(*) filter (where pop = 'REAL'), 'TEST', count(*) filter (where pop = 'TEST'), 'INTERNAL', count(*) filter (where pop = 'INTERNAL'))
        from (select coalesce((select pp.pop from people pp where pp.id = r.provider_id), 'REAL') as pop from public.service_offering_requests r where r.status = s.st) z))
      from (values ('sent'), ('accepted'), ('declined'), ('withdrawn')) s(st)
  ),
  'agency_candidate_offers', (select count(*) from public.agency_candidate_offers),
  -- work + Living CV
  'journal_entries_7d',      (select jsonb_build_object('REAL', count(*) filter (where pop = 'REAL'), 'TEST', count(*) filter (where pop = 'TEST'), 'INTERNAL', count(*) filter (where pop = 'INTERNAL')) from journal where deleted_at is null and created_at > now() - interval '7 days'),
  'journal_entries_30d',     (select jsonb_build_object('REAL', count(*) filter (where pop = 'REAL'), 'TEST', count(*) filter (where pop = 'TEST'), 'INTERNAL', count(*) filter (where pop = 'INTERNAL')) from journal where deleted_at is null and created_at > now() - interval '30 days'),
  'journal_corrections_90d', (select jsonb_build_object('REAL', count(*) filter (where pop = 'REAL'), 'TEST', count(*) filter (where pop = 'TEST'), 'INTERNAL', count(*) filter (where pop = 'INTERNAL')) from journal where correction_of is not null),
  'journal_confirmations_30d', (select count(*) from public.journal_entry_confirmations where created_at > now() - interval '30 days'),
  'review_queue_open',       (select count(*) from waiting),
  'review_queue_older_14d',  (select count(*) from waiting where submitted_at <= now() - interval '14 days'),
  'worker_skills_total',     (select count(*) from public.worker_skills),
  'worker_skills_verified',  (select count(*) from public.worker_skills where verified),
  'worker_skills_recomputed_7d', (select count(*) from public.worker_skills where coalesce(last_recompute_at, updated_at) > now() - interval '7 days'),
  'competency_recognitions_live', (select count(*) from public.competency_recognitions where revoked_at is null),
  -- integrity (monitor)
  'integrity_accepted_without_acceptor', (select count(*) from public.invitations where status = 'accepted' and accepted_by_profile_id is null),
  'integrity_offer_on_missing_need', (select count(*) from public.team_demand_offers t where not exists (select 1 from public.customer_requests r where r.id = t.request_id)),
  'integrity_confirmation_on_deleted_entry', (select count(*) from public.journal_entry_confirmations c join public.journal_entries j on j.id = c.entry_id where j.deleted_at is not null),
  -- An accepted staff/partner invitation whose acceptor has NO relationship
  -- with that organization: the acceptance did not land (replaces the
  -- join_team-into-non-team rule, which fired on valid staff invitations —
  -- join_team is a staff invitation for any organization type, #2327).
  'integrity_staff_accept_without_relationship', (select count(*) from public.invitations i where i.status = 'accepted' and i.organization_id is not null and i.invitation_type in ('join_organization','join_team','join_as_employee','collaborate_partner') and not exists (select 1 from public.engagement_contexts e where e.profile_id = i.accepted_by_profile_id and e.organization_id = i.organization_id)),
  'stale_offers_real_7d', (select count(*) from offers where status = 'offered' and pop = 'REAL' and offered_at < now() - interval '7 days')
);
$$;

revoke all on function public.ops_product_metrics_v1() from public;
revoke all on function public.ops_product_metrics_v1() from anon;
revoke all on function public.ops_product_metrics_v1() from authenticated;
grant execute on function public.ops_product_metrics_v1() to service_role;

comment on function public.ops_product_metrics_v1() is
  'Aggregate product metrics (numbers only, REAL/TEST/INTERNAL split). service_role only. Owner programme 2026-10-12.';

-- 9. Which of these accounts are synthetic QA identities: ids only, admins only.
create or replace function public.signup_completed_synthetic_accounts_v1(p_ids uuid[])
returns setof uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select u.id
    from auth.users u
   where public.is_admin()
     and u.id = any ((coalesce(p_ids, '{}'::uuid[]))[1:1000])
     and public.is_synthetic_qa_account_v1(u.email, u.raw_app_meta_data)
$$;

comment on function public.signup_completed_synthetic_accounts_v1(uuid[]) is
  'Platform admins only: which of the given account ids (max 1000) are synthetic QA identities (is_synthetic_qa_account_v1). Ids only, no PII. Admin funnel signup_completed column. 20261208190000.';

revoke all on function public.signup_completed_synthetic_accounts_v1(uuid[]) from public;
revoke all on function public.signup_completed_synthetic_accounts_v1(uuid[]) from anon;
grant execute on function public.signup_completed_synthetic_accounts_v1(uuid[]) to authenticated;

-- 10. The recorded cutover, for the app's admin funnel: admins only.
create or replace function public.signup_completed_cutover_v1()
returns timestamptz
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select c.cutover_at
    from public.signup_completed_cutover c
   where public.is_admin()
$$;

comment on function public.signup_completed_cutover_v1() is
  'Platform admins only: the signup_completed cutover (first apply of 20261208190000). A legacy signup_completed row counts only for an onboarding completed before it. 20261208190000.';

revoke all on function public.signup_completed_cutover_v1() from public;
revoke all on function public.signup_completed_cutover_v1() from anon;
grant execute on function public.signup_completed_cutover_v1() to authenticated;

-- ROLLBACK (also as supabase/rollbacks/20261208190000_signup_completed_once_per_account.down.sql):
--   (first) add the ids of every 'server:signup' row to
--   signup_completed_cutover.recorder_row_ids while the guard stands;
--   drop trigger if exists trg_pilot_events_signup_completed on public.pilot_events;
--   drop function if exists public.record_signup_completed_v1(text, text, text, text, jsonb, jsonb);
--   drop function if exists public.pilot_events_signup_completed_guard();
--   drop index if exists public.uq_pilot_events_signup_completed_once;
--   restore ops_product_metrics_v1 from 20261013140000 verbatim, then
--   drop function if exists public.signup_completed_synthetic_accounts_v1(uuid[]);
--   drop function if exists public.signup_completed_cutover_v1();
--   drop function if exists public.pilot_event_environment_v1(jsonb);
--   drop function if exists public.is_synthetic_qa_account_v1(text, jsonb);
--   drop function if exists public.pilot_event_route_template_v1(text);
--   (the relabels stay: relabelled rows are duplicates or client claims, and
--   the 'server:signup:dup' / 'server:signup:untrusted' labels keep them
--   distinguishable. The recorder's own rows keep 'server:signup'; their ids
--   in the kept cutover row make a re-apply keep them canonical, step 2a.
--   The cutover table and its row are ALWAYS kept (never deleted, never
--   dropped), so a re-apply keeps the first apply's cutover_at.)
