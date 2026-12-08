-- =====================================================================
-- Regression test for 20261208120000_assistant_message_owner_null_guard_v1
-- (SEC-11, PR #2440): append_assistant_message refuses a NULL auth.uid().
--
-- DISPOSABLE LOCAL DATABASE ONLY: no project database, no customer data.
-- A minimal fixture (roles, auth.uid(), the tables' parents) and then the
-- REAL files: the original migration that production runs today, the
-- forward migration, the rollback. Every row is synthetic (fixed test ids).
--
--   createdb -h 127.0.0.1 lm_assistant_null_guard_test
--   psql -h 127.0.0.1 -X -v ON_ERROR_STOP=1 -d lm_assistant_null_guard_test \
--        -c "set lm.test_disposable='assistant-null-guard-20261208'" -f THIS_FILE
--   (or PGOPTIONS='-c lm.test_disposable=assistant-null-guard-20261208')
--
-- Three states, the same four callers in each:
--   1. BEFORE the migration (the original 20261012100000 body = production):
--      owner allowed, other user refused, anon refused, and a NULL auth.uid()
--      is ALLOWED (the latent fail-open the migration fixes; asserted so the
--      test proves it exercises the real defect).
--   2. AFTER the migration: owner allowed, other user refused, anon refused,
--      NULL auth.uid() refused ('not_owner') — as `authenticated` with no
--      subject and as a definer-style caller with no JWT at all.
--   3. AFTER the rollback: exactly state 1 again, and the function definition
--      is byte-identical to state 1 (same md5 of pg_get_functiondef).
-- The function's ACL, owner, SECURITY DEFINER and search_path are the same
-- in all three states. Each failure raises 'FAIL …' and stops the run.
-- =====================================================================
\set ON_ERROR_STOP on
do $guard$ begin
  if current_database() <> 'lm_assistant_null_guard_test'
     or coalesce(inet_server_addr(), inet '127.0.0.1') <> inet '127.0.0.1'
     or current_setting('lm.test_disposable', true) is distinct from 'assistant-null-guard-20261208'
     or to_regclass('public.assistant_conversations') is not null then
    raise exception 'Requires a fresh, explicitly marked disposable loopback database';
  end if;
end $guard$;

-- ── Fixture: only what the original migration references ─────────────
-- Roles are cluster-wide: reuse them on a re-run in the same scratch cluster.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
end $$;
create schema auth;
create schema extensions;
create extension if not exists pgcrypto with schema extensions;
grant usage on schema auth, public, extensions to anon, authenticated;
create table auth.users (id uuid primary key);
create table public.profiles (id uuid primary key references auth.users(id));
create table public.organizations (id uuid primary key);
-- Supabase's auth.uid(): the subject of the request JWT, NULL without one.
create function auth.uid() returns uuid language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid
$$;
grant execute on function auth.uid() to anon, authenticated;
create function public.is_org_member_or_engaged_v1(uuid) returns boolean
  language sql stable as $$ select false $$;

-- ── State 1: the original migration, i.e. production's body today ─────
\ir ../migrations/20261012100000_assistant_transcript_v1.sql

insert into auth.users (id) values
  ('5ec11000-0000-4000-8000-0000000000a1'),   -- owner
  ('5ec11000-0000-4000-8000-0000000000b2');   -- another signed-in person
insert into public.profiles (id) select id from auth.users;
insert into public.assistant_conversations (id, owner_id)
values ('5ec11000-0000-4000-8000-0000000000c1', '5ec11000-0000-4000-8000-0000000000a1');

-- One call as `p_role` (NULL = the connecting superuser, i.e. a definer-style
-- caller) with JWT subject `p_sub` (NULL = no subject at all).
create function public.t_try(p_role text, p_sub text) returns text
language plpgsql as $$
declare v_result text;
begin
  perform set_config('request.jwt.claim.sub', coalesce(p_sub, ''), true);
  perform set_config('request.jwt.claims',
    case when p_sub is null then '' else json_build_object('sub', p_sub, 'role', p_role)::text end, true);
  if p_role is not null then execute format('set local role %I', p_role); end if;
  begin
    perform public.append_assistant_message(
      '5ec11000-0000-4000-8000-0000000000c1', 'user', 'text', 'synthetic test turn', 'en');
    v_result := 'ALLOWED';
  exception when others then
    v_result := 'REFUSED:' || sqlerrm;
  end;
  reset role;
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);
  return v_result;
end $$;

create table public.t_states (label text primary key, def_md5 text, acl text, owner name,
                              secdef boolean, config text);

create function public.t_check(p_label text, p_null_refused boolean) returns void
language plpgsql as $$
declare
  v_fn regprocedure := 'public.append_assistant_message(uuid,text,text,text,character,text,text,jsonb,text)'::regprocedure;
  v_owner text; v_other text; v_anon text; v_null_auth text; v_null_definer text;
  v_first public.t_states;
begin
  v_owner        := public.t_try('authenticated', '5ec11000-0000-4000-8000-0000000000a1');
  v_other        := public.t_try('authenticated', '5ec11000-0000-4000-8000-0000000000b2');
  v_anon         := public.t_try('anon', null);
  v_null_auth    := public.t_try('authenticated', null);
  v_null_definer := public.t_try(null, null);

  if v_owner <> 'ALLOWED' then
    raise exception 'FAIL [%]: the owner was refused (%)', p_label, v_owner; end if;
  if v_other <> 'REFUSED:not_owner' then
    raise exception 'FAIL [%]: another signed-in person got %', p_label, v_other; end if;
  if v_anon not like 'REFUSED:permission denied%' then
    raise exception 'FAIL [%]: anon got %', p_label, v_anon; end if;
  if p_null_refused then
    if v_null_auth <> 'REFUSED:not_owner' or v_null_definer <> 'REFUSED:not_owner' then
      raise exception 'FAIL [%]: NULL auth.uid() not refused (authenticated: %, no JWT: %)',
        p_label, v_null_auth, v_null_definer; end if;
  else
    -- Production's body: the fail-open this migration closes must be visible.
    if v_null_auth <> 'ALLOWED' or v_null_definer <> 'ALLOWED' then
      raise exception 'FAIL [%]: expected the original body to fail open on NULL auth.uid() (authenticated: %, no JWT: %)',
        p_label, v_null_auth, v_null_definer; end if;
  end if;
  if has_function_privilege('anon', v_fn, 'execute')
     or not has_function_privilege('authenticated', v_fn, 'execute') then
    raise exception 'FAIL [%]: EXECUTE grants changed', p_label; end if;

  insert into public.t_states
  select p_label, md5(pg_get_functiondef(p.oid)), p.proacl::text, r.rolname, p.prosecdef, p.proconfig::text
    from pg_proc p join pg_roles r on r.oid = p.proowner where p.oid = v_fn;

  select * into v_first from public.t_states where label = 'before';
  if v_first.label is not null and exists (
       select 1 from public.t_states s where s.label = p_label
          and (s.acl, s.owner, s.secdef, s.config) is distinct from
              (v_first.acl, v_first.owner, v_first.secdef, v_first.config)) then
    raise exception 'FAIL [%]: ACL / owner / security definer / search_path differ from before', p_label; end if;

  raise notice 'PASS [%]: owner allowed; other refused; anon refused; NULL auth.uid() %',
    p_label, case when p_null_refused then 'refused' else 'allowed (original fail-open, as expected)' end;
end $$;

select public.t_check('before', false);

-- ── State 2: the forward migration ────────────────────────────────────
\ir ../migrations/20261208120000_assistant_message_owner_null_guard_v1.sql
select public.t_check('after_migration', true);

-- ── State 3: the rollback ─────────────────────────────────────────────
\ir ../rollbacks/20261208120000_assistant_message_owner_null_guard_v1.down.sql
select public.t_check('after_rollback', false);

do $$
begin
  if (select def_md5 from public.t_states where label = 'after_rollback')
     is distinct from (select def_md5 from public.t_states where label = 'before') then
    raise exception 'FAIL: the rollback does not restore the original definition byte for byte'; end if;
  if (select def_md5 from public.t_states where label = 'after_migration')
     = (select def_md5 from public.t_states where label = 'before') then
    raise exception 'FAIL: the migration did not change the definition'; end if;
  -- Production's definition and ACL, read-only on 2026-12-02 and 2026-12-08
  -- (pg_get_functiondef md5 and proacl): states 1 and 3 must be exactly it.
  if exists (select 1 from public.t_states where label in ('before', 'after_rollback')
               and (def_md5, acl) is distinct from
                   ('b527d1c476da1339bf2c9b5f1a2480c5', '{postgres=X/postgres,authenticated=X/postgres}')) then
    raise exception 'FAIL: before / after-rollback differ from production''s definition or ACL'; end if;
  if (select acl from public.t_states where label = 'after_migration')
     <> '{postgres=X/postgres,authenticated=X/postgres}' then
    raise exception 'FAIL: the migration changed the ACL'; end if;
  raise notice 'PASS: rollback restores the original definition exactly; ACL, owner, security definer and search_path unchanged in all three states';
end $$;
