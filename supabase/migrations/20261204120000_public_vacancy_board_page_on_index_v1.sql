-- @human-gate-approved owner approved SQL apply + merge in chat 2026-12-04 (PR #3999)
-- RED / needs-human-gate. SECURITY DEFINER function redefinition (anon EXECUTE kept).
-- Rollback: supabase/rollbacks/20261204120000_public_vacancy_board_page_on_index_v1.down.sql
-- DRAFT: explicit owner approval required before production apply.
--
-- Why: 20261127120000 added the source label (`case v.provider_key ...`) to the unfiltered
-- board and the profession-only page queries. provider_key is not in the covering board
-- indexes, so those two queries stopped being index-only: every row skipped by OFFSET is
-- now read from the heap. Deep pages pass the anon role's 3 s statement_timeout (57014,
-- HTTP 500 from PostgREST). The first such timeout came seconds after that apply.
--
-- Change: those two branches page with a MATERIALIZED `hit` CTE over (id, published_at)
-- only, then join public_vacancies by primary key for the page's own rows — the shape
-- every free-text branch of this function already uses. Same signature, same columns,
-- same filters, same order, same total, same grants. No new rows, columns or disclosure.
-- The other four branches are byte-for-byte unchanged.

DO $guard$
BEGIN
  IF md5(pg_get_functiondef('public.search_public_vacancy_previews_v1(text,text,integer,integer)'::regprocedure)) <> 'f43b4c015df6b16adaa4b71edc39b20c' THEN
    RAISE EXCEPTION 'search_public_vacancy_previews_v1 definition changed; review required';
  END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION public.search_public_vacancy_previews_v1(p_query text DEFAULT NULL::text, p_profession_slug text DEFAULT NULL::text, p_limit integer DEFAULT 20, p_offset integer DEFAULT 0)
 RETURNS TABLE(id uuid, title_raw text, profession_slug text, occupation_raw text, employment_form text, working_time text, positions integer, compensation_currency text, compensation_min numeric, compensation_max numeric, source_language text, attribution_code text, published_at timestamp with time zone, total_count bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET max_parallel_workers_per_gather TO '0'
 SET work_mem TO '16MB'
AS $function$
#variable_conflict use_column
declare
  v_needle text := nullif(btrim(coalesce(p_query, '')), '');
  v_folded text;
  v_match text;
  v_word text;
  v_raw text;
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_total bigint;
begin
  if v_needle is not null then
    -- The fold leaves no LIKE wildcard, so nothing here needs escaping.
    v_folded := btrim(public.public_vacancy_search_fold(v_needle));
    if v_folded = '' then
      -- Nothing for the fold to keep (`-`, `/`): v5's own predicate on the occupation, its own
      -- escaping, so a symbol finds exactly what v5 finds (owner 2026-11-09: keep v5's recall).
      v_raw := '%' || lower(replace(replace(v_needle, '%', '\%'), '_', '\_')) || '%';
    end if;
    v_word := '% ' || v_folded || ' %';
    -- Every term matches anywhere in a word, as v5 did (owner 2026-11-09): `ok` still finds Kock.
    v_match := '%' || v_folded || '%';
  end if;

  -- A symbol-only term: v5's two free-text branches verbatim, on v_raw.
  if v_raw is not null then
    if p_profession_slug is null then
      return query
        with match as materialized (
          select h.id, h.published_at
          from public.public_vacancies h
          where h.is_active and coalesce(h.expires_at, 'infinity'::timestamptz) > now()
            and lower(h.occupation_raw) collate "C" like v_raw),
        total as (select count(*) as n from match),
        hit as (
          select m.id, m.published_at
          from match m
          order by m.published_at desc nulls last, m.id
          limit v_limit offset v_offset)
        select v.id, null::text, v.profession_slug, v.occupation_raw, v.employment_form,
               v.working_time, v.positions,
               case when v.compensation_min is not null or v.compensation_max is not null
                    then v.compensation_currency end,
               v.compensation_min, v.compensation_max, v.source_language,
               case v.provider_key when 'nav' then 'vacancySources.attribution.nav'::text when 'arbetsformedlingen' then 'vacancySources.attribution.arbetsformedlingen'::text else null::text end, v.published_at, (select t.n from total t)
        from hit
        join public.public_vacancies v on v.id = hit.id
        order by hit.published_at desc nulls last, hit.id;
    else
      select count(*) into v_total from public.public_vacancies v
        where v.is_active and (v.expires_at is null or v.expires_at > now())
          and v.profession_slug = p_profession_slug
          and lower(v.occupation_raw) collate "C" like v_raw;
      return query
        with hit as (
          select h.id, h.published_at
          from public.public_vacancies h
          where h.is_active and (h.expires_at is null or h.expires_at > now())
            and h.profession_slug = p_profession_slug
            and lower(h.occupation_raw) collate "C" like v_raw
          order by h.published_at desc nulls last, h.id
          limit v_limit offset v_offset)
        select v.id, null::text, v.profession_slug, v.occupation_raw, v.employment_form,
               v.working_time, v.positions,
               case when v.compensation_min is not null or v.compensation_max is not null
                    then v.compensation_currency end,
               v.compensation_min, v.compensation_max, v.source_language,
               case v.provider_key when 'nav' then 'vacancySources.attribution.nav'::text when 'arbetsformedlingen' then 'vacancySources.attribution.arbetsformedlingen'::text else null::text end, v.published_at, v_total
        from hit
        join public.public_vacancies v on v.id = hit.id
        order by hit.published_at desc nulls last, hit.id;
    end if;
    return;
  end if;

  if p_profession_slug is null and v_needle is null then
    -- Unfiltered board: total from the cron singleton, live count as fallback.
    v_total := coalesce(
      (select c.active_vacancies from public.public_vacancy_supply_counts c where c.singleton),
      (select count(*) from public.public_vacancies v
        where v.is_active and (v.expires_at is null or v.expires_at > now())));
    -- Page on the index, then join (2026-12-04): OFFSET walks only the covering board index
    -- (index-only), and the heap is read for the page's own rows. provider_key is not in that
    -- index, so selecting it in the paging query visited the heap for every skipped row.
    return query
      with hit as materialized (
        select h.id, h.published_at
        from public.public_vacancies h
        where h.is_active and (h.expires_at is null or h.expires_at > now())
        order by h.published_at desc nulls last, h.id
        limit v_limit offset v_offset)
      select v.id, null::text, v.profession_slug, v.occupation_raw, v.employment_form,
             v.working_time, v.positions,
             case when v.compensation_min is not null or v.compensation_max is not null
                  then v.compensation_currency end,
             v.compensation_min, v.compensation_max, v.source_language,
             case v.provider_key when 'nav' then 'vacancySources.attribution.nav'::text when 'arbetsformedlingen' then 'vacancySources.attribution.arbetsformedlingen'::text else null::text end, v.published_at, v_total
      from hit
      join public.public_vacancies v on v.id = hit.id
      order by hit.published_at desc nulls last, hit.id;

  elsif v_needle is null then
    -- Profession only.
    select count(*) into v_total from public.public_vacancies v
      where v.is_active and (v.expires_at is null or v.expires_at > now())
        and v.profession_slug = p_profession_slug;
    -- Page on the profession board index, then join (2026-12-04), as above.
    return query
      with hit as materialized (
        select h.id, h.published_at
        from public.public_vacancies h
        where h.is_active and (h.expires_at is null or h.expires_at > now())
          and h.profession_slug = p_profession_slug
        order by h.published_at desc nulls last, h.id
        limit v_limit offset v_offset)
      select v.id, null::text, v.profession_slug, v.occupation_raw, v.employment_form,
             v.working_time, v.positions,
             case when v.compensation_min is not null or v.compensation_max is not null
                  then v.compensation_currency end,
             v.compensation_min, v.compensation_max, v.source_language,
             case v.provider_key when 'nav' then 'vacancySources.attribution.nav'::text when 'arbetsformedlingen' then 'vacancySources.attribution.arbetsformedlingen'::text else null::text end, v.published_at, v_total
      from hit
      join public.public_vacancies v on v.id = hit.id
      order by hit.published_at desc nulls last, hit.id;

  elsif p_profession_slug is null then
    -- Free text only.
    -- One scan of the narrow copy answers the count AND the page (v6): the same pages in
    -- every state, because it needs no visibility check, and no folding, because it is stored.
    return query
      with match as materialized (
        select h.id, h.published_at,
               case when h.search_text like v_word then 1 else 0 end as rank
        from public.public_vacancy_search h
        where coalesce(h.expires_at, 'infinity'::timestamptz) > now()
          and h.search_text like v_match),
      total as (select count(*) as n from match),
      hit as (
        select m.id, m.published_at, m.rank
        from match m
        order by m.rank desc, m.published_at desc nulls last, m.id
        limit v_limit offset v_offset)
      select v.id, null::text, v.profession_slug, v.occupation_raw, v.employment_form,
             v.working_time, v.positions,
             case when v.compensation_min is not null or v.compensation_max is not null
                  then v.compensation_currency end,
             v.compensation_min, v.compensation_max, v.source_language,
             case v.provider_key when 'nav' then 'vacancySources.attribution.nav'::text when 'arbetsformedlingen' then 'vacancySources.attribution.arbetsformedlingen'::text else null::text end, v.published_at, (select t.n from total t)
      from hit
      join public.public_vacancies v on v.id = hit.id
      order by hit.rank desc, hit.published_at desc nulls last, hit.id;

  else
    -- Profession AND free text: the same text and the same rule, so a filter narrows a search
    -- and never changes what a word means.
    return query
      with match as materialized (
        select h.id, h.published_at,
               case when s.search_text like v_word then 1 else 0 end as rank
        from public.public_vacancies h
        join public.public_vacancy_search s on s.id = h.id
        where h.is_active and (h.expires_at is null or h.expires_at > now())
          and h.profession_slug = p_profession_slug
          and s.search_text like v_match),
      total as (select count(*) as n from match),
      hit as (
        select m.id, m.published_at, m.rank
        from match m
        order by m.rank desc, m.published_at desc nulls last, m.id
        limit v_limit offset v_offset)
      select v.id, null::text, v.profession_slug, v.occupation_raw, v.employment_form,
             v.working_time, v.positions,
             case when v.compensation_min is not null or v.compensation_max is not null
                  then v.compensation_currency end,
             v.compensation_min, v.compensation_max, v.source_language,
             case v.provider_key when 'nav' then 'vacancySources.attribution.nav'::text when 'arbetsformedlingen' then 'vacancySources.attribution.arbetsformedlingen'::text else null::text end, v.published_at, (select t.n from total t)
      from hit
      join public.public_vacancies v on v.id = hit.id
      order by hit.rank desc, hit.published_at desc nulls last, hit.id;
  end if;
end;
$function$;
