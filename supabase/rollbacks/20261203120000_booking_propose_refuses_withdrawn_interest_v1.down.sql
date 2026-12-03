-- @human-gate-approved — MARKER ONLY, NOT AN OWNER APPROVAL (see the forward migration).
-- ROLLBACK: restore the exact preceding propose_booking_request_v3 body
-- (md5 a4a190e20cbbef4c8d951098deb168d2). No row, grant or signature change.
-- Refuses to overwrite a later revision of the function.
DO $guard$
BEGIN
  IF md5(pg_get_functiondef('public.propose_booking_request_v3(uuid,uuid,text,text,text,text,text)'::regprocedure)) <> '9b0e0e7e168da5a971657d32cae5ec9f' THEN
    RAISE EXCEPTION 'propose_booking_request_v3 is not the 20261203120000 revision; review required';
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
