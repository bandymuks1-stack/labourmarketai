-- Rollback for 20261201090000_referral_declared_context_to_profile_v1.sql
-- Removes the read RPC and the partner profession aliases.
--
-- NOT reverted (data, not schema): profession rows a person confirmed into
-- their own profile while this was live. They are the person's own act and
-- stay theirs; the app keeps working without the alias table (an unmapped
-- code then falls back to the person's confirmed words).

begin;

drop function if exists public.list_my_referral_context_v1();

-- The table holds only the migration's own seed rows. Refuse to drop it if
-- anything else was added since, so a rollback never discards rows nobody
-- reviewed.
delete from public.profession_aliases
 where source_slug = 'nonstop'
   and alias in ('site_labourer', 'groundworker', 'excavator_operator',
                 'formwork_carpenter', 'timber_frame_carpenter',
                 'reinforcement_worker', 'industrial_worker', 'scaffolder',
                 'installer', 'finishing_worker');

do $$
begin
  if exists (select 1 from public.profession_aliases) then
    raise exception 'profession_aliases holds rows this migration did not seed; review them before rolling back';
  end if;
end $$;

drop table if exists public.profession_aliases;

commit;
