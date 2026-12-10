-- ROLLBACK for 20261209060000_invitation_revival_stable_identity_v1
-- Restores public.invitation_registered_in_time_core_v1(uuid, boolean) exactly
-- as production has it before the forward migration: the body of
-- 20261204130000_invitation_registered_in_time_v1, md5(prosrc)
-- 3511f895b012d58cc9e0e137b9f0fd4e (read from production 2026-12-08). Same
-- signature, SECURITY DEFINER, search_path and ACL (no client grant).
-- No rows were written by the forward migration; acceptances made under the
-- new clause stay valid acceptances and are not reverted here.

begin;
set local lock_timeout = '10s';

do $guard$
begin
  if to_regprocedure('public.invitation_registered_in_time_core_v1(uuid,boolean)') is null then
    raise exception 'invitation_registered_in_time_core_v1(uuid,boolean) is missing: nothing to roll back to.';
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
                  -- Compatibility for a still-intact provider observation.
                  case when ai.id = public.invitation_google_identity_v1(false)
                             and ai.updated_at is not null and ai.last_sign_in_at is not null
                       then greatest(ai.created_at, ai.updated_at, ai.last_sign_in_at) end,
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


do $check$
begin
  if not exists (
    select 1 from pg_catalog.pg_proc p
     where p.oid = to_regprocedure('public.invitation_registered_in_time_core_v1(uuid,boolean)')
       and md5(p.prosrc) = '3511f895b012d58cc9e0e137b9f0fd4e') then
    raise exception 'Rollback did not restore the production body of invitation_registered_in_time_core_v1.';
  end if;
end
$check$;

commit;
