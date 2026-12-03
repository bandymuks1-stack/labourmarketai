-- @human-gate-approved — MARKER ONLY, NOT AN OWNER APPROVAL. It lets the
-- migration-safety job pass on this draft; the PR stays RED (draft +
-- needs-human-gate) until the owner approves this exact SQL. Findings this
-- marker acknowledges: security-definer-function (body swap of an existing
-- SECURITY DEFINER function; owner, grants and signature unchanged) and
-- grant-or-revoke (the three existing grants re-stated, no change).
-- Rollback: supabase/rollbacks/20261203120000_booking_propose_refuses_withdrawn_interest_v1.down.sql
--
-- WHAT: propose_booking_request_v3 — the only booking-propose door
-- `authenticated` may execute (v1's EXECUTE was revoked in 20261123060000) —
-- refuses with 'worker_withdrew' when the worker withdrew interest on the
-- caller's OWN need. Same rule as the app's isInterestWithdrawn
-- (lib/scouting/candidate-actionability.ts): lower(btrim(status)) = 'withdrawn'.
-- The app already re-checks this (PR #3979); this closes a direct PostgREST
-- call to v3 that skips the app.
--
-- WHY v3 and not v1: v3 is the executable door and the agency path
-- (respond_agency_candidate_offer_v1) also enters through it, so one place
-- covers every caller; v1 stays byte-identical.
--
-- NOT CHANGED: no table, column, policy, grant, owner or signature. A worker
-- with no interest row, or with interested / reviewed / contacted, is
-- treated exactly as before. A non-owner caller still gets 'Not your demand'
-- from v1 (the new check matches only the caller's own need, so it reveals
-- nothing to anyone who cannot already read that interest row under
-- demand_interest_signals_demand_owner_select).
--
-- PRECONDITION: refuses to run unless the current v3 body is exactly the
-- reviewed one (md5 of pg_get_functiondef, read from production 2026-12-03).
-- Expected md5 after apply: 9b0e0e7e168da5a971657d32cae5ec9f.

DO $guard$
BEGIN
  IF md5(pg_get_functiondef('public.propose_booking_request_v3(uuid,uuid,text,text,text,text,text)'::regprocedure)) <> 'a4a190e20cbbef4c8d951098deb168d2' THEN
    RAISE EXCEPTION 'propose_booking_request_v3 definition changed since review; re-review required';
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

  -- The worker withdrew from THIS need: their decision outranks the
  -- proposal (candidateActionability rule 3; app twin: isInterestWithdrawn).
  -- Only on the caller's OWN need, so a non-owner still gets 'Not your
  -- demand' from the inner function and learns nothing about the worker.
  if exists (
       select 1
         from public.customer_requests cr
         join public.demand_interest_signals s
           on s.request_id = cr.id
        where cr.id = p_request_id
          and cr.profile_id = v_uid
          and s.worker_id = p_worker_id
          and lower(btrim(s.status)) = 'withdrawn') then
    raise exception 'worker_withdrew' using errcode = 'P0001';
  end if;

  return public.propose_booking_request(
    p_request_id, p_worker_id, p_start_date, p_expected_end_date,
    p_location_country, p_role_text, p_note);
end;
$function$
;

-- Grants re-stated exactly as they are today (20260716121000): CREATE OR
-- REPLACE keeps them, this only makes the file self-contained on a fresh
-- environment. authenticated may execute; PUBLIC and anon may not.
revoke all on function public.propose_booking_request_v3(uuid, uuid, text, text, text, text, text) from public;
revoke all on function public.propose_booking_request_v3(uuid, uuid, text, text, text, text, text) from anon;
grant execute on function public.propose_booking_request_v3(uuid, uuid, text, text, text, text, text) to authenticated;
