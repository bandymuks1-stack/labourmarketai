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
--   1. reads the source row (unlocked) and checks authority BEFORE any lock
--      or write, with the two EXISTING rules and nothing wider: the END rule
--      on the source (can_manage_project(source) OR
--      manages_organization(team) OR is_admin()) AND the ASSIGN rule on the
--      target ((can_manage_project(target) AND (manages_organization(team)
--      OR is_admin())) OR is_admin()). A missing row answers the same 42501;
--   2. LOCK ORDER (always the same, so two moves, or a move and a project
--      completion, cannot deadlock), row locks only, never a table lock:
--        L1  the two project rows, FOR SHARE, ascending id;
--        L2  the source assignment row, FOR UPDATE;
--        L3  the team's organizations row, FOR UPDATE;
--        L4  every engagement_contexts row of that team, FOR SHARE,
--            ascending id.
--      FOR SHARE on the target blocks a concurrent completion (UPDATE /
--      FOR UPDATE of that project) until this transaction ends, and a move
--      that waited behind a completion reads the committed status: a
--      completed target is refused (project_completed) with no write, the
--      source stays active. FOR UPDATE on the source serializes the moves of
--      one row. L3: engagement_contexts.organization_id is a direct,
--      non-deferrable FK to organizations, so a member insert holds FOR KEY
--      SHARE on the team row until it commits; FOR UPDATE conflicts with it,
--      so the move waits for an uncommitted join (and a later join waits for
--      the move). L4: an uncommitted end or change of a member (or of a
--      manager engagement of the team) holds its row; FOR SHARE waits for it
--      and then reads the committed row. Everything after L4 is read in new
--      statements, so it sees the committed membership;
--   2b. after all four locks: ONE v_effective_at := clock_timestamp() (not now(),
--      the transaction start) is the instant of the member comparison, the
--      target's assigned_at and the source's ended_at; and BOTH authority rules
--      are checked again in the fresh READ COMMITTED snapshot, so a right
--      revoked while the move waited refuses it before the replay branch and
--      before any write;
--   3. a replay of the same request on the same source and target returns
--      the recorded result and writes nothing (no row, no audit); the same
--      request id with another target or source is refused; a late replay
--      never writes, so it never brings back an ended target or its history;
--   4. an ended source (ended, replaced or moved by anyone else) is refused
--      without writes; so are a scoped source, the same project, a non-team,
--      a completed or missing target, a team with nobody in it (no active
--      engagement, or no member AT v_effective_at), a team
--      already active on the target, and a team whose CURRENT members are
--      not exactly the set the caller previewed (member_set_changed: the
--      preview showed other people; a fresh preview is needed);
--   5. writes, in this transaction: the target row (insert) with its
--      team_assigned_v1 audit row, then the source row (ended, end_reason
--      'moved', replaced_by_id = the target row, move_request_id = the
--      request) with its team_assignment_ended_v1 audit row — the same two
--      audit actions, entities and payload fields as assign_team_to_work_v1
--      and end_team_assignment_v1 (20261003150600). Any refusal after the
--      insert aborts the whole transaction.
--
-- Members: the same resolver as list_team_assignment_members_v1 for an
-- active assignment (engagement_contexts 'employee' of the team for which
-- team_member_at_v1(team, profile, v_effective_at) holds), compared as SETS
-- of profile ids (order and duplicates ignored). A NULL element in the
-- expected set is refused (move_input_required).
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
--   -- drop function if exists public.move_team_assignment_v1(uuid, uuid, uuid, uuid[]);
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
  p_request_id           uuid,
  p_expected_member_ids  uuid[]
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid              uuid := auth.uid();
  v_src            record;
  v_team           record;
  v_lock           record;
  v_target         record;
  v_target_found   boolean := false;
  v_target_status  public.projects.status%type;
  v_expected       uuid[];
  v_current        uuid[];
  v_effective_at   timestamptz;
  v_id             uuid;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if p_source_assignment_id is null or p_target_project_id is null or p_request_id is null
     or p_expected_member_ids is null or cardinality(p_expected_member_ids) = 0
     or cardinality(p_expected_member_ids) > 500
     or array_position(p_expected_member_ids, null) is not null then
    raise exception 'move_input_required' using errcode = '22023';
  end if;

  -- The source row, unlocked: only its (immutable) team and project are used
  -- before the locks below.
  select ta.id, ta.team_org_id, ta.project_id into v_src
    from public.team_assignments ta
   where ta.id = p_source_assignment_id;
  if not found then
    raise exception 'Not authorized to move this team assignment' using errcode = '42501';
  end if;

  -- Authority, before any lock or write: the END rule on the source ...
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

  -- LOCK 1 of 4: both projects, FOR SHARE, ascending id. A completion of the
  -- target that holds its row is waited for; the status read here is the
  -- committed one after that wait.
  for v_lock in
    select p.id, p.status
      from public.projects p
     where p.id in (v_src.project_id, p_target_project_id)
     order by p.id
       for share
  loop
    if v_lock.id = p_target_project_id then
      v_target_found := true;
      v_target_status := v_lock.status;
    end if;
  end loop;

  -- LOCK 2 of 4: the source row: every move of it waits here for the one
  -- before, and is read again as that one left it.
  select ta.id, ta.team_org_id, ta.project_id, ta.work_object_id, ta.task_id,
         ta.ended_at, ta.replaced_by_id, ta.move_request_id
    into v_src
    from public.team_assignments ta
   where ta.id = p_source_assignment_id
     for update;
  if not found then
    raise exception 'Not authorized to move this team assignment' using errcode = '42501';
  end if;

  -- LOCK 3 of 4: the team's organizations row, FOR UPDATE. A member insert
  -- (direct, non-deferrable FK engagement_contexts.organization_id) holds
  -- FOR KEY SHARE on this row until it commits: this waits for it, and a
  -- join that starts later waits for this move.
  select o.id, o.organization_type into v_team
    from public.organizations o
   where o.id = v_src.team_org_id
     for update;
  if not found or v_team.organization_type is distinct from 'team' then
    raise exception 'not_a_team' using errcode = '22023';
  end if;

  -- LOCK 4 of 4: every engagement of the team, FOR SHARE, ascending id. An
  -- uncommitted end or change of a member or a manager engagement is waited
  -- for; the reads below are new statements and see the committed rows.
  perform 1
     from public.engagement_contexts ec
    where ec.organization_id = v_src.team_org_id
    order by ec.id
      for share;

  -- All four locks are held. ONE instant for everything this move reads and
  -- writes: clock_timestamp(), not now() (now() is the transaction start, so
  -- a member who joined while this move waited for a lock would be missed by
  -- the comparison yet carried by the move).
  v_effective_at := clock_timestamp();

  -- Authority AGAIN, in a fresh READ COMMITTED snapshot taken after the
  -- waits: a right revoked while this move waited refuses it here, before
  -- the replay branch and before any write. The same two rules as above.
  if not coalesce((
       public.can_manage_project(v_src.project_id)
       or public.manages_organization(v_src.team_org_id)
       or public.is_admin()), false) then
    raise exception 'Not authorized to move this team assignment' using errcode = '42501';
  end if;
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

  -- The same target checks as assign_team_to_work_v1 (the team type was
  -- checked under LOCK 3).
  if not v_target_found then
    raise exception 'Not authorized to move this team assignment' using errcode = '42501';
  end if;
  if v_target_status = 'completed' then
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

  -- The people moving are the people previewed: the team's members now, as
  -- list_team_assignment_members_v1 resolves them, equal AS A SET to the
  -- caller's preview. Otherwise nothing is written.
  select coalesce(array_agg(distinct e order by e), '{}'::uuid[]) into v_expected
    from unnest(p_expected_member_ids) as e
   where e is not null;
  select coalesce(array_agg(distinct ec.profile_id order by ec.profile_id), '{}'::uuid[]) into v_current
    from public.engagement_contexts ec
   where ec.organization_id = v_src.team_org_id
     and ec.relationship_slug = 'employee'
     and public.team_member_at_v1(v_src.team_org_id, ec.profile_id, v_effective_at);
  -- Nobody is a member at this instant (e.g. every active member starts
  -- later): there is no team to move.
  if cardinality(v_current) = 0 then
    raise exception 'team_has_no_members' using errcode = '22023';
  end if;
  if v_expected is distinct from v_current then
    raise exception 'member_set_changed' using errcode = '22023';
  end if;

  -- Write 1: the target row. A team already active there is refused; nothing
  -- has been written yet.
  insert into public.team_assignments (team_org_id, project_id, assigned_by, assigned_at)
    values (v_src.team_org_id, p_target_project_id, uid, v_effective_at)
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
  -- Write 2: its audit row, as assign_team_to_work_v1 writes it.
  insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
  values (uid, 'team_assigned_v1', 'team_assignments', v_id,
    jsonb_build_object('team_org_id', v_src.team_org_id, 'project_id', p_target_project_id,
                       'work_object_id', null::uuid, 'task_id', null::uuid));

  -- Write 3: the source ends, linked to the target and the request.
  update public.team_assignments
     set status = 'ended', ended_at = v_effective_at, ended_by = uid,
         end_reason = 'moved', replaced_by_id = v_id,
         move_request_id = p_request_id
   where id = v_src.id;
  -- Write 4: its audit row, as end_team_assignment_v1 writes it.
  insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
  values (uid, 'team_assignment_ended_v1', 'team_assignments', v_src.id,
    jsonb_build_object('project_id', v_src.project_id, 'team_org_id', v_src.team_org_id));

  return jsonb_build_object('outcome', 'moved', 'assignment_id', v_id, 'target_active', true);
end;
$$;
revoke all on function public.move_team_assignment_v1(uuid, uuid, uuid, uuid[]) from public, anon;
grant execute on function public.move_team_assignment_v1(uuid, uuid, uuid, uuid[]) to authenticated;

commit;
