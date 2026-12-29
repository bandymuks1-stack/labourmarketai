-- @human-gate-approved
-- RED acknowledgement only. Owner review of this exact pair is required before merge or apply.
-- security-definer-function: retain the two R-15 RPCs so a qualified colleague can change status
-- under the existing owner-only UPDATE policy; pin each change to its current membership.
-- grant-or-revoke: explicitly retain authenticated execution of both R-15 RPCs and revoke
-- PUBLIC/anon access. Remove default API role execution of the new trigger function.
-- data-dml (UPDATE/DELETE of data): the scanner finds the two existing single-request status
-- updates in the retained RPCs. Installing the definitions changes no request row.
-- data-dml (inside a function body): each authorized close or reopen performs its status
-- update and its existing audit insert in the same transaction when called.
-- create-trigger: the existing owner UPDATE path also needs the terminal discarded-draft rule.
-- Rollback: supabase/rollbacks/20261227033000_demand_lifecycle_current_authority_v1.down.sql
-- Amend R-15 under the current organization policy (20261121100200).
-- Existing signatures, ACLs, JSON outcomes, audit facts and status transitions are retained.
begin;
select set_config(name, least(nullif(setting::integer, 0), budget_ms)::text || 'ms', true)
  from pg_settings
  join (values ('lock_timeout', 500), ('statement_timeout', 3000)) as budget(name, budget_ms) using (name);

do $guard$
begin
  if exists (
    select 1 from (values
    ('public.close_demand_v1(uuid)'::regprocedure, '63b66c22094c631c8c0b4f33c4cd81c8'),
    ('public.reopen_demand_v1(uuid)'::regprocedure, '72c5aac9184ccac9f755afa8b44d4ef1')
    ) expected(oid, body_md5)
    join pg_proc p on p.oid = expected.oid
    where md5(replace(p.prosrc, chr(13), '')) <> expected.body_md5
  ) then
    raise exception 'Unexpected demand lifecycle RPC definition; inspect before apply';
  end if;
end $guard$;

create or replace function public.close_demand_v1(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  uid        uuid := auth.uid();
  v_status   text;
  v_profile  uuid;
  v_org      uuid;
  v_capacity text;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if p_request_id is null then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  -- Read the immutable workspace binding before taking a lock on the request.
  select cr.profile_id, cr.organization_id
    into v_profile, v_org
    from public.customer_requests cr
   where cr.id = p_request_id
     and btrim(coalesce(cr.kind, '')) in ('', 'company_request', 'buyer_request', 'customer_request', 'agency_offer')
     and jsonb_typeof(cr.payload->'help_type') is distinct from 'string'
     and not coalesce(cr.payload ? 'privacy_request_type', false)
     and (cr.payload->>'source') is distinct from 'privacy_self_service';
  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  if public.is_admin() then
    v_capacity := 'admin';
  elsif v_org is null and v_profile = uid then
    v_capacity := 'owner';
  elsif public.has_org_demand_access(v_org) then
    -- Lock the qualifying R-15 membership through the status change. A pending
    -- removal, demotion or deletion is rechecked on the locked row at READ COMMITTED.
    perform 1 from public.company_memberships m
      where m.organization_id = v_org and m.profile_id = uid
        and m.status = 'active' and m.role in ('owner', 'admin', 'manager', 'external_manager')
      for share;
    if not found then
      return jsonb_build_object('outcome', 'not_found');
    end if;
    v_capacity := case when v_profile = uid then 'owner' else 'colleague' end;
  else
    return jsonb_build_object('outcome', 'not_found');
  end if;

  select cr.status
    into v_status
    from public.customer_requests cr
   where cr.id = p_request_id
     and btrim(coalesce(cr.kind, '')) in ('', 'company_request', 'buyer_request', 'customer_request', 'agency_offer')
     and jsonb_typeof(cr.payload->'help_type') is distinct from 'string'
     and not coalesce(cr.payload ? 'privacy_request_type', false)
     and (cr.payload->>'source') is distinct from 'privacy_self_service'
     and cr.organization_id is not distinct from v_org
     and cr.profile_id is not distinct from v_profile
     for update;
  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  -- ── Transition: submitted → closed only ───────────────────────────────────
  if v_status = 'closed' then
    return jsonb_build_object('outcome', 'already_closed');
  end if;
  if v_status <> 'submitted' then
    return jsonb_build_object('outcome', 'invalid_transition', 'from_status', v_status);
  end if;

  update public.customer_requests
     set status = 'closed', updated_at = now()
   where id = p_request_id;

  insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
  values (uid, 'close_demand', 'customer_requests', p_request_id,
          jsonb_build_object(
            'organization_id', v_org,
            'owner_profile_id', v_profile,
            'from_status', v_status,
            'to_status', 'closed',
            'actor_capacity', v_capacity));

  return jsonb_build_object('outcome', 'closed', 'actor_capacity', v_capacity);
end $$;

create or replace function public.reopen_demand_v1(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  uid        uuid := auth.uid();
  v_status   text;
  v_closed_outcome text;
  v_profile  uuid;
  v_org      uuid;
  v_capacity text;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if p_request_id is null then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  -- Read the immutable workspace binding before taking a lock on the request.
  select cr.profile_id, cr.organization_id
    into v_profile, v_org
    from public.customer_requests cr
   where cr.id = p_request_id
     and btrim(coalesce(cr.kind, '')) in ('', 'company_request', 'buyer_request', 'customer_request', 'agency_offer')
     and jsonb_typeof(cr.payload->'help_type') is distinct from 'string'
     and not coalesce(cr.payload ? 'privacy_request_type', false)
     and (cr.payload->>'source') is distinct from 'privacy_self_service';
  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  if public.is_admin() then
    v_capacity := 'admin';
  elsif v_org is null and v_profile = uid then
    v_capacity := 'owner';
  elsif public.has_org_demand_access(v_org) then
    -- Lock the qualifying R-15 membership through the status change. A pending
    -- removal, demotion or deletion is rechecked on the locked row at READ COMMITTED.
    perform 1 from public.company_memberships m
      where m.organization_id = v_org and m.profile_id = uid
        and m.status = 'active' and m.role in ('owner', 'admin', 'manager', 'external_manager')
      for share;
    if not found then
      return jsonb_build_object('outcome', 'not_found');
    end if;
    v_capacity := case when v_profile = uid then 'owner' else 'colleague' end;
  else
    return jsonb_build_object('outcome', 'not_found');
  end if;

  select cr.status, cr.closed_outcome
    into v_status, v_closed_outcome
    from public.customer_requests cr
   where cr.id = p_request_id
     and btrim(coalesce(cr.kind, '')) in ('', 'company_request', 'buyer_request', 'customer_request', 'agency_offer')
     and jsonb_typeof(cr.payload->'help_type') is distinct from 'string'
     and not coalesce(cr.payload ? 'privacy_request_type', false)
     and (cr.payload->>'source') is distinct from 'privacy_self_service'
     and cr.organization_id is not distinct from v_org
     and cr.profile_id is not distinct from v_profile
     for update;
  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  -- ── Transition: closed → submitted only ───────────────────────────────────
  if v_status = 'submitted' then
    return jsonb_build_object('outcome', 'already_open');
  end if;
  if v_status <> 'closed' or v_closed_outcome = 'discarded' then
    return jsonb_build_object('outcome', 'invalid_transition', 'from_status', v_status);
  end if;

  update public.customer_requests
     set status = 'submitted', updated_at = now()
   where id = p_request_id;

  insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
  values (uid, 'reopen_demand', 'customer_requests', p_request_id,
          jsonb_build_object(
            'organization_id', v_org,
            'owner_profile_id', v_profile,
            'from_status', v_status,
            'to_status', 'submitted',
            'actor_capacity', v_capacity));

  return jsonb_build_object('outcome', 'submitted', 'actor_capacity', v_capacity);
end $$;

-- Keep the existing R-15 API explicitly authenticated on every installation.
revoke all on function public.close_demand_v1(uuid) from public, anon;
grant execute on function public.close_demand_v1(uuid) to authenticated;
revoke all on function public.reopen_demand_v1(uuid) from public, anon;
grant execute on function public.reopen_demand_v1(uuid) to authenticated;

-- The owner may also update their own market row under RLS. Keep the discarded
-- state terminal across both routes, including outcome-only edits.
create function public.guard_discarded_market_request_v1()
returns trigger language plpgsql set search_path = pg_catalog
as $guard_discarded$
begin
  raise exception 'A discarded market draft is terminal' using errcode = '23514';
end
$guard_discarded$;
revoke all on function public.guard_discarded_market_request_v1() from public, anon, authenticated, service_role;

create trigger guard_discarded_market_request_v1
  before update on public.customer_requests
  for each row when (
    old.status = 'closed' and old.closed_outcome = 'discarded'
    and btrim(coalesce(old.kind, '')) in ('', 'company_request', 'buyer_request', 'customer_request', 'agency_offer')
    and jsonb_typeof(old.payload->'help_type') is distinct from 'string'
    and not coalesce(old.payload ? 'privacy_request_type', false)
    and (old.payload->>'source') is distinct from 'privacy_self_service'
    and (
      new.status is distinct from old.status or new.closed_outcome is distinct from old.closed_outcome
      -- A terminal market row cannot leave this scope and then be reopened.
      or btrim(coalesce(new.kind, '')) not in ('', 'company_request', 'buyer_request', 'customer_request', 'agency_offer')
      or jsonb_typeof(new.payload->'help_type') = 'string'
      or coalesce(new.payload ? 'privacy_request_type', false)
      or new.payload->>'source' = 'privacy_self_service'
    )
  ) execute function public.guard_discarded_market_request_v1();

commit;
