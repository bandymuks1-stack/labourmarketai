-- @human-gate-approved — acknowledgement ONLY that this is an intentional RED
-- change (two SECURITY DEFINER functions and a unique index are replaced). It
-- is NOT the owner's approval: needs-human-gate; the owner approves the exact
-- head. Apply ONLY via Supabase MCP `apply_migration` after that approval;
-- never `db push`.
-- ════════════════════════════════════════════════════════════════════════
-- 20261222170000 — ONE NEED DRAFT PER PERSON, KIND AND ORGANIZATION
--
-- PROBLEM. The index allowed one draft per person and kind, whatever the
-- organization, and save_demand_draft_v2 let v1 pick "the" draft by person and
-- kind. A person who works for A and B, or who has left A, and saves a need
-- for B wrote it, rates and margin included, into A's draft, which A's
-- managers can read. The application now asks the index first and refuses
-- (lib/demand/demand-drafts.ts, openEmptyDraft). This file removes the cause:
-- each organization has its own draft, and saving a need for B no longer meets
-- A's. Claiming a public need is still refused while any draft of the kind is
-- visible to the person, whatever its organization
-- (lib/company/claim-public-intake.ts).
--
-- CHANGE.
--   1. The unique index also has the organization. A draft without one counts
--      as its own group (NULLS NOT DISTINCT, PostgreSQL 15+). Rows without a
--      kind (save_customer_request) stay outside, as they always were.
--   2. save_demand_draft (v1) finds only a draft without an organization.
--   3. save_demand_draft_v2 no longer calls v1: it takes the caller's draft of
--      this organization, else their draft without an organization, else a new
--      one, and stamps the organization in the same write.
-- Signatures, language, SECURITY DEFINER, search_path and owner stay as they
-- are. Only `authenticated` may execute; if `anon` still can execute v1 through
-- the platform's default grant, it no longer can (v1 always refused it). No
-- table, column, policy or stored row changes.
--
-- GUARD. Refuses to run unless both functions (spacing aside) and the index
-- are exactly the ones it was written against.
--
-- @plan-cache-proof: n/a — a uniqueness rule; the one lookup is by equality on one person's drafts of one kind, a few rows whichever plan is chosen
--
-- PROOF. scripts/db-proof/need-draft-per-organization-v1.sh (throwaway local
-- PostgreSQL). DOWN: supabase/rollbacks/20261222170000_need_draft_per_organization_v1.down.sql.
-- ════════════════════════════════════════════════════════════════════════

begin;

do $guard$
declare r record;
begin
  for r in
    select e.sig, e.want, p.prosecdef, p.proconfig,
           md5(regexp_replace(p.prosrc, '\s+', '', 'g')) as have
      from (values
        ('public.save_demand_draft(text,text,jsonb,text)', '887234a34df6ce9debd1726dcebe3977'),
        ('public.save_demand_draft_v2(text,text,jsonb,text,uuid)', '711feca22574eafa2d8404e534eb4432')
      ) as e(sig, want)
      left join pg_proc p on p.oid = to_regprocedure(e.sig)
  loop
    if r.have is distinct from r.want or r.prosecdef is not true
       or r.proconfig is distinct from array['search_path=public'] then
      raise exception 'MIGRATION REFUSED: % is not the revision this file replaces', r.sig;
    end if;
  end loop;
  if (select pg_get_indexdef(to_regclass('public.customer_requests_one_draft_per_kind')))
     is distinct from 'CREATE UNIQUE INDEX customer_requests_one_draft_per_kind ON public.customer_requests USING btree (profile_id, kind) WHERE (status = ''draft''::text)' then
    raise exception 'MIGRATION REFUSED: customer_requests_one_draft_per_kind is not the index this file replaces';
  end if;
end $guard$;

-- The swap locks the table. If it cannot get the lock soon it gives up and
-- changes nothing, instead of holding every reader behind it.
set local lock_timeout = '5s';
drop index public.customer_requests_one_draft_per_kind;
create unique index customer_requests_one_draft_per_kind_org
  on public.customer_requests (profile_id, kind, organization_id) nulls not distinct
  where status = 'draft' and kind is not null;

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

  -- A draft that belongs to an organization is never written from here.
  select id into v_id from public.customer_requests
   where profile_id = uid and kind = p_kind and status = 'draft'
     and organization_id is null limit 1
   for update;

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

revoke all on function public.save_demand_draft(text, text, jsonb, text) from public, anon;
grant execute on function public.save_demand_draft(text, text, jsonb, text) to authenticated;
revoke all on function public.save_demand_draft_v2(text, text, jsonb, text, uuid) from public, anon;
grant execute on function public.save_demand_draft_v2(text, text, jsonb, text, uuid) to authenticated;

commit;
