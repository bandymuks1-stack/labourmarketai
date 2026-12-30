-- @human-gate-approved - RED review marker. Production SQL needs separate owner approval.
-- FN-10.22: select consented rows before filling the bounded sweep with held rows.
-- The dispatcher still checks strict boolean consent before posting and counts visited held rows.
-- ROLLBACK: supabase/rollbacks/20261230010441_commercial_handoff_consent_priority_v1.down.sql

begin;
-- Acquire the existing routine before CREATE OR REPLACE. If it is missing,
-- no new SECURITY DEFINER function can be created with default privileges.
alter function public.list_queued_commercial_handoffs_v1(integer) stable;
do $guard$
begin
  if (select md5(replace(p.prosrc, E'\r\n', E'\n'))
      from pg_catalog.pg_proc p
      where p.oid = 'public.list_queued_commercial_handoffs_v1(integer)'::regprocedure)
      is distinct from '0f3a1dc1b3c2d696db9c533c4f9233e8' then
    raise exception 'Unexpected commercial handoff reader body; review the installed definition';
  end if;
  -- These declarations must be no-ops on the installed owner/service-only ACL.
  -- Refuse drift before re-declaring it, including privileges inherited by a browser role.
  if not exists (
    select 1
    from pg_catalog.pg_proc p
    where p.oid = 'public.list_queued_commercial_handoffs_v1(integer)'::regprocedure
      and p.proowner <> 'service_role'::regrole
      and cardinality(p.proacl) = 2
      and p.proacl @> array[
        pg_catalog.makeaclitem(p.proowner, p.proowner, 'EXECUTE', false),
        pg_catalog.makeaclitem('service_role'::regrole, p.proowner, 'EXECUTE', false)
      ]
      and not has_function_privilege('anon', p.oid, 'EXECUTE')
      and not has_function_privilege('authenticated', p.oid, 'EXECUTE')
  ) then
    raise exception 'Unexpected commercial handoff reader ACL; review the installed grants';
  end if;
end
$guard$;

create or replace function public.list_queued_commercial_handoffs_v1(
  p_limit integer default 50
) returns table (
  handoff_id          uuid,
  created_at          timestamptz,
  outreach_state      text,
  employer_key        text,
  proposition_consent jsonb,
  interest_signal_id  uuid,
  interest_at         timestamptz,
  interest_status     text,
  match_status        text,
  profile_id          uuid,
  worker_id           uuid,
  locale              text,
  profession_slug     text,
  skill_slugs         text[],
  languages           text[],
  availability_status text,
  current_country     text,
  basis               text,
  vacancy_id          uuid,
  provider_key        text,
  external_id         text,
  title               text,
  country             text,
  city                text,
  published_at        timestamptz,
  expires_at          timestamptz,
  application_url     text,
  vacancy_profession  text,
  employer_name       text,
  employer_org_id     text,
  employer_homepage   text
)
language sql
stable
security definer
set search_path = public
as $$
  select
    h.id,
    h.created_at,
    h.outreach_state,
    h.employer_key,
    h.proposition_consent,
    s.id,
    s.updated_at,
    s.status,
    s.match_snapshot ->> 'status_band',
    w.profile_id,
    w.id,
    p.locale,
    (select pr.slug from public.worker_professions wp
       join public.professions pr on pr.id = wp.profession_id
      where wp.worker_id = w.id
      order by wp.is_primary desc, wp.created_at asc limit 1),
    coalesce((select array_agg(sk.slug order by sk.slug)
                from public.worker_skills ws join public.skills sk on sk.id = ws.skill_id
               where ws.worker_id = w.id), '{}'::text[]),
    coalesce((select array_agg(wl.lang order by wl.lang)
                from public.worker_languages wl where wl.worker_id = w.id), '{}'::text[]),
    w.availability_status,
    w.current_location_country,
    case
      when exists (select 1 from public.worker_skills ws where ws.worker_id = w.id and ws.verified)
        then 'mixed'
      when exists (select 1 from public.worker_skills ws where ws.worker_id = w.id and ws.source = 'work_journal')
        then 'evidenced'
      else 'declared'
    end,
    pv.id,
    pv.provider_key,
    pv.external_id,
    pv.title_raw,
    pv.country,
    pv.city,
    pv.published_at,
    pv.expires_at,
    pv.application_url,
    pv.profession_slug,
    pv.employer_name,
    pv.employer_external_org_id,
    pv.employer_homepage
  from public.commercial_handoffs h
  join public.demand_interest_signals s on s.id = h.interest_signal_id
  join public.workers w on w.id = h.worker_id
  left join public.profiles p on p.id = w.profile_id
  join public.public_vacancies pv on pv.id = h.public_vacancy_id
  where h.status = 'queued'
    and s.status = 'interested'
  order by case when (h.proposition_consent -> 'given') = 'true'::jsonb then 0 else 1 end,
           h.created_at asc, h.id asc
  limit greatest(1, least(coalesce(p_limit, 50), 200));
$$;

revoke all on function public.list_queued_commercial_handoffs_v1(integer) from public;
revoke all on function public.list_queued_commercial_handoffs_v1(integer) from anon;
revoke all on function public.list_queued_commercial_handoffs_v1(integer) from authenticated;
grant execute on function public.list_queued_commercial_handoffs_v1(integer) to service_role;

commit;
