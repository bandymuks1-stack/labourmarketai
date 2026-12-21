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
           md5(btrim(regexp_replace(p.prosrc, '\s+', ' ', 'g'))) as have
      from (values
        ('public.is_admin()', '79dbc7aec01124286372d2cf245754f3'),
        ('public.is_employer()', 'aabd987f563e46ad2b7cda439fcce60b'),
        ('public.owns_worker(uuid)', 'a98c51bb461fccff298bfc5f9d7d0257'),
        ('public.worker_profile_discoverable(uuid)', '4f5c55d533a34fe080704ba08c2f002d')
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
