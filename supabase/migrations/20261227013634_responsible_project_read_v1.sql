-- @human-gate-approved
-- RED acknowledgement only, not authorization to apply or merge.
-- security-definer-function: a fixed, non-exposed projection is required for
-- a responsible person with no right to read the full project row.
-- grant-or-revoke: strip default privileges on both new objects. Only
-- authenticated can read cards, filtered by their own session identity.
-- FN-3.41. A named responsibility is a read of the project card only.
-- No change to projects_select, can_manage_project, staffing or write access.
-- Rollback: supabase/rollbacks/20261227013634_responsible_project_read_v1.down.sql
begin;

create schema if not exists private;

-- Keep the elevated reader outside the Data API. The caller cannot supply a
-- profile or join to the roster. A reassignment takes effect on the next read.
create function private.my_responsible_projects_v1()
returns table (
  id uuid, organization_id uuid, title text, status text, city text,
  country text, start_date date, end_date date
)
language sql stable
security definer
set search_path = ''
as $$
  select p.id, p.organization_id, p.title, p.status, p.city, p.country,
         p.start_date, p.end_date
    from public.projects as p
   where p.responsible_profile_id = (select auth.uid())
     and p.record_state <> 'duplicate'
$$;

revoke all on function private.my_responsible_projects_v1() from public, anon, authenticated;
grant execute on function private.my_responsible_projects_v1() to authenticated;

-- The existing manager map already includes rows the caller can SELECT.
-- Test that fact as the caller, outside the definer, without exposing those
-- rows through this view. The worker list has a different (assignment) scope.
create view public.my_responsible_projects_v1
with (security_invoker = true, security_barrier = true) as
select card.id, card.organization_id, card.title, card.status, card.city,
       card.country, card.start_date, card.end_date,
       exists (select 1 from public.projects as visible
                where visible.id = card.id) as already_visible
  from private.my_responsible_projects_v1() as card;

revoke all on public.my_responsible_projects_v1 from public, anon, authenticated;
grant select on public.my_responsible_projects_v1 to authenticated;

commit;
