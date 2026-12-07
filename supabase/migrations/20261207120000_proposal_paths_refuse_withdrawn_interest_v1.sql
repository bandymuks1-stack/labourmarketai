-- @human-gate-approved — MARKER ONLY, NOT AN OWNER APPROVAL. It lets the
-- migration-safety job pass on this draft; the PR stays RED (draft +
-- needs-human-gate) until the owner approves this exact SQL. Findings this
-- marker acknowledges: security-definer-function (body swaps of four existing
-- SECURITY DEFINER functions; owner, grants and signatures unchanged) and
-- grant-or-revoke (the existing grants re-stated, no change).
-- Rollback: supabase/rollbacks/20261207120000_proposal_paths_refuse_withdrawn_interest_v1.down.sql
--
-- WHAT: a worker's withdrawn interest in a need ("withdrawn" on
-- demand_interest_signals for that need and worker) is refused, in the
-- database, by every door through which an employer or an agency puts that
-- worker forward for that need:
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
-- 1-3 raise 'worker_withdrew' (P0001); 4 answers in its own jsonb style,
-- {"ok": false, "error": "worker_withdrew"}. Same rule as the app's
-- isInterestWithdrawn (lib/scouting/candidate-actionability.ts):
-- lower(btrim(status)) = 'withdrawn'. No interest row is not a refusal.
--
-- ATOMIC: the status is read with FOR SHARE on the interest row inside the
-- function, in the same transaction as the write that follows. The worker's
-- withdrawal is an UPDATE of that row, which waits for the lock (and the
-- read waits for a running withdrawal and then sees it), so a withdrawal can
-- never commit between the check and the proposal, offer, new dates or ask.
--
-- PRIVACY: v3 checks only the caller's OWN need, so a non-owner still gets
-- 'Not your demand' from v1; the contact ask checks after its own
-- ownership and visibility checks, and reschedule after its owner check. The agency learns only that this worker is not
-- available for this need: its own roster worker, a need shared with it.
--
-- NOT CHANGED: no table, column, policy, grant, owner or signature. A worker
-- with no interest row, or interested / reviewed / contacted, is treated
-- exactly as before. propose_booking_request (v1) and
-- respond_agency_candidate_offer_v1 are untouched.
--
-- PRECONDITION: refuses to run unless each body is exactly a reviewed one:
-- md5(pg_get_functiondef(...)) must be in a closed list, and any other hash
-- aborts, naming the hash it found. v3 has two reviewed byte-forms of the
-- SAME code: production a4a190e20cbbef4c8d951098deb168d2 (no comments, read
-- 2026-12-03) and the replay of 20260806120000
-- 4851e78f6934fcd66853bc958dfd04cb (the same code plus three source comment
-- lines). submit, contact ask and reschedule have one each (the replay of
-- the migration named in the grants note below); production must match it
-- before apply (read-only check in the PR). The last block refuses (and the
-- transaction rolls back) unless all four reached exactly the reviewed
-- result: v3 b052fbf39838d0f9b47d474d4f9731fa, submit
-- e5040ce02cdd9eb05294aa8a922f1b92, contact ask
-- f482b27e2a62741cebcac301d070ddee, reschedule
-- 6ae20e0f7eccad0adb3f033405cb8ea7. An apply tool that rewrites the text
-- (for example strips comments) therefore fails closed, never half-applies.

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
  IF v_md5 NOT IN ('34bc5bf256717684dc227fd29aa69cba') THEN
    RAISE EXCEPTION 'submit_agency_candidate_offer_v1 is not the reviewed revision; re-review required (md5 %)', v_md5;
  END IF;
  v_md5 := md5(pg_get_functiondef('public.propose_contact_disclosure_request_v1(uuid,uuid,uuid,jsonb,text)'::regprocedure));
  IF v_md5 NOT IN ('bd1619669896536ec334191849a8c8f4') THEN
    RAISE EXCEPTION 'propose_contact_disclosure_request_v1 is not the reviewed revision; re-review required (md5 %)', v_md5;
  END IF;
  v_md5 := md5(pg_get_functiondef('public.reschedule_booking_proposal_v1(uuid,date,date,text)'::regprocedure));
  IF v_md5 NOT IN ('cf239bca188e3e8e12fc976a05d1162b') THEN
    RAISE EXCEPTION 'reschedule_booking_proposal_v1 is not the reviewed revision; re-review required (md5 %)', v_md5;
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
    raise exception 'worker_withdrew' using errcode = 'P0001';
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
    raise exception 'worker_withdrew' using errcode = 'P0001';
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
    return jsonb_build_object('ok', false, 'error', 'worker_withdrew');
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
      raise exception 'worker_withdrew' using errcode = 'P0001';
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

-- Grants re-stated exactly as they are today (20260716121000,
-- 20260928180000, 20260716120000, 20260928140000): CREATE OR REPLACE keeps them; this only
-- makes the file self-contained on a fresh environment. authenticated may
-- execute; PUBLIC and anon may not.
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

DO $guard$
DECLARE
  v_md5 text;
BEGIN
  v_md5 := md5(pg_get_functiondef('public.propose_booking_request_v3(uuid,uuid,text,text,text,text,text)'::regprocedure));
  IF v_md5 NOT IN ('b052fbf39838d0f9b47d474d4f9731fa') THEN
    RAISE EXCEPTION 'propose_booking_request_v3 did not reach the reviewed result; nothing is kept (md5 %)', v_md5;
  END IF;
  v_md5 := md5(pg_get_functiondef('public.submit_agency_candidate_offer_v1(uuid,uuid,text)'::regprocedure));
  IF v_md5 NOT IN ('e5040ce02cdd9eb05294aa8a922f1b92') THEN
    RAISE EXCEPTION 'submit_agency_candidate_offer_v1 did not reach the reviewed result; nothing is kept (md5 %)', v_md5;
  END IF;
  v_md5 := md5(pg_get_functiondef('public.propose_contact_disclosure_request_v1(uuid,uuid,uuid,jsonb,text)'::regprocedure));
  IF v_md5 NOT IN ('f482b27e2a62741cebcac301d070ddee') THEN
    RAISE EXCEPTION 'propose_contact_disclosure_request_v1 did not reach the reviewed result; nothing is kept (md5 %)', v_md5;
  END IF;
  v_md5 := md5(pg_get_functiondef('public.reschedule_booking_proposal_v1(uuid,date,date,text)'::regprocedure));
  IF v_md5 NOT IN ('6ae20e0f7eccad0adb3f033405cb8ea7') THEN
    RAISE EXCEPTION 'reschedule_booking_proposal_v1 did not reach the reviewed result; nothing is kept (md5 %)', v_md5;
  END IF;
END
$guard$;

commit;
