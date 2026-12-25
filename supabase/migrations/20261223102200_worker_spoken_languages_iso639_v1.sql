-- 20261223102200_worker_spoken_languages_iso639_v1
-- @human-gate-approved (acknowledgement: RED — a CHECK replaced and a SECURITY DEFINER
-- function re-issued; owner decision 2026-12-02 asks for separate approval)
--
-- THE LANGUAGES A WORKER SPEAKS (owner decision 2026-12-02):
-- "Išplėsti darbuotojo kalbų pasirinkimą, naudojant esamą kalbų klasifikaciją.
--  Nepainioti darbuotojo mokamų kalbų su platformos sąsajos kalbomis."
--
-- worker_languages.lang admitted the 12 codes that are ALSO the product's
-- interface locales (20260711250000 + 'uk' in 20261019170000). A partner
-- referral declaring Turkish, Romanian or Arabic could not be recorded. This
-- widens the closed set to ISO 639-1 (183 codes) — the same two-letter codes
-- the column already stores — in exactly two places:
--   1. the CHECK worker_languages_lang_check;
--   2. the validation list of save_worker_language_v1 (the one writer).
-- The list equals SPOKEN_LANGUAGE_CODES in
-- apps/web/lib/worker/worker-languages-model.ts (pinned by
-- lib/guards/worker-spoken-languages.test.ts).
--
-- The 183-code list appears twice below (the CHECK and the function's own
-- validation). They must stay equal; lib/guards/worker-spoken-languages.test.ts
-- (#3903) pins both to SPOKEN_LANGUAGE_CODES.
--
-- WHAT IS NOT CHANGED
--   * the employer-required languages of a structured demand
--     (demand_structured_v2_public) keep their 12 codes — a separate decision;
--   * the interface locales, communication languages and esco_labels locales;
--   * no row, no policy, no grant beyond re-stating the existing ones.
--   Strict superset: every row valid before stays valid.
--
-- DRIFT: refuses unless the live save_worker_language_v1 is the body in
-- 20261019180000 (md5 of prosrc 0ee4da8822477c2ce421a7a5478b448b). Apart from
-- the list, the new body is identical to it.
--
-- APPLY: Supabase MCP apply_migration after the owner's approval, never db push.
-- After apply: list the version in docs/APPLIED_LEDGER.md and switch on
-- WORKER_SPOKEN_LANGUAGES_WIDENED (one line; the guard refuses it before the
-- ledger lists this file). The app is harmless in both states.
--
-- ROLLBACK: supabase/rollbacks/20261223102200_worker_spoken_languages_iso639_v1.down.sql (refuses while any row holds a
-- code outside the 12).

begin;

-- Bounded wait for locks: fail fast instead of queueing behind live traffic.
-- If it times out, nothing has changed; retry the apply once.
set local lock_timeout = '10s';

do $$
declare
  v_md5 text;
begin
  select md5(p.prosrc) into v_md5
    from pg_proc p
   where p.oid = to_regprocedure('public.save_worker_language_v1(text,text)');
  if v_md5 is distinct from '0ee4da8822477c2ce421a7a5478b448b' then
    raise exception 'save_worker_language_v1 is not the version this migration extends (md5 %)', coalesce(v_md5, 'missing');
  end if;
end;
$$;

alter table public.worker_languages drop constraint if exists worker_languages_lang_check;
alter table public.worker_languages add constraint worker_languages_lang_check
  check (lang in (
    'aa','ab','ae','af','ak','am','an','ar','as','av','ay','az',
    'ba','be','bg','bi','bm','bn','bo','br','bs','ca','ce','ch',
    'co','cr','cs','cu','cv','cy','da','de','dv','dz','ee','el',
    'en','eo','es','et','eu','fa','ff','fi','fj','fo','fr','fy',
    'ga','gd','gl','gn','gu','gv','ha','he','hi','ho','hr','ht',
    'hu','hy','hz','ia','id','ie','ig','ii','ik','io','is','it',
    'iu','ja','jv','ka','kg','ki','kj','kk','kl','km','kn','ko',
    'kr','ks','ku','kv','kw','ky','la','lb','lg','li','ln','lo',
    'lt','lu','lv','mg','mh','mi','mk','ml','mn','mr','ms','mt',
    'my','na','nb','nd','ne','ng','nl','nn','no','nr','nv','ny',
    'oc','oj','om','or','os','pa','pi','pl','ps','pt','qu','rm',
    'rn','ro','ru','rw','sa','sc','sd','se','sg','si','sk','sl',
    'sm','sn','so','sq','sr','ss','st','su','sv','sw','ta','te',
    'tg','th','ti','tk','tl','tn','to','tr','ts','tt','tw','ty',
    'ug','uk','ur','uz','ve','vi','vo','wa','wo','xh','yi','yo',
    'za','zh','zu'
  ));

CREATE OR REPLACE FUNCTION public.save_worker_language_v1(p_lang text, p_level text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  uid  uuid := auth.uid();
  w_id uuid;
  row_id uuid;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if p_lang is null or p_lang not in (
    'aa','ab','ae','af','ak','am','an','ar','as','av','ay','az',
    'ba','be','bg','bi','bm','bn','bo','br','bs','ca','ce','ch',
    'co','cr','cs','cu','cv','cy','da','de','dv','dz','ee','el',
    'en','eo','es','et','eu','fa','ff','fi','fj','fo','fr','fy',
    'ga','gd','gl','gn','gu','gv','ha','he','hi','ho','hr','ht',
    'hu','hy','hz','ia','id','ie','ig','ii','ik','io','is','it',
    'iu','ja','jv','ka','kg','ki','kj','kk','kl','km','kn','ko',
    'kr','ks','ku','kv','kw','ky','la','lb','lg','li','ln','lo',
    'lt','lu','lv','mg','mh','mi','mk','ml','mn','mr','ms','mt',
    'my','na','nb','nd','ne','ng','nl','nn','no','nr','nv','ny',
    'oc','oj','om','or','os','pa','pi','pl','ps','pt','qu','rm',
    'rn','ro','ru','rw','sa','sc','sd','se','sg','si','sk','sl',
    'sm','sn','so','sq','sr','ss','st','su','sv','sw','ta','te',
    'tg','th','ti','tk','tl','tn','to','tr','ts','tt','tw','ty',
    'ug','uk','ur','uz','ve','vi','vo','wa','wo','xh','yi','yo',
    'za','zh','zu'
  ) then
    raise exception 'Invalid language' using errcode = '22023';
  end if;
  if p_level is null or p_level not in
       ('A1','A2','B1','B2','C1','C2','native') then
    raise exception 'Invalid level' using errcode = '22023';
  end if;

  select w.id into w_id from public.workers w where w.profile_id = uid;
  if w_id is null then
    raise exception 'No worker profile' using errcode = 'P0002';
  end if;

  insert into public.worker_languages as wl (worker_id, lang, level)
  values (w_id, p_lang, p_level)
  on conflict (worker_id, lang)
  do update set level = excluded.level, updated_at = now()
  returning wl.id into row_id;

  return row_id;
end;
$function$;

revoke all on function public.save_worker_language_v1(text, text) from public, anon;
grant execute on function public.save_worker_language_v1(text, text) to authenticated;

commit;
