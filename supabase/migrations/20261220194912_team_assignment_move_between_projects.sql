-- @human-gate-approved — acknowledgement ONLY that this is an intentional RED
-- change (a SECURITY DEFINER function, GRANT/REVOKE on it, one additive
-- nullable column and one partial unique index on team_assignments). It is NOT
-- the owner's approval: draft PR + needs-human-gate; the owner approves the
-- exact head and applies. Apply ONLY via Supabase MCP `apply_migration`
-- after that approval; never `db push`.
-- ════════════════════════════════════════════════════════════════════════
-- 20261220194912 — A TEAM FROM ONE PROJECT TO ANOTHER, IN ONE TRANSACTION
-- (WRK-6, the project square, PR #4149).
--
-- PROBLEM. A move between projects was two RPC calls from the app
-- (end_team_assignment_v1 on the source, assign_team_to_work_v1 on the
-- target). Two calls are two transactions; an independent PostgreSQL 16 test
-- on the real migrations showed:
--   * the same request id sent to a second target made two active rows;
--   * a lost connection between the two calls left neither row active;
--   * a project manager who does not manage the team may END the source
--     (end rule) but may neither ASSIGN the target nor restore the source
--     (assign rule): the team was dropped from both;
--   * a late replay of the first move, after a later move or a deliberate
--     end, assigned the old target again.
-- assign_team_to_work_v1's replace path is same-project only, so it cannot
-- carry a move.
--
-- SOLUTION — one function, move_team_assignment_v1:
--   1. locks the source row (FOR UPDATE): moves of one row serialize;
--   2. checks authority BEFORE any write, with the two EXISTING rules and
--      nothing wider: the END rule on the source (can_manage_project(source)
--      OR manages_organization(team) OR is_admin()) AND the ASSIGN rule on the
--      target ((can_manage_project(target) AND (manages_organization(team) OR
--      is_admin())) OR is_admin()). A missing row answers the same 42501;
--   3. a replay of the same request on the same source and target returns
--      the recorded result and writes nothing; the same request id with
--      another target or source is refused; a late replay never writes, so
--      it never brings back an ended target;
--   4. an ended source (ended, replaced or moved by anyone else) is refused
--      without writes; so are a scoped source, the same project, a non-team,
--      a completed or missing target, a team with nobody in it, and a team
--      already active on the target;
--   5. writes exactly TWO rows of team_assignments, in this transaction: the
--      target row (insert) and the source row (ended, end_reason 'moved',
--      replaced_by_id = the target row, move_request_id = the request). Any
--      refusal after the insert aborts the whole transaction.
--
-- The link to the target reuses the existing replaced_by_id column (WRK-6:
-- "replacement is recorded"); the only new column is move_request_id, unique
-- when set. The ended source row is the history: who (ended_by), when
-- (ended_at), why ('moved'), to which row (replaced_by_id), under which
-- request (move_request_id); the target row carries assigned_by and
-- assigned_at. The existing forecast_signal trigger on team_assignments fires
-- for both rows as for any team assignment write.
--
-- WHAT IS NOT CHANGED: no RLS policy is created, altered or dropped; the
-- table's grants are unchanged (select to authenticated, writes RPC-only); no
-- existing function, trigger, constraint or column is redefined; no existing
-- row is updated by this migration.
--
-- GRANTS: revoke all on the new function from public, anon; grant execute to
-- authenticated — the same as every WRK-6 function.
--
-- ROLLBACK (down): supabase/rollbacks/20261220194912_team_assignment_move_between_projects.down.sql
-- refuses while any row carries a move_request_id (real move history), then
-- drops the function, the index and the column:
--   -- drop function if exists public.move_team_assignment_v1(uuid, uuid, uuid);
--   -- drop index if exists public.team_assignments_move_request_v1;
--   -- alter table public.team_assignments drop column if exists move_request_id;
-- ════════════════════════════════════════════════════════════════════════

begin;

-- ── 1. The request that moved a row (additive, nullable) ───────────────────
alter table public.team_assignments
  add column if not exists move_request_id uuid;

-- One move per request id, ever.
-- @plan-cache-proof: n/a — uniqueness of a uuid request id; the one lookup is an equality probe on that unique uuid, no selectivity a generic plan could misjudge
create unique index if not exists team_assignments_move_request_v1
  on public.team_assignments (move_request_id)
  where move_request_id is not null;

-- ── 2. move_team_assignment_v1 ─────────────────────────────────────────────
-- Returns jsonb {outcome, assignment_id, target_active}. outcome: moved |
-- replayed. Refusals RAISE before any write: 42501 (authority; also for a
-- missing id, so existence is not an oracle) or 22023 with a stable word.
create or replace function public.move_team_assignment_v1(
  p_source_assignment_id uuid,
  p_target_project_id    uuid,
  p_request_id           uuid
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid       uuid := auth.uid();
  v_src     record;
  v_team    record;
  v_project record;
  v_target  record;
  v_id      uuid;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if p_source_assignment_id is null or p_target_project_id is null or p_request_id is null then
    raise exception 'move_input_required' using errcode = '22023';
  end if;

  -- The source row, locked: every move of it waits here for the one before.
  select ta.id, ta.team_org_id, ta.project_id, ta.work_object_id, ta.task_id,
         ta.ended_at, ta.replaced_by_id, ta.move_request_id
    into v_src
    from public.team_assignments ta
   where ta.id = p_source_assignment_id
     for update;
  if not found then
    raise exception 'Not authorized to move this team assignment' using errcode = '42501';
  end if;

  -- Authority, before anything else: the END rule on the source ...
  if not coalesce((
       public.can_manage_project(v_src.project_id)
       or public.manages_organization(v_src.team_org_id)
       or public.is_admin()), false) then
    raise exception 'Not authorized to move this team assignment' using errcode = '42501';
  end if;
  -- ... AND the ASSIGN rule on the target (authority over both ends).
  if not coalesce((
       (public.can_manage_project(p_target_project_id)
          and (public.manages_organization(v_src.team_org_id) or public.is_admin()))
       or public.is_admin()), false) then
    raise exception 'Not authorized to move this team assignment' using errcode = '42501';
  end if;

  -- A replay of THIS request: the recorded result, no write.
  if v_src.move_request_id is not distinct from p_request_id then
    select ta.id, ta.project_id, ta.ended_at into v_target
      from public.team_assignments ta
     where ta.id = v_src.replaced_by_id;
    if not found then
      raise exception 'source_not_active' using errcode = '22023';
    end if;
    if v_target.project_id <> p_target_project_id then
      raise exception 'request_reused' using errcode = '22023';
    end if;
    return jsonb_build_object(
      'outcome', 'replayed',
      'assignment_id', v_target.id,
      'target_active', v_target.ended_at is null);
  end if;

  -- The request id already moved another row.
  if exists (
    select 1 from public.team_assignments ta where ta.move_request_id = p_request_id
  ) then
    raise exception 'request_reused' using errcode = '22023';
  end if;

  if v_src.ended_at is not null then
    raise exception 'source_not_active' using errcode = '22023';
  end if;
  if v_src.work_object_id is not null or v_src.task_id is not null then
    raise exception 'one_scope_only' using errcode = '22023';
  end if;
  if v_src.project_id = p_target_project_id then
    raise exception 'same_project' using errcode = '22023';
  end if;

  -- The same target checks as assign_team_to_work_v1.
  select o.id, o.organization_type into v_team
    from public.organizations o where o.id = v_src.team_org_id;
  if not found or v_team.organization_type is distinct from 'team' then
    raise exception 'not_a_team' using errcode = '22023';
  end if;
  select p.id, p.status into v_project
    from public.projects p where p.id = p_target_project_id;
  if not found then
    raise exception 'Not authorized to move this team assignment' using errcode = '42501';
  end if;
  if v_project.status = 'completed' then
    raise exception 'project_completed' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.engagement_contexts ec
     where ec.organization_id = v_src.team_org_id
       and ec.relationship_slug = 'employee'
       and ec.status = 'active'
  ) then
    raise exception 'team_has_no_members' using errcode = '22023';
  end if;

  -- Write 1 of 2: the target row. A team already active there is refused;
  -- nothing has been written yet.
  insert into public.team_assignments (team_org_id, project_id, assigned_by)
    values (v_src.team_org_id, p_target_project_id, uid)
  on conflict (
      team_org_id, project_id,
      coalesce(work_object_id, '00000000-0000-0000-0000-000000000000'::uuid),
      coalesce(task_id,        '00000000-0000-0000-0000-000000000000'::uuid)
    ) where ended_at is null
  do nothing
  returning id into v_id;
  if v_id is null then
    raise exception 'already_on_target' using errcode = '22023';
  end if;

  -- Write 2 of 2: the source ends, linked to the target and the request.
  update public.team_assignments
     set status = 'ended', ended_at = now(), ended_by = uid,
         end_reason = 'moved', replaced_by_id = v_id,
         move_request_id = p_request_id
   where id = v_src.id;

  return jsonb_build_object('outcome', 'moved', 'assignment_id', v_id, 'target_active', true);
end;
$$;
revoke all on function public.move_team_assignment_v1(uuid, uuid, uuid) from public, anon;
grant execute on function public.move_team_assignment_v1(uuid, uuid, uuid) to authenticated;

commit;
