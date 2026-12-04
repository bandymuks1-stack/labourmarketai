-- =====================================================================
-- Dedupe case for 20261204150000_signup_completed_once_per_account, part 3
-- of 3 (see …_dedupe_before.sql). Asserts what the migration did to the
-- duplicates, then ROLLS BACK the whole transaction.
-- =====================================================================

-- ── D1. Per (account, environment) the earliest server row keeps its
--        label; the later production duplicates are relabelled; the preview
--        row is its own environment and is kept; nothing is removed.
do $$
declare v_prod_keep int; v_preview_keep int; v_dup int; v_all int; v_legacy int; v_b2 int;
        v_first timestamptz; v_kept timestamptz;
begin
  select count(*) filter (where session_id = 'server:signup' and public.pilot_event_environment_v1(metadata) = 'production'),
         count(*) filter (where session_id = 'server:signup' and public.pilot_event_environment_v1(metadata) = 'non_production'),
         count(*) filter (where session_id = 'server:signup:dup'),
         count(*),
         count(*) filter (where session_id = 'legacy-tab')
    into v_prod_keep, v_preview_keep, v_dup, v_all, v_legacy
    from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000b1' and event_name = 'signup_completed';
  if v_prod_keep <> 1 or v_dup <> 2 then
    raise exception 'FAIL D1: production kept % / relabelled % (want 1 / 2)', v_prod_keep, v_dup;
  end if;
  if v_preview_keep <> 1 then raise exception 'FAIL D1: the preview row was relabelled'; end if;
  if v_all <> 5 then raise exception 'FAIL D1: % rows, a row was removed', v_all; end if;
  if v_legacy <> 1 then raise exception 'FAIL D1: the legacy browser row was changed'; end if;
  select min(created_at) into v_first from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000b1' and session_id in ('server:signup', 'server:signup:dup')
     and public.pilot_event_environment_v1(metadata) = 'production';
  select created_at into v_kept from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000b1' and session_id = 'server:signup'
     and public.pilot_event_environment_v1(metadata) = 'production';
  if v_kept <> v_first then raise exception 'FAIL D1: the kept row is not the earliest'; end if;
  select count(*) into v_b2 from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000b2' and session_id = 'server:signup';
  if v_b2 <> 1 then raise exception 'FAIL D1: a single row was relabelled'; end if;
  raise notice 'PASS D1 dedupe per (account, environment): earliest kept, rest relabelled, nothing removed';
end $$;

-- ── D2. The unique index and the trigger were built over the deduped rows.
do $$
begin
  if not exists (select 1 from pg_indexes where schemaname = 'public'
                   and indexname = 'uq_pilot_events_signup_completed_once') then
    raise exception 'FAIL D2: unique index missing';
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'trg_pilot_events_signup_completed'
                   and tgrelid = 'public.pilot_events'::regclass) then
    raise exception 'FAIL D2: trigger missing';
  end if;
  raise notice 'PASS D2 index and trigger built after the dedupe';
end $$;

-- ── D3. The readers: the duplicated account (3 production server rows,
--        2 of them relabelled, a legacy row, a preview row) is ONE completed
--        registration. The account never finished onboarding here
--        (onboarded_at null), so its legacy row (arrival) is NOT countable:
--        the count is dated by the kept canonical row, not 9 days ago.
do $$
declare v_n int; v_first timestamptz; v_kept timestamptz;
begin
  select count(*), min(f.first_at) into v_n, v_first from (
    select sc.profile_id,
           coalesce(min(sc.created_at) filter (where sc.session_id = 'server:signup'),
                    min(sc.created_at) filter (where sc.session_id not like 'server:signup%'
                      and exists (select 1 from public.profiles op where op.id = sc.profile_id and op.onboarded_at is not null))) as first_at
      from public.pilot_events sc
     where sc.event_name = 'signup_completed' and sc.profile_id = '5c0e0000-0000-4000-8000-0000000000b1'
       and public.pilot_event_environment_v1(sc.metadata) = 'production'
       and not exists (select 1 from auth.users su where su.id = sc.profile_id
                         and public.is_synthetic_qa_account_v1(su.email, su.raw_app_meta_data))
     group by sc.profile_id) f
   where f.first_at > now() - interval '30 days';
  if v_n <> 1 then raise exception 'FAIL D3: the duplicated account counts %', v_n; end if;
  select created_at into v_kept from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000b1' and session_id = 'server:signup'
     and public.pilot_event_environment_v1(metadata) = 'production';
  if v_first <> v_kept then raise exception 'FAIL D3: counted at % (want the canonical row %)', v_first, v_kept; end if;
  raise notice 'PASS D3 the duplicated account reports 1, at its canonical row';
end $$;

-- ── D4. The same account once it HAS finished onboarding (Codex P2): its
--        legacy row (9 days ago, an arrival) is still ignored, because a
--        canonical row exists; the completion is counted at that row, once.
do $$
declare v_n int; v_first timestamptz; v_kept timestamptz;
begin
  update public.profiles set onboarded_at = now() - interval '3 minutes'
   where id = '5c0e0000-0000-4000-8000-0000000000b1';
  select count(*), min(f.first_at) into v_n, v_first from (
    select sc.profile_id,
           coalesce(min(sc.created_at) filter (where sc.session_id = 'server:signup'),
                    min(sc.created_at) filter (where sc.session_id not like 'server:signup%'
                      and exists (select 1 from public.profiles op where op.id = sc.profile_id and op.onboarded_at is not null))) as first_at
      from public.pilot_events sc
     where sc.event_name = 'signup_completed' and sc.profile_id = '5c0e0000-0000-4000-8000-0000000000b1'
       and public.pilot_event_environment_v1(sc.metadata) = 'production'
       and not exists (select 1 from auth.users su where su.id = sc.profile_id
                         and public.is_synthetic_qa_account_v1(su.email, su.raw_app_meta_data))
     group by sc.profile_id) f;
  select created_at into v_kept from public.pilot_events
   where profile_id = '5c0e0000-0000-4000-8000-0000000000b1' and session_id = 'server:signup'
     and public.pilot_event_environment_v1(metadata) = 'production';
  if v_n <> 1 or v_first <> v_kept then
    raise exception 'FAIL D4: counted % at % (want 1 at the canonical row %)', v_n, v_first, v_kept;
  end if;
  if v_first < now() - interval '7 days' then raise exception 'FAIL D4: the legacy arrival moved the count'; end if;
  raise notice 'PASS D4 onboarded account: canonical row counted, legacy arrival ignored';
end $$;

rollback;
