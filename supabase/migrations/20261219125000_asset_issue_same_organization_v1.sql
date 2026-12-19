-- @human-gate-approved
-- FN-3.26 — an asset is issued only inside its own organization (and, for a
-- team's asset, to the project that team is actively assigned to).
-- RED / needs-human-gate: SECURITY DEFINER function replacement (migration-safety
-- rule (g)) plus two restated revokes. DRAFT — explicit owner approval of the
-- exact head is required before production apply. Apply ONLY via Supabase MCP
-- `apply_migration`; never `db push`.
-- Rollback: supabase/rollbacks/20261219125000_asset_issue_same_organization_v1.down.sql
--
-- THE GAP, TRACED END TO END. `issue_asset_v1` and
-- `transfer_asset_assignment_v1` (latest bodies: 20260914120000) decide
-- authority with `caller_manages_asset(asset)` — the caller manages the
-- organization that OWNS THE ASSET — and then insert the given project id and
-- worker id as they arrive. `asset_assignments.project_id` / `.worker_id` are
-- plain foreign keys to `projects(id)` / `workers(id)`, so the only test the
-- target ever met was "this row exists somewhere". A manager of organization A
-- could therefore issue or transfer A's asset to ANY project or worker id,
-- including another organization's. The worker then read the asset (policy
-- `assets_select` admits the holder through
-- `asset_open_assignment_for_caller`) and could acknowledge it: one
-- organization's record placed in front of a person it has no relationship
-- with (architecture §1.14 P4, decision 0024).
--
-- THE FIX. Both functions are replaced with their 20260914120000 bodies plus
-- ONE contiguous block each (and one declared variable, `v_org`), placed after
-- every existing refusal and before the first write:
--   * a target PROJECT, when given, must belong to the asset's organization:
--     `projects.organization_id` = the asset's organization, or — for a
--     project row that has no organization link yet — the project's legacy
--     company is that organization's `legacy_company_id` (the same bridge
--     `assign_worker_to_project` resolves, 20261002142000);
--     OR the asset's organization is a TEAM with an ACTIVE assignment on that
--     project (`team_assignments`, 20261003150600: `team_org_id` = the
--     asset's organization, `ended_at is null` — the same "active" test
--     `assign_team_to_work_v1` and `is_assigned_to_project` use). A
--     brigade's own tool may stand on the project the brigade works on; that
--     relation already exists and needed authority over both ends to create.
--     No other project of another organization is accepted, whoever asks;
--   * a target WORKER, when given, must be a person of the asset's
--     organization, as the EXISTING predicate
--     `work_plan_worker_in_scope_v1(organization, worker)` (20261007140000)
--     already defines it for planning: an active booking engagement, an active
--     company membership, the agency roster, the company roster, or an active
--     employee / collaborator / freelancer engagement in that organization.
--     No second copy of that rule is written here.
-- Otherwise the call is refused with a sentence and nothing is written.
--
-- WHY IT IS SAFE.
--   * Authority is untouched: issue / transfer stay `caller_manages_asset`.
--   * Signatures, return types, SECURITY DEFINER and `search_path = public`
--     are identical, so `create or replace` keeps the existing ACLs
--     (`authenticated` only; anon / public revoked by 20260722160000 and
--     20260914120000). The two revokes at the end restate that for a database
--     rebuilt from the chain; `authenticated` is not named.
--   * No table, column, index, policy, grant or trigger changes. No row is
--     read into a write, updated or deleted at apply time: EXISTING
--     ASSIGNMENTS ARE NOT CHANGED, including any that the new rule would
--     refuse today. Such a row can still be returned (`return_asset_v1` is not
--     touched) or transferred to a target inside the organization.
--   * `return_asset_v1`, `acknowledge_asset_assignment_v1`, `create_asset_v1`,
--     `caller_manages_asset` and the one-open-assignment index are not touched.
--   * The refusal text contains "invalid", which the app's existing
--     `mapError` (lib/assets/assets-actions.ts) already reports as
--     `assets.outcome.invalid` — no new interface text.
--   * `work_plan_worker_in_scope_v1` has no client grant (20261103120000); the
--     two functions call it with their owner's rights, as the planning
--     commands do.
--
-- APPLY-TIME PRECONDITION (asserted below, fail-closed). The worker rule is
-- only as complete as the predicate it reuses. If the database still carried
-- the first three-branch body of `work_plan_worker_in_scope_v1` (before
-- 20261007140000), the organization's own roster workers would be refused.
-- The assertion stops the apply in that case instead of breaking issue.
-- The project rule reads `public.team_assignments` (`project_id`,
-- `team_org_id`, `ended_at`); the apply also stops when that table or one of
-- those columns is missing, because the functions would then fail at call
-- time for every project target.
--
-- OWNER PRE-CHECK (read-only; run before approving the apply). Counts existing
-- assignments the new rule would refuse if they were issued today. This
-- migration does NOT change them. `open_*` = currently issued / acknowledged.
-- Worker scope and team assignments are read as they stand today: a closed
-- assignment of a person who has since left the organization, or on a project
-- the team has since left, counts in the totals and is ordinary history, not
-- a breach. The `open_*` columns are the ones that matter.
--
--   select
--     count(*) filter (where aa.project_id is not null
--       and (p.organization_id = a.organization_id
--            or (p.organization_id is null
--                and o.legacy_company_id = p.company_id)
--            or exists (select 1 from public.team_assignments ta
--                        where ta.project_id = aa.project_id
--                          and ta.team_org_id = a.organization_id
--                          and ta.ended_at is null)) is not true)
--       as project_outside_org,
--     count(*) filter (where aa.project_id is not null
--       and aa.status in ('issued', 'acknowledged')
--       and (p.organization_id = a.organization_id
--            or (p.organization_id is null
--                and o.legacy_company_id = p.company_id)
--            or exists (select 1 from public.team_assignments ta
--                        where ta.project_id = aa.project_id
--                          and ta.team_org_id = a.organization_id
--                          and ta.ended_at is null)) is not true)
--       as open_project_outside_org,
--     count(*) filter (where aa.worker_id is not null
--       and public.work_plan_worker_in_scope_v1(a.organization_id, aa.worker_id)
--           is not true)
--       as worker_outside_org,
--     count(*) filter (where aa.worker_id is not null
--       and aa.status in ('issued', 'acknowledged')
--       and public.work_plan_worker_in_scope_v1(a.organization_id, aa.worker_id)
--           is not true)
--       as open_worker_outside_org,
--     count(*) as assignments_total
--   from public.asset_assignments aa
--   join public.assets a on a.id = aa.asset_id
--   join public.organizations o on o.id = a.organization_id
--   left join public.projects p on p.id = aa.project_id;

-- ── 0. what the two functions read must be there, and complete ──────────────
do $$
begin
  if to_regprocedure('public.work_plan_worker_in_scope_v1(uuid, uuid)') is null then
    raise exception 'work_plan_worker_in_scope_v1(uuid, uuid) is missing: apply 20261003150200 and 20261007140000 first';
  end if;
  if position('company_workers' in
       pg_get_functiondef('public.work_plan_worker_in_scope_v1(uuid, uuid)'::regprocedure)) = 0 then
    raise exception 'work_plan_worker_in_scope_v1 has no company roster branch: apply 20261007140000 first, or the roster workers of an organization would be refused its own assets';
  end if;
  if to_regclass('public.team_assignments') is null
     or (select count(*) from information_schema.columns c
          where c.table_schema = 'public'
            and c.table_name = 'team_assignments'
            and c.column_name in ('project_id', 'team_org_id', 'ended_at')) <> 3 then
    raise exception 'public.team_assignments (project_id, team_org_id, ended_at) is missing: apply 20261003150600 first, or every issue to a project would fail';
  end if;
end $$;

-- ── 1. issue: the target stays inside the asset's organization ──────────────
create or replace function public.issue_asset_v1(
  p_asset_id uuid,
  p_project_id uuid default null,
  p_worker_id uuid default null,
  p_condition_at_issue text default 'unknown',
  p_note text default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_availability text; v_open uuid; v_org uuid;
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

  -- FN-3.26: the target belongs to the organization that owns the asset (a
  -- project also when that organization is a team actively assigned to it).
  -- Fail-closed: an unknown project, an unknown worker or a NULL answer all
  -- refuse. Nothing has been written yet.
  select organization_id into v_org from public.assets where id = p_asset_id;
  if p_project_id is not null and not exists (
    select 1
      from public.projects p
     where p.id = p_project_id
       and (p.organization_id = v_org
            or (p.organization_id is null and exists (
                  select 1 from public.organizations o
                   where o.id = v_org and o.legacy_company_id = p.company_id))
            or exists (
                  select 1 from public.team_assignments ta
                   where ta.project_id = p.id
                     and ta.team_org_id = v_org
                     and ta.ended_at is null))
  ) then
    raise exception 'invalid target: the project is outside the organization that owns this asset, and that organization is not a team assigned to it';
  end if;
  if p_worker_id is not null
     and not coalesce(public.work_plan_worker_in_scope_v1(v_org, p_worker_id), false) then
    raise exception 'invalid target: the worker is outside the organization that owns this asset';
  end if;

  insert into public.asset_assignments (asset_id, project_id, worker_id, status, condition_at_issue, note, issued_by)
  values (p_asset_id, p_project_id, p_worker_id, 'issued', p_condition_at_issue, nullif(left(coalesce(p_note,''),500),''), auth.uid())
  returning id into v_id;
  update public.assets set availability = 'assigned', updated_at = now() where id = p_asset_id;
  return v_id;
end; $$;

-- ── 2. transfer: the NEW target stays inside the asset's organization ───────
-- The order below matters and is load-bearing: the outgoing assignment leaves
-- the open set BEFORE the incoming one is inserted, so the unique index sees
-- one open row throughout. Reversing these two statements would make every
-- transfer fail. The same-organization test runs before both.
create or replace function public.transfer_asset_assignment_v1(
  p_assignment_id uuid,
  p_new_project_id uuid default null,
  p_new_worker_id uuid default null,
  p_note text default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_asset uuid; v_status text; v_cond text; v_new uuid; v_org uuid;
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

  -- FN-3.26: the new target belongs to the organization that owns the asset (a
  -- project also when that organization is a team actively assigned to it).
  -- Fail-closed: an unknown project, an unknown worker or a NULL answer all
  -- refuse. Nothing has been written yet.
  select organization_id into v_org from public.assets where id = v_asset;
  if p_new_project_id is not null and not exists (
    select 1
      from public.projects p
     where p.id = p_new_project_id
       and (p.organization_id = v_org
            or (p.organization_id is null and exists (
                  select 1 from public.organizations o
                   where o.id = v_org and o.legacy_company_id = p.company_id))
            or exists (
                  select 1 from public.team_assignments ta
                   where ta.project_id = p.id
                     and ta.team_org_id = v_org
                     and ta.ended_at is null))
  ) then
    raise exception 'invalid target: the project is outside the organization that owns this asset, and that organization is not a team assigned to it';
  end if;
  if p_new_worker_id is not null
     and not coalesce(public.work_plan_worker_in_scope_v1(v_org, p_new_worker_id), false) then
    raise exception 'invalid target: the worker is outside the organization that owns this asset';
  end if;

  update public.asset_assignments set status = 'transferred', updated_at = now() where id = p_assignment_id;
  insert into public.asset_assignments (asset_id, project_id, worker_id, status, condition_at_issue, note, issued_by)
  values (v_asset, p_new_project_id, p_new_worker_id, 'issued', v_cond, nullif(left(coalesce(p_note,''),500),''), auth.uid())
  returning id into v_new;
  return v_new;
end; $$;

-- ── 3. keep anon out, explicitly ────────────────────────────────────────────
-- `create or replace` preserves the existing privileges, so on production both
-- keep the direct `authenticated` grant from 20260718170000 and stay revoked
-- from anon (20260722160000, 20260914120000). Restated for a database rebuilt
-- from the migration chain, exactly as 20260914120000 does. `authenticated` is
-- deliberately NOT named: it is not being changed.
revoke execute on function public.issue_asset_v1(uuid, uuid, uuid, text, text) from anon, public;
revoke execute on function public.transfer_asset_assignment_v1(uuid, uuid, uuid, text) from anon, public;

-- ROLLBACK: see supabase/rollbacks/20261219125000_asset_issue_same_organization_v1.down.sql
