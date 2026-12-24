-- DOWN for 20261222170000_need_draft_per_organization_v1.sql
-- Puts back the index of one draft per person and kind and both functions with
-- the exact text they had before (20260530150000, 20260806200000). Refuses if
-- a function or the index is no longer the one the migration wrote, or if
-- anyone has drafts of one kind in more than one organization: the old
-- functions would write one organization's need into the other's draft. No
-- stored row changes. Apply ONLY via Supabase MCP apply_migration after human
-- approval; never `db push`.
begin;

do $guard$
declare r record;
begin
  for r in
    select e.sig, e.want, p.prosecdef, p.proconfig,
           md5(regexp_replace(p.prosrc, '\s+', '', 'g')) as have
      from (values
        ('public.save_demand_draft(text,text,jsonb,text)', '612a567ba9e47586a93eebacdb138875'),
        ('public.save_demand_draft_v2(text,text,jsonb,text,uuid)', '183535dcd5edaee22965a1afecedc521')
      ) as e(sig, want)
      left join pg_proc p on p.oid = to_regprocedure(e.sig)
  loop
    if r.have is distinct from r.want or r.prosecdef is not true
       or r.proconfig is distinct from array['search_path=public'] then
      raise exception 'ROLLBACK REFUSED: % is not the revision the migration wrote', r.sig;
    end if;
  end loop;
  if (select pg_get_indexdef(to_regclass('public.customer_requests_one_draft_per_kind_org')))
     is distinct from 'CREATE UNIQUE INDEX customer_requests_one_draft_per_kind_org ON public.customer_requests USING btree (profile_id, kind, organization_id) NULLS NOT DISTINCT WHERE ((status = ''draft''::text) AND (kind IS NOT NULL))' then
    raise exception 'ROLLBACK REFUSED: customer_requests_one_draft_per_kind_org is not the index the migration wrote';
  end if;
  -- The old index allows one draft per person and kind. Which of two drafts goes
  -- is the person's decision, so nothing is closed or merged here.
  if exists (select 1 from public.customer_requests where status = 'draft' and kind is not null
              group by profile_id, kind having count(*) > 1) then
    raise exception 'ROLLBACK REFUSED: someone has drafts of one kind in more than one organization';
  end if;
end $guard$;

set local lock_timeout = '5s';
drop index public.customer_requests_one_draft_per_kind_org;
create unique index customer_requests_one_draft_per_kind
  on public.customer_requests (profile_id, kind)
  where status = 'draft';

create or replace function public.save_demand_draft(
  p_kind text,
  p_title text,
  p_payload jsonb default '{}'::jsonb,
  p_original_language text default 'lt'
)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  v_id uuid;
  v_title text := nullif(btrim(coalesce(p_title, '')), '');
begin
  if uid is null then raise exception 'Not authenticated' using errcode = '42501'; end if;
  if p_kind not in ('company_request','agency_offer','buyer_request','customer_request') then
    raise exception 'invalid_kind';
  end if;

  select id into v_id from public.customer_requests
   where profile_id = uid and kind = p_kind and status = 'draft' limit 1;

  if v_id is not null then
    update public.customer_requests
       set title = coalesce(v_title, title),
           payload = coalesce(p_payload, '{}'::jsonb),
           original_language = coalesce(p_original_language, original_language),
           updated_at = now()
     where id = v_id;
  else
    insert into public.customer_requests
      (profile_id, kind, title, payload, original_language, status)
    values
      (uid, p_kind, coalesce(v_title, '—'), coalesce(p_payload, '{}'::jsonb),
       coalesce(p_original_language, 'lt'), 'draft')
    returning id into v_id;
  end if;

  return v_id;
end $$;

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
  v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if p_organization_id is not null
     and not public.has_org_demand_access(p_organization_id) then
    raise exception 'not_org_member' using errcode = '42501';
  end if;
  v_id := public.save_demand_draft(p_kind, p_title, p_payload, p_original_language);
  if p_organization_id is not null and v_id is not null then
    update public.customer_requests
       set organization_id = p_organization_id
     where id = v_id and profile_id = auth.uid() and organization_id is null;
  end if;
  return v_id;
end $$;

revoke all on function public.save_demand_draft(text, text, jsonb, text) from public, anon;
grant execute on function public.save_demand_draft(text, text, jsonb, text) to authenticated;
revoke all on function public.save_demand_draft_v2(text, text, jsonb, text, uuid) from public, anon;
grant execute on function public.save_demand_draft_v2(text, text, jsonb, text, uuid) to authenticated;

commit;
