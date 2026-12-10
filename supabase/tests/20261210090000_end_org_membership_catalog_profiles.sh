#!/usr/bin/env bash
# Only the disposable signup-isolated stack. Every case rolls back, including DDL.
set -euo pipefail
[ "${GITHUB_ACTIONS:-}" = true ] || { echo "Requires isolated CI"; exit 1; }
name=20261210090000_end_org_membership_closes_governance_membership_v1
up="supabase/migrations/$name.sql"
down="supabase/rollbacks/$name.down.sql"
psql_local() {
  docker exec -i supabase_db_labourmarketai psql -U postgres -X -q -v ON_ERROR_STOP=1
}

# The normal round trip covers a complete historical replay + LF. Here the
# retired objects are absent under their public names and the match body has
# CRLF. Use only a fixed DDL literal for the synthetic baseline.
{
  echo 'begin;'
  cat "$down"
  cat <<'SQL'
alter table public.company_locations rename to rb_retired_company_locations;
alter function public.save_company_location_v1(text,text,text,text,text,double precision,double precision)
  rename to rb_retired_save_company_location_v1;
alter function public.remove_company_location_v1(uuid) rename to rb_retired_remove_company_location_v1;
create temp table rb_work_objects on commit drop as
  select 'public.work_objects'::regclass::oid as id;
do $fixture$
begin
  execute replace($ddl$create or replace function public.can_access_match(m uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from public.matches mt
    join public.workers w        on w.id  = mt.worker_id
    join public.job_demands jd   on jd.id = mt.job_demand_id
    join public.projects p       on p.id  = jd.project_id
    join public.companies co     on co.id = p.company_id
    where mt.id = m
      and (w.profile_id = auth.uid() or co.profile_id = auth.uid())
  )
$$;$ddl$, chr(10), chr(13) || chr(10));
end
$fixture$;

create function pg_temp.assert_work_objects_catalog(expected text) returns void language plpgsql as $check$
begin
  if to_regclass('public.company_locations') is not null
     or to_regprocedure('public.save_company_location_v1(text,text,text,text,text,double precision,double precision)') is not null
     or to_regprocedure('public.remove_company_location_v1(uuid)') is not null
     or to_regclass('public.work_objects')::oid is distinct from (select id from rb_work_objects) then
    raise exception 'FAIL catalog: retired locations or work_objects changed';
  end if;
  if md5(pg_get_functiondef('public.can_access_match(uuid)'::regprocedure)) is distinct from expected
     or has_function_privilege('anon', 'public.can_access_match(uuid)', 'execute')
     or not has_function_privilege('authenticated', 'public.can_access_match(uuid)', 'execute') then
    raise exception 'FAIL catalog: unexpected match revision or grants';
  end if;
end
$check$;
select pg_temp.assert_work_objects_catalog('ff883888f161519a3a0562ddd213692a');
SQL
  cat "$up"
  echo "select pg_temp.assert_work_objects_catalog('27ff1091451de0d5104a8f78db348ae1');"
  cat "$down"
  echo "select pg_temp.assert_work_objects_catalog('ff883888f161519a3a0562ddd213692a');"
  echo 'rollback;'
} | psql_local
echo "PASS work_objects catalog, absent legacy RPCs and exact CRLF match round trip"

# Reject an incomplete legacy surface and a fifth (restrictive) policy in
# either direction. A psql error closes the session and aborts its transaction.
for direction in up down; do
  for drift in partial extra; do
    if [ "$drift" = partial ]; then
      change='alter function public.remove_company_location_v1(uuid) rename to rb_partial_remove;'
      expected='incomplete legacy company locations; review required'
    else
      change='create policy rb_extra on public.lmc_accounts as restrictive for select to authenticated using (false);'
      if [ "$direction" = up ]; then
        expected='LMC read policies changed; review required'
      else
        expected='LMC read policies are not the 20261210090000 revision; review required'
      fi
    fi
    if output=$({
      echo 'begin;'
      if [ "$direction" = up ]; then cat "$down"; fi
      echo "$change"
      if [ "$direction" = up ]; then cat "$up"; else cat "$down"; fi
      echo 'rollback;'
    } | psql_local 2>&1); then
      echo "::error::$direction accepted $drift catalog drift"; exit 1
    fi
    grep -Fq "$expected" <<<"$output" || { echo "$output"; exit 1; }
    echo "PASS $direction refuses $drift catalog drift"
  done
done
