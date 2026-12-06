-- ROLLBACK for 20261202160000_save_worker_card_partial_stamp_v1.sql
-- Restores save_worker_card exactly as 20260608120000 defined it (six
-- parameters, always stamps work_card_confirmed_at) with the grants of
-- 20260608140000. No data is touched.

begin;

-- Bounded wait for locks: fail fast instead of queueing behind live traffic.
-- If it times out, nothing has changed; retry the apply once.
set local lock_timeout = '10s';

drop function if exists public.save_worker_card(text, date, text, text[], int, int, boolean, timestamptz);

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

revoke execute on function public.save_worker_card(text, date, text, text[], int, int) from public;
revoke execute on function public.save_worker_card(text, date, text, text[], int, int) from anon;
grant execute on function public.save_worker_card(text, date, text, text[], int, int) to authenticated;

commit;
