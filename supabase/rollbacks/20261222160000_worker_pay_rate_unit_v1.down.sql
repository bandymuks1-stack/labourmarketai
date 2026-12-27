-- Rollback of 20261222160000_worker_pay_rate_unit_v1.
-- Restores save_worker_card exactly as 20260608120000 wrote it and drops the two
-- new functions and the three columns. Refuses while any hourly or daily rate is
-- stored: dropping the columns would lose it.
begin;
set local lock_timeout = '5s';

do $$
begin
  if exists (select 1 from public.workers where pay_rate_unit is not null) then
    raise exception 'hourly or daily rates are stored; dropping the columns would lose them';
  end if;
end;
$$;

drop function if exists public.list_discoverable_worker_pay_rates_v1(uuid[]);
drop function if exists public.save_worker_card_v2(text, date, text, text[], text, numeric, numeric, text);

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
    work_card_confirmed_at   = stamp,
    updated_at               = stamp
  where profile_id = uid;

  return stamp;
end;
$$;

alter table public.workers drop constraint if exists workers_pay_rate_check;
alter table public.workers
  drop column if exists pay_rate_min,
  drop column if exists pay_rate_max,
  drop column if exists pay_rate_unit;

commit;
