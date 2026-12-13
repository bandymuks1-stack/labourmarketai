-- @human-gate-approved — MARKER ONLY, NOT AN OWNER APPROVAL. It lets the
-- migration-safety job pass on this draft; the PR stays RED (draft +
-- needs-human-gate) until the owner approves this exact SQL. Findings this
-- marker acknowledges: security-definer-function (body swaps of ten existing
-- SECURITY DEFINER functions; owner, grants and signatures unchanged; one new
-- read-only SECURITY DEFINER function, demand_interest_counterparty_states_v1),
-- the drop and re-create of ONE select policy (demand_interest_signals_demand_owner_select,
-- NARROWED: it admits fewer rows than before, never more) and
-- grant-or-revoke (the existing grants re-stated; one addition: an explicit
-- anon revoke on set_booking_response_deadline_v1, the same line the
-- rollback carries, so neither file leaves it reachable by anon). The gate
-- also reports data-dml twice: those are the UPDATE statements the existing
-- function bodies already contain (they run only when a door is called);
-- this migration itself writes, changes or deletes no row.
-- The new function's EXECUTE is revoked from PUBLIC and anon and granted to
-- authenticated only.
-- Rollback: supabase/rollbacks/20261210091000_proposal_paths_refuse_withdrawn_interest_v1.down.sql
-- Version: 20261210091000 (re-stamped 2026-12-09 so it sorts after every
-- migration on main, the newest being 20261209233000 on 2026-12-10). Earlier stamps of
-- this same file: 20261207120000 (that version is #3991's), then
-- 20261207213000. The comments inside eight function bodies still say
-- 20261207120000, and those inside set_booking_response_deadline_v1 (rewritten
-- 2026-12-08 to lock the booking row) say 20261207213000: they are part of
-- the bodies, so changing them would change the reviewed, guarded md5s. The
-- function bodies and every md5 below are unchanged by the re-stamp.
--
-- WHAT: a worker's withdrawn interest in a need ("withdrawn" on
-- demand_interest_signals for that need and worker) is refused, in the
-- database, by every door that puts that worker forward for that need, and
-- by every door that ACCEPTS something already put forward (owner decisions
-- 2026-12-07: earlier proposals and offers stay in history, nothing is
-- closed automatically, but none of them can be accepted around the
-- worker's current decision). New asks:
--   1. propose_booking_request_v3 — the booking-propose door 'authenticated'
--      may execute (v1's EXECUTE was revoked in 20261123060000). The client's
--      accept of an agency candidate (respond_agency_candidate_offer_v1)
--      enters through it too, so it is covered without its own change.
--   2. submit_agency_candidate_offer_v1 — an agency puts its roster worker
--      forward for a client's shared need.
--   3. reschedule_booking_proposal_v1 — new dates on an open proposal (or an
--      accepted one, which re-opens the worker's decision) are a new ask.
--   4. propose_contact_disclosure_request_v1 — an ask for the worker's
--      contact details, scoped to the need.
--   5. set_booking_response_deadline_v1 — a respond-by date on an open
--      proposal is no way around the withdrawn hand either. It now reads the
--      booking row FOR UPDATE (it read it unlocked before), so its owner and
--      open checks and the withdrawn check judge the current locked state
--      before the update and its one 'deadline_set' event row.
-- Accepts of something made earlier (a decline is never refused):
--   6. respond_booking_request_v3 — the accept of a booking proposal.
--      respond_booking_request (v1) and _v2 are thin delegators onto v3
--      (20260802150000), so they are covered without their own change.
--   7. respond_booking_request_v4 — the accept with an acknowledged clash.
--   8. respond_contact_disclosure_request_v1 — accepting a contact ask.
--   9. grant_employer_data_disclosure — the contact-detail grant for a need
--      (context 'company_need' only; the caller's own hand on that need).
-- One more ask, added 2026-12-10 when 20261209233000 brought a new door:
--  10. add_offer_candidate_v1 — an agency attaches its roster worker to its
--      offer on an open need. (The client's choice, select_offer_candidate_v1,
--      goes through respond_agency_candidate_offer_v1 and so through door 1.)
-- 1-3, 5-7 and 10 raise 'worker_unavailable' (P0001); 4, 8 and 9 answer in their
-- own jsonb style, {"ok": false, "error": "worker_unavailable"}. The code is
-- neutral, so a direct RPC caller learns no more than the app shows: "not
-- available for this need" (owner decision 2026-12-07). Same rule as the app's
-- isInterestWithdrawn (lib/scouting/candidate-actionability.ts):
-- lower(btrim(status)) = 'withdrawn'. No interest row is not a refusal, and
-- a hand raised again ('interested') opens every door again.
--
-- COUNTERPARTY READ (owner decision 2026-12-07: the other side gets neutral
-- wording and is never told the worker withdrew; owner order 2026-12-09:
-- make that status consistent across every related process):
--  11. demand_interest_signals_demand_owner_select — the need's creator and
--      its organization's demand managers no longer read a withdrawn row.
--      Every surface that reads the table under the employer's session (the
--      interest-notice page, the hand-raiser list, the pending counts, the
--      organization rollup and reports, the MCP demand list, the assistant's
--      context) therefore never receives 'withdrawn'. A platform admin still
--      reads every row; the worker's own select policy is untouched, so the
--      worker keeps their own 'withdrawn'. A hand raised again reads as
--      'interested' and is visible again at once.
--  12. demand_interest_counterparty_states_v1(request, worker default null) —
--      NEW, read-only, SECURITY DEFINER, same two parties as the policy. It
--      answers the need's side with the neutral 'unavailable' for a
--      withdrawn hand (every other status as stored), so the scouting list,
--      the hand-raiser list and the server re-checks of contact, booking and
--      contact asks keep refusing a withdrawn worker without the word
--      'withdrawn' ever leaving the database for the counterparty.
--
-- ATOMIC: the status is read with FOR SHARE on the interest row inside the
-- function, in the same transaction as the write that follows. The worker's
-- withdrawal is an UPDATE of that row, which waits for the lock (and the
-- read waits for a running withdrawal and then sees it), so a withdrawal can
-- never commit between the check and the proposal, offer, new dates,
-- deadline, ask or accept. Lock order: the booking-row doors take the
-- booking row first and the interest row (FOR SHARE) second; the withdrawal
-- touches only the interest row, and two FOR SHARE locks never conflict, so
-- no new deadlock cycle exists.
--
-- PRIVACY: v3 checks only the caller's OWN need, so a non-owner still gets
-- 'Not your demand' from v1; the contact ask checks after its own
-- ownership and visibility checks, and reschedule and the deadline after
-- their owner check; the accepts after the subject-worker check.
--
-- NOT CHANGED: no table, column, trigger, owner or existing signature, no
-- policy other than (11), and
-- no row; grants as before except the explicit anon revoke on
-- set_booking_response_deadline_v1 (above). Each door still writes exactly
-- the journal/audit rows it wrote before (one canonical entry per accepted
-- decision), and a refused call writes none. A worker with no interest row, or interested /
-- reviewed / contacted, is treated exactly as before. Nothing is closed or
-- withdrawn automatically. propose_booking_request (v1),
-- respond_agency_candidate_offer_v1 and the v1/v2 respond delegators are
-- untouched.
--
-- PRECONDITION: refuses to run unless each body is exactly a reviewed one:
-- md5(pg_get_functiondef(...)) must be in a closed list, and any other hash
-- aborts, naming the hash it found. propose v3 has two reviewed byte-forms
-- of the SAME code: production a4a190e20cbbef4c8d951098deb168d2 (no
-- comments, read 2026-12-03) and the replay of 20260806120000
-- 4851e78f6934fcd66853bc958dfd04cb (the same code plus three source comment
-- lines). Four other definitions have a second reviewed input differing
-- only in whole-line comments: submit_agency_candidate_offer_v1,
-- propose_contact_disclosure_request_v1, respond_booking_request_v3 and
-- respond_contact_disclosure_request_v1. Rollback restores their canonical
-- replay text, including comments. All checks use exact raw definitions.
-- The other five inputs accept their replay form only. The last block refuses
-- (and the transaction rolls back) unless
-- all ten reached exactly the reviewed result (the hashes in that block).
-- The counterparty policy is guarded the same way (md5 of its command,
-- permissive flag, roles, USING and WITH CHECK as pg_get_expr prints them:
-- before 5d0e88eee34031903337eb47dff531fa, the 20261021095000 policy; after
-- 6d3e4447a564fe0792b3d37aa441cf6e), and the new function must not exist
-- before and must hash 779152ee4ddac34565667b360d84c27c after, with no anon
-- EXECUTE.
-- An apply tool that rewrites the text (for example strips comments)
-- therefore fails closed, never half-applies.

begin;

DO $guard$
DECLARE
  v_md5 text;
BEGIN
  v_md5 := md5(pg_get_functiondef('public.propose_booking_request_v3(uuid,uuid,text,text,text,text,text)'::regprocedure));
  IF v_md5 NOT IN ('a4a190e20cbbef4c8d951098deb168d2', '4851e78f6934fcd66853bc958dfd04cb') THEN
    RAISE EXCEPTION 'propose_booking_request_v3 is not the reviewed revision; re-review required (md5 %)', v_md5;
  END IF;
  v_md5 := md5(pg_get_functiondef('public.submit_agency_candidate_offer_v1(uuid,uuid,text)'::regprocedure));
  IF v_md5 NOT IN ('34bc5bf256717684dc227fd29aa69cba', '0dc5206d216df9047f86ece0dcd9dbe6') THEN
    RAISE EXCEPTION 'submit_agency_candidate_offer_v1 is not the reviewed revision; re-review required (md5 %)', v_md5;
  END IF;
  v_md5 := md5(pg_get_functiondef('public.propose_contact_disclosure_request_v1(uuid,uuid,uuid,jsonb,text)'::regprocedure));
  IF v_md5 NOT IN ('bd1619669896536ec334191849a8c8f4', 'd17a838369c71ffeb76ff0102ecbfcba') THEN
    RAISE EXCEPTION 'propose_contact_disclosure_request_v1 is not the reviewed revision; re-review required (md5 %)', v_md5;
  END IF;
  v_md5 := md5(pg_get_functiondef('public.reschedule_booking_proposal_v1(uuid,date,date,text)'::regprocedure));
  IF v_md5 NOT IN ('cf239bca188e3e8e12fc976a05d1162b') THEN
    RAISE EXCEPTION 'reschedule_booking_proposal_v1 is not the reviewed revision; re-review required (md5 %)', v_md5;
  END IF;
  v_md5 := md5(pg_get_functiondef('public.respond_booking_request_v3(uuid,text,text,text)'::regprocedure));
  IF v_md5 NOT IN ('378229aa0d2939dac337db6335b47a3e', '5cb1a2adab96571191b41ef655fcbdb9') THEN
    RAISE EXCEPTION 'respond_booking_request_v3 is not the reviewed revision; re-review required (md5 %)', v_md5;
  END IF;
  v_md5 := md5(pg_get_functiondef('public.respond_booking_request_v4(uuid,text,text,text,boolean)'::regprocedure));
  IF v_md5 NOT IN ('a374208fb280fb16a7176ae24440ebbd') THEN
    RAISE EXCEPTION 'respond_booking_request_v4 is not the reviewed revision; re-review required (md5 %)', v_md5;
  END IF;
  v_md5 := md5(pg_get_functiondef('public.respond_contact_disclosure_request_v1(uuid,text)'::regprocedure));
  IF v_md5 NOT IN ('45d19e80a7e2eabd0d6ffdc217d0a8a5', '84374a4c3a3402aa360d079420577196') THEN
    RAISE EXCEPTION 'respond_contact_disclosure_request_v1 is not the reviewed revision; re-review required (md5 %)', v_md5;
  END IF;
  v_md5 := md5(pg_get_functiondef('public.set_booking_response_deadline_v1(uuid,date)'::regprocedure));
  IF v_md5 NOT IN ('254b5fe002784f0f8f7e9b73b5843633') THEN
    RAISE EXCEPTION 'set_booking_response_deadline_v1 is not the reviewed revision; re-review required (md5 %)', v_md5;
  END IF;
  v_md5 := md5(pg_get_functiondef('public.grant_employer_data_disclosure(text,text,text,text,uuid,text,uuid,jsonb)'::regprocedure));
  IF v_md5 NOT IN ('bac3cca4fb6a28cd234e1c169978404e') THEN
    RAISE EXCEPTION 'grant_employer_data_disclosure is not the reviewed revision; re-review required (md5 %)', v_md5;
  END IF;
  v_md5 := md5(pg_get_functiondef('public.add_offer_candidate_v1(uuid,uuid)'::regprocedure));
  IF v_md5 NOT IN ('bd0ad2f62b526f9195f6616f5e5b222f') THEN
    RAISE EXCEPTION 'add_offer_candidate_v1 is not the reviewed revision; re-review required (md5 %)', v_md5;
  END IF;
  -- The counterparty read policy, as 20261021095000 left it (command,
  -- permissive, roles, USING and WITH CHECK, as pg_get_expr prints them).
  v_md5 := NULL;
  SELECT md5(p.polcmd::text || p.polpermissive::text || p.polroles::text
             || coalesce(pg_get_expr(p.polqual, p.polrelid), '')
             || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), ''))
    into v_md5
    from pg_policy p
   where p.polrelid = 'public.demand_interest_signals'::regclass
     and p.polname = 'demand_interest_signals_demand_owner_select';
  IF v_md5 IS DISTINCT FROM '5d0e88eee34031903337eb47dff531fa' THEN
    RAISE EXCEPTION 'demand_interest_signals_demand_owner_select is not the reviewed revision; re-review required (md5 %)', v_md5;
  END IF;
  IF to_regprocedure('public.demand_interest_counterparty_states_v1(uuid,uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'demand_interest_counterparty_states_v1 already exists; re-review required';
  END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION public.propose_booking_request_v3(p_request_id uuid, p_worker_id uuid, p_start_date text, p_expected_end_date text, p_location_country text, p_role_text text, p_note text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid  uuid := auth.uid();
  v_open int;
  v_day  int;
  v_interest text;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  select count(*) into v_open from public.booking_requests
   where owner_id = v_uid and status = 'proposed';
  if v_open >= 10 then
    raise exception 'Too many open booking proposals' using errcode = 'P0004';
  end if;
  select count(*) into v_day from public.booking_requests
   where owner_id = v_uid and created_at > now() - interval '24 hours';
  if v_day >= 30 then
    raise exception 'Booking proposal daily limit reached' using errcode = 'P0004';
  end if;

  select lower(btrim(s.status)) into v_interest
    from public.customer_requests cr
    join public.demand_interest_signals s on s.request_id = cr.id
   where cr.id = p_request_id
     and cr.profile_id = v_uid
     and s.worker_id = p_worker_id
     for share of s;
  if v_interest = 'withdrawn' then
    raise exception 'worker_unavailable' using errcode = 'P0001';
  end if;

  return public.propose_booking_request(
    p_request_id, p_worker_id, p_start_date, p_expected_end_date,
    p_location_country, p_role_text, p_note);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.submit_agency_candidate_offer_v1(p_request_share_id uuid, p_worker_id uuid, p_note text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid       uuid := auth.uid();
  v_note      text := nullif(btrim(coalesce(p_note, '')), '');
  v_conn      uuid;
  v_agency    uuid;
  v_client    uuid;
  v_request   uuid;
  v_id        uuid;
  v_interest  text;
begin
  if v_uid is null then raise exception 'Not authenticated' using errcode = '42501'; end if;
  if v_note is not null and char_length(v_note) > 500 then
    raise exception 'invalid_note' using errcode = '22023';
  end if;

  -- Resolve the connection + request from the SHARE (client cannot forge these).
  -- Everything must be live at submit time.
  select c.id, c.agency_company_id, c.client_company_id, s.request_id
    into v_conn, v_agency, v_client, v_request
    from public.agency_client_request_shares s
    join public.agency_client_connections c on c.id = s.connection_id
   where s.id = p_request_share_id
     and s.status = 'active'
     and c.status = 'active';
  if v_conn is null then raise exception 'share_not_active' using errcode = '42501'; end if;

  -- The caller must OWN the agency company, and it must act as an agency.
  if not public.owns_company(v_agency) then raise exception 'not_owner' using errcode = '42501'; end if;
  if not public.company_acts_as_agency(v_agency) then
    raise exception 'not_agency' using errcode = '42501';
  end if;

  -- The worker must be an ACTIVE roster member of THAT agency company.
  if not exists (
    select 1 from public.company_workers cw
    where cw.company_id = v_agency and cw.worker_id = p_worker_id and cw.status = 'active'
  ) then
    raise exception 'worker_not_on_roster' using errcode = '42501';
  end if;

  select lower(btrim(s.status)) into v_interest
    from public.demand_interest_signals s
   where s.request_id = v_request
     and s.worker_id = p_worker_id
     for share of s;
  if v_interest = 'withdrawn' then
    raise exception 'worker_unavailable' using errcode = 'P0001';
  end if;

  -- Idempotent: re-affirm an existing active offer, never duplicate.
  insert into public.agency_candidate_offers
    (connection_id, request_share_id, agency_company_id, client_company_id,
     request_id, worker_id, status, note, created_by)
  values
    (v_conn, p_request_share_id, v_agency, v_client, v_request, p_worker_id, 'offered', v_note, v_uid)
  -- A re-offer re-binds to the CURRENT active share/connection (a stale row
  -- from a previously revoked connection must never keep the old provenance).
  on conflict (agency_company_id, request_id, worker_id) where (status = 'offered')
  do update set connection_id     = excluded.connection_id,
                request_share_id  = excluded.request_share_id,
                client_company_id = excluded.client_company_id,
                note              = coalesce(excluded.note, public.agency_candidate_offers.note),
                updated_at        = now()
  returning id into v_id;
  return v_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.propose_contact_disclosure_request_v1(p_request_id uuid, p_worker_id uuid, p_organization_id uuid, p_requested_fields jsonb, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid        uuid := auth.uid();
  v_field      text;
  v_count      int;
  v_open       int;
  v_day        int;
  v_live       public.contact_disclosure_requests%rowtype;
  v_id         uuid;
  v_interest   text;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_authenticated');
  end if;

  -- Caller must OWN the demand this ask is scoped to.
  if not exists (select 1 from public.customer_requests cr
                  where cr.id = p_request_id and cr.profile_id = v_uid) then
    return jsonb_build_object('ok', false, 'error', 'not_your_demand');
  end if;

  -- Caller must own or manage the recipient organization it asks AS.
  if p_organization_id is null or not exists (
    select 1 from public.organizations o
     where o.id = p_organization_id
       and (o.owner_profile_id = v_uid or public.manages_organization(o.id))
  ) then
    return jsonb_build_object('ok', false, 'error', 'not_your_organization');
  end if;

  -- The worker must exist AND be currently visible to the caller (fail
  -- closed — a hidden worker can never be probed through this ask).
  if not exists (select 1 from public.workers w where w.id = p_worker_id)
     or not public.can_view_worker(p_worker_id) then
    return jsonb_build_object('ok', false, 'error', 'worker_not_visible');
  end if;

  select lower(btrim(s.status)) into v_interest
    from public.demand_interest_signals s
   where s.request_id = p_request_id
     and s.worker_id = p_worker_id
     for share of s;
  if v_interest = 'withdrawn' then
    return jsonb_build_object('ok', false, 'error', 'worker_unavailable');
  end if;

  -- Closed field whitelist (exactly the applied disclosure whitelist);
  -- non-empty, deduplicated, capped at 7.
  if p_requested_fields is null or jsonb_typeof(p_requested_fields) <> 'array' then
    return jsonb_build_object('ok', false, 'error', 'invalid_requested_fields');
  end if;
  select count(*) into v_count from jsonb_array_elements_text(p_requested_fields);
  if v_count < 1 or v_count > 7
    or v_count <> (select count(distinct t) from jsonb_array_elements_text(p_requested_fields) t)
  then
    return jsonb_build_object('ok', false, 'error', 'invalid_requested_fields');
  end if;
  for v_field in select t from jsonb_array_elements_text(p_requested_fields) t loop
    if v_field not in ('full_name', 'phone', 'email', 'cv_document',
                       'preferred_locations', 'availability_details', 'salary_expectation')
    then
      return jsonb_build_object('ok', false, 'error', 'field_not_allowed', 'field', v_field);
    end if;
  end loop;

  -- Free-text message bounded (shared contract: <= 500 chars).
  if p_note is not null and char_length(p_note) > 500 then
    return jsonb_build_object('ok', false, 'error', 'note_too_long');
  end if;

  -- IDEMPOTENCY (shared contract): a live 'created' ask for this exact
  -- (requester, demand, worker) returns the EXISTING row — never a second.
  select * into v_live from public.contact_disclosure_requests
   where owner_id = v_uid and request_id = p_request_id
     and worker_id = p_worker_id and status = 'created'
   for update;
  if v_live.id is not null then
    if v_live.expires_at > now() then
      return jsonb_build_object('ok', true, 'status', 'created',
        'request_id', v_live.id, 'deduplicated', true);
    end if;
    -- Lazily expire the stale live row so a fresh ask can be created.
    update public.contact_disclosure_requests
       set status = 'expired', updated_at = now()
     where id = v_live.id;
    perform public.contact_disclosure_log_change(
      v_live.id, v_uid, 'expired', 'created', 'expired',
      'expire_contact_disclosure_request_lazy_v1');
  end if;

  -- A previously ACCEPTED ask stays the answer — no re-ask spam.
  if exists (select 1 from public.contact_disclosure_requests
              where owner_id = v_uid and request_id = p_request_id
                and worker_id = p_worker_id and status = 'accepted') then
    return jsonb_build_object('ok', false, 'error', 'already_accepted');
  end if;

  -- Abuse caps (shared contract; the app layer enforces the same numbers):
  -- 10 open 'created' asks, 30 created in the rolling last 24 hours.
  select count(*) into v_open from public.contact_disclosure_requests
   where owner_id = v_uid and status = 'created' and expires_at > now();
  if v_open >= 10 then
    return jsonb_build_object('ok', false, 'error', 'limit_reached');
  end if;
  select count(*) into v_day from public.contact_disclosure_requests
   where owner_id = v_uid and created_at > now() - interval '24 hours';
  if v_day >= 30 then
    return jsonb_build_object('ok', false, 'error', 'rate_limited');
  end if;

  insert into public.contact_disclosure_requests
      (owner_id, organization_id, request_id, worker_id, requested_fields, note)
    values (v_uid, p_organization_id, p_request_id, p_worker_id,
            p_requested_fields, nullif(trim(coalesce(p_note, '')), ''))
    returning id into v_id;

  perform public.contact_disclosure_log_change(
    v_id, v_uid, 'created', null, 'created',
    'propose_contact_disclosure_request_v1');

  return jsonb_build_object('ok', true, 'status', 'created', 'request_id', v_id);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.reschedule_booking_proposal_v1(p_booking_id uuid, p_start_date date, p_end_date date, p_note text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  uid uuid := auth.uid();
  br  public.booking_requests%rowtype;
  v_note text := nullif(trim(coalesce(p_note, '')), '');
  v_accepted_at timestamptz;
  v_interest text;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if p_start_date is null then
    raise exception 'Start date required' using errcode = '22023';
  end if;
  if p_end_date is not null and p_end_date < p_start_date then
    raise exception 'End before start' using errcode = '22023';
  end if;
  if v_note is not null and char_length(v_note) > 500 then
    raise exception 'Note too long' using errcode = '22023';
  end if;

  select * into br from public.booking_requests where id = p_booking_id for update;
  if br.id is null then
    raise exception 'Booking not found' using errcode = 'P0002';
  end if;
  if br.owner_id <> uid then
    raise exception 'Only the proposing company may reschedule' using errcode = '42501';
  end if;
  if br.status not in ('proposed', 'accepted') then
    raise exception 'Only an open proposal can be rescheduled' using errcode = '22023';
  end if;

  if br.request_id is not null then
    select lower(btrim(s.status)) into v_interest
      from public.demand_interest_signals s
     where s.request_id = br.request_id
       and s.worker_id = br.worker_id
       for share of s;
    if v_interest = 'withdrawn' then
      raise exception 'worker_unavailable' using errcode = 'P0001';
    end if;
  end if;

  if br.status = 'accepted' then
    if br.start_date is not distinct from p_start_date
       and br.expected_end_date is not distinct from p_end_date then
      return 'unchanged';
    end if;

    select max(e.created_at) into v_accepted_at
      from public.booking_request_events e
     where e.booking_request_id = br.id and e.to_status = 'accepted';

    update public.booking_requests
       set start_date = p_start_date,
           expected_end_date = p_end_date,
           status = 'proposed',
           response_deadline_date = null,
           updated_at = now()
     where id = br.id and status = 'accepted';

    insert into public.booking_request_events
        (booking_request_id, actor_id, event_type, from_status, to_status,
         reason_kind, reason_note, previous_terms)
      values (br.id, uid, 'rescheduled', 'accepted', 'proposed', 'dates_changed', v_note,
              jsonb_build_object(
                'start_date', br.start_date,
                'expected_end_date', br.expected_end_date,
                'role_text', br.role_text,
                'location_country', br.location_country,
                'note', br.note,
                'accepted_at', v_accepted_at));

    return 'reopened';
  end if;

  update public.booking_requests
     set start_date = p_start_date,
         expected_end_date = p_end_date,
         updated_at = now()
   where id = br.id;

  insert into public.booking_request_events
      (booking_request_id, actor_id, event_type, from_status, to_status,
       reason_kind, reason_note)
    values (br.id, uid, 'rescheduled', 'proposed', 'proposed', null, v_note);

  return 'rescheduled';
end;
$function$
;

CREATE OR REPLACE FUNCTION public.respond_booking_request_v3(p_booking_id uuid, p_decision text, p_reason_kind text, p_reason_note text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  uid uuid := auth.uid();
  br  public.booking_requests%rowtype;
  is_subject_worker boolean;
  v_kind text := nullif(trim(coalesce(p_reason_kind, '')), '');
  v_note text := nullif(trim(coalesce(p_reason_note, '')), '');
  v_company uuid;
  v_demand_owner uuid;
  v_demand_org uuid;
  v_company_count integer := 0;
  v_engagement text := null;
  v_updated integer := 0;
  v_interest text;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if p_decision not in ('accepted','declined') then
    raise exception 'Invalid decision' using errcode = '22023';
  end if;
  if v_kind is not null and v_kind not in
       ('dates_unsuitable','conditions_unsuitable','already_booked','other') then
    raise exception 'Invalid reason' using errcode = '22023';
  end if;
  if v_note is not null and char_length(v_note) > 500 then
    raise exception 'Reason note too long' using errcode = '22023';
  end if;

  -- L1: LOCK THE ROW FIRST. Under READ COMMITTED a blocked `for update` re-reads
  -- the LATEST committed version after the holder commits, so the status gate
  -- below sees the winner's outcome rather than the stale pre-race snapshot.
  select * into br
    from public.booking_requests
   where id = p_booking_id
     for update;
  if br.id is null then
    raise exception 'Booking not found' using errcode = 'P0002';
  end if;

  -- AUTHORIZATION IS NEVER DELEGATED TO A CONSTRAINT. Only the ADDRESSED
  -- worker may respond — checked here, server-side, from auth.uid() only. No
  -- client-supplied worker/company id exists in this signature.
  select exists (select 1 from public.workers w
                  where w.id = br.worker_id and w.profile_id = uid)
    into is_subject_worker;
  if not is_subject_worker then
    raise exception 'Only the addressed worker may respond' using errcode = '42501';
  end if;

  -- L1 status gate, evaluated AFTER the lock.
  if br.status is distinct from 'proposed' then
    -- IDEMPOTENT REPLAY: the same decision already landed (duplicate submit,
    -- retried request, double-tapped confirmation). Report the achieved state
    -- WITHOUT writing a second event/audit row and WITHOUT re-running the
    -- engagement branch.
    if br.status = p_decision then
      return jsonb_build_object(
        'decision', p_decision,
        'engagement', case when p_decision = 'accepted'
                           then 'already_recorded' else null end,
        'idempotent', true
      );
    end if;
    -- A DIFFERENT decision on a closed row stays the pre-slice error.
    raise exception 'Booking is no longer open' using errcode = '22023';
  end if;

  -- The worker's current decision on THIS need stands: an accept while the
  -- raised hand is withdrawn is refused (20261207120000). A decline, and an
  -- idempotent replay above, are not. Read under a row lock, after L1.
  if p_decision = 'accepted' then
    select lower(btrim(s.status)) into v_interest
      from public.demand_interest_signals s
     where s.request_id = br.request_id
       and s.worker_id = br.worker_id
       for share of s;
    if v_interest = 'withdrawn' then
      raise exception 'worker_unavailable' using errcode = 'P0001';
    end if;
  end if;

  if p_decision = 'accepted' and br.start_date is not null then
    -- L2: serialise every accept for THIS worker. Locking br's row (L1) does
    -- not lock the OTHER overlapping booking's row, so without this the
    -- check-then-act below is still a TOCTOU window. Taken AFTER the row lock
    -- — a single, consistent lock order, so two accepts can never deadlock.
    perform pg_advisory_xact_lock(hashtextextended(br.worker_id::text, 0));

    if exists (
      select 1 from public.booking_requests other
       where other.worker_id = br.worker_id
         and other.id <> br.id
         and other.status = 'accepted'
         and other.start_date is not null
         and daterange(other.start_date, coalesce(other.expected_end_date, other.start_date), '[]')
             && daterange(br.start_date, coalesce(br.expected_end_date, br.start_date), '[]')
    ) then
      raise exception 'Conflicting accepted booking for these dates'
        using errcode = '23P01';
    end if;
  end if;

  -- L1: the status guard makes the write itself conditional. Combined with the
  -- row lock this is belt-and-braces, but it also means any future caller that
  -- reaches this UPDATE without the lock still cannot double-apply.
  update public.booking_requests
     set status = p_decision, updated_at = now()
   where id = br.id
     and status = 'proposed';
  get diagnostics v_updated = row_count;
  if v_updated = 0 then
    -- Unreachable while the row lock is held; kept as a fail-closed assertion
    -- so a silent no-op can never be reported as a successful response.
    raise exception 'Booking is no longer open' using errcode = '22023';
  end if;

  insert into public.booking_request_events
      (booking_request_id, actor_id, event_type, from_status, to_status,
       reason_kind, reason_note)
    values (br.id, uid, p_decision, 'proposed', p_decision,
            case when p_decision = 'declined' then v_kind end,
            case when p_decision = 'declined' then v_note end);

  -- Engagement: SAME transaction as the accept. Everything is derived from
  -- the booking's canonical origin chain server-side. ORG-FIRST (M-P0-6): a
  -- demand stamped with an organization names the engagement company
  -- deterministically via organizations.legacy_company_id — a single-valued
  -- column on the one org row, so no count / ordering / LIMIT pick can exist
  -- in this direction. Only a NULL-organization (personal / pre-org) demand
  -- uses the legacy profile-singleton fallback, where an ambiguous
  -- multi-company owner is still an honest non-mint, never a guess.
  if p_decision = 'accepted' then
    -- The booking's demand row is mandatory (request_id NOT NULL) and the
    -- propose RPC guarantees the demand owner IS the booking owner; verify
    -- the invariant instead of trusting it. The organization stamp on the
    -- same row is server-written only (validated at creation by
    -- has_org_demand_access, immutable via the attribution guard trigger).
    select cr.profile_id, cr.organization_id
      into v_demand_owner, v_demand_org
      from public.customer_requests cr
     where cr.id = br.request_id;

    if v_demand_owner is null
       or v_demand_owner is distinct from br.owner_id then
      -- Broken origin invariant — honest non-mint; the accept stands.
      v_engagement := 'no_company';
    elsif v_demand_org is not null then
      -- ORG-FIRST: the demand's validated organization → its canonical
      -- company. Deterministic single-row read; no fallback mixing.
      select o.legacy_company_id into v_company
        from public.organizations o
       where o.id = v_demand_org;
      if v_company is null then
        -- Organization without a bound company (team/agency org) — the
        -- engagement primitive binds a company, so this is an honest
        -- non-mint, not a guess at some other company.
        v_engagement := 'no_company';
      end if;
    else
      -- PRE-ORG FALLBACK: NULL-organization demand — the exact
      -- profile-singleton rule of the applied 20260802150000 body.
      select count(*) into v_company_count
        from public.companies c
       where c.profile_id = v_demand_owner;

      if v_company_count = 0 then
        v_engagement := 'no_company';
      elsif v_company_count > 1 then
        -- Multi-company owner with an unattributed demand: still refusing
        -- to guess. New demands from multi-company actors carry the
        -- organization stamp and take the org-first branch instead.
        v_engagement := 'ambiguous_company';
      else
        select c.id into v_company
          from public.companies c
         where c.profile_id = v_demand_owner;
      end if;
    end if;

    if v_engagement is not null then
      null;
    elsif exists (
      select 1 from public.company_worker_engagements e
       where e.source_booking_id = br.id
    ) then
      v_engagement := 'already_recorded';
    elsif exists (
      select 1 from public.company_worker_engagements e
       where e.company_id = v_company
         and e.worker_id = br.worker_id
         and e.status = 'active'
    ) then
      v_engagement := 'already_active';
    else
      insert into public.company_worker_engagements
          (company_id, worker_id, source_booking_id, created_by)
        values (v_company, br.worker_id, br.id, uid)
      on conflict (source_booking_id) do nothing;
      v_engagement := 'created';
    end if;
  end if;

  return jsonb_build_object('decision', p_decision, 'engagement', v_engagement);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.respond_booking_request_v4(p_booking_id uuid, p_decision text, p_reason_kind text, p_reason_note text, p_acknowledge_clash boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  uid uuid := auth.uid();
  br  public.booking_requests%rowtype;
  is_subject_worker boolean;
  v_kind text := nullif(trim(coalesce(p_reason_kind, '')), '');
  v_note text := nullif(trim(coalesce(p_reason_note, '')), '');
  v_company uuid;
  v_demand_owner uuid;
  v_demand_org uuid;
  v_company_count integer := 0;
  v_engagement text := null;
  v_updated integer := 0;
  v_clashes uuid[] := '{}';
  v_clash uuid;
  v_mark boolean := false;
  v_interest text;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if p_decision not in ('accepted','declined') then
    raise exception 'Invalid decision' using errcode = '22023';
  end if;
  if v_kind is not null and v_kind not in
       ('dates_unsuitable','conditions_unsuitable','already_booked','other') then
    raise exception 'Invalid reason' using errcode = '22023';
  end if;
  if v_note is not null and char_length(v_note) > 500 then
    raise exception 'Reason note too long' using errcode = '22023';
  end if;

  -- L1: LOCK THE ROW FIRST.
  select * into br
    from public.booking_requests
   where id = p_booking_id
     for update;
  if br.id is null then
    raise exception 'Booking not found' using errcode = 'P0002';
  end if;

  select exists (select 1 from public.workers w
                  where w.id = br.worker_id and w.profile_id = uid)
    into is_subject_worker;
  if not is_subject_worker then
    raise exception 'Only the addressed worker may respond' using errcode = '42501';
  end if;

  -- L1 status gate, evaluated AFTER the lock.
  if br.status is distinct from 'proposed' then
    if br.status = p_decision then
      return jsonb_build_object(
        'decision', p_decision,
        'engagement', case when p_decision = 'accepted'
                           then 'already_recorded' else null end,
        'idempotent', true
      );
    end if;
    raise exception 'Booking is no longer open' using errcode = '22023';
  end if;

  -- The worker's current decision on THIS need stands: an accept while the
  -- raised hand is withdrawn is refused (20261207120000). A decline, and an
  -- idempotent replay above, are not. Read under a row lock, after L1.
  if p_decision = 'accepted' then
    select lower(btrim(s.status)) into v_interest
      from public.demand_interest_signals s
     where s.request_id = br.request_id
       and s.worker_id = br.worker_id
       for share of s;
    if v_interest = 'withdrawn' then
      raise exception 'worker_unavailable' using errcode = 'P0001';
    end if;
  end if;

  if p_decision = 'accepted' and br.start_date is not null then
    -- L2: serialise every accept for THIS worker.
    perform pg_advisory_xact_lock(hashtextextended(br.worker_id::text, 0));

    select coalesce(array_agg(other.id order by other.id), '{}')
      into v_clashes
      from public.booking_requests other
     where other.worker_id = br.worker_id
       and other.id <> br.id
       and other.status = 'accepted'
       and other.start_date is not null
       and daterange(other.start_date, coalesce(other.expected_end_date, other.start_date), '[]')
           && daterange(br.start_date, coalesce(br.expected_end_date, br.start_date), '[]');

    -- DEFAULT IS UNCHANGED: without an explicit acknowledgement this is the
    -- same refusal, with the same errcode, that v3 raises today.
    if array_length(v_clashes, 1) is not null and coalesce(p_acknowledge_clash, false) is not true then
      raise exception 'Conflicting accepted booking for these dates'
        using errcode = '23P01';
    end if;

    -- THE MARKER (this migration). Only an acknowledged accept that really
    -- overlaps something leaves the constraint; anything else stays under it.
    v_mark := coalesce(p_acknowledge_clash, false) is true
              and array_length(v_clashes, 1) is not null;
  end if;

  update public.booking_requests
     set status = p_decision,
         clash_acknowledged = (p_decision = 'accepted' and v_mark),
         updated_at = now()
   where id = br.id
     and status = 'proposed';
  get diagnostics v_updated = row_count;
  if v_updated = 0 then
    raise exception 'Booking is no longer open' using errcode = '22023';
  end if;

  insert into public.booking_request_events
      (booking_request_id, actor_id, event_type, from_status, to_status,
       reason_kind, reason_note)
    values (br.id, uid, p_decision, 'proposed', p_decision,
            case when p_decision = 'declined' then v_kind end,
            case when p_decision = 'declined' then v_note end);

  -- THE RECEIPT. One immutable row per counterpart the caller overlapped,
  -- written in the SAME transaction as the accept it belongs to. Nothing
  -- about either booking is altered, and no clash is marked resolved:
  -- `detectConflicts` will keep returning this overlap tomorrow.
  if p_decision = 'accepted' and coalesce(p_acknowledge_clash, false) is true then
    foreach v_clash in array v_clashes loop
      insert into public.booking_request_events
          (booking_request_id, actor_id, event_type, from_status, to_status,
           related_booking_request_id)
        values (br.id, uid, 'clash_acknowledged', 'proposed', 'accepted', v_clash);
    end loop;
  end if;

  -- Engagement: SAME transaction as the accept. ORG-FIRST (M-P0-6).
  if p_decision = 'accepted' then
    select cr.profile_id, cr.organization_id
      into v_demand_owner, v_demand_org
      from public.customer_requests cr
     where cr.id = br.request_id;

    if v_demand_owner is null
       or v_demand_owner is distinct from br.owner_id then
      v_engagement := 'no_company';
    elsif v_demand_org is not null then
      select o.legacy_company_id into v_company
        from public.organizations o
       where o.id = v_demand_org;
      if v_company is null then
        v_engagement := 'no_company';
      end if;
    else
      select count(*) into v_company_count
        from public.companies c
       where c.profile_id = v_demand_owner;

      if v_company_count = 0 then
        v_engagement := 'no_company';
      elsif v_company_count > 1 then
        v_engagement := 'ambiguous_company';
      else
        select c.id into v_company
          from public.companies c
         where c.profile_id = v_demand_owner;
      end if;
    end if;

    if v_engagement is not null then
      null;
    elsif exists (
      select 1 from public.company_worker_engagements e
       where e.source_booking_id = br.id
    ) then
      v_engagement := 'already_recorded';
    elsif exists (
      select 1 from public.company_worker_engagements e
       where e.company_id = v_company
         and e.worker_id = br.worker_id
         and e.status = 'active'
    ) then
      v_engagement := 'already_active';
    else
      insert into public.company_worker_engagements
          (company_id, worker_id, source_booking_id, created_by)
        values (v_company, br.worker_id, br.id, uid)
      on conflict (source_booking_id) do nothing;
      v_engagement := 'created';
    end if;
  end if;

  return jsonb_build_object(
    'decision', p_decision,
    'engagement', v_engagement,
    -- The caller is TOLD what they overrode. Silence here would be the same
    -- defect as erasing the clash.
    'acknowledged_clashes', coalesce(array_length(v_clashes, 1), 0)
  );
end;
$function$
;

CREATE OR REPLACE FUNCTION public.respond_contact_disclosure_request_v1(p_id uuid, p_decision text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_row public.contact_disclosure_requests%rowtype;
  v_interest text;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_authenticated');
  end if;
  if p_decision not in ('accepted', 'declined') then
    return jsonb_build_object('ok', false, 'error', 'invalid_decision');
  end if;

  select * into v_row from public.contact_disclosure_requests
   where id = p_id for update;
  if v_row.id is null then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;

  -- Only the SUBJECT worker may answer.
  if not exists (select 1 from public.workers w
                  where w.id = v_row.worker_id and w.profile_id = v_uid) then
    return jsonb_build_object('ok', false, 'error', 'not_the_subject_worker');
  end if;

  if v_row.status <> 'created' then
    return jsonb_build_object('ok', false, 'error', 'not_open', 'status', v_row.status);
  end if;

  if v_row.expires_at <= now() then
    update public.contact_disclosure_requests
       set status = 'expired', updated_at = now()
     where id = v_row.id;
    perform public.contact_disclosure_log_change(
      v_row.id, v_uid, 'expired', 'created', 'expired',
      'expire_contact_disclosure_request_lazy_v1');
    return jsonb_build_object('ok', false, 'error', 'expired');
  end if;

  -- The worker's current decision on THIS need stands: accepting the ask
  -- while the raised hand is withdrawn is refused (20261207120000).
  if p_decision = 'accepted' then
    select lower(btrim(s.status)) into v_interest
      from public.demand_interest_signals s
     where s.request_id = v_row.request_id
       and s.worker_id = v_row.worker_id
       for share of s;
    if v_interest = 'withdrawn' then
      return jsonb_build_object('ok', false, 'error', 'worker_unavailable');
    end if;
  end if;

  update public.contact_disclosure_requests
     set status = p_decision, responded_at = now(), updated_at = now()
   where id = v_row.id;

  perform public.contact_disclosure_log_change(
    v_row.id, v_uid, p_decision, 'created', p_decision,
    'respond_contact_disclosure_request_v1');

  return jsonb_build_object('ok', true, 'status', p_decision);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.set_booking_response_deadline_v1(p_booking_id uuid, p_deadline date)
 RETURNS date
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  uid uuid := auth.uid();
  br  public.booking_requests%rowtype;
  v_interest text;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if p_deadline is not null and p_deadline < current_date then
    raise exception 'Deadline in the past' using errcode = '22023';
  end if;

  -- LOCK FIRST (20261207213000): the booking row is read FOR UPDATE, so the
  -- owner and open checks below judge its CURRENT committed state (an accept,
  -- decline or withdrawal that committed first is seen) and nothing can change
  -- it between these checks and the write. Same lock order as every other
  -- booking door: the booking row first, the interest row second.
  select * into br from public.booking_requests where id = p_booking_id for update;
  if br.id is null then
    raise exception 'Booking not found' using errcode = 'P0002';
  end if;
  if br.owner_id <> uid then
    raise exception 'Only the proposing company may set a deadline' using errcode = '42501';
  end if;
  if br.status <> 'proposed' then
    raise exception 'Booking is no longer open' using errcode = '22023';
  end if;

  -- A respond-by date is no way around the worker's withdrawn hand on
  -- this need (20261207213000): the interest row is read FOR SHARE while the
  -- booking row is locked, before the update and before its event row.
  if br.request_id is not null then
    select lower(btrim(s.status)) into v_interest
      from public.demand_interest_signals s
     where s.request_id = br.request_id
       and s.worker_id = br.worker_id
       for share of s;
    if v_interest = 'withdrawn' then
      raise exception 'worker_unavailable' using errcode = 'P0001';
    end if;
  end if;

  update public.booking_requests
     set response_deadline_date = p_deadline, updated_at = now()
   where id = br.id;

  insert into public.booking_request_events
      (booking_request_id, actor_id, event_type, from_status, to_status)
    values (br.id, uid, 'deadline_set', 'proposed', 'proposed');

  return p_deadline;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.grant_employer_data_disclosure(p_version text, p_hash text, p_locale text, p_source text, p_recipient_organization_id uuid, p_context_type text, p_context_id uuid, p_selected_fields jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_cur public.privacy_consent_purposes;
  v_field text;
  v_count int;
  v_id uuid;
  v_interest text;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_authenticated');
  end if;
  if not exists (select 1 from public.workers where profile_id = v_uid) then
    return jsonb_build_object('ok', false, 'error', 'not_a_worker');
  end if;
  select * into v_cur from public.privacy_consent_purposes
    where purpose = 'employer_data_disclosure';
  if v_cur is null
    or v_cur.current_version is distinct from p_version
    or v_cur.current_text_hash is distinct from p_hash
  then
    return jsonb_build_object('ok', false, 'error', 'stale_consent_version');
  end if;
  if p_locale not in ('lt', 'en', 'ru', 'nl', 'de', 'pl') then
    return jsonb_build_object('ok', false, 'error', 'unsupported_locale');
  end if;
  if coalesce(char_length(btrim(p_source)), 0) not between 1 and 60 then
    return jsonb_build_object('ok', false, 'error', 'invalid_source');
  end if;
  if p_recipient_organization_id is null
    or not exists (select 1 from public.organizations o where o.id = p_recipient_organization_id)
  then
    return jsonb_build_object('ok', false, 'error', 'unknown_recipient_organization');
  end if;
  if p_context_type not in ('company_need', 'booking', 'service_request')
    or p_context_id is null
  then
    return jsonb_build_object('ok', false, 'error', 'invalid_context');
  end if;
  if p_context_type = 'company_need'
    and not exists (select 1 from public.customer_requests r where r.id = p_context_id)
  then
    return jsonb_build_object('ok', false, 'error', 'unknown_context');
  end if;
  if p_context_type = 'booking'
    and not exists (select 1 from public.booking_requests b where b.id = p_context_id)
  then
    return jsonb_build_object('ok', false, 'error', 'unknown_context');
  end if;
  if p_context_type = 'service_request'
    and not exists (select 1 from public.service_offering_requests s where s.id = p_context_id)
  then
    return jsonb_build_object('ok', false, 'error', 'unknown_context');
  end if;
  -- A need's contact details are not granted while the worker's own
  -- raised hand on that need is withdrawn (20261207120000).
  if p_context_type = 'company_need' then
    select lower(btrim(s.status)) into v_interest
      from public.demand_interest_signals s
      join public.workers w on w.id = s.worker_id
     where s.request_id = p_context_id
       and w.profile_id = v_uid
       for share of s;
    if v_interest = 'withdrawn' then
      return jsonb_build_object('ok', false, 'error', 'worker_unavailable');
    end if;
  end if;

  if p_selected_fields is null or jsonb_typeof(p_selected_fields) <> 'array' then
    return jsonb_build_object('ok', false, 'error', 'invalid_selected_fields');
  end if;
  select count(*) into v_count from jsonb_array_elements_text(p_selected_fields);
  if v_count < 1 or v_count > 7
    or v_count <> (select count(distinct t) from jsonb_array_elements_text(p_selected_fields) t)
  then
    return jsonb_build_object('ok', false, 'error', 'invalid_selected_fields');
  end if;
  for v_field in select t from jsonb_array_elements_text(p_selected_fields) t loop
    if v_field not in ('full_name', 'phone', 'email', 'cv_document',
                       'preferred_locations', 'availability_details', 'salary_expectation')
    then
      return jsonb_build_object('ok', false, 'error', 'field_not_allowed', 'field', v_field);
    end if;
  end loop;
  insert into public.privacy_consent_events
    (user_id, purpose, action, consent_text_version, consent_text_hash, locale, source,
     recipient_organization_id, context_type, context_id, selected_fields)
  values
    (v_uid, 'employer_data_disclosure', 'granted', p_version, p_hash, p_locale, p_source,
     p_recipient_organization_id, p_context_type, p_context_id, p_selected_fields)
  returning id into v_id;
  return jsonb_build_object('ok', true, 'status', 'granted', 'consent_event_id', v_id);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.add_offer_candidate_v1(p_offer_id uuid, p_worker_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  uid      uuid := auth.uid();
  o        record;
  v_agency uuid;
  v_id     uuid;
  v_interest text;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  select t.id, t.status, t.offer_kind, t.team_org_id, t.request_id into o
    from public.team_demand_offers t where t.id = p_offer_id for update;
  if not found then
    raise exception 'Not authorized to propose candidates on this offer' using errcode = '42501';
  end if;
  v_agency := public.offer_agency_company_v1(o.team_org_id);
  if v_agency is null then
    -- Not an agency's offer: its own supplier is told so; anyone else learns nothing.
    if public.team_offer_party_side_v1(o.id) is distinct from 'supplier' then
      raise exception 'Not authorized to propose candidates on this offer' using errcode = '42501';
    end if;
    raise exception 'not_an_agency_offer' using errcode = '22023';
  end if;
  -- The same authority as submit_agency_candidate_offer_v1: the agency's owner.
  if not public.owns_company(v_agency) then
    raise exception 'Not authorized to propose candidates on this offer' using errcode = '42501';
  end if;
  if o.offer_kind <> 'organization' then
    raise exception 'not_an_agency_offer' using errcode = '22023';
  end if;
  if o.status not in ('offered', 'accepted') then
    raise exception 'offer_not_open' using errcode = '22023';
  end if;
  -- Only the agency's OWN active roster: a person it represents.
  if p_worker_id is null or not exists (
       select 1 from public.company_workers cw
        where cw.company_id = v_agency and cw.worker_id = p_worker_id and cw.status = 'active') then
    raise exception 'worker_not_on_roster' using errcode = '22023';
  end if;
  -- 20261210091000: the worker withdrew their own interest in this need.
  select lower(btrim(s.status)) into v_interest
    from public.demand_interest_signals s
   where s.request_id = o.request_id
     and s.worker_id = p_worker_id
     for share of s;
  if v_interest = 'withdrawn' then
    raise exception 'worker_unavailable' using errcode = 'P0001';
  end if;

  -- Roster membership is not consent to be shown to a stranger: the worker's
  -- own discoverability choice is.
  if not public.offer_candidate_available_v1(v_agency, p_worker_id) then
    raise exception 'worker_not_discoverable' using errcode = '22023';
  end if;

  -- The worker said "do not propose me" to this agency for this need: never
  -- again on it — not on this offer, nor on a later re-offer on the same need.
  if exists (select 1 from public.team_demand_offer_candidates c
               join public.team_demand_offers t2 on t2.id = c.offer_id
              where c.worker_id = p_worker_id and c.withdrawn_by_worker
                and t2.request_id = o.request_id
                and public.offer_agency_company_v1(t2.team_org_id) = v_agency) then
    raise exception 'worker_declined' using errcode = '22023';
  end if;
  select c.id into v_id from public.team_demand_offer_candidates c
   where c.offer_id = o.id and c.worker_id = p_worker_id and c.status <> 'withdrawn';
  if v_id is not null then
    return jsonb_build_object('outcome', 'already_added', 'candidate_id', v_id);
  end if;
  if (select count(*) from public.team_demand_offer_candidates c
       where c.offer_id = o.id and c.status = 'offered') >= 10 then
    raise exception 'candidate_limit_reached' using errcode = '22023';
  end if;

  insert into public.team_demand_offer_candidates (offer_id, worker_id, added_by)
    values (o.id, p_worker_id, uid)
  returning id into v_id;
  insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
  values (uid, 'offer_candidate_added_v1', 'team_demand_offers', o.id,
    jsonb_build_object('candidate_id', v_id, 'agency_company_id', v_agency));
  return jsonb_build_object('outcome', 'added', 'candidate_id', v_id);
end;
$function$
;

-- Grants re-stated exactly as they are today (20260716121000,
-- 20260928180000, 20260716120000, 20260928140000, 20260807140000,
-- 20261025190000, 20260711290000, 20260922140000): CREATE OR REPLACE keeps
-- them; this only makes the file self-contained on a fresh environment.
-- authenticated may execute; PUBLIC (and anon, where its migration revoked
-- it) may not. set_booking_response_deadline_v1 never had an anon revoke,
-- so none is added here.
revoke all on function public.propose_booking_request_v3(uuid, uuid, text, text, text, text, text) from public;
revoke all on function public.propose_booking_request_v3(uuid, uuid, text, text, text, text, text) from anon;
grant execute on function public.propose_booking_request_v3(uuid, uuid, text, text, text, text, text) to authenticated;
revoke all on function public.submit_agency_candidate_offer_v1(uuid, uuid, text) from public;
revoke all on function public.submit_agency_candidate_offer_v1(uuid, uuid, text) from anon;
grant execute on function public.submit_agency_candidate_offer_v1(uuid, uuid, text) to authenticated;
revoke all on function public.propose_contact_disclosure_request_v1(uuid, uuid, uuid, jsonb, text) from public;
revoke all on function public.propose_contact_disclosure_request_v1(uuid, uuid, uuid, jsonb, text) from anon;
grant execute on function public.propose_contact_disclosure_request_v1(uuid, uuid, uuid, jsonb, text) to authenticated;
revoke all on function public.reschedule_booking_proposal_v1(uuid, date, date, text) from public;
revoke all on function public.reschedule_booking_proposal_v1(uuid, date, date, text) from anon;
grant execute on function public.reschedule_booking_proposal_v1(uuid, date, date, text) to authenticated;
revoke all on function public.respond_booking_request_v3(uuid, text, text, text) from public;
revoke all on function public.respond_booking_request_v3(uuid, text, text, text) from anon;
grant execute on function public.respond_booking_request_v3(uuid, text, text, text) to authenticated;
revoke all on function public.respond_booking_request_v4(uuid, text, text, text, boolean) from public;
revoke all on function public.respond_booking_request_v4(uuid, text, text, text, boolean) from anon;
grant execute on function public.respond_booking_request_v4(uuid, text, text, text, boolean) to authenticated;
revoke all on function public.respond_contact_disclosure_request_v1(uuid, text) from public;
revoke all on function public.respond_contact_disclosure_request_v1(uuid, text) from anon;
grant execute on function public.respond_contact_disclosure_request_v1(uuid, text) to authenticated;
revoke all on function public.set_booking_response_deadline_v1(uuid, date) from public;
revoke all on function public.set_booking_response_deadline_v1(uuid, date) from anon;
grant execute on function public.set_booking_response_deadline_v1(uuid, date) to authenticated;
revoke all on function public.grant_employer_data_disclosure(text, text, text, text, uuid, text, uuid, jsonb) from public;
revoke all on function public.grant_employer_data_disclosure(text, text, text, text, uuid, text, uuid, jsonb) from anon;
grant execute on function public.grant_employer_data_disclosure(text, text, text, text, uuid, text, uuid, jsonb) to authenticated;
revoke all on function public.add_offer_candidate_v1(uuid, uuid) from public;
revoke all on function public.add_offer_candidate_v1(uuid, uuid) from anon;
grant execute on function public.add_offer_candidate_v1(uuid, uuid) to authenticated;

-- ── Counterparty read: a withdrawn hand reads as neutral ─────────────────────
-- The need's side (creator, or a demand manager of its organization) no
-- longer reads a withdrawn row at all; a platform admin still reads every
-- row (operations, not a counterparty). The worker's own policy
-- (demand_interest_signals_worker_select) is untouched, so the worker keeps
-- reading their own 'withdrawn'. A hand raised again ('interested') is
-- visible again at once: the rule reads the row's CURRENT status.
drop policy if exists demand_interest_signals_demand_owner_select
  on public.demand_interest_signals;
create policy demand_interest_signals_demand_owner_select
  on public.demand_interest_signals for select
  using (
    public.is_admin()
    or (
      lower(btrim(status)) <> 'withdrawn'
      and exists (
        select 1 from public.customer_requests cr
         where cr.id = request_id
           and (cr.profile_id = auth.uid()
                or coalesce(public.has_org_demand_access(cr.organization_id), false))
      )
    )
  );

-- The need's side still has to know that a person it may have seen is not
-- available, so that no surface offers a contact, proposal or ask the doors
-- above would refuse. This read answers with the neutral state only:
-- 'withdrawn' leaves the database as 'unavailable', every other status as
-- stored. Same two parties as the policy; anyone else gets no rows.
create function public.demand_interest_counterparty_states_v1(
  p_request_id uuid,
  p_worker_id  uuid default null
)
returns table (worker_id uuid, status text)
language sql
stable
security definer
set search_path to 'public'
as $$
  select s.worker_id,
         case when lower(btrim(s.status)) = 'withdrawn' then 'unavailable'
              else s.status end
    from public.demand_interest_signals s
    join public.customer_requests cr on cr.id = s.request_id
   where s.request_id = p_request_id
     and (p_worker_id is null or s.worker_id = p_worker_id)
     and auth.uid() is not null
     and (cr.profile_id = auth.uid()
          or coalesce(public.has_org_demand_access(cr.organization_id), false))
$$;

revoke all on function public.demand_interest_counterparty_states_v1(uuid, uuid) from public;
revoke all on function public.demand_interest_counterparty_states_v1(uuid, uuid) from anon;
grant execute on function public.demand_interest_counterparty_states_v1(uuid, uuid) to authenticated;

DO $guard$
DECLARE
  v_md5 text;
BEGIN
  v_md5 := md5(pg_get_functiondef('public.propose_booking_request_v3(uuid,uuid,text,text,text,text,text)'::regprocedure));
  IF v_md5 NOT IN ('cad5b31b35560001f062baf9b3e0be16') THEN
    RAISE EXCEPTION 'propose_booking_request_v3 did not reach the reviewed result; nothing is kept (md5 %)', v_md5;
  END IF;
  v_md5 := md5(pg_get_functiondef('public.submit_agency_candidate_offer_v1(uuid,uuid,text)'::regprocedure));
  IF v_md5 NOT IN ('9bb927594e991e10cb91a04fc594060a') THEN
    RAISE EXCEPTION 'submit_agency_candidate_offer_v1 did not reach the reviewed result; nothing is kept (md5 %)', v_md5;
  END IF;
  v_md5 := md5(pg_get_functiondef('public.propose_contact_disclosure_request_v1(uuid,uuid,uuid,jsonb,text)'::regprocedure));
  IF v_md5 NOT IN ('162c13979375e4c2bde5a0128a141f97') THEN
    RAISE EXCEPTION 'propose_contact_disclosure_request_v1 did not reach the reviewed result; nothing is kept (md5 %)', v_md5;
  END IF;
  v_md5 := md5(pg_get_functiondef('public.reschedule_booking_proposal_v1(uuid,date,date,text)'::regprocedure));
  IF v_md5 NOT IN ('9321bf75bf09d5708c0372d03c1a3ace') THEN
    RAISE EXCEPTION 'reschedule_booking_proposal_v1 did not reach the reviewed result; nothing is kept (md5 %)', v_md5;
  END IF;
  v_md5 := md5(pg_get_functiondef('public.respond_booking_request_v3(uuid,text,text,text)'::regprocedure));
  IF v_md5 NOT IN ('7e8426220c6bb39c818d5b50c6f0e09c') THEN
    RAISE EXCEPTION 'respond_booking_request_v3 did not reach the reviewed result; nothing is kept (md5 %)', v_md5;
  END IF;
  v_md5 := md5(pg_get_functiondef('public.respond_booking_request_v4(uuid,text,text,text,boolean)'::regprocedure));
  IF v_md5 NOT IN ('1a34ed26da9104b5fc9ce71a7dca9261') THEN
    RAISE EXCEPTION 'respond_booking_request_v4 did not reach the reviewed result; nothing is kept (md5 %)', v_md5;
  END IF;
  v_md5 := md5(pg_get_functiondef('public.respond_contact_disclosure_request_v1(uuid,text)'::regprocedure));
  IF v_md5 NOT IN ('c68410c3b9920d344371f46192a75686') THEN
    RAISE EXCEPTION 'respond_contact_disclosure_request_v1 did not reach the reviewed result; nothing is kept (md5 %)', v_md5;
  END IF;
  v_md5 := md5(pg_get_functiondef('public.set_booking_response_deadline_v1(uuid,date)'::regprocedure));
  IF v_md5 NOT IN ('2537aa3ac9d12d1ed776319afcdeba51') THEN
    RAISE EXCEPTION 'set_booking_response_deadline_v1 did not reach the reviewed result; nothing is kept (md5 %)', v_md5;
  END IF;
  v_md5 := md5(pg_get_functiondef('public.grant_employer_data_disclosure(text,text,text,text,uuid,text,uuid,jsonb)'::regprocedure));
  IF v_md5 NOT IN ('6572422eabd1f46ae6eff89a474cdd7a') THEN
    RAISE EXCEPTION 'grant_employer_data_disclosure did not reach the reviewed result; nothing is kept (md5 %)', v_md5;
  END IF;
  v_md5 := md5(pg_get_functiondef('public.add_offer_candidate_v1(uuid,uuid)'::regprocedure));
  IF v_md5 NOT IN ('7f9f84251633200381e0f4b7b04102c8') THEN
    RAISE EXCEPTION 'add_offer_candidate_v1 did not reach the reviewed result; nothing is kept (md5 %)', v_md5;
  END IF;
  v_md5 := NULL;
  SELECT md5(p.polcmd::text || p.polpermissive::text || p.polroles::text
             || coalesce(pg_get_expr(p.polqual, p.polrelid), '')
             || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), ''))
    into v_md5
    from pg_policy p
   where p.polrelid = 'public.demand_interest_signals'::regclass
     and p.polname = 'demand_interest_signals_demand_owner_select';
  IF v_md5 IS DISTINCT FROM '6d3e4447a564fe0792b3d37aa441cf6e' THEN
    RAISE EXCEPTION 'demand_interest_signals_demand_owner_select did not reach the reviewed result; nothing is kept (md5 %)', v_md5;
  END IF;
  v_md5 := md5(pg_get_functiondef('public.demand_interest_counterparty_states_v1(uuid,uuid)'::regprocedure));
  IF v_md5 NOT IN ('779152ee4ddac34565667b360d84c27c') THEN
    RAISE EXCEPTION 'demand_interest_counterparty_states_v1 did not reach the reviewed result; nothing is kept (md5 %)', v_md5;
  END IF;
  IF has_function_privilege('anon', 'public.demand_interest_counterparty_states_v1(uuid,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'demand_interest_counterparty_states_v1 is executable by anon; nothing is kept';
  END IF;
END
$guard$;

commit;
