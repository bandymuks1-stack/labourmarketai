-- DOWN for 20261220194912_team_assignment_move_between_projects.sql
-- Refuses while any team_assignments row carries a move_request_id: those are
-- real moves, and the request id is their only record of which request made
-- them (forward-fix instead). With zero such rows it drops the function, the
-- index and the column, and nothing else. Deploy the previous app code first
-- (the current one calls move_team_assignment_v1; without it the team move
-- answers "unavailable" and writes nothing).
-- Apply ONLY via Supabase MCP apply_migration after human approval; never
-- `db push`.
begin;
set local lock_timeout = '5s';
lock table public.team_assignments in share row exclusive mode;
do $$
declare n bigint;
begin
  select count(*) into n from public.team_assignments where move_request_id is not null;
  if n > 0 then
    raise exception 'ROLLBACK REFUSED: % team_assignments row(s) were moved by move_team_assignment_v1 - forward-fix instead', n;
  end if;
end $$;
drop function if exists public.move_team_assignment_v1(uuid, uuid, uuid, uuid[]);
drop index if exists public.team_assignments_move_request_v1;
alter table public.team_assignments drop column if exists move_request_id;
commit;
