-- @human-gate-approved — acknowledgement ONLY that this is an intentional RED
-- change (one SECURITY DEFINER function body replaced). It is NOT the owner's
-- approval: the owner approves and applies.
-- 20261208180000_invitation_revival_stable_identity_v1
--
-- RED tier (needs-human-gate). Replaces ONE body: the registered-in-time
-- rule's core, public.invitation_registered_in_time_core_v1(uuid, boolean),
-- created by 20261204130000 (PR #4003, applied in production). Same
-- signature, language, volatility, SECURITY DEFINER, owner, search_path and
-- ACL (no client grant). No table, column, index, policy, trigger or grant
-- changes; no row is written; nothing is mailed.
--
-- WHY (post-deploy finding D1, 2026-12-08). The rule's Google fallback dated
-- the proof of the invited address with
--   greatest(identity.created_at, identity.updated_at, identity.last_sign_in_at).
-- In production auth.identities.updated_at and last_sign_in_at move on every
-- Google sign-in, and the rule also requires a CURRENT Google sign-in
-- (invitation_mailbox_current_v1). So a historical Gmail registrant who
-- created the account while the referral was live and never finished
-- onboarding lost eligibility at the very sign-in that should have revived
-- it: the fallback could never be true for them.
--
-- THE CHANGE (owner instruction 2026-12-08). The fallback is replaced by a
-- clause dated only by facts a later sign-in does not move. A Google identity
-- dates the invited address by its own created_at when ALL hold:
--   * the account was created on/after the invitation and before its expiry
--     (unchanged clauses: u.created_at >= i.created_at, u.created_at < expires_at);
--   * the Google identity was created on/after the invitation (unchanged) and
--     before the expiry (the date it returns is compared with expires_at);
--   * it is the account's ONLY identity (a second identity of any provider,
--     e-mail included, disqualifies it; such accounts keep the mailbox-proof
--     branch, unchanged);
--   * provider_id = identity_data.sub (provider-bound);
--   * the account's address is the invited address (unchanged clauses) and
--     the identity carries exactly it, verified;
--   * auth.users.email_confirmed_at is set and before the expiry;
--   * the address never changed: no e-mail change pending or recorded on
--     auth.users (email_change, email_change_sent_at, email_change_token_new,
--     email_change_token_current all empty) and profiles.email - written once
--     from auth.users.email when the account was created (handle_new_user),
--     and bound to the session address by trg_profiles_email_binding - is the
--     invited address. (auth.audit_log_entries is empty in production, and no
--     application audit action records an e-mail change: there is no other
--     e-mail-change trail to read.);
--   * the address is Gmail or Googlemail, where Google IS the mailbox.
-- A Workspace hosted-domain (hd) claim is NOT used historically: it lives in
-- identity_data, which every sign-in overwrites, so it cannot show what
-- Google asserted on the day of registration. Workspace keeps the live
-- receipt (invitation_google_verified, recorded while the referral was live)
-- and the mailbox proof from before the expiry, both unchanged.
-- Any doubt -> no revival: the person gets the existing one-time e-mail
-- confirmation path or the partner's renewal. Every other clause of the rule
-- (verified session address, current mailbox, onboarding not finished in
-- time, live sibling first, same partner accepted, retired link, 90-day
-- window, row state) is byte-for-byte unchanged.
--
-- DRIFT GUARD: md5(prosrc) of the replaced body must equal production's
-- (read 2026-12-08). Any drift stops the migration before anything changes.
-- ROLLBACK: supabase/rollbacks/20261208180000_invitation_revival_stable_identity_v1.down.sql
-- restores production's exact body.
-- Apply via Supabase MCP apply_migration after the owner's approval, never
-- `db push`.

begin;
set local lock_timeout = '10s';

do $guard$
begin
  if not exists (
    select 1 from pg_catalog.pg_proc p
     where p.oid = to_regprocedure('public.invitation_registered_in_time_core_v1(uuid,boolean)')
       and md5(p.prosrc) = '3511f895b012d58cc9e0e137b9f0fd4e'
       and p.prosecdef
       and pg_catalog.pg_get_userbyid(p.proowner) = 'postgres') then
    raise exception 'Unexpected definition of public.invitation_registered_in_time_core_v1(uuid,boolean): reconcile 20261208180000 with the deployed body.';
  end if;
  -- The clause reads these auth.users columns; refuse if any is missing.
  if (select count(*) from information_schema.columns
       where table_schema = 'auth' and table_name = 'users'
         and column_name in ('email_confirmed_at', 'email_change', 'email_change_sent_at',
                             'email_change_token_new', 'email_change_token_current')) <> 5 then
    raise exception 'auth.users lacks a column the rule reads: reconcile 20261208180000.';
  end if;
end
$guard$;

create or replace function public.invitation_registered_in_time_core_v1(
  p_invitation_id uuid,
  p_partner_rule boolean)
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
       and i.max_uses = 1
       and i.status in ('pending', 'expired')
       and i.accepted_at is null
       and i.revoked_at is null
       and i.declined_at is null
       and i.use_count < i.max_uses
       and i.expires_at is not null
       and lower(i.invited_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
       -- THE ACCOUNT'S CURRENT ADDRESS TOO (review round 11): a session issued
       -- before an e-mail change still carries the old address in its JWT;
       -- the invitation must be addressed to BOTH the session e-mail and the
       -- account's current auth.users e-mail.
       and lower(trim(i.invited_email)) = lower(trim(coalesce(auth.jwt() ->> 'email', '')))
       and lower(trim(i.invited_email)) = lower(trim(coalesce(u.email, '')))
       and public.session_email_verified_v1()
       and u.created_at < i.expires_at
       -- Both the proof time and the address must be evidenced. A provider's
       -- original creation time cannot date the address returned on a later login.
       and least(
             (select min(v.verified_at)
                from public.email_verifications_v1 v
               where v.profile_id = u.id
                 and v.email = lower(i.invited_email)
                 and v.method = 'mailbox_proof'),
             (select least(
                  -- HISTORICAL GMAIL REGISTRATION (20261208180000): dated ONLY by
                  -- facts a later sign-in never moves. A Google sign-in refreshes
                  -- identity_data, updated_at and last_sign_in_at, so none of them
                  -- dates anything here. The identity's own creation counts when:
                  -- the address is Gmail/Googlemail (Google is the mailbox for it);
                  -- the identity is provider-bound (provider_id = sub), carries the
                  -- address verified, and is the account's ONLY identity; it was
                  -- created while the referral was live (>= the invitation, above,
                  -- and < its expiry, by the comparison below); the account's
                  -- address was confirmed before the expiry and was never changed
                  -- (no e-mail change pending or recorded on auth.users, and the
                  -- address written once at account creation, profiles.email, is
                  -- the invited one). A Workspace hd claim is NOT used here: it is
                  -- read from identity_data, which every sign-in overwrites, so it
                  -- says nothing about the day of registration; Workspace needs the
                  -- live receipt below or a mailbox proof from before the expiry.
                  case when split_part(lower(trim(u.email)), '@', 2) in ('gmail.com', 'googlemail.com')
                             and nullif(trim(ai.provider_id), '') = ai.identity_data ->> 'sub'
                             and lower(trim(ai.identity_data ->> 'email')) = lower(trim(u.email))
                             and ai.identity_data -> 'email_verified' = 'true'::jsonb
                             and u.email_confirmed_at is not null
                             and u.email_confirmed_at < i.expires_at
                             and coalesce(u.email_change, '') = ''
                             and u.email_change_sent_at is null
                             and coalesce(u.email_change_token_new, '') = ''
                             and coalesce(u.email_change_token_current, '') = ''
                             and lower(trim(coalesce(p.email, ''))) = lower(trim(i.invited_email))
                             and not exists (
                                   select 1 from auth.identities k
                                    where k.user_id = u.id and k.id <> ai.id)
                       then ai.created_at end,
                  (select min(a.created_at) from public.audit_logs a
                    where a.entity = 'invitations' and a.action = 'invitation_google_verified'
                      and a.actor_id = u.id and a.entity_id = i.id
                      and a.payload ->> 'identity_id' = ai.id::text
                      and a.payload ->> 'address_digest' =
                          encode(sha256(convert_to(u.id::text || ':' || lower(trim(i.invited_email)), 'UTF8')), 'hex')))
                from auth.identities ai
               where ai.user_id = u.id
                 and u.created_at >= i.created_at
                 and ai.provider = 'google'
                 and ai.created_at >= i.created_at
                 and not exists (
                       select 1 from auth.identities j
                        where j.user_id = ai.user_id and j.id <> ai.id
                          and (j.created_at is null or j.created_at <= ai.created_at)))
           ) < i.expires_at
       and public.invitation_mailbox_current_v1()
       and (p.onboarded_at is null or p.onboarded_at >= i.expires_at)
       -- LIVE FIRST (review round 4): never while a LIVE referral from the
       -- same partner to the same address is pending - that one is the
       -- person's referral and is accepted through its own link.
       and (not coalesce(p_partner_rule, true) or not exists (
             select 1
               from public.invitations o
              where o.id <> i.id
                and o.status = 'pending'
                and o.expires_at > now()
                and lower(o.invited_email) = lower(i.invited_email)
                and o.external_source_slug = i.external_source_slug))
       -- A link the partner renewal RETIRED (resend_invitation_v1 replaced its
       -- token with one nobody holds because another mailed referral to the
       -- address was live: audit result 'link_retired') is never revived.
       and not exists (
             select 1
               from public.audit_logs al
              where al.entity = 'invitations'
                and al.entity_id = i.id
                and al.action = 'resend_invitation_v1'
                and al.payload ->> 'result' = 'link_retired')
       and (not coalesce(p_partner_rule, true) or not exists (
             select 1
               from public.invitation_acceptances a
               join public.invitations s on s.id = a.invitation_id
              where a.profile_id = u.id
                and a.decision = 'accepted'
                and s.id <> i.id
                and s.external_source_slug = i.external_source_slug))
       -- REVIVAL WINDOW (90 days; owner-approved 2026-12-04).
       and now() < i.expires_at + interval '90 days'
     limit 1
  ), false);
$$;

revoke all on function public.invitation_registered_in_time_core_v1(uuid, boolean) from public, anon, authenticated;


commit;
