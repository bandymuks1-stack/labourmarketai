-- DOWN for 20261221120000_access_check_plan_cache_v1.sql
-- Puts the 4 access-check functions back to `language sql` with the exact
-- expressions they had before. Refuses if any of them is no longer the revision
-- the migration wrote (a later rule must not be undone by accident). No row,
-- grant or policy changes. Apply ONLY via Supabase MCP apply_migration after
-- human approval; never `db push`.
do $guard$
declare r record;
begin
  for r in
    select e.sig, e.want, l.lanname, p.prosecdef, p.provolatile, p.proconfig,
           md5(regexp_replace(p.prosrc, '\s+', '', 'g')) as have
      from (values
        ('public.is_admin()', '1073756280297a8eb4f691d67c1d9fc3'),
        ('public.is_employer()', 'b3a9ad8443ea2fd6be70a01c3d5d1497'),
        ('public.owns_worker(uuid)', '89c9b54bc6a410befc20da630ba65ceb'),
        ('public.worker_profile_discoverable(uuid)', 'a2e6ea532c3a07bb92efd2420e7a0397')
      ) as e(sig, want)
      left join pg_proc p on p.oid = to_regprocedure(e.sig)
      left join pg_language l on l.oid = p.prolang
  loop
    if r.have is distinct from r.want or r.lanname is distinct from 'plpgsql'
       or r.prosecdef is not true or r.provolatile is distinct from 's'
       or r.proconfig is distinct from array['search_path=public'] then
      raise exception 'ROLLBACK REFUSED: % is not the revision this file replaces', r.sig;
    end if;
  end loop;
end $guard$;

create or replace function public.is_admin()
 returns boolean
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select exists (select 1 from public.profiles where id = auth.uid() and active_role = 'admin')
  or exists (select 1 from public.profile_roles where profile_id = auth.uid() and role = 'admin')
$function$;
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

create or replace function public.is_employer()
 returns boolean
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select coalesce(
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
$function$;
revoke all on function public.is_employer() from public, anon;
grant execute on function public.is_employer() to authenticated, service_role;

create or replace function public.owns_worker(w uuid)
 returns boolean
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select exists (
    select 1 from public.workers x where x.id = w and x.profile_id = auth.uid()
  )
$function$;
revoke all on function public.owns_worker(uuid) from public, anon;
grant execute on function public.owns_worker(uuid) to authenticated;

create or replace function public.worker_profile_discoverable(p_profile uuid)
 returns boolean
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select coalesce((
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
$function$;
revoke all on function public.worker_profile_discoverable(uuid) from public, anon;
grant execute on function public.worker_profile_discoverable(uuid) to authenticated;
