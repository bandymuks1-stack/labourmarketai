-- Rollback for 20261208190000_signup_completed_once_per_account.sql
-- Removes the recorder, the insert guard, the unique index
-- uq_pilot_events_signup_completed_once (ONE canonical row per ACCOUNT, on
-- (profile_id) alone; dropped by name, whatever its shape), the
-- environment helper, the synthetic-account helper, the route-template
-- helper and the admin synthetic-id reader, and restores ops_product_metrics_v1 to the
-- 20261013140000 body VERBATIM (md5 1c73da29de1863deefc64c1677afe098).
-- It refuses first (step RG, nothing changed) unless the current body is the
-- one this migration installed (md5 cddffee16871f6bcdd2f3bf789f9f3ed) or the
-- restored one: a later change to the reader is never undone blindly.
-- No data is removed: signup_completed rows already written stay, and any row
-- the migration's step 2 relabelled keeps `session_id = 'server:signup:dup'`
-- (a duplicate) or `'server:signup:untrusted'` (a client's pre-cutover claim);
-- the labels keep them distinguishable. The recorder's own rows keep
-- 'server:signup'.
-- THE CUTOVER ROW (decision, Codex P2, 2026-12-05): the rollback NEVER
-- deletes the cutover row and never drops its table. FIRST, while the insert
-- guard still stands, the ids of every 'server:signup' row (all written by
-- the recorder: the guard refused every other insert since the cutover, and
-- no client role may update pilot_events) are added to
-- signup_completed_cutover.recorder_row_ids. The table and its one row are
-- then KEPT, whether or not that list is empty:
--   - the list is the only proof a re-apply has that those rows are genuine
--     (a client may write any label and any metadata between this rollback
--     and a re-apply, the recorder mark included); a re-apply keeps exactly
--     those rows canonical and relabels every other 'server:signup' row
--     untrusted (step 2a);
--   - its cutover_at stays the FIRST apply's: a re-apply inserts with
--     `on conflict do nothing`, so the legacy rule (a legacy arrival counts
--     only for an onboarding completed before the cutover) never moves, even
--     when the recorder wrote nothing before the rollback. Deleting an empty
--     list's row would let a re-apply set a LATER cutover and count legacy
--     arrivals of the rolled-back window that the first apply had excluded.
-- The kept table holds one timestamp and row ids, no datum about a person;
-- RLS stays on with no policy and no client grant. To remove it for good, a
-- separate, deliberate change drops it after the migration is abandoned.
-- After this rollback the app's recorder call
-- (record_signup_completed_v1) answers PGRST202 ("function not found"), which the app treats as
-- retryable: it records nothing and leaves the later-visit repair pending; roll the
-- app back together with this rollback if signup_completed must be recorded
-- by the old browser path again.
-- PR #4003's onboarded_at write guard (trg_profiles_onboarded_at_keep), the
-- precondition of the migration, is NOT touched: it belongs to 20261204130000.
-- Rows the recorder wrote keep their completion date (onboarded_at) and their
-- rebuilt metadata, including the campaign keys and their closed-set
-- `campaign_source` ('account' | 'first_touch'), a provenance label that no
-- reader of the restored body uses.

begin;

-- THE WRITE LOCK FIRST (Codex P2): the same brief SHARE ROW EXCLUSIVE lock the
-- migration takes, as the first statement, BEFORE R0 snapshots the recorder's
-- ids, held (one transaction) through DROP TRIGGER. Without it a recorder
-- insert committing between the snapshot and the drop would be a genuine
-- 'server:signup' row missing from recorder_row_ids, and a re-apply would
-- relabel it untrusted. If the lock is not granted within lock_timeout the
-- rollback aborts with nothing changed; run it again.
set local lock_timeout = '10s';
lock table public.pilot_events in share row exclusive mode;

-- RG. DRIFT GUARD (Codex P2, round 10): the reader this rollback replaces
-- must still be the body the migration installed (md5
-- cddffee16871f6bcdd2f3bf789f9f3ed), or the 20261013140000 body it restores
-- (1c73da29de1863deefc64c1677afe098: an already rolled-back database, where
-- the restore changes nothing). Any other body is a LATER change that a
-- blind restore of the old snapshot would silently undo: the rollback stops
-- before changing anything.
do $rb_guard$
declare v_md5 text;
begin
  select md5(p.prosrc) into v_md5
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.proname = 'ops_product_metrics_v1';
  if v_md5 is null or v_md5 not in ('cddffee16871f6bcdd2f3bf789f9f3ed', '1c73da29de1863deefc64c1677afe098') then
    raise exception 'ops_product_metrics_v1 drifted since 20261208190000 (md5 %, expected cddffee16871f6bcdd2f3bf789f9f3ed); a later change replaced it, restoring the 20261013140000 body would undo that change. Rollback stopped, nothing changed', coalesce(v_md5, 'missing');
  end if;
end
$rb_guard$;

-- R0. The recorder's rows, by id, before the guard goes (see above).
do $keep_recorder_rows$
begin
  if to_regclass('public.signup_completed_cutover') is null then
    return;
  end if;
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
  -- The cutover row and its table are KEPT, even with an empty list (see
  -- the header): nothing in this rollback deletes or drops them.
end
$keep_recorder_rows$;

drop trigger if exists trg_pilot_events_signup_completed on public.pilot_events;
drop function if exists public.record_signup_completed_v1(text, text, text, text, jsonb, jsonb);
drop function if exists public.pilot_events_signup_completed_guard();
-- The per-account index (profile_id); by name, so any shape goes.
drop index if exists public.uq_pilot_events_signup_completed_once;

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
  'signup_completed_7d',     (select count(*) from events where event_name = 'signup_completed' and created_at > now() - interval '7 days'),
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

drop function if exists public.signup_completed_synthetic_accounts_v1(uuid[]);
drop function if exists public.signup_completed_cutover_v1();
drop function if exists public.pilot_event_environment_v1(jsonb);
drop function if exists public.is_synthetic_qa_account_v1(text, jsonb);
drop function if exists public.pilot_event_route_template_v1(text);

commit;
