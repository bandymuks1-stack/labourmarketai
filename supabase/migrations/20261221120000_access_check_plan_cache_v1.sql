-- @human-gate-approved — acknowledgement ONLY that this is an intentional RED
-- change (it replaces the definitions of the access-check functions). It is
-- NOT the owner's approval: needs-human-gate; the owner approves the exact
-- head. Apply ONLY via Supabase MCP `apply_migration` after that approval;
-- never `db push`.
-- ════════════════════════════════════════════════════════════════════════
-- 20261221120000 — ACCESS CHECKS KEEP THEIR QUERY PLAN (FN-13.4)
--
-- PROBLEM, measured read-only in production on 2026-12-21. The row rules call
-- small functions (is_admin, owns_worker, is_employer, …) written in
-- `language sql`. can_view_worker cost about 1.8 ms per person with the
-- pages in memory: 496 people took 0.9 s, and one candidate page makes
-- several such reads at the same time. A SQL function called from inside
-- another SQL function is planned again on every outer call.
--
-- CHANGE. The same 4 functions in `language plpgsql`, which keeps each plan
-- for the whole database session. Every body is the same expression inside
-- `return ( … )`. Arguments, result type, STABLE, SECURITY DEFINER,
-- search_path, owner and grants stay as they are (CREATE OR REPLACE keeps
-- owner and grants). No policy, table, grant or row changes. No ANSWER is
-- cached, only the plan: a revoked right is refused on the next call.
--
-- GUARD. The file refuses to run if any function is not exactly the revision
-- it was written against (spacing aside), so it can never overwrite a later
-- rule. The GRANT lines restate the grants production has today.
--
-- NOT TOUCHED. manages_organization, owns_company, owns_agency and
-- can_manage_project run only for a row that already has a relationship, so
-- they cost little here, and 20261210090000 (on main, not yet applied in
-- production) pins the exact text of manages_organization. Either file may be
-- applied first.
--
-- PROOF. supabase/tests/20261221120000_access_check_plan_cache_*.sql, for a
-- throwaway stack only: every function answers the same before and after for
-- every tested person and object, and both times are printed. DOWN: supabase/rollbacks/20261221120000_access_check_plan_cache_v1.down.sql.
-- ════════════════════════════════════════════════════════════════════════

do $guard$
declare r record;
begin
  for r in
    select e.sig, e.want, l.lanname, p.prosecdef, p.provolatile, p.proconfig,
           md5(regexp_replace(p.prosrc, '\s+', '', 'g')) as have
      from (values
        ('public.is_admin()', '134587b8ae9bb00353a6f766e9a9a24e'),
        ('public.is_employer()', '092b9c4ca878f50fd544aaea5c8932ae'),
        ('public.owns_worker(uuid)', '317aba13a3e40b1998e3e700336458af'),
        ('public.worker_profile_discoverable(uuid)', '1e6987c95a25c589bcf9309115d1943e')
      ) as e(sig, want)
      left join pg_proc p on p.oid = to_regprocedure(e.sig)
      left join pg_language l on l.oid = p.prolang
  loop
    if r.have is distinct from r.want or r.lanname is distinct from 'sql'
       or r.prosecdef is not true or r.provolatile is distinct from 's'
       or r.proconfig is distinct from array['search_path=public'] then
      raise exception 'MIGRATION REFUSED: % is not the revision this file replaces', r.sig;
    end if;
  end loop;
end $guard$;

create or replace function public.is_admin()
 returns boolean
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
begin
  return (
  exists (select 1 from public.profiles where id = auth.uid() and active_role = 'admin')
  or exists (select 1 from public.profile_roles where profile_id = auth.uid() and role = 'admin')
  );
end
$function$;
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

create or replace function public.is_employer()
 returns boolean
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
begin
  return (
  coalesce(
    (
      (select p.active_role from public.profiles p where p.id = auth.uid())
        in ('company', 'agency')
      and (
        exists (
          select 1 from public.engagement_contexts ec
           where ec.profile_id = auth.uid()
             and ec.status = 'active'
             and ec.relationship_slug in ('manager', 'owner', 'external_manager')
        )
        or exists (
          select 1 from public.company_memberships m
           where m.profile_id = auth.uid()
             and m.status = 'active'
             and m.role in ('owner', 'admin', 'manager', 'external_manager')
        )
      )
    ),
    false
  )
  );
end
$function$;
revoke all on function public.is_employer() from public, anon;
grant execute on function public.is_employer() to authenticated, service_role;

create or replace function public.owns_worker(w uuid)
 returns boolean
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
begin
  return (
  exists (
    select 1 from public.workers x where x.id = w and x.profile_id = auth.uid()
  )
  );
end
$function$;
revoke all on function public.owns_worker(uuid) from public, anon;
grant execute on function public.owns_worker(uuid) to authenticated;

create or replace function public.worker_profile_discoverable(p_profile uuid)
 returns boolean
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
begin
  return (
  coalesce((
    select e.action = 'granted' and e.consent_text_version = p.current_version
    from public.privacy_consent_events e
    join public.privacy_consent_purposes p on p.purpose = e.purpose
    where e.user_id = p_profile
      and e.purpose = 'profile_discoverability'
    order by e.created_at desc, e.seq desc
    limit 1
  ), false)
  and not exists (
    select 1
    from public.customer_requests r
    where r.profile_id = p_profile
      and r.payload->>'privacy_request_type' = 'account_deletion'
      and r.status in ('submitted', 'in_review', 'needs_followup', 'approved')
  )
  );
end
$function$;
revoke all on function public.worker_profile_discoverable(uuid) from public, anon;
grant execute on function public.worker_profile_discoverable(uuid) to authenticated;
