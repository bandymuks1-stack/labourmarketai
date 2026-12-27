-- RED / owner rollback. Restore the exact previous R-15 function definitions and preserve their ACLs.
-- This also restores the previous membership and reopening behavior; review before rollback.
begin;
select set_config(name, least(nullif(setting::integer, 0), budget_ms)::text || 'ms', true)
  from pg_settings
  join (values ('lock_timeout', 500), ('statement_timeout', 3000)) as budget(name, budget_ms) using (name);

do $guard$
begin
  if exists (
    select 1 from (values
    ('public.close_demand_v1(uuid)'::regprocedure, '4e2efab65180b8222f24894a7041a2c3'),
    ('public.reopen_demand_v1(uuid)'::regprocedure, '6209e359dda0a6d96b77810bac6dec84')
    ) expected(oid, body_md5)
    join pg_proc p on p.oid = expected.oid
    where md5(replace(p.prosrc, chr(13), '')) <> expected.body_md5
  ) then
    raise exception 'Unexpected demand lifecycle RPC definition; inspect before rollback';
  end if;
end $guard$;

-- Restrict removal to this trigger attached to this table/function.
do $guard$
begin
  if not exists (
    select 1 from pg_trigger where tgrelid = 'public.customer_requests'::regclass
      and tgname = 'guard_discarded_market_request_v1'
      and tgfoid = 'public.guard_discarded_market_request_v1()'::regprocedure
      and not tgisinternal
  ) then raise exception 'Unexpected discarded-draft trigger; inspect before rollback'; end if;
end $guard$;
drop trigger guard_discarded_market_request_v1 on public.customer_requests;
drop function public.guard_discarded_market_request_v1();

create or replace function public.close_demand_v1(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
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

  select cr.status, cr.profile_id, cr.organization_id
    into v_status, v_profile, v_org
    from public.customer_requests cr
   where cr.id = p_request_id
     for update;
  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  -- ── Authority ladder ──────────────────────────────────────────────────────
  if public.is_admin() then
    v_capacity := 'admin';
  elsif v_profile = uid then
    v_capacity := 'owner';
  elsif public.has_org_demand_access(v_org) then
    v_capacity := 'colleague';
  else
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
set search_path = public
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

  select cr.status, cr.profile_id, cr.organization_id
    into v_status, v_profile, v_org
    from public.customer_requests cr
   where cr.id = p_request_id
     for update;
  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  if public.is_admin() then
    v_capacity := 'admin';
  elsif v_profile = uid then
    v_capacity := 'owner';
  elsif public.has_org_demand_access(v_org) then
    v_capacity := 'colleague';
  else
    return jsonb_build_object('outcome', 'not_found');
  end if;

  -- ── Transition: closed → submitted only ───────────────────────────────────
  if v_status = 'submitted' then
    return jsonb_build_object('outcome', 'already_open');
  end if;
  if v_status <> 'closed' then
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

commit;
