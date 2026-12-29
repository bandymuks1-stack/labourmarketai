-- Only the new read surface. Do not remove any projects, role assignments,
-- existing policies, or another feature's objects in the shared private schema.
begin;
drop view if exists public.my_responsible_projects_v1;
drop function if exists private.my_responsible_projects_v1();
commit;
