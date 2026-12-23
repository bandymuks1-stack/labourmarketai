-- 20261223102300_save_worker_card_partial_stamp_v1
-- @human-gate-approved (acknowledgement: RED — the EXISTING SECURITY DEFINER
-- save_worker_card is re-issued with two defaulted parameters; owner decision
-- 2026-12-02 on #3903, variant 1)
--
-- OWNER (verbatim): "P2 – patvirtinu 1 variantą. Naudok esamą save_worker_card
-- funkciją. Dalinis duomenų patvirtinimas neturi atnaujinti visos darbo
-- kortelės patvirtinimo datos." and (P3) "Apsaugoti nuo vienu metu atliekamų
-- profilio pakeitimų."
--
-- WHAT CHANGES — the same function, two new trailing parameters with defaults:
--   p_stamp_confirmed     boolean     default true
--     false → work_card_confirmed_at is left as it is. A partial confirmation
--     (one country the person confirmed in the referral review) is not a
--     confirmation of the whole card.
--   p_expected_updated_at timestamptz default null
--     optimistic concurrency: when given and the row's updated_at differs,
--     nothing is written and the call fails with SQLSTATE PT409
--     ('Work card changed'), which PostgREST answers as HTTP 409; the caller
--     re-reads. NOT 40001: PostgREST before 16.0 repeats a call that fails
--     with 40001 for ever, and this refusal never changes on a repeat.
-- Every existing call passes neither parameter and behaves exactly as before
-- (stamps the card, no concurrency check). updated_at moves on every write:
-- this function sets it, and production also has the trigger
-- set_updated_at BEFORE UPDATE ON public.workers (now() equals stamp inside
-- the transaction). ANY other write to the worker row moves it too, so the
-- check is conservative: an unrelated change also fails with PT409, and the
-- caller re-reads and retries. updated_at is microsecond-precise; the caller
-- must pass back the exact value it read (#3903 passes PostgREST's string).
--
-- KEPT from 20261222160000 (the live body): monthly figures replace a stored
-- hourly or daily rate, and the grants (signed-in people only, not
-- service_role). save_worker_card_v2 calls this function with six arguments;
-- the call resolves to the new signature through the defaults, so that function
-- is not touched and still stamps the card.
--
-- WHY DROP + CREATE: adding parameters changes the signature; CREATE OR
-- REPLACE would leave a second overload and PostgREST could not choose between
-- them for a call with the old named arguments. The old signature is dropped
-- and the function re-created in the same transaction, with the same grants.
--
-- Not changed: confirm_worker_card, save_worker_card_v2, any table, column or
-- policy.
--
-- DRIFT: refuses unless the live save_worker_card is the body in
-- 20261222160000 (md5 of prosrc bc9b44a5356a04c94078dcc505e827bf).
--
-- APPLY: Supabase MCP apply_migration after the owner's approval, never db push.
-- ROLLBACK: supabase/rollbacks/20261223102300_save_worker_card_partial_stamp_v1.down.sql
-- (restores the exact body of 20261222160000 and its grants). Run it before any
-- rollback of 20261222160000, whose file re-creates the six-parameter function.

begin;

-- Bounded wait for locks: fail fast instead of queueing behind live traffic.
-- If it times out, nothing has changed; retry the apply once.
set local lock_timeout = '10s';

do $$
declare
  v_md5 text;
begin
  select md5(p.prosrc) into v_md5
    from pg_proc p
   where p.oid = to_regprocedure('public.save_worker_card(text,date,text,text[],integer,integer)');
  if v_md5 is distinct from 'bc9b44a5356a04c94078dcc505e827bf' then
    raise exception 'save_worker_card is not the version this migration extends (md5 %)', coalesce(v_md5, 'missing');
  end if;
end;
$$;

drop function if exists public.save_worker_card(text, date, text, text[], int, int);

create or replace function public.save_worker_card(
  p_availability_status text        default null,
  p_available_from      date        default null,
  p_location_country    text        default null,
  p_preferred_countries text[]      default null,
  p_salary_min          int         default null,
  p_salary_max          int         default null,
  p_stamp_confirmed     boolean     default true,
  p_expected_updated_at timestamptz default null
) returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  uid       uuid := auth.uid();
  stamp     timestamptz := now();
  avail     text := nullif(trim(coalesce(p_availability_status, '')), '');
  monthly   boolean := p_salary_min is not null or p_salary_max is not null;
  v_updated timestamptz;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  select w.updated_at into v_updated from public.workers w where w.profile_id = uid for update;
  if not found then
    raise exception 'No worker profile' using errcode = 'P0002';
  end if;

  if p_expected_updated_at is not null and v_updated is distinct from p_expected_updated_at then
    raise exception 'Work card changed' using errcode = 'PT409';
  end if;

  if avail is not null and avail not in ('available','busy','unavailable') then
    raise exception 'Invalid availability_status' using errcode = '22023';
  end if;

  update public.workers set
    availability_status      = coalesce(avail, availability_status),
    available_from           = coalesce(p_available_from, available_from),
    current_location_country = coalesce(nullif(trim(coalesce(p_location_country, '')), ''), current_location_country),
    preferred_countries      = coalesce(p_preferred_countries, preferred_countries),
    salary_min_eur           = coalesce(p_salary_min, salary_min_eur),
    salary_max_eur           = coalesce(p_salary_max, salary_max_eur),
    -- A monthly expectation replaces a stored hourly or daily rate.
    pay_rate_min             = case when monthly then null else pay_rate_min end,
    pay_rate_max             = case when monthly then null else pay_rate_max end,
    pay_rate_unit            = case when monthly then null else pay_rate_unit end,
    work_card_confirmed_at   = case when coalesce(p_stamp_confirmed, true) then stamp else work_card_confirmed_at end,
    updated_at               = stamp
  where profile_id = uid;

  return stamp;
end;
$$;

-- The live grants, stated again: signed-in people only.
revoke all on function public.save_worker_card(text, date, text, text[], int, int, boolean, timestamptz)
  from public, anon, service_role;
grant execute on function public.save_worker_card(text, date, text, text[], int, int, boolean, timestamptz)
  to authenticated;

commit;
