-- ============================================================================
-- team-roles-project-role-v1 PRELUDE - what a Supabase project has before the
-- first migration of this repository: the API roles, the extensions schema and
-- the parts of auth / storage the migrations read. Everything else in the proof
-- is the repository's own migration chain, run verbatim. Throwaway PostgreSQL 16.
-- ============================================================================
do $$ declare r text; begin
  foreach r in array array['anon','authenticated','supabase_auth_admin','supabase_storage_admin','dashboard_user'] loop
    if not exists (select 1 from pg_roles where rolname = r) then execute format('create role %I nologin', r); end if;
  end loop;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
  if not exists (select 1 from pg_roles where rolname = 'supabase_admin') then create role supabase_admin nologin superuser; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticator') then create role authenticator; end if;
end $$;
alter role authenticator login noinherit;
grant anon, authenticated, service_role to authenticator;
grant anon, authenticated, service_role to postgres;
create schema extensions; grant usage on schema extensions to public;
create extension pgcrypto schema extensions; create extension "uuid-ossp" schema extensions; create extension pg_trgm schema extensions;
create extension unaccent schema extensions; create extension btree_gist schema extensions; create extension citext schema extensions;
create schema auth; grant usage on schema auth to public;
create table auth.users(id uuid primary key default gen_random_uuid(), instance_id uuid, aud text, role text, email text, encrypted_password text, email_confirmed_at timestamptz, phone text, phone_confirmed_at timestamptz, confirmed_at timestamptz, invited_at timestamptz, confirmation_token text default '', recovery_token text default '', email_change text default '', email_change_sent_at timestamptz, email_change_token_new text default '', email_change_token_current text default '', last_sign_in_at timestamptz, raw_app_meta_data jsonb default '{}', raw_user_meta_data jsonb default '{}', is_super_admin boolean, created_at timestamptz default now(), updated_at timestamptz default now(), banned_until timestamptz, deleted_at timestamptz, is_sso_user boolean default false, is_anonymous boolean default false);
create table auth.identities(id uuid primary key default gen_random_uuid(), user_id uuid references auth.users(id) on delete cascade, provider text, provider_id text, identity_data jsonb, email text, last_sign_in_at timestamptz, created_at timestamptz default now(), updated_at timestamptz default now());
create table auth.sessions(id uuid primary key default gen_random_uuid(), user_id uuid references auth.users(id) on delete cascade, created_at timestamptz default now(), updated_at timestamptz);
create table auth.refresh_tokens(id bigserial primary key, user_id text, token text, revoked boolean, session_id uuid);
create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true),''),'{}')::jsonb $$;
create function auth.uid() returns uuid language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.sub', true),''), auth.jwt()->>'sub')::uuid $$;
create function auth.role() returns text language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.role', true),''), auth.jwt()->>'role') $$;
create function auth.email() returns text language sql stable as $$ select auth.jwt()->>'email' $$;
create schema storage; grant usage on schema storage to public;
create table storage.buckets(id text primary key, name text, owner uuid, public boolean default false, file_size_limit bigint, allowed_mime_types text[], created_at timestamptz default now(), updated_at timestamptz default now());
create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text, owner uuid, owner_id text, metadata jsonb, path_tokens text[], version text, user_metadata jsonb, created_at timestamptz default now(), updated_at timestamptz default now(), last_accessed_at timestamptz);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name,'/'))[1:array_length(string_to_array(name,'/'),1)-1] $$;
create function storage.filename(name text) returns text language sql immutable as $$ select reverse(split_part(reverse(name),'/',1)) $$;
create function storage.extension(name text) returns text language sql immutable as $$ select reverse(split_part(reverse(name),'.',1)) $$;
create schema vault;
create publication supabase_realtime;
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to service_role;
