-- @human-gate-approved
-- RISK ACKNOWLEDGEMENT, NOT AN APPROVAL. RED (SECURITY DEFINER functions and
-- grants): draft PR + needs-human-gate; the owner approves the exact head, then
-- it is applied ONLY via Supabase MCP apply_migration. Never `db push`.
-- ============================================================================
-- 20261223080000_team_roles_project_role_v1 (rows 3.37, 3.38, 3.40)
--
-- Successor of the never-applied drafts #3295 and #3912. Owner decision
-- 2026-11-30 #12 (teams and projects, A):
--   * the team lead is a LABEL with no extra rights;
--   * roles on a project are set by whoever manages the project;
--   * the existing permission model decides.
--
-- WHAT CHANGES (additive, no existing row is written)
--   1. engagement_contexts.team_role: 'lead' | 'member' | null (not set) on a
--      membership of a team. At most one active lead per team.
--   2. project_worker_assignments.project_role: what a person does on ONE
--      project, in the manager's words (1..80 characters), or null.
--   3. set_team_member_role_v1, set_project_person_role_v1: the only writers.
--   4. A trigger that empties project_role when an ENDED assignment is opened
--      again, or when the row is pointed at another project or person. A
--      person has one row per project and several functions reopen that row
--      (assign_worker_to_project and the invitation acceptances); one trigger
--      covers all of them and any later one. The ended row keeps its role as a
--      record of that period; the earlier words also stay in audit_logs.
--
-- team_role needs no such rule: a membership is never reopened, joining again
-- writes a new row, and a new row has no role.
--
-- WHAT DOES NOT CHANGE: no RLS policy, no table grant, no existing function.
-- The columns are read under the policies the tables already have: a
-- membership by the person, the team's managers and admins; an assignment by
-- the person and whoever manages the project. No policy, helper or function
-- reads either column, so neither label gives any right (PLATFORM_DOCTRINE §5).
--
-- ROLLBACK: supabase/rollbacks/20261223080000_team_roles_project_role_v1.down.sql
-- (refuses while any role is stored).
-- PROOF: scripts/db-proof/team-roles-project-role-v1.sh
-- ============================================================================

begin;
set local lock_timeout = '5s';

alter table public.engagement_contexts
  add column if not exists team_role text
  constraint engagement_contexts_team_role_chk
  check (team_role in ('lead', 'member'));

-- @plan-cache-proof: n/a — uniqueness only (one active lead per team); the predicate names team_role, which no existing read filters by
create unique index if not exists engagement_contexts_one_team_lead_uq
  on public.engagement_contexts (organization_id)
  where team_role = 'lead' and status = 'active';

alter table public.project_worker_assignments
  add column if not exists project_role text
  constraint project_worker_assignments_project_role_chk
  check (project_role = btrim(project_role) and char_length(project_role) between 1 and 80);

-- ── A role does not outlive its assignment ──────────────────────────────────
create or replace function public.project_role_starts_empty_trg()
returns trigger
language plpgsql
set search_path to 'public'
as $function$
begin
  new.project_role := null;
  return new;
end $function$;
revoke all on function public.project_role_starts_empty_trg() from public, anon, authenticated;

drop trigger if exists project_role_starts_empty on public.project_worker_assignments;
create trigger project_role_starts_empty
  before update on public.project_worker_assignments
  for each row
  when (
    old.project_role is not null
    and (
      (new.status = 'active' and old.status is distinct from 'active')
      or new.project_id is distinct from old.project_id
      or new.worker_id is distinct from old.worker_id
    )
  )
  execute function public.project_role_starts_empty_trg();

-- ── A member's role in a team ───────────────────────────────────────────────
-- Who: the team's owner (organizations.owner_profile_id) or an admin.
-- What: team_role on ONE active membership of a team that is not disbanded.
-- Naming a new lead moves the previous lead to 'member' in the same call.
-- Returns 'set' | 'unchanged' | 'invalid_role' | 'not_found'. Not yours, not a
-- team and does not exist are the same answer. One audit_logs row per change.
create or replace function public.set_team_member_role_v1(
  p_engagement_id uuid,
  p_role          text
) returns text
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  uid       uuid := auth.uid();
  v_role    text := nullif(btrim(coalesce(p_role, '')), '');
  v_team    uuid;
  v_profile uuid;
  v_current text;
  v_before  uuid;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if v_role is not null and v_role not in ('lead', 'member') then
    return 'invalid_role';
  end if;

  select o.id into v_team
    from public.engagement_contexts ec
    join public.organizations o on o.id = ec.organization_id
   where ec.id = p_engagement_id
     and o.organization_type = 'team'
     and o.archived_at is null
     and (o.owner_profile_id = uid or public.is_admin());
  if v_team is null then
    return 'not_found';
  end if;

  -- One change of a team's roles at a time: two leads named together would
  -- otherwise meet the unique index instead of the rule above. The conditions
  -- are read again under the lock, so a disband or a new owner is seen.
  perform 1
     from public.organizations o
    where o.id = v_team
      and o.archived_at is null
      and (o.owner_profile_id = uid or public.is_admin())
      for no key update;
  if not found then
    return 'not_found';
  end if;
  select ec.profile_id, ec.team_role into v_profile, v_current
    from public.engagement_contexts ec
   where ec.id = p_engagement_id
     and ec.organization_id = v_team
     and ec.relationship_slug = 'employee'
     and ec.status = 'active'
     for update;
  if not found then
    return 'not_found';
  end if;
  if v_current is not distinct from v_role then
    return 'unchanged';
  end if;

  if v_role = 'lead' then
    update public.engagement_contexts
       set team_role = 'member', updated_at = now()
     where organization_id = v_team
       and status = 'active'
       and team_role = 'lead'
    returning id into v_before;
  end if;
  update public.engagement_contexts
     set team_role = v_role, updated_at = now()
   where id = p_engagement_id;

  insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
  values (uid, 'set_team_member_role_v1', 'engagement_contexts', p_engagement_id,
    jsonb_build_object('team_id', v_team, 'profile_id', v_profile,
                       'from', v_current, 'to', v_role,
                       'lead_before_engagement_id', v_before));
  return 'set';
end $function$;
revoke all on function public.set_team_member_role_v1(uuid, text) from public, anon;
grant execute on function public.set_team_member_role_v1(uuid, text) to authenticated;

-- ── A person's role on a project ────────────────────────────────────────────
-- Who: whoever may already manage the project (can_manage_project, unchanged).
-- What: project_role on ONE active assignment; spaces are tidied, empty = none.
-- Returns 'set' | 'unchanged' | 'invalid_role' | 'not_found'. Not yours and
-- does not exist are the same answer. One audit_logs row per change.
create or replace function public.set_project_person_role_v1(
  p_assignment_id uuid,
  p_role          text
) returns text
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  uid       uuid := auth.uid();
  v_role    text := nullif(btrim(regexp_replace(coalesce(p_role, ''), '\s+', ' ', 'g')), '');
  v_project uuid;
  v_worker  uuid;
  v_current text;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if char_length(v_role) > 80 then
    return 'invalid_role';
  end if;

  select pwa.project_id into v_project
    from public.project_worker_assignments pwa
   where pwa.id = p_assignment_id;
  if v_project is null or not coalesce(public.can_manage_project(v_project), false) then
    return 'not_found';
  end if;

  select pwa.worker_id, pwa.project_role into v_worker, v_current
    from public.project_worker_assignments pwa
   where pwa.id = p_assignment_id
     and pwa.project_id = v_project
     and pwa.status = 'active'
     for update;
  if not found then
    return 'not_found';
  end if;
  if v_current is not distinct from v_role then
    return 'unchanged';
  end if;

  update public.project_worker_assignments
     set project_role = v_role
   where id = p_assignment_id;

  insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
  values (uid, 'set_project_person_role_v1', 'project_worker_assignments', p_assignment_id,
    jsonb_build_object('project_id', v_project, 'worker_id', v_worker,
                       'from', v_current, 'to', v_role));
  return 'set';
end $function$;
revoke all on function public.set_project_person_role_v1(uuid, text) from public, anon;
grant execute on function public.set_project_person_role_v1(uuid, text) to authenticated;

commit;
