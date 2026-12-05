-- ============================================================================
-- ROLLBACK for 20261205130000_competence_registry_directions_v1.sql
--
-- The forward migration only INSERTed 17 catalogue rows. Reverting removes
-- them, but ONLY while nothing points at them. A competence a person has
-- earned from their own journal is evidence (PLATFORM_DOCTRINE §3); several
-- FKs to `skills` are ON DELETE CASCADE, so a blind delete would silently
-- destroy that evidence.
--
-- So this script REFUSES (raises, changes nothing) if ANY row in ANY table
-- with a foreign key to public.skills references one of these slugs. The FK
-- list is read from pg_constraint at run time, so a table added later is
-- covered without editing this file. If it refuses, retire the slug instead
-- (`update public.skills set is_active = false where slug = ...`), which is the
-- taxonomy's supported way to stop offering a skill without losing evidence.
--
-- `b2b-sales` may have been created by #1577 instead; if that seed linked it
-- to a profession, the guard refuses here too, which is the safe outcome.
--
-- The recogniser half (lib/structuring/keywords.ts) is reverted by reverting
-- the code, not by this file.
-- ============================================================================

do $$
declare
  v_slugs text[] := array[
    'software-architecture','database-design','code-review',
    'ai-agent-programming','ai-agent-orchestration','ai-systems-integration',
    'information-security','technology-project-management',
    'digital-product-development','business-process-automation',
    'technical-specification','strategic-management','business-development',
    'b2b-sales','international-business','cost-estimation',
    'commercial-risk-management'
  ];
  v_fk record;
  v_refs bigint;
begin
  for v_fk in
    select c.conrelid::regclass as tbl, a.attname as col
      from pg_constraint c
      join pg_attribute a
        on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
     where c.contype = 'f'
       and c.confrelid = 'public.skills'::regclass
       and array_length(c.conkey, 1) = 1
  loop
    execute format(
      'select count(*) from %s t join public.skills s on s.id = t.%I where s.slug = any($1)',
      v_fk.tbl, v_fk.col)
      into v_refs using v_slugs;
    if v_refs > 0 then
      raise exception
        'competence registry rollback refused: % row(s) in % reference these skills; retire them with is_active = false instead',
        v_refs, v_fk.tbl;
    end if;
  end loop;

  delete from public.skills where slug = any(v_slugs);
end $$;
