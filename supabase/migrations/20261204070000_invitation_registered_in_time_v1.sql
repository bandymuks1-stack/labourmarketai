-- @human-gate-approved — acknowledgement ONLY that this is an intentional RED
-- change (SECURITY DEFINER functions, grants, an UPDATE inside a function
-- body, a trigger on profiles). It is NOT the owner's approval: draft PR +
-- needs-human-gate; the owner approves and applies.
-- 20261204070000_invitation_registered_in_time_v1
--
-- RED tier (needs-human-gate): adds one SECURITY DEFINER predicate,
-- re-creates three SECURITY DEFINER functions (same signatures, same grants)
-- and adds one BEFORE UPDATE trigger on profiles (onboarded_at set once),
-- so that a partner referral stays visible and acceptable to its addressee
-- who REGISTERED IN TIME. No table, column, RLS policy or row changes; nothing
-- is mailed. NOT applied - production apply needs the owner's approval naming
-- the PR. Apply via Supabase MCP apply_migration, never `db push`.
--
-- WHY (registration continuity, 2026-12-04; production counts stay in the
-- private register): a Nonstop Group referral (`join_platform`, partner row,
-- 30-day link) is accepted when the invited person FINISHES onboarding. A
-- person who opened the link, created the account with that verified address
-- while the link was live, and left onboarding unfinished lost the referral
-- the day it lapsed: `list_invitations_for_me_v1` and the onboarding
-- suggestions (`list_my_referral_context_v1`) hide a row past `expires_at`,
-- and `accept_invitation_apply_v2` marks it 'expired' instead of accepting.
-- Their onboarding then asked the role question again and dropped the trades
-- the partner had declared. The onboarded-in-time case was repaired once by
-- 20261130210100; this closes the gap for everyone who finishes later.
--
-- THE RULE - `invitation_registered_in_time_v1(invitation)`, true only when
-- ALL hold for the CALLER:
--   * the row is a partner referral: join_platform, external_source_slug set,
--     no organization; status pending or expired; never accepted, revoked or
--     declined; uses left;
--   * it is addressed to the caller's session e-mail AND that address is
--     VERIFIED (session_email_verified_v1 - the existing mailbox-proof
--     boundary; an unverified account still sees nothing);
--   * the caller's account was created BEFORE the referral's expires_at
--     (registered while it was live). An account created before the referral
--     was ISSUED also qualifies, deliberately: that is a partner referring a
--     person who had already started an account and left it unfinished, and
--     the row is addressed to that same VERIFIED address (the e-mail clause
--     above), so it is the addressee's own referral, not a stranger's;
--   * the caller had not finished onboarding while it was live (onboarded_at
--     null, or on/after expires_at) - a person who finished in time had their
--     acceptance moment, and is not offered a lapsed row again. onboarded_at
--     is a server-controlled signal from this migration on: once set, the
--     signed-in user can no longer change or clear it on their own row
--     (trigger trg_profiles_onboarded_at_keep below; it was writable through
--     the own-row UPDATE policy, so clearing it could have revived a lapsed
--     referral). complete_onboarding keeps it with coalesce(onboarded_at,
--     now()), so the trigger never fires on the real path;
--   * REVIVAL WINDOW = 90 days: now() < expires_at + interval '90 days'. A
--     lapsed referral is not revived forever (coordinator recommendation,
--     owner to confirm; the one number to change is that interval literal in
--     invitation_registered_in_time_v1).
-- The referral's own date is never changed (internal-validity rule: invitation
-- links are not re-dated). A token holder who is not the addressee gains
-- nothing: the rule reads the caller's own verified address.
--
-- WHAT CHANGES
--   * list_invitations_for_me_v1(): the 20261027231000 body with the filter
--     `status = 'pending' and expires_at > now()` widened by
--     `or invitation_registered_in_time_v1(i.id)`.
--   * list_my_referral_context_v1(...): the 20261201090000 body with the same
--     widening in its 'pending' branch only.
--   * accept_invitation_by_id_v2(uuid): the production body plus one branch:
--     for a registered-in-time row past its date it makes the SAME three
--     writes accept_invitation_apply_v2 makes for join_platform (acceptance
--     row 'none', use_count/status/accepted_at, audit 'accept_invitation_v2'
--     with "registered_in_time": true and "previous_status"), under FOR UPDATE.
--     Idempotent: a second call answers already_accepted. Every other case
--     goes to accept_invitation_apply_v2 unchanged.
--
--   * profiles: BEFORE UPDATE OF onboarded_at trigger
--     trg_profiles_onboarded_at_keep (function profiles_onboarded_at_keep_v1,
--     SECURITY INVOKER): a set onboarded_at cannot be changed or cleared by
--     the authenticated/anon role unless the caller is_admin(). Owner-role
--     paths (SECURITY DEFINER RPCs, service role) are untouched.
--
-- PRIVILEGES: authenticated EXECUTE on the new predicate; anon/public none.
-- The three re-created functions keep exactly their production grants.
--
-- ROLLBACK: supabase/rollbacks/20261204070000_invitation_registered_in_time_v1.down.sql

begin;

create or replace function public.invitation_registered_in_time_v1(p_invitation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce((
    select true
      from public.invitations i
      join auth.users u on u.id = auth.uid()
      left join public.profiles p on p.id = u.id
     where i.id = p_invitation_id
       and i.invitation_type = 'join_platform'
       and i.external_source_slug is not null
       and i.organization_id is null
       and i.status in ('pending', 'expired')
       and i.accepted_at is null
       and i.revoked_at is null
       and i.declined_at is null
       and i.use_count < i.max_uses
       and i.expires_at is not null
       and lower(i.invited_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
       and public.session_email_verified_v1()
       and u.created_at < i.expires_at
       and (p.onboarded_at is null or p.onboarded_at >= i.expires_at)
       -- REVIVAL WINDOW (90 days; owner to confirm).
       and now() < i.expires_at + interval '90 days'
     limit 1
  ), false);
$$;

revoke all on function public.invitation_registered_in_time_v1(uuid) from public, anon;
grant execute on function public.invitation_registered_in_time_v1(uuid) to authenticated;

-- onboarded_at is set once (server-controlled from here on): the signed-in
-- user cannot change or clear it on their own row.
create or replace function public.profiles_onboarded_at_keep_v1()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if old.onboarded_at is not null
     and new.onboarded_at is distinct from old.onboarded_at
     and current_user in ('authenticated', 'anon')
     and not public.is_admin() then
    raise exception 'onboarded_at is set once' using errcode = '42501';
  end if;
  return new;
end $$;

revoke all on function public.profiles_onboarded_at_keep_v1() from public, anon, authenticated;

drop trigger if exists trg_profiles_onboarded_at_keep on public.profiles;
create trigger trg_profiles_onboarded_at_keep
  before update of onboarded_at on public.profiles
  for each row execute function public.profiles_onboarded_at_keep_v1();

create or replace function public.list_invitations_for_me_v1()
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare
  uid uuid := auth.uid();
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_items jsonb;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if v_email = '' then
    return jsonb_build_object('items', '[]'::jsonb);
  end if;
  if not public.session_email_verified_v1() then
    return jsonb_build_object('items', '[]'::jsonb, 'email_unverified', true);
  end if;
  select coalesce(jsonb_agg(item order by item ->> 'created_at' desc), '[]'::jsonb)
    into v_items
    from (
      select jsonb_build_object(
        'id', i.id,
        'invitation_type', i.invitation_type,
        'personal_message', i.personal_message,
        'proposed_role', i.proposed_role,
        'created_at', i.created_at,
        'expires_at', i.expires_at,
        'relationship_slug', i.relationship_slug,
        'external_source_slug', i.external_source_slug,
        'organization_name', (select coalesce(o.display_name, o.legal_name)
                                from public.organizations o
                               where o.id = i.organization_id),
        'project_title', (select p.title from public.projects p
                           where p.id = i.project_id),
        'inviter_name', (select pr.full_name from public.profiles pr
                          where pr.id = i.inviter_profile_id)
      ) as item
      from public.invitations i
      where lower(i.invited_email) = v_email
        and ((i.status = 'pending' and i.expires_at > now())
             or public.invitation_registered_in_time_v1(i.id))
      order by i.created_at desc
      limit 50
    ) sub;
  return jsonb_build_object('items', v_items);
end $function$;

create or replace function public.list_my_referral_context_v1(
  p_invitation_id uuid        default null,
  p_before        timestamptz default null,
  p_before_id     uuid        default null,
  p_limit         integer     default 20
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  uid     uuid := auth.uid();
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_rows  jsonb;
  v_items jsonb;
  v_next  jsonb := null;
  v_last  jsonb;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  with feed as (
      select a.created_at as ord,
             i.id as inv_id,
             jsonb_build_object(
               'invitation_id', i.id,
               'external_source_slug', i.external_source_slug,
               'state', 'accepted',
               'declared_context', i.declared_context,
               'context_review', coalesce(a.context_review, '{}'::jsonb)
             ) as item
        from public.invitation_acceptances a
        join public.invitations i on i.id = a.invitation_id
       where a.profile_id = uid
         and a.decision = 'accepted'
         and i.external_source_slug is not null
         and i.declared_context is not null
         and (p_invitation_id is null or i.id = p_invitation_id)
      union all
      select i.created_at as ord,
             i.id as inv_id,
             jsonb_build_object(
               'invitation_id', i.id,
               'external_source_slug', i.external_source_slug,
               'state', 'pending',
               'declared_context', i.declared_context,
               'context_review', null
             ) as item
        from public.invitations i
       where v_email <> ''
         and public.session_email_verified_v1()
         and lower(i.invited_email) = v_email
         and ((i.status = 'pending' and i.expires_at > now())
              or public.invitation_registered_in_time_v1(i.id))
         and i.external_source_slug is not null
         and i.declared_context is not null
         and (p_invitation_id is null or i.id = p_invitation_id)
         and not exists (select 1 from public.invitation_acceptances a2
                          where a2.invitation_id = i.id and a2.profile_id = uid)
  ), page as (
      select f.ord, f.inv_id, f.item
        from feed f
       where p_before is null or (f.ord, f.inv_id) < (p_before, p_before_id)
       order by f.ord desc, f.inv_id desc
       limit v_limit + 1
  )
  select coalesce(jsonb_agg(jsonb_build_object('ord', p.ord, 'inv_id', p.inv_id, 'item', p.item)
                            order by p.ord desc, p.inv_id desc), '[]'::jsonb)
    into v_rows
    from page p;

  select coalesce(jsonb_agg(e.value -> 'item' order by e.n), '[]'::jsonb)
    into v_items
    from jsonb_array_elements(v_rows) with ordinality as e(value, n)
   where e.n <= v_limit;

  -- One row beyond the page means there is more: the cursor is the last
  -- row shown.
  if jsonb_array_length(v_rows) > v_limit then
    v_last := v_rows -> (v_limit - 1);
    v_next := jsonb_build_object('before', v_last -> 'ord', 'before_id', v_last -> 'inv_id');
  end if;

  return jsonb_build_object('items', v_items, 'next', v_next);
end $$;

create or replace function public.accept_invitation_by_id_v2(p_invitation_id uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  uid uuid := auth.uid();
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_invited text;
  v_row public.invitations%rowtype;
  v_prior public.invitation_acceptances%rowtype;
  v_uses int;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if not public.session_email_verified_v1() then
    return jsonb_build_object('outcome', 'email_unverified');
  end if;
  select lower(invited_email) into v_invited from public.invitations
   where id = p_invitation_id;
  if not found or v_invited is null or v_email = '' or v_invited <> v_email then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  -- REGISTERED IN TIME (20261204070000): a partner join_platform referral
  -- past its date whose verified addressee created the account while it was
  -- live and finished onboarding only after it lapsed (or not yet). The SAME
  -- writes accept_invitation_apply_v2 makes for join_platform (relationship
  -- 'none', no relationship row), under the same row lock, so a double click
  -- answers already_accepted. Every other case: the shared core, unchanged.
  if public.invitation_registered_in_time_v1(p_invitation_id) then
    select * into v_row from public.invitations
     where id = p_invitation_id
     for update;
    if found and v_row.expires_at <= now()
       and v_row.status in ('pending', 'expired')
       and v_row.accepted_at is null
       and v_row.use_count < v_row.max_uses then
      select * into v_prior from public.invitation_acceptances
       where invitation_id = v_row.id and profile_id = uid;
      if found and v_prior.decision = 'accepted' then
        return jsonb_build_object('outcome', 'already_accepted',
          'relationship', v_prior.relationship, 'relationship_id', v_prior.relationship_id,
          'invitation_type', v_row.invitation_type,
          'organization_id', v_row.organization_id, 'project_id', v_row.project_id,
          'target_request_id', v_row.target_request_id,
          'external_source_slug', v_row.external_source_slug);
      end if;
      insert into public.invitation_acceptances
        (invitation_id, profile_id, decision, relationship, relationship_id)
      values (v_row.id, uid, 'accepted', 'none', null)
      on conflict (invitation_id, profile_id) do update
        set decision = 'accepted', relationship = excluded.relationship,
            relationship_id = excluded.relationship_id, decided_at = now();
      v_uses := v_row.use_count + 1;
      update public.invitations
         set use_count = v_uses,
             status = case when v_uses >= max_uses then 'accepted' else status end,
             accepted_at = case when v_uses >= max_uses then now() else accepted_at end,
             accepted_by_profile_id = case when max_uses = 1 then uid else accepted_by_profile_id end
       where id = v_row.id;
      insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
      values (uid, 'accept_invitation_v2', 'invitations', v_row.id,
        jsonb_build_object('invitation_type', v_row.invitation_type,
          'relationship', 'none', 'relationship_id', null,
          'relationship_slug', null, 'use_count', v_uses, 'max_uses', v_row.max_uses,
          'organization_id', v_row.organization_id, 'project_id', v_row.project_id,
          'target_request_id', v_row.target_request_id,
          'external_source_slug', v_row.external_source_slug,
          'registered_in_time', true, 'previous_status', v_row.status));
      return jsonb_build_object(
        'outcome', 'accepted',
        'relationship', 'none',
        'relationship_id', null,
        'relationship_slug', null,
        'invitation_type', v_row.invitation_type,
        'invitation_id', v_row.id,
        'inviter_profile_id', v_row.inviter_profile_id,
        'organization_id', v_row.organization_id,
        'project_id', v_row.project_id,
        'target_request_id', v_row.target_request_id,
        'external_source_slug', v_row.external_source_slug,
        'has_declared_context', v_row.declared_context is not null
      );
    end if;
  end if;
  return public.accept_invitation_apply_v2(p_invitation_id, uid);
end $function$;

revoke all on function public.accept_invitation_by_id_v2(uuid) from public, anon;
grant execute on function public.accept_invitation_by_id_v2(uuid) to authenticated;
revoke all on function public.list_invitations_for_me_v1() from public, anon;
grant execute on function public.list_invitations_for_me_v1() to authenticated;
revoke all on function public.list_my_referral_context_v1(uuid, timestamptz, uuid, integer) from public, anon;
grant execute on function public.list_my_referral_context_v1(uuid, timestamptz, uuid, integer) to authenticated;

commit;
