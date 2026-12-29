-- @human-gate-approved — RED review marker. Production apply requires separate owner approval.
-- #2996: the SQL-language body uses a generic plan even for a deep legacy offset.
-- @plan-cache-proof: scripts/db-proof/public-vacancy-sitemap-offset.proof.sql runs plan-cache-probe.sql under auto and force_generic_plan.
-- ROLLBACK: supabase/rollbacks/20261229164600_public_vacancy_sitemap_offset_plan_v1.down.sql

begin;
-- Acquire the existing routine before replacing it. A missing predecessor must
-- fail the transaction instead of creating a new routine with default grants.
alter function public.list_public_vacancy_sitemap_v1(integer, integer) stable;

create or replace function public.list_public_vacancy_sitemap_v1(
  p_limit integer default 5000,
  p_offset integer default 0
) returns table (id uuid, last_modified timestamptz)
language plpgsql security definer set search_path = public stable as $function$
begin
  -- PostgreSQL plans this constant statement using the current offset and limit.
  return query execute '
    select v.id, v.published_at
    from public.public_vacancies v
    where v.is_active and (v.expires_at is null or v.expires_at > now())
    order by v.published_at desc nulls last, v.id
    limit least(greatest(coalesce($1, 5000), 1), 50000)
    offset greatest(coalesce($2, 0), 0)'
    using p_limit, p_offset;
end;
$function$;

commit;
