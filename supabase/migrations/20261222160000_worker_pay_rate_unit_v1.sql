-- @human-gate-approved
-- RISK ACKNOWLEDGEMENT, NOT AN APPROVAL. RED (SECURITY DEFINER functions and
-- grants): draft PR + needs-human-gate; the owner approves the exact head, then
-- it is applied ONLY via Supabase MCP apply_migration. Never `db push`.
-- ============================================================================
-- 20261222160000_worker_pay_rate_unit_v1
--
-- THE GAP: a person's expected pay is stored only as whole euros a month
-- (workers.salary_min_eur / salary_max_eur). An hourly or daily rate has no
-- place, so a rate typed there became a monthly wage (owner, 2026-12-22).
--
-- WHAT CHANGES (additive)
--   1. workers.pay_rate_min, pay_rate_max numeric(10,2), pay_rate_unit
--      'hour' | 'day'. One statement at a time: a row with a rate holds no
--      monthly figures, so no reader can take a rate for a month's pay.
--   2. save_worker_card_v2 - NEW. The card's other fields go through
--      save_worker_card unchanged; the pay is one whole statement: unit, from
--      and to. p_pay_unit null keeps the pay, a unit with no figure clears it.
--      p_pay_basis ('gross' | 'net' | 'unspecified') is stated with the pay and
--      stored where it already lives, workers.pay_basis_preference; null keeps.
--      Same gate as save_worker_card: the signed-in person's own row.
--   3. save_worker_card - one addition: monthly figures replace a stored rate.
--      Signature, gate and everything else are as they were.
--   4. list_discoverable_worker_pay_rates_v1 - NEW. The rate of exactly the
--      people list_discoverable_worker_profiles_v1 already returns to the same
--      caller, with their monthly figures; no one else's.
--
-- WHAT DOES NOT CHANGE: no stored value, no RLS policy, no table grant.
--
-- DRIFT: refuses unless the live save_worker_card is the body in
-- 20260608120000 (md5 of prosrc baf2a8f3e513bb0b83e044b0a2a07b97).
--
-- ROLLBACK: supabase/rollbacks/20261222160000_worker_pay_rate_unit_v1.down.sql
-- (refuses while any rate is stored).
-- ============================================================================

begin;
set local lock_timeout = '5s';

do $$
declare
  v_md5 text;
begin
  select md5(p.prosrc) into v_md5
    from pg_proc p
   where p.oid = to_regprocedure('public.save_worker_card(text,date,text,text[],integer,integer)');
  if v_md5 is distinct from 'baf2a8f3e513bb0b83e044b0a2a07b97' then
    raise exception 'save_worker_card is not the version this migration extends (md5 %)', coalesce(v_md5, 'missing');
  end if;
end;
$$;

alter table public.workers
  add column if not exists pay_rate_min  numeric(10,2),
  add column if not exists pay_rate_max  numeric(10,2),
  add column if not exists pay_rate_unit text;

alter table public.workers
  add constraint workers_pay_rate_check check (
    (pay_rate_unit is null and pay_rate_min is null and pay_rate_max is null)
    or (
      pay_rate_unit in ('hour', 'day')
      and pay_rate_unit is not null
      and (pay_rate_min is not null or pay_rate_max is not null)
      and coalesce(pay_rate_min, 0) >= 0
      and coalesce(pay_rate_max, 0) >= 0
      and (pay_rate_min is null or pay_rate_max is null or pay_rate_min <= pay_rate_max)
      and salary_min_eur is null
      and salary_max_eur is null
    )
  );

comment on column public.workers.pay_rate_unit is
  'hour | day: the unit of pay_rate_min/max in EUR. A monthly expectation stays in salary_min_eur/salary_max_eur; a row never holds both.';

create or replace function public.save_worker_card(
  p_availability_status text   default null,
  p_available_from      date   default null,
  p_location_country    text   default null,
  p_preferred_countries text[] default null,
  p_salary_min          int    default null,
  p_salary_max          int    default null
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
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  if not exists (select 1 from public.workers where profile_id = uid) then
    raise exception 'No worker profile' using errcode = 'P0002';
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
    work_card_confirmed_at   = stamp,
    updated_at               = stamp
  where profile_id = uid;

  return stamp;
end;
$$;

-- The live grants, stated again: signed-in people only.
revoke all on function public.save_worker_card(text, date, text, text[], int, int)
  from public, anon, service_role;
grant execute on function public.save_worker_card(text, date, text, text[], int, int)
  to authenticated;

create function public.save_worker_card_v2(
  p_availability_status text    default null,
  p_available_from      date    default null,
  p_location_country    text    default null,
  p_preferred_countries text[]  default null,
  p_pay_unit            text    default null,
  p_pay_min             numeric default null,
  p_pay_max             numeric default null,
  p_pay_basis           text    default null
) returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  uid   uuid := auth.uid();
  stamp timestamptz;
  cap   numeric;
begin
  if p_pay_basis is not null and p_pay_basis not in ('gross', 'net', 'unspecified') then
    raise exception 'Invalid pay basis' using errcode = '22023';
  end if;
  if p_pay_unit is null and (p_pay_min is not null or p_pay_max is not null) then
    raise exception 'A pay figure needs its unit' using errcode = '22023';
  end if;
  if p_pay_unit is not null then
    cap := case p_pay_unit when 'hour' then 1000 when 'day' then 10000 when 'month' then 100000 end;
    if cap is null then
      raise exception 'Invalid pay unit' using errcode = '22023';
    end if;
    if least(p_pay_min, p_pay_max) < 0 or greatest(p_pay_min, p_pay_max) > cap or p_pay_min > p_pay_max then
      raise exception 'Invalid pay range' using errcode = '22023';
    end if;
    -- A figure is stored as stated or refused, never rounded.
    if p_pay_min <> round(p_pay_min, case when p_pay_unit = 'month' then 0 else 2 end)
       or p_pay_max <> round(p_pay_max, case when p_pay_unit = 'month' then 0 else 2 end) then
      raise exception 'Invalid pay precision' using errcode = '22023';
    end if;
  end if;

  -- The gate (signed in, own worker row) and every other field: the one save.
  stamp := public.save_worker_card(
    p_availability_status, p_available_from, p_location_country, p_preferred_countries, null, null);

  if p_pay_unit is not null then
    update public.workers set
      salary_min_eur = case when p_pay_unit = 'month' then p_pay_min::int end,
      salary_max_eur = case when p_pay_unit = 'month' then p_pay_max::int end,
      pay_rate_min   = case when p_pay_unit <> 'month' then p_pay_min end,
      pay_rate_max   = case when p_pay_unit <> 'month' then p_pay_max end,
      pay_rate_unit  = case when p_pay_unit <> 'month' and (p_pay_min is not null or p_pay_max is not null)
                            then p_pay_unit end
    where profile_id = uid;
  end if;

  if p_pay_basis is not null then
    update public.workers set pay_basis_preference = nullif(p_pay_basis, 'unspecified')
    where profile_id = uid;
  end if;

  return stamp;
end;
$$;

revoke all on function public.save_worker_card_v2(text, date, text, text[], text, numeric, numeric, text)
  from public, anon, authenticated, service_role;
grant execute on function public.save_worker_card_v2(text, date, text, text[], text, numeric, numeric, text)
  to authenticated;

create function public.list_discoverable_worker_pay_rates_v1(p_worker_ids uuid[])
returns table (id uuid, pay_rate_min numeric, pay_rate_max numeric, pay_rate_unit text)
language sql
stable
security definer
set search_path = public
as $$
  select w.id, w.pay_rate_min, w.pay_rate_max, w.pay_rate_unit
    from public.list_discoverable_worker_profiles_v1(p_worker_ids) d
    join public.workers w on w.id = d.id
   where w.pay_rate_unit is not null
     and d.detail_unlocked is not false
$$;

revoke all on function public.list_discoverable_worker_pay_rates_v1(uuid[])
  from public, anon, authenticated, service_role;
grant execute on function public.list_discoverable_worker_pay_rates_v1(uuid[]) to authenticated;

commit;
