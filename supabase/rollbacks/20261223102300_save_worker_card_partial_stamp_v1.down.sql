-- ROLLBACK for 20261223102300_save_worker_card_partial_stamp_v1.sql
-- Restores save_worker_card exactly as 20261222160000 defined it (six
-- parameters, always stamps work_card_confirmed_at) with its grants.
-- Refuses when the live function is not the one that migration left. No data is
-- touched.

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
   where p.oid = to_regprocedure('public.save_worker_card(text,date,text,text[],integer,integer,boolean,timestamptz)');
  if v_md5 is distinct from '1e0ef5f675e97b6259953acbfbe2aa83' then
    raise exception 'save_worker_card is not the version this rollback undoes (md5 %)', coalesce(v_md5, 'missing');
  end if;
end;
$$;

drop function public.save_worker_card(text, date, text, text[], int, int, boolean, timestamptz);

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

commit;
