-- Rollback for 20261219125000_asset_issue_same_organization_v1.sql
--
-- Restores `issue_asset_v1` and `transfer_asset_assignment_v1` verbatim from
-- 20260914120000_asset_single_open_assignment_v1.sql (the bodies in force
-- before FN-3.26). Nothing else is touched: `return_asset_v1`, the
-- one-open-assignment index, every table, policy and grant stay as they are.
--
-- READ BEFORE APPLYING. This reverse RE-OPENS the gap it closed: after it, a
-- manager of one organization can again issue or transfer that organization's
-- asset to any existing project or worker id, including another
-- organization's. Nothing here loses data — the function bodies are pure
-- logic and no row is read, changed or removed — so the reverse is complete
-- and safe in the data sense. It is only unsafe in the isolation sense.
--
-- Apply ONLY via Supabase MCP `apply_migration` after human approval; never
-- `db push`.

create or replace function public.issue_asset_v1(
  p_asset_id uuid,
  p_project_id uuid default null,
  p_worker_id uuid default null,
  p_condition_at_issue text default 'unknown',
  p_note text default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_availability text; v_open uuid;
begin
  if not public.caller_manages_asset(p_asset_id) then
    raise exception 'not authorized to manage this asset';
  end if;
  if p_project_id is null and p_worker_id is null then
    raise exception 'assignment target required (project or worker)';
  end if;
  if p_condition_at_issue not in ('new','good','fair','poor','damaged','unknown') then
    raise exception 'invalid condition';
  end if;

  -- Serialize every lifecycle write for THIS asset behind one row lock, taken
  -- before any decision is read. A concurrent issue blocks here and then sees
  -- the assignment the first one wrote.
  select availability into v_availability
    from public.assets where id = p_asset_id for update;
  if v_availability is null then
    raise exception 'asset not found';
  end if;
  if v_availability in ('maintenance','retired') then
    raise exception 'asset is not issuable while it is %', v_availability;
  end if;

  select id into v_open
    from public.asset_assignments
   where asset_id = p_asset_id and status in ('issued','acknowledged')
   limit 1;
  if v_open is not null then
    raise exception 'asset is already issued and must be returned before it can be issued again';
  end if;

  insert into public.asset_assignments (asset_id, project_id, worker_id, status, condition_at_issue, note, issued_by)
  values (p_asset_id, p_project_id, p_worker_id, 'issued', p_condition_at_issue, nullif(left(coalesce(p_note,''),500),''), auth.uid())
  returning id into v_id;
  update public.assets set availability = 'assigned', updated_at = now() where id = p_asset_id;
  return v_id;
end; $$;

create or replace function public.transfer_asset_assignment_v1(
  p_assignment_id uuid,
  p_new_project_id uuid default null,
  p_new_worker_id uuid default null,
  p_note text default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_asset uuid; v_status text; v_cond text; v_new uuid;
begin
  select asset_id into v_asset from public.asset_assignments where id = p_assignment_id;
  if v_asset is null then raise exception 'assignment not found'; end if;
  if not public.caller_manages_asset(v_asset) then raise exception 'not authorized to manage this asset'; end if;

  perform 1 from public.assets where id = v_asset for update;

  -- Re-read the status AFTER the lock: a concurrent return may have closed
  -- this assignment while we waited, and transferring it then would resurrect
  -- an assignment the other transaction had already ended.
  select status, condition_at_issue into v_status, v_cond
    from public.asset_assignments where id = p_assignment_id;
  if v_status not in ('issued','acknowledged') then raise exception 'only an active assignment can be transferred'; end if;
  if p_new_project_id is null and p_new_worker_id is null then raise exception 'transfer target required'; end if;

  update public.asset_assignments set status = 'transferred', updated_at = now() where id = p_assignment_id;
  insert into public.asset_assignments (asset_id, project_id, worker_id, status, condition_at_issue, note, issued_by)
  values (v_asset, p_new_project_id, p_new_worker_id, 'issued', v_cond, nullif(left(coalesce(p_note,''),500),''), auth.uid())
  returning id into v_new;
  return v_new;
end; $$;

-- Same posture as the forward file for a database rebuilt from the chain.
revoke execute on function public.issue_asset_v1(uuid, uuid, uuid, text, text) from anon, public;
revoke execute on function public.transfer_asset_assignment_v1(uuid, uuid, uuid, text) from anon, public;
