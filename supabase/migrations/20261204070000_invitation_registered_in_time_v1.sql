-- @human-gate-approved — acknowledgement ONLY that this is an intentional RED
-- change (SECURITY DEFINER functions, grants, an UPDATE inside a function
-- body, a trigger on profiles). It is NOT the owner's approval: draft PR +
-- needs-human-gate; the owner approves and applies.
-- 20261204070000_invitation_registered_in_time_v1
--
-- RED tier (needs-human-gate): adds one SECURITY DEFINER predicate,
-- re-creates five SECURITY DEFINER functions (same signatures, same grants;
-- each guarded by its production md5 before it is replaced)
-- and adds one BEFORE INSERT/UPDATE trigger on profiles (onboarded_at is
-- written only by the onboarding completion path), so that a partner
-- referral stays visible and acceptable to its addressee who REGISTERED IN
-- TIME. No table, column, RLS policy or row changes; nothing is mailed. NOT
-- applied - production apply needs the owner's approval naming the PR. Apply
-- via Supabase MCP apply_migration, never `db push`.
--
-- WHY (registration continuity, 2026-12-04): a partner referral
-- (`join_platform`, partner row, 30-day link) is accepted when the invited
-- person FINISHES onboarding. A person who opened the link, created the
-- account with that verified address while the link was live, and left
-- onboarding unfinished lost the referral the day it lapsed:
-- `list_invitations_for_me_v1` and the onboarding suggestions
-- (`list_my_referral_context_v1`) hide a row past `expires_at`, and
-- `accept_invitation_apply_v2` marks it 'expired' instead of accepting.
-- Their onboarding then asked the role question again and dropped the trades
-- the partner had declared.
--
-- OWNER DECISION (2026-12-04): the 90-day revival limit is approved as a
-- business rule, for eligible invitations only (not a blanket extension).
--
-- THE RULE - `invitation_registered_in_time_v1(invitation)`, true only when
-- ALL hold for the CALLER:
--   * the row is a personal partner referral: join_platform,
--     external_source_slug set, no organization, max_uses = 1; status
--     pending or expired; never accepted, revoked (every security
--     cancellation is a revocation) or declined; its one use unspent;
--   * it is addressed to the caller's session e-mail AND that address is
--     VERIFIED now (session_email_verified_v1 - the existing mailbox-proof
--     boundary; an unverified account sees nothing);
--   * the caller's account was created BEFORE the referral's expires_at
--     (registered while it was live), AND - for EVERY account, whenever it
--     was opened - the account holds a PROOF OF THIS ADDRESS older than the
--     referral's expires_at. The earliest of:
--       - email_verifications_v1.verified_at for the address (insert-once:
--         every writer does `on conflict do nothing`; the mailbox proof);
--       - ONLY for a consumer Google address (@gmail.com / @googlemail.com):
--         the creation of the account's FIRST identity, a Google identity
--         carrying exactly that address, verified (review round 5).
--     The signup (e-mail) identity is NOT a proof (review round 4): it is
--     created at registration, before the address is confirmed, so a person
--     who registered before the lapse and first proved the address after it
--     would otherwise revive the row.
--     A provider identity carries only created_at, and its identity_data
--     e-mail is refreshed at later sign-ins: an identity opened under another
--     address and renamed to the invited one after the lapse must not count.
--     It is therefore proof only where the address cannot have been handed to
--     another account - a consumer Gmail address, which Google never
--     reassigns. A Google Workspace domain (whose admin can rename or reissue
--     a mailbox) and every LinkedIn identity need the mailbox proof instead.
--     TRADE-OFF: a person on such a domain who signed up with the provider
--     and never completed the e-mail proof before the lapse is not revived.
--     Owner-operational risks, outside this rule: an admin changing an account's e-mail, an
--     auto-confirm setting, and a re-run of a verification backfill (which
--     would write verified_at later, never earlier - it can only refuse).
--     Why: an address can change hands. An account opened while the referral
--     was live under ANOTHER address, which proves the invited (reassigned)
--     mailbox only after the lapse, never revives the referral and never
--     sees the declared context (review round 3: the former "account opened
--     after the referral was issued" shortcut admitted exactly that case);
--   * the caller had not finished onboarding while it was live (onboarded_at
--     null, or on/after expires_at) - a person who finished in time had their
--     acceptance moment, and is not offered a lapsed row again;
--   * the caller has accepted NO other referral from the same partner (one
--     partner referring one person twice is one referral; the second is never
--     revived behind the first);
--   * LIVE FIRST: no LIVE referral from the same partner to the same address
--     is pending (that one is accepted through its own link);
--   * its link was not RETIRED by the partner renewal (resend_invitation_v1,
--     audit result 'link_retired': the token was replaced because another
--     mailed referral to the address was live);
--   * REVIVAL WINDOW = 90 days: now() < expires_at + interval '90 days'.
-- The referral's own date is never changed (internal-validity rule: invitation
-- links are not re-dated). A token holder who is not the addressee gains
-- nothing: the rule reads the caller's own verified address.
--
-- onboarded_at IS SERVER-CONTROLLED from this migration on (trigger
-- trg_profiles_onboarded_at_keep): the signed-in user can neither set it
-- (first time, or on insert), change it nor clear it on their own row; the
-- only writer is complete_onboarding (SECURITY DEFINER, owner role,
-- coalesce(onboarded_at, now())). Before, the own-row UPDATE policy let the
-- account write it directly - setting it skipped onboarding, clearing it
-- could revive a lapsed referral. No application path writes it with the
-- user's session (service-role scripts and complete_onboarding run as other
-- roles and are untouched).
--
-- WHAT CHANGES
--   * list_invitations_for_me_v1(): the 20261027231000 body with the filter
--     `status = 'pending' and expires_at > now()` widened by
--     `or invitation_registered_in_time_v1(i.id)`, live rows ordered BEFORE
--     the 50-row cap (a revived row never crowds out a live one), and one more read-only
--     field per item, `same_source_accepted` (the caller already accepted
--     another referral from the same partner). The app never auto-accepts
--     such an item (pickAddressedJoinPlatform); the person still sees it.
--   * list_my_referral_context_v1(...): the 20261201090000 body with the same
--     widening in its 'pending' branch only.
--   * accept_invitation_by_id_v2(uuid): the production body plus one branch:
--     for a registered-in-time row it locks the row (FOR UPDATE), answers
--     already_accepted for a recorded acceptance, RE-CHECKS the rule and the
--     date under the lock, and only then makes the SAME three writes
--     accept_invitation_apply_v2 makes for join_platform (acceptance row
--     'none', use_count/status/accepted_at, audit 'accept_invitation_v2'
--     with "registered_in_time": true and "previous_status"). Two concurrent
--     requests for the same row serialize on the row lock; the second sees
--     the first's acceptance.
--     ONE PARTNER, ONE ACCEPTANCE: before either path, an acceptance of a
--     partner join_platform row by its addressee takes a transaction
--     advisory lock per (caller's profile id, partner slug) - the same key
--     the duplicate check is about (review round 5) - in BOTH doors: the
--     by-id door (above) and the token door (accept_invitation_v2, below).
--     Lock order in both: the advisory lock, then the row lock. Under the
--     lock BOTH doors then answer the same: when the caller already accepted
--     ANOTHER referral from the same partner, the answer is 'already_accepted'
--     (with "same_source_accepted": true) and nothing is written - live link
--     or lapsed, token or id. Two concurrent acceptances of two referrals
--     from the same partner therefore run one after the other, and the second
--     sees the first one's committed acceptance.
--     Every other case goes to accept_invitation_apply_v2 unchanged.
--   * accept_invitation_v2(text) (the token door): the production body plus
--     the same advisory lock and the same sibling answer, taken only when the
--     session is the addressee, before the shared core.
--   * revoke_invitation_v1(uuid): an EXPIRED personal partner referral
--     (join_platform, partner slug, max_uses = 1, its one use unspent, never
--     accepted) may be revoked - it is revivable for 90 days, so a mistaken
--     referral must be withdrawable. Every other expired row keeps the old
--     answer (not_pending). The write is conditional on the same state, so a
--     revoke never overwrites an acceptance that committed first. Same
--     callers as before (inviter, admin, organization authority).
--
-- PRIVILEGES: authenticated EXECUTE on the new predicate; anon/public none.
-- The trigger function is not callable by anon/authenticated. The five
-- re-created functions keep exactly their production grants.
--
-- ROLLBACK: supabase/rollbacks/20261204070000_invitation_registered_in_time_v1.down.sql

begin;

-- BODY GUARD: every function this migration REPLACES must still be exactly
-- the body the rollback restores (md5(prosrc) read from production on
-- 2026-12-04). A drifted definition stops the migration before anything is
-- replaced. accept_invitation_by_id_v2 also accepts the repository's own
-- 20261003151000 body (production's differs from it only by a comment), so a
-- from-scratch replay of the migration chain applies too.
do $guard$
declare
  r record;
begin
  for r in
    select * from (values
      ('public.list_invitations_for_me_v1()',
         array['839f2a25e4cbe2a48bea9d9d2e555f29']),
      ('public.list_my_referral_context_v1(uuid,timestamp with time zone,uuid,integer)',
         array['97be23ed68132171a233ad653c08df77']),
      ('public.accept_invitation_by_id_v2(uuid)',
         array['60ddcd117be7c627a05a0d5b8ec8603d', '1e387cee707dfdbe468fd70b486462cd']),
      ('public.accept_invitation_v2(text)',
         array['92f6a26a658627ed7cfd4ad78ee714d1']),
      ('public.revoke_invitation_v1(uuid)',
         array['1d3957b55e2ae3dbf2d1b64653f3cd1c'])
    ) as v(sig, ok)
  loop
    if not exists (
      select 1 from pg_catalog.pg_proc p
       where p.oid = to_regprocedure(r.sig)
         and md5(p.prosrc) = any (r.ok)) then
      raise exception 'Unexpected definition of %: reconcile 20261204070000 with the deployed body.', r.sig;
    end if;
  end loop;
end
$guard$;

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
       and i.max_uses = 1
       and i.status in ('pending', 'expired')
       and i.accepted_at is null
       and i.revoked_at is null
       and i.declined_at is null
       and i.use_count < i.max_uses
       and i.expires_at is not null
       and lower(i.invited_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
       and public.session_email_verified_v1()
       and u.created_at < i.expires_at
       -- PROOF OF THE INVITED ADDRESS BEFORE THE LAPSE (every account; see
       -- the header). Only two kinds of proof count: the mailbox proof, and
       -- - for a consumer Google address only - the account's first Google
       -- identity. The signup (e-mail) identity is NOT proof: it is created
       -- at registration, before the address is ever confirmed (review round
       -- 4). least() skips nulls; no proof at all -> null -> false.
       and least(
             (select min(v.verified_at)
                from public.email_verifications_v1 v
               where v.profile_id = u.id
                 and v.email = lower(i.invited_email)),
             -- A PROVIDER IDENTITY IS PROOF ONLY WHERE THE ADDRESS CANNOT HAVE
             -- BEEN REASSIGNED (review round 5): auth.identities keeps only
             -- created_at, while its identity_data e-mail is refreshed at
             -- every later sign-in. An identity opened under another address
             -- and renamed to the invited one after the lapse would otherwise
             -- count. So: Google only, the address a consumer @gmail.com /
             -- @googlemail.com mailbox (Google never hands such an address to
             -- another account), the identity carries exactly the invited
             -- address, verified, and it is the account's FIRST identity
             -- (as email_is_verified_v1 trusts it). Every other domain - a
             -- Google Workspace domain, any LinkedIn identity - needs the
             -- mailbox proof (email_verifications_v1) from before the lapse.
             (select min(ai.created_at)
                from auth.identities ai
               where ai.user_id = u.id
                 and ai.provider = 'google'
                 and split_part(lower(i.invited_email), '@', 2) in ('gmail.com', 'googlemail.com')
                 and lower(coalesce(ai.identity_data ->> 'email', '')) = lower(i.invited_email)
                 and (ai.identity_data ->> 'email_verified') = 'true'
                 and not exists (
                       select 1 from auth.identities j
                        where j.user_id = ai.user_id and j.id <> ai.id
                          and j.created_at < ai.created_at))
           ) < i.expires_at
       and (p.onboarded_at is null or p.onboarded_at >= i.expires_at)
       -- LIVE FIRST (review round 4): never while a LIVE referral from the
       -- same partner to the same address is pending - that one is the
       -- person's referral and is accepted through its own link.
       and not exists (
             select 1
               from public.invitations o
              where o.id <> i.id
                and o.status = 'pending'
                and o.expires_at > now()
                and lower(o.invited_email) = lower(i.invited_email)
                and o.external_source_slug = i.external_source_slug)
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
       and not exists (
             select 1
               from public.invitation_acceptances a
               join public.invitations s on s.id = a.invitation_id
              where a.profile_id = u.id
                and a.decision = 'accepted'
                and s.id <> i.id
                and s.external_source_slug = i.external_source_slug)
       -- REVIVAL WINDOW (90 days; owner-approved 2026-12-04).
       and now() < i.expires_at + interval '90 days'
     limit 1
  ), false);
$$;

revoke all on function public.invitation_registered_in_time_v1(uuid) from public, anon;
grant execute on function public.invitation_registered_in_time_v1(uuid) to authenticated;

-- onboarded_at is written only by the completion path: the signed-in user
-- cannot set, change or clear it on their own row (insert or update).
create or replace function public.profiles_onboarded_at_keep_v1()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if current_user in ('authenticated', 'anon') and not public.is_admin() then
    if tg_op = 'INSERT' then
      if new.onboarded_at is not null then
        raise exception 'onboarded_at is set by onboarding only' using errcode = '42501';
      end if;
    elsif new.onboarded_at is distinct from old.onboarded_at then
      raise exception 'onboarded_at is set by onboarding only' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

revoke all on function public.profiles_onboarded_at_keep_v1() from public, anon, authenticated;

drop trigger if exists trg_profiles_onboarded_at_keep on public.profiles;
create trigger trg_profiles_onboarded_at_keep
  before insert or update of onboarded_at on public.profiles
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
                          where pr.id = i.inviter_profile_id),
        -- The caller already accepted ANOTHER referral from this partner:
        -- the app never auto-accepts this one (20261204070000).
        'same_source_accepted', (i.external_source_slug is not null and exists (
                                   select 1
                                     from public.invitation_acceptances a
                                     join public.invitations s on s.id = a.invitation_id
                                    where a.profile_id = uid
                                      and a.decision = 'accepted'
                                      and s.id <> i.id
                                      and s.external_source_slug = i.external_source_slug))
      ) as item
      from public.invitations i
      where lower(i.invited_email) = v_email
        and ((i.status = 'pending' and i.expires_at > now())
             or public.invitation_registered_in_time_v1(i.id))
      -- LIVE rows first, THEN the cap (review round 4): a revived row can
      -- never push a live one out of the 50.
      order by (i.status = 'pending' and i.expires_at > now()) desc, i.created_at desc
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
  v_type text;
  v_slug text;
  v_row public.invitations%rowtype;
  v_prior public.invitation_acceptances%rowtype;
  v_locked boolean := false;
  v_uses int;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if not public.session_email_verified_v1() then
    return jsonb_build_object('outcome', 'email_unverified');
  end if;
  select lower(invited_email), invitation_type, external_source_slug
    into v_invited, v_type, v_slug
    from public.invitations
   where id = p_invitation_id;
  if not found or v_invited is null or v_email = '' or v_invited <> v_email then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  -- ONE PARTNER, ONE ACCEPTANCE (20261204070000, review rounds 3 and 5):
  -- every acceptance of a partner join_platform referral by this addressee
  -- (revived below, or live through the shared core) serializes on one
  -- transaction lock per (caller's profile, partner) - the key the sibling
  -- check below is about. Two referrals from the same partner lock DIFFERENT
  -- rows, so the row lock alone let two concurrent acceptances both pass.
  -- The checks below run AFTER this lock, in a new statement snapshot (READ
  -- COMMITTED), so they see a sibling acceptance the other transaction
  -- committed. Same lock, same answer in the token door (accept_invitation_v2).
  if v_type = 'join_platform' and v_slug is not null then
    perform pg_advisory_xact_lock(
      hashtextextended('invitation_partner_accept:' || uid::text || ':' || v_slug, 0));
    -- The caller already accepted ANOTHER referral from this partner: one
    -- partner referring one person is one referral. Answered as accepted,
    -- nothing written.
    if exists (
         select 1
           from public.invitation_acceptances a
           join public.invitations s on s.id = a.invitation_id
          where a.profile_id = uid
            and a.decision = 'accepted'
            and s.id <> p_invitation_id
            and s.external_source_slug = v_slug)
       and not exists (
         select 1 from public.invitation_acceptances a
          where a.invitation_id = p_invitation_id and a.profile_id = uid
            and a.decision = 'accepted') then
      select * into v_row from public.invitations where id = p_invitation_id;
      return jsonb_build_object('outcome', 'already_accepted',
        'relationship', 'none', 'relationship_id', null,
        'invitation_type', v_row.invitation_type,
        'organization_id', v_row.organization_id, 'project_id', v_row.project_id,
        'target_request_id', v_row.target_request_id,
        'external_source_slug', v_row.external_source_slug,
        'same_source_accepted', true);
    end if;
  end if;
  -- REGISTERED IN TIME (20261204070000): a partner join_platform referral
  -- past its date whose verified addressee created the account while it was
  -- live and finished onboarding only after it lapsed (or not yet). Lock the
  -- row, answer a recorded acceptance, RE-CHECK the rule and the date under
  -- the lock (a concurrent request has committed by now), then the SAME
  -- writes accept_invitation_apply_v2 makes for join_platform (relationship
  -- 'none', no relationship row). Every other case: the shared core,
  -- unchanged.
  if public.invitation_registered_in_time_v1(p_invitation_id) then
    select * into v_row from public.invitations
     where id = p_invitation_id
     for update;
    v_locked := found;
    if v_locked then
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
    end if;
    if v_locked and v_row.expires_at <= now()
       and public.invitation_registered_in_time_v1(v_row.id) then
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

-- THE TOKEN DOOR takes the SAME per-(profile, partner) lock before the shared
-- core (review rounds 4 and 5) and gives the SAME sibling answer as the by-id
-- door: a live acceptance through the link and an acceptance by id of a
-- sibling from the same partner run one after the other, never side by side,
-- and the second one records nothing. Lock order everywhere: this advisory
-- lock, THEN the row lock (accept_invitation_apply_v2 / the revival branch
-- above). Only for the addressee's own session, so a token holder who is not
-- the addressee is answered by the core exactly as before (email_mismatch).
-- Otherwise the production body, unchanged.
create or replace function public.accept_invitation_v2(p_token text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  uid uuid := auth.uid();
  v_id uuid;
  v_invited text;
  v_type text;
  v_slug text;
  v_row public.invitations%rowtype;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  select id, lower(invited_email), invitation_type, external_source_slug
    into v_id, v_invited, v_type, v_slug
    from public.invitations
   where token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex');
  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  if v_type = 'join_platform' and v_slug is not null
     and v_invited is not null and v_invited <> ''
     and v_invited = lower(coalesce(auth.jwt() ->> 'email', '')) then
    perform pg_advisory_xact_lock(
      hashtextextended('invitation_partner_accept:' || uid::text || ':' || v_slug, 0));
    -- The SAME answer as the by-id door: another referral from this partner
    -- already accepted by the caller -> already_accepted, nothing written.
    if exists (
         select 1
           from public.invitation_acceptances a
           join public.invitations s on s.id = a.invitation_id
          where a.profile_id = uid
            and a.decision = 'accepted'
            and s.id <> v_id
            and s.external_source_slug = v_slug)
       and not exists (
         select 1 from public.invitation_acceptances a
          where a.invitation_id = v_id and a.profile_id = uid
            and a.decision = 'accepted') then
      select * into v_row from public.invitations where id = v_id;
      return jsonb_build_object('outcome', 'already_accepted',
        'relationship', 'none', 'relationship_id', null,
        'invitation_type', v_row.invitation_type,
        'organization_id', v_row.organization_id, 'project_id', v_row.project_id,
        'target_request_id', v_row.target_request_id,
        'external_source_slug', v_row.external_source_slug,
        'same_source_accepted', true);
    end if;
  end if;
  return public.accept_invitation_apply_v2(v_id, uid);
end $function$;

-- WITHDRAWING A MISTAKEN REFERRAL DURING THE REVIVAL WINDOW (review rounds 4
-- and 5): an EXPIRED personal partner referral (join_platform, partner slug,
-- max_uses = 1, its one use unspent, never accepted) is still revivable for
-- 90 days, so the people who may revoke it today (the inviter, an admin, the
-- organization's invitation authority - unchanged) may revoke it too. Every
-- other expired row - a partly used organization campaign, a person's own
-- invite - keeps the old answer, not_pending. The write itself is
-- conditional on the same state: a revoke that raced an acceptance which
-- committed first answers not_pending and never turns an accepted row into a
-- revoked one. Otherwise the production body, unchanged.
create or replace function public.revoke_invitation_v1(p_invitation_id uuid)
 returns text
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  uid uuid := auth.uid();
  v_inviter uuid;
  v_status  text;
  v_org     uuid;
  v_revivable boolean;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  select inviter_profile_id, status, organization_id,
         (status = 'expired' and accepted_at is null
          and invitation_type = 'join_platform'
          and external_source_slug is not null
          and max_uses = 1 and use_count = 0)
    into v_inviter, v_status, v_org, v_revivable
    from public.invitations where id = p_invitation_id;
  if not found then return 'not_found'; end if;
  if v_inviter is distinct from uid
     and not public.is_admin()
     and not public.invitation_org_authority_v1(v_org) then
    return 'not_authorized';
  end if;
  if not (v_status = 'pending' or coalesce(v_revivable, false)) then
    return 'not_pending';
  end if;

  update public.invitations
     set status = 'revoked', revoked_at = now()
   where id = p_invitation_id
     and (status = 'pending'
          or (status = 'expired' and accepted_at is null
              and invitation_type = 'join_platform'
              and external_source_slug is not null
              and max_uses = 1 and use_count = 0));
  if not found then return 'not_pending'; end if;

  insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
  values (uid, 'revoke_invitation_v1', 'invitations', p_invitation_id,
    jsonb_build_object('result', 'revoked', 'previous_status', v_status));
  return 'revoked';
end $function$;

revoke all on function public.accept_invitation_by_id_v2(uuid) from public, anon;
grant execute on function public.accept_invitation_by_id_v2(uuid) to authenticated;
revoke all on function public.accept_invitation_v2(text) from public, anon;
grant execute on function public.accept_invitation_v2(text) to authenticated;
revoke all on function public.revoke_invitation_v1(uuid) from public, anon;
grant execute on function public.revoke_invitation_v1(uuid) to authenticated;
revoke all on function public.list_invitations_for_me_v1() from public, anon;
grant execute on function public.list_invitations_for_me_v1() to authenticated;
revoke all on function public.list_my_referral_context_v1(uuid, timestamptz, uuid, integer) from public, anon;
grant execute on function public.list_my_referral_context_v1(uuid, timestamptz, uuid, integer) to authenticated;

commit;
