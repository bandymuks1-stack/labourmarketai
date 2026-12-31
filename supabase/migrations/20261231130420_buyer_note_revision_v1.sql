-- @human-gate-approved — RED classification only. Requires exact owner approval
-- and separate authorization before applying. No row, policy or role changes.
-- FN-5.15. Keep the five-argument API, sharing one lock and writer.
-- The sixth argument has NO default. Clients sending it never retry via v1.
-- @plan-cache-proof: n/a — same indexed lookup and row lock, no extra query.
begin;
set local lock_timeout = '5s';

do $guard$
declare r record;
begin
  for r in
    select e.sig, e.want, e.path, p.prosecdef, p.proconfig, p.proowner, p.pronargdefaults,
           md5(regexp_replace(p.prosrc, '\s+', '', 'g')) as have
      from (values
        ('public.save_demand_draft_v2(text,text,jsonb,text,uuid)', '183535dcd5edaee22965a1afecedc521', 'search_path=public')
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
  if to_regprocedure('public.save_demand_draft_v2(text,text,jsonb,text,uuid,jsonb)') is not null then
    raise exception 'Buyer draft overload already exists';
  end if;
  if (select pg_get_indexdef(to_regclass('public.customer_requests_one_draft_per_kind_org')))
     is distinct from 'CREATE UNIQUE INDEX customer_requests_one_draft_per_kind_org ON public.customer_requests USING btree (profile_id, kind, organization_id) NULLS NOT DISTINCT WHERE ((status = ''draft''::text) AND (kind IS NOT NULL))' then
    raise exception 'Expected the per-organization draft index';
  end if;
end $guard$;

create function public.save_demand_draft_v2(
  p_kind              text,
  p_title             text,
  p_payload           jsonb,
  p_original_language text,
  p_organization_id   uuid,
  p_buyer_view        jsonb
) returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  uid     uuid := auth.uid();
  v_id    uuid;
  v_revision timestamptz;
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

  -- NULL is the original five-argument contract. A guarded buyer writes
  -- only their own unscoped draft. No client-supplied profile is used.
  if p_buyer_view is not null and (
    p_kind <> 'buyer_request' or p_organization_id is not null or
    jsonb_typeof(p_buyer_view) <> 'object' or
    not (p_buyer_view ? 'id' and p_buyer_view ? 'updatedAt')
  ) then
    raise exception 'invalid_buyer_view' using errcode = '22023';
  end if;

  -- This organization's draft first, then one that has no organization yet.
  -- Another organization's draft is never found.
  select id, updated_at into v_id, v_revision from public.customer_requests
   where profile_id = uid and kind = p_kind and status = 'draft'
     and (organization_id is null or organization_id = p_organization_id)
   order by organization_id nulls last
   limit 1
   for update;

  -- Compare after locking. A first save expects both values to be JSON null.
  -- Concurrent first inserts are arbitrated by the existing NULLS NOT DISTINCT
  -- unique index. A uniqueness failure must not be retried as an update.
  if p_buyer_view is not null and (
    (p_buyer_view->>'id')::uuid is distinct from v_id or
    (p_buyer_view->>'updatedAt')::timestamptz is distinct from v_revision
  ) then
    raise exception 'buyer_draft_changed' using errcode = 'P0001';
  end if;

  if v_id is not null then
    update public.customer_requests
       set title = coalesce(v_title, title),
           payload = coalesce(p_payload, '{}'::jsonb),
           original_language = coalesce(p_original_language, original_language),
           organization_id = coalesce(organization_id, p_organization_id),
           updated_at = case when p_buyer_view is null then now()
                             else greatest(clock_timestamp(), v_revision + interval '1 microsecond') end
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

revoke all on function public.save_demand_draft_v2(text,text,jsonb,text,uuid,jsonb) from public, anon;
grant execute on function public.save_demand_draft_v2(text,text,jsonb,text,uuid,jsonb) to authenticated;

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
begin
  return public.save_demand_draft_v2(p_kind, p_title, p_payload, p_original_language,
                                     p_organization_id, null::jsonb);
end $$;

notify pgrst, 'reload schema';
commit;
