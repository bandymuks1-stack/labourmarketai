-- ============================================================================
-- ROLLBACK for 20261202180000_team_roles_project_role_v1.sql
--
-- REFUSES while either column holds a value: a member's role in a team or a
-- person's role on a project is something a person set, and it lives nowhere
-- else. To roll back deliberately, those values must be dealt with first, by
-- the owner, as a separate decision. With both columns empty this restores the
-- schema exactly. ONE transaction: when the guard refuses, nothing below runs.
-- Apply via Supabase MCP apply_migration, never `db push`.
-- ============================================================================

begin;

do $$
declare
  n_team bigint;
  n_proj bigint;
begin
  select count(*) into n_team from public.engagement_contexts where team_role is not null;
  select count(*) into n_proj from public.project_worker_assignments where project_role is not null;
  if n_team > 0 or n_proj > 0 then
    raise exception
      'ROLLBACK REFUSED: % membership(s) have a team role, % assignment(s) have a project role; dropping these columns would delete them.',
      n_team, n_proj;
  end if;
end $$;

drop function if exists public.set_project_person_role_v1(uuid, text);
drop function if exists public.set_team_member_role_v1(uuid, text);

drop index if exists public.engagement_contexts_one_team_lead_uq;

alter table public.project_worker_assignments
  drop constraint if exists project_worker_assignments_project_role_chk;
alter table public.engagement_contexts
  drop constraint if exists engagement_contexts_team_role_chk;

alter table public.project_worker_assignments drop column if exists project_role;
alter table public.engagement_contexts drop column if exists team_role;

commit;
