-- DOWN: roll back the buyer UI first. Keeps every stored draft, restores the
-- preceding function verbatim and removes only the guarded overload. No CASCADE.
begin;
set local lock_timeout = '5s';

do $guard$
declare r record;
begin
  for r in
    select e.sig, e.want, e.path, p.prosecdef, p.proconfig, p.proowner, p.pronargdefaults,
           md5(regexp_replace(p.prosrc, '\s+', '', 'g')) as have
      from (values
        ('public.save_demand_draft_v2(text,text,jsonb,text,uuid)', 'dcc2f41eeaa808be75cf0579d1852c6f', 'search_path=public'),
        ('public.save_demand_draft_v2(text,text,jsonb,text,uuid,jsonb)', '3b50b2172b82c968ed6da05ed743a1cf', 'search_path=pg_catalog, public, pg_temp')
      ) as e(sig, want, path)
      left join pg_proc p on p.oid = to_regprocedure(e.sig)
  loop
    if r.have is distinct from r.want or r.prosecdef is not true
       or r.proconfig is distinct from array[r.path] or r.pronargdefaults <> 0
       or r.proowner <> (current_user::regrole)::oid
       or has_function_privilege('anon', r.sig, 'execute')
       or not has_function_privilege('authenticated', r.sig, 'execute') then
      raise exception 'Unexpected draft revision, owner or privileges for %', r.sig;
    end if;
  end loop;
end $guard$;

create or replace function public.save_demand_draft_v2(
  p_kind              text,
  p_title             text,
  p_payload           jsonb,
  p_original_language text,
  p_organization_id   uuid
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  uid     uuid := auth.uid();
  v_id    uuid;
  v_title text := nullif(btrim(coalesce(p_title, '')), '');
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if p_kind is null or p_kind not in ('company_request','agency_offer','buyer_request','customer_request') then
    raise exception 'invalid_kind';
  end if;
  if p_organization_id is not null
     and not public.has_org_demand_access(p_organization_id) then
    raise exception 'not_org_member' using errcode = '42501';
  end if;

  -- This organization's draft first, then one that has no organization yet.
  -- Another organization's draft is never found.
  select id into v_id from public.customer_requests
   where profile_id = uid and kind = p_kind and status = 'draft'
     and (organization_id is null or organization_id = p_organization_id)
   order by organization_id nulls last
   limit 1
   for update;

  if v_id is not null then
    update public.customer_requests
       set title = coalesce(v_title, title),
           payload = coalesce(p_payload, '{}'::jsonb),
           original_language = coalesce(p_original_language, original_language),
           organization_id = coalesce(organization_id, p_organization_id),
           updated_at = now()
     where id = v_id;
  else
    insert into public.customer_requests
      (profile_id, kind, title, payload, original_language, status, organization_id)
    values
      (uid, p_kind, coalesce(v_title, '—'), coalesce(p_payload, '{}'::jsonb),
       coalesce(p_original_language, 'lt'), 'draft', p_organization_id)
    returning id into v_id;
  end if;

  return v_id;
end $$;

drop function public.save_demand_draft_v2(text,text,jsonb,text,uuid,jsonb);
notify pgrst, 'reload schema';
commit;
