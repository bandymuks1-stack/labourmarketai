-- invitation-lifecycle-v1 prelude: minimal stand-ins of the production objects that
-- 20261204130000_invitation_registered_in_time_v1 reads (local scratch PG16 only).
-- Production function bodies are installed by running the rollback on this prelude.
create schema auth; create schema extensions;
create extension if not exists pgcrypto schema extensions;
grant usage on schema extensions to anon, authenticated, service_role;
grant usage on schema auth to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;
create table auth.users (id uuid primary key, email text, created_at timestamptz not null default now(), email_change_sent_at timestamptz);
create table auth.identities (id uuid primary key default gen_random_uuid(), user_id uuid references auth.users(id), provider text, identity_data jsonb, created_at timestamptz default now());
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
grant execute on function auth.uid(), auth.jwt() to anon, authenticated, service_role;

create table public.profiles (id uuid primary key, email text, onboarded_at timestamptz, onboarded boolean default false,
  full_name text, country text, active_role text, locale text);
alter table public.profiles enable row level security;
create table public.organizations (id uuid primary key, display_name text, legal_name text, archived_at timestamptz);
create table public.projects (id uuid primary key, title text);
create table public.invitations (
  id uuid primary key default gen_random_uuid(), invitation_type text not null, organization_id uuid, project_id uuid,
  invited_email text, inviter_profile_id uuid, status text not null default 'pending', created_at timestamptz not null default now(),
  expires_at timestamptz, accepted_at timestamptz, declined_at timestamptz, revoked_at timestamptz, accepted_by_profile_id uuid,
  relationship_slug text, max_uses int not null default 1, use_count int not null default 0, target_request_id uuid,
  external_source_slug text, declared_context jsonb, personal_message text, proposed_role text, token_hash text unique);
create table public.invitation_acceptances (invitation_id uuid references public.invitations(id), profile_id uuid, decision text,
  relationship text, relationship_id uuid, decided_at timestamptz default now(), created_at timestamptz default now(), context_review jsonb,
  unique (invitation_id, profile_id));
create table public.email_verifications_v1 (id uuid primary key default gen_random_uuid(), profile_id uuid, email text, method text default 'mailbox_proof',
  verified_at timestamptz not null default now(), unique (profile_id, email));
create table public.audit_logs (id bigserial, actor_id uuid, action text, entity text, entity_id uuid, payload jsonb);
create table public.engagement_contexts (id uuid primary key default gen_random_uuid(), profile_id uuid, organization_id uuid);

create function public.is_admin() returns boolean language sql stable security definer set search_path = public as
$$ select exists (select 1 from public.profiles where id = auth.uid() and active_role = 'admin') $$;
grant execute on function public.is_admin() to authenticated;
-- policies use is_admin (named stub above is created now)
create policy profiles_select on public.profiles for select using (id = auth.uid() or is_admin());
create policy profiles_insert on public.profiles for insert with check (id = auth.uid() or is_admin());
create policy profiles_update on public.profiles for update using (id = auth.uid() or is_admin()) with check (id = auth.uid() or is_admin());
grant select, insert, update on public.profiles to authenticated;
grant all on all tables in schema public to service_role;

-- production body (pg_get_functiondef 2026-12-04)
create function public.email_is_verified_v1(p_profile_id uuid, p_email text) returns boolean language sql stable security definer
set search_path to 'public', 'pg_temp' as $function$
  select coalesce(
    p_profile_id is not null
    and nullif(trim(coalesce(p_email, '')), '') is not null
    and (
      exists (
        select 1 from public.email_verifications_v1 v
         where v.profile_id = p_profile_id
           and v.email = lower(trim(p_email))
      )
      or exists (
        select 1 from auth.identities i
         where i.user_id = p_profile_id
           and i.provider in ('google', 'linkedin_oidc')
           and lower(coalesce(i.identity_data ->> 'email', '')) = lower(trim(p_email))
           and (i.identity_data ->> 'email_verified') = 'true'
           and not exists (
             select 1 from auth.identities j
              where j.user_id = i.user_id and j.id <> i.id
                and j.created_at < i.created_at
           )
      )
    ),
    false);
$function$;
create function public.session_email_verified_v1() returns boolean language sql stable security definer
set search_path to 'public', 'pg_temp' as $function$
  select public.email_is_verified_v1(auth.uid(), auth.jwt() ->> 'email');
$function$;
grant execute on function public.session_email_verified_v1() to authenticated;
-- production body (pg_get_functiondef 2026-12-05): an addressless row matches every session.
create function public.invitation_session_email_matches_v1(p_invited text) returns boolean language sql stable security definer
set search_path to 'public', 'pg_temp' as $function$
  select case
    when nullif(trim(coalesce(p_invited, '')), '') is null then true
    else coalesce(
      nullif(lower(trim(coalesce(auth.jwt() ->> 'email', ''))), '')
        = lower(trim(p_invited)),
      false)
  end;
$function$;

-- the shared core, reduced to the branches a join_platform row reaches (production order).
create function public.accept_invitation_apply_v2(p_invitation_id uuid, p_actor uuid) returns jsonb language plpgsql security definer
set search_path = public as $$
declare v_row public.invitations%rowtype; v_prior public.invitation_acceptances%rowtype; v_uses int;
begin
  select * into v_row from public.invitations where id = p_invitation_id for update;
  if not found then return jsonb_build_object('outcome','not_found'); end if;
  if not public.invitation_session_email_matches_v1(v_row.invited_email) then return jsonb_build_object('outcome','email_mismatch'); end if;
  select * into v_prior from public.invitation_acceptances where invitation_id = v_row.id and profile_id = p_actor;
  if found and v_prior.decision = 'accepted' then return jsonb_build_object('outcome','already_accepted'); end if;
  if v_row.status = 'accepted' then return jsonb_build_object('outcome', case when v_row.max_uses > 1 then 'exhausted' else 'already_accepted' end); end if;
  if v_row.status in ('revoked','declined','expired') then return jsonb_build_object('outcome', v_row.status); end if;
  if v_row.expires_at <= now() then update public.invitations set status = 'expired' where id = v_row.id; return jsonb_build_object('outcome','expired'); end if;
  insert into public.invitation_acceptances (invitation_id, profile_id, decision, relationship) values (v_row.id, p_actor, 'accepted', 'none')
  on conflict (invitation_id, profile_id) do update set decision = 'accepted';
  v_uses := v_row.use_count + 1;
  update public.invitations set use_count = v_uses, status = case when v_uses >= max_uses then 'accepted' else status end,
    accepted_at = case when v_uses >= max_uses then now() else accepted_at end where id = v_row.id;
  return jsonb_build_object('outcome','accepted');
end $$;

create function public.complete_onboarding(p_role text) returns void language plpgsql security definer set search_path to 'public' as $$
begin
  update public.profiles set active_role = p_role, onboarded_at = coalesce(onboarded_at, now()), onboarded = true where id = auth.uid();
end $$;
grant execute on function public.complete_onboarding(text) to authenticated;

create function public.invitation_org_authority_v1(p_org uuid) returns boolean language sql stable security definer set search_path = public as $$ select false $$;
grant execute on function public.invitation_org_authority_v1(uuid) to authenticated;

-- production decline door (pg_get_functiondef 2026-12-05)
create function public.decline_invitation_v2(p_token text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  uid uuid := auth.uid();
  v_row public.invitations%rowtype;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  select * into v_row from public.invitations
   where token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex')
   for update;
  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  if not public.invitation_session_email_matches_v1(v_row.invited_email) then
    return jsonb_build_object('outcome', 'email_mismatch');
  end if;
  if exists (select 1 from public.invitation_acceptances
              where invitation_id = v_row.id and profile_id = uid
                and decision = 'accepted') then
    return jsonb_build_object('outcome', 'already_accepted');
  end if;
  if v_row.status <> 'pending' then
    return jsonb_build_object('outcome', v_row.status);
  end if;
  if v_row.expires_at <= now() then
    update public.invitations set status = 'expired' where id = v_row.id;
    return jsonb_build_object('outcome', 'expired');
  end if;

  insert into public.invitation_acceptances (invitation_id, profile_id, decision)
  values (v_row.id, uid, 'declined')
  on conflict (invitation_id, profile_id) do update
    set decision = 'declined', decided_at = now();

  if v_row.max_uses = 1 then
    update public.invitations
       set status = 'declined', declined_at = now()
     where id = v_row.id;
  end if;

  insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
  values (uid, 'decline_invitation_v2', 'invitations', v_row.id,
    jsonb_build_object('invitation_type', v_row.invitation_type,
      'max_uses', v_row.max_uses));

  return jsonb_build_object('outcome', 'declined',
    'invitation_type', v_row.invitation_type);
end $function$;

grant execute on function public.decline_invitation_v2(text) to authenticated;

-- Round 30 additions: objects the current migration reads (scratch DB only).
alter table auth.users add column if not exists email_confirmed_at timestamptz;
alter table auth.identities add column if not exists provider_id text, add column if not exists updated_at timestamptz, add column if not exists last_sign_in_at timestamptz;
create table if not exists auth.sessions(id uuid primary key, user_id uuid not null);
create table if not exists auth.mfa_amr_claims(session_id uuid, authentication_method text, updated_at timestamptz, unique(session_id, authentication_method));
alter table public.invitations add column if not exists invited_name text, add column if not exists campaign_label text;
create table if not exists public.customer_requests(id uuid, role_or_work_type text, country text, organization_id uuid);
create table if not exists public.email_verification_requests_v1 (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  email text not null check (email = lower(email) and email <> ''),
  requested_at timestamptz not null default now());
alter table public.audit_logs add column if not exists created_at timestamptz not null default now();

-- PRE-STATE (review: prerequisite function state). Production objects the
-- migration and the rollback call but neither creates; exact production
-- bodies and ACLs (pg_get_functiondef, md5(prosrc) read 2026-12-08). The
-- runner checks the replaced bodies against production md5s before applying.
create function public.invitation_mask_email_v1(p_email text)
 returns text
 language sql
 immutable
 set search_path to 'public', 'pg_temp'
as $function$
  select case
    when position('@' in v) > 1 and position('@' in v) < length(v)
      then substr(v, 1, 1) || '***@' || substr(v, position('@' in v) + 1)
  end
  from (select lower(trim(coalesce(p_email, ''))) as v) s;
$function$;
revoke all on function public.invitation_mask_email_v1(text) from public, anon, authenticated;

create function public.request_email_verification_v1()
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare
  v_uid uuid := auth.uid();
  v_email text;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  select lower(nullif(trim(u.email), '')) into v_email from auth.users u where u.id = v_uid;
  if v_email is null then
    return jsonb_build_object('outcome', 'no_email');
  end if;
  if public.email_is_verified_v1(v_uid, v_email) then
    return jsonb_build_object('outcome', 'already_verified', 'email', v_email);
  end if;
  insert into public.email_verification_requests_v1 (profile_id, email, requested_at)
  values (v_uid, v_email, now())
  on conflict (profile_id) do update
    set email = excluded.email, requested_at = excluded.requested_at;
  return jsonb_build_object('outcome', 'requested', 'email', v_email);
end $function$;
revoke all on function public.request_email_verification_v1() from public, anon;
grant execute on function public.request_email_verification_v1() to authenticated;
-- Production ACLs of the exact-production helpers above (proacl read 2026-12-08):
-- internal ones are owner-only; session_email_verified_v1 is owner + authenticated.
revoke all on function public.email_is_verified_v1(uuid, text) from public, anon, authenticated;
revoke all on function public.invitation_session_email_matches_v1(text) from public, anon, authenticated;
revoke all on function public.session_email_verified_v1() from public, anon;
