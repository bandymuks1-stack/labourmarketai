-- Partial rollback for 20260906120000_professions_catalogue_office_v1.sql.
-- Revert the application first. Retain ALL skills and professions: a slug or
-- timestamp does not prove ownership, and deletion could cascade, detach
-- evidence or break references stored without a foreign key. Keep b2b-sales
-- and ALL its links, including the link inserted by this seed.
--
-- Remove only unchanged links from the migration's own INSERT ... RETURNING
-- receipt. The audit row and link must come from the same SQL command and
-- transaction. A copied receipt, conflict, later edit or exact re-creation
-- cannot claim an older link. Check the stored transaction too: a logical
-- restore can give many unrelated rows a single new xmin. Missing evidence
-- (including a pre-receipt deployment) retains data. Never infer from slugs.
-- The receipt stays append-only. Repeating this rollback is safe. Reapply the
-- original migration to restore missing seed links. Any further data cleanup
-- requires a separate reviewed diff and owner approval.

do $rollback$
begin
  -- A transaction-wide snapshot can predate a committed edit to a parent
  -- or a new dependant. Require fresh snapshots after the table locks.
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'office catalogue rollback requires read committed isolation';
  end if;

  set local lock_timeout = '5s';
  lock table public.skills, public.professions, public.profession_skills
    in share row exclusive mode;

  -- The junction has no dependants at release. Refuse to cascade through a
  -- future FK or run an unreviewed DELETE trigger.
  if exists (
    select 1 from pg_catalog.pg_constraint
     where contype = 'f' and confrelid = 'public.profession_skills'::regclass
  ) or exists (
    select 1 from pg_catalog.pg_trigger
     where tgrelid = 'public.profession_skills'::regclass
       and not tgisinternal and (tgtype & 8) <> 0
  ) then
    raise exception 'Review profession_skills dependants before rolling back the office seed';
  end if;

  delete from public.profession_skills ps
   using public.professions p, public.skills s, public.audit_logs a,
         lateral jsonb_array_elements(a.payload -> 'links') as receipt(item)
   where a.action = '20260906120000_professions_catalogue_office_v1.seeded'
     and a.entity = 'profession_skills'
     and a.actor_id is null and a.entity_id is null
     and a.xmin::text = a.payload ->> 'xid'
     and ps.xmin = a.xmin and ps.cmin = a.cmin
     and p.id = ps.profession_id and s.id = ps.skill_id
     and s.slug <> 'b2b-sales'
     and ps is not distinct from jsonb_populate_record(null::public.profession_skills, receipt.item -> 'link')
     and p is not distinct from jsonb_populate_record(null::public.professions, receipt.item -> 'profession')
     and s is not distinct from jsonb_populate_record(null::public.skills, receipt.item -> 'skill');
end;
$rollback$;
