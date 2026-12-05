-- ============================================================================
-- ROLLBACK for 20261205130000_competence_registry_directions_v1.sql
--
-- The forward migration only INSERTed catalogue rows, each marked with
-- `created_at` = '2026-12-05 13:00:00+00' (its provenance mark). Reverting
-- removes ONLY rows that carry that mark: a slug that already existed before
-- the migration (e.g. `b2b-sales` from another seed) was skipped by
-- `on conflict` and keeps its own `created_at`, so it is never deleted here.
--
-- A competence a person has earned from their own journal is evidence
-- (PLATFORM_DOCTRINE §3), and several FKs to `skills` are ON DELETE CASCADE.
-- So this script never relies on any ON DELETE behaviour: it REFUSES
-- (raises, changes nothing) if ANY row references one of the marked skills,
-- and it makes that check race-free:
--   1. `public.skills` is locked SHARE ROW EXCLUSIVE (no concurrent insert,
--      update or delete of catalogue rows), and the marked rows are locked
--      FOR UPDATE. FOR UPDATE conflicts with the FOR KEY SHARE lock every FK
--      check takes, so a transaction that already inserted a reference is
--      waited for (and then seen), and one that tries after this point waits
--      until the rollback ends and then fails its FK check: no reference can
--      appear between the check and the delete.
--   2. Under that lock, every FK to public.skills (read from pg_constraint at
--      run time, so a table added later is covered without editing this
--      file) is counted against the referenced column. A multi-column FK to
--      skills is not handled and REFUSES (fail closed). Every `uuid[]` column
--      in schema public whose name contains "skill" (FK-less id arrays, e.g.
--      a demand's required skills) is locked SHARE before checking it.
--      The read after acquiring the lock must see newly committed references.
--   3. SLUGS STORED AS TEXT (Codex P2, 2026-12-05): skills are also saved by
--      SLUG, without an FK, so step 2 cannot see them. Under the same lock
--      (each checked table additionally locked SHARE, so no row can be
--      written to it until this transaction ends), the slugs of the marked
--      rows are looked for in:
--        a. customer_requests.payload: `structured_need.skill_slugs` (the
--           company's confirmed requirement set, lib/demand/demand-lifecycle.ts)
--           and `need_skills.slugs` (the stored derivation at intake,
--           lib/market/need-skills-payload.ts);
--        b. every text / varchar column in schema public whose name contains
--           "skill" and "slug" (e.g. organization_evidence_competency_signals
--           .skill_slug);
--        c. every text[] / varchar[] column whose name contains "skill"
--           (e.g. public_vacancies.skill_slugs);
--        d. every json / jsonb column whose name contains "skill": any string
--           value anywhere in the document equal to one of the slugs.
--      Columns are read from the catalogue at run time, so a table added
--      later is covered. Any hit REFUSES.
--   4. Only then are the locked, marked, unreferenced rows deleted, by id.
-- The lock protects the checks through commit. Before a physical rollback,
-- quiesce FK-less writers until their catalogue view is refreshed. If that
-- cannot be coordinated, retire the slug rather than deleting its ID.
-- If it refuses, retire the slug instead
-- (`update public.skills set is_active = false where slug = ...`), the
-- taxonomy's supported way to stop offering a skill without losing evidence.
--
-- The recogniser half (lib/structuring/keywords.ts) is reverted by reverting
-- the code, not by this file.
-- ============================================================================

do $$
declare
  v_mark constant timestamptz := timestamptz '2026-12-05 13:00:00+00';
  v_slugs constant text[] := array[
    'software-architecture','database-design','code-review',
    'ai-agent-programming','ai-agent-orchestration','ai-systems-integration',
    'information-security','technology-project-management',
    'digital-product-development','business-process-automation',
    'technical-specification','strategic-management','business-development',
    'b2b-sales','international-business','cost-estimation',
    'commercial-risk-management'
  ];
  v_ids uuid[];
  v_fk record;
  v_arr record;
  v_txt record;
  v_marked_slugs text[];
  v_refs bigint;
  v_deleted bigint;
begin
  -- The checks after a lock wait must see writes that just committed.
  if current_setting('transaction_isolation') not in ('read committed', 'read uncommitted') then
    raise exception 'competence registry rollback requires read committed isolation';
  end if;
  perform set_config('lock_timeout', '10s', true);
  lock table public.skills in share row exclusive mode;

  select coalesce(array_agg(locked.id order by locked.id), '{}'::uuid[])
    into v_ids
    from (
      select s.id
        from public.skills s
       where s.slug = any (v_slugs)
         and s.created_at = v_mark
       order by s.id
         for update
    ) locked;

  if cardinality(v_ids) = 0 then
    raise notice 'competence registry rollback: no row carries this migration''s mark; nothing to delete';
    return;
  end if;

  if exists (
    select 1
      from pg_constraint c
     where c.contype = 'f'
       and c.confrelid = 'public.skills'::regclass
       and array_length(c.conkey, 1) <> 1
  ) then
    raise exception 'competence registry rollback refused: a multi-column foreign key references public.skills; check it by hand';
  end if;

  for v_fk in
    select c.conrelid::regclass as tbl, a.attname as col, r.attname as ref_col
      from pg_constraint c
      join pg_attribute a
        on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
      join pg_attribute r
        on r.attrelid = c.confrelid and r.attnum = c.confkey[1]
     where c.contype = 'f'
       and c.confrelid = 'public.skills'::regclass
  loop
    execute format(
      'select count(*) from %s t join public.skills s on s.%I = t.%I where s.id = any ($1)',
      v_fk.tbl, v_fk.ref_col, v_fk.col)
      into v_refs using v_ids;
    if v_refs > 0 then
      raise exception
        'competence registry rollback refused: % row(s) in % reference these skills; retire them with is_active = false instead',
        v_refs, v_fk.tbl;
    end if;
  end loop;

  for v_arr in
    select c.table_name::text as table_name, c.column_name::text as column_name
      from information_schema.columns c
      join information_schema.tables t
        on t.table_schema = c.table_schema and t.table_name = c.table_name
     where c.table_schema = 'public'
       and t.table_type = 'BASE TABLE'
       and c.data_type = 'ARRAY'
       and c.udt_name = '_uuid'
       and c.column_name ilike '%skill%'
     order by c.table_name, c.column_name
  loop
    execute format('lock table public.%I in share mode', v_arr.table_name);
    execute format(
      'select count(*) from public.%I t where t.%I && $1',
      v_arr.table_name, v_arr.column_name)
      into v_refs using v_ids;
    if v_refs > 0 then
      raise exception
        'competence registry rollback refused: % row(s) in public.%.% list these skills; retire them with is_active = false instead',
        v_refs, v_arr.table_name, v_arr.column_name;
    end if;
  end loop;

  -- 3. Slugs stored as text (no FK): JSON requirement sets, text, arrays.
  select coalesce(array_agg(s.slug order by s.slug), '{}'::text[])
    into v_marked_slugs
    from public.skills s
   where s.id = any (v_ids);

  -- 3a. The demand's requirement sets (customer_requests.payload).
  if to_regclass('public.customer_requests') is not null
     and exists (
       select 1 from pg_attribute a
        where a.attrelid = 'public.customer_requests'::regclass
          and a.attname = 'payload' and not a.attisdropped
          and a.atttypid = 'jsonb'::regtype
     ) then
    lock table public.customer_requests in share mode;
    execute
      'select count(*) from public.customer_requests r
        where (jsonb_typeof(r.payload #> ''{structured_need,skill_slugs}'') = ''array''
               and (r.payload #> ''{structured_need,skill_slugs}'') ?| $1)
           or (jsonb_typeof(r.payload #> ''{need_skills,slugs}'') = ''array''
               and (r.payload #> ''{need_skills,slugs}'') ?| $1)'
      into v_refs using v_marked_slugs;
    if v_refs > 0 then
      raise exception
        'competence registry rollback refused: % demand(s) in public.customer_requests require these skills; retire them with is_active = false instead',
        v_refs;
    end if;
  end if;

  -- 3b-d. Every other column that may hold a slug, read from the catalogue.
  for v_txt in
    select c.relname::text as table_name, a.attname::text as column_name,
           case
             when a.atttypid in ('text'::regtype, 'varchar'::regtype) then 'scalar'
             when a.atttypid in ('text[]'::regtype, 'varchar[]'::regtype) then 'array'
             else 'json'
           end as kind
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      join pg_attribute a on a.attrelid = c.oid
     where n.nspname = 'public'
       and c.relkind in ('r', 'p')
       and a.attnum > 0
       and not a.attisdropped
       and c.oid <> 'public.skills'::regclass
       and (
         (a.atttypid in ('text'::regtype, 'varchar'::regtype)
            and a.attname ilike '%skill%' and a.attname ilike '%slug%')
         or (a.atttypid in ('text[]'::regtype, 'varchar[]'::regtype)
            and a.attname ilike '%skill%')
         or (a.atttypid in ('json'::regtype, 'jsonb'::regtype)
            and a.attname ilike '%skill%')
       )
     order by c.relname, a.attname
  loop
    execute format('lock table public.%I in share mode', v_txt.table_name);
    if v_txt.kind = 'scalar' then
      execute format(
        'select count(*) from public.%I t where t.%I::text = any ($1)',
        v_txt.table_name, v_txt.column_name)
        into v_refs using v_marked_slugs;
    elsif v_txt.kind = 'array' then
      execute format(
        'select count(*) from public.%I t where t.%I::text[] && $1',
        v_txt.table_name, v_txt.column_name)
        into v_refs using v_marked_slugs;
    else
      execute format(
        'select count(*) from public.%I t
          where exists (
            select 1 from jsonb_path_query(t.%I::jsonb, ''strict $.**'') v
             where jsonb_typeof(v) = ''string'' and (v #>> ''{}'') = any ($1)
          )',
        v_txt.table_name, v_txt.column_name)
        into v_refs using v_marked_slugs;
    end if;
    if v_refs > 0 then
      raise exception
        'competence registry rollback refused: % row(s) in public.%.% name these skills; retire them with is_active = false instead',
        v_refs, v_txt.table_name, v_txt.column_name;
    end if;
  end loop;

  delete from public.skills where id = any (v_ids) and created_at = v_mark;
  get diagnostics v_deleted = row_count;
  if v_deleted <> cardinality(v_ids) then
    raise exception 'competence registry rollback: deleted % of % locked rows; aborted', v_deleted, cardinality(v_ids);
  end if;
  raise notice 'competence registry rollback: % marked row(s) deleted', v_deleted;
end $$;
