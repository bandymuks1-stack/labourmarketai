-- ROLLBACK for 20261223102200_worker_spoken_languages_iso639_v1.sql
-- Restores the 12-language CHECK and the 12-language validation of
-- save_worker_language_v1 (the bodies of 20261019170000 / 20261019180000).
-- Refuses while any worker has stated a language outside the 12: those rows
-- would violate the restored CHECK. Refuses too when the live function is not
-- the one this migration left. Nothing is deleted.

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
  if v_md5 is distinct from '801ee94ebe82d2e2a3b63308940329bb' then
    raise exception 'save_worker_language_v1 is not the version this rollback undoes (md5 %)', coalesce(v_md5, 'missing');
  end if;
end;
$$;

do $$
begin
  if exists (select 1 from public.worker_languages where lang not in ('en','lt','lv','et','nl','de','da','no','sv','pl','ru','uk')) then
    raise exception 'rollback refused: % worker language row(s) outside the 12 codes',
      (select count(*) from public.worker_languages where lang not in ('en','lt','lv','et','nl','de','da','no','sv','pl','ru','uk'));
  end if;
end $$;

alter table public.worker_languages drop constraint if exists worker_languages_lang_check;
alter table public.worker_languages add constraint worker_languages_lang_check
  check (lang in ('en','lt','lv','et','nl','de','da','no','sv','pl','ru','uk'));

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
  if p_lang is null or p_lang not in
       ('en','lt','lv','et','nl','de','da','no','sv','pl','ru','uk') then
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
