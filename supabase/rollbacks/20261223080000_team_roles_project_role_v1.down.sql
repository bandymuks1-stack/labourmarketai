-- DOWN for 20261223080000_team_roles_project_role_v1.sql
-- Refuses while either column holds a value (ended rows included): a role is
-- something a person set, and dropping the column would delete it. Dealing with
-- stored roles first is the owner's separate decision. With both columns empty
-- the schema returns exactly to what it was. One transaction.
-- The application may stay as it is: without the columns it hides the controls.
-- Apply ONLY via Supabase MCP apply_migration after human approval; never
-- `db push`.
begin;
set local lock_timeout = '5s';
lock table public.engagement_contexts, public.project_worker_assignments in share row exclusive mode;

do $$
declare
  n_team bigint;
  n_proj bigint;
begin
  select count(*) into n_team from public.engagement_contexts where team_role is not null;
  select count(*) into n_proj from public.project_worker_assignments where project_role is not null;
  if n_team > 0 or n_proj > 0 then
    raise exception
      'ROLLBACK REFUSED: % membership(s) have a team role and % assignment(s) have a project role',
      n_team, n_proj;
  end if;
end $$;

drop function if exists public.set_project_person_role_v1(uuid, text);
drop function if exists public.set_team_member_role_v1(uuid, text);
drop trigger if exists project_role_starts_empty on public.project_worker_assignments;
drop function if exists public.project_role_starts_empty_trg();
drop index if exists public.engagement_contexts_one_team_lead_uq;
alter table public.project_worker_assignments drop column if exists project_role;
alter table public.engagement_contexts drop column if exists team_role;

commit;
