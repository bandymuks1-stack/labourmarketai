-- @human-gate-approved — acknowledgement ONLY that this is an intentional RED
-- change (SECURITY DEFINER functions, grants, an UPDATE inside a function
-- body, a trigger on profiles). It is NOT the owner's approval: draft PR +
-- needs-human-gate; the owner approves and applies.
-- 20261204130000_invitation_registered_in_time_v1
--
-- RED tier (needs-human-gate): adds two SECURITY DEFINER predicates, one
-- SECURITY DEFINER decline door by id (review round 19), two internal
-- revival steps (accept and decline; no client grant), one internal
-- row-state check (review round 24; no client grant), one internal
-- current-address check (review round 29; no client grant), re-creates six SECURITY DEFINER
-- functions (same grants; the same signatures except three that gain defaulted
-- parameters - the inbox, the onboarding suggestions and the by-id door,
-- review rounds 20, 22 and 23; each guarded by its production md5 before it
-- is replaced)
-- and adds one BEFORE INSERT/UPDATE trigger on profiles (onboarded_at is
-- written only by the onboarding completion path), so that a partner
-- referral stays visible and acceptable to its addressee who REGISTERED IN
-- TIME. One nullable private session field, no new table or RLS policy.
-- The migration sends no mail and performs no historical backfill. NOT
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
-- Owner decision: Google sign-in alone does not prove mailbox control.
-- Gmail and Workspace require a verified, first, provider-bound identity.
-- An ambiguous assertion goes through the existing one-time verification.
-- The two addressed preview doors return only a proof request and row ID
-- until a matching Google session proves its mailbox. CREATE OR REPLACE
-- preserves their grants. The additional body guards for previews and
-- confirmation use the canonical migration bodies and stop on any drift.
-- The private verification store retains the session of that proof. The
-- invitation callback records provider observations in the existing audit
-- chain without creating a global provider or verification entitlement.
--
-- THE RULE - `invitation_registered_in_time_v1(invitation)`, true only when
-- ALL hold for the CALLER:
--   * the row is a personal partner referral: join_platform,
--     external_source_slug set, no organization, max_uses = 1; status
--     pending or expired; never accepted, revoked (every security
--     cancellation is a revocation) or declined; its one use unspent;
--   * it is addressed to the caller's session e-mail AND to the account's
--     CURRENT e-mail (auth.users.email, lower/trim; review round 11 - a
--     session issued before an e-mail change keeps the old claim), AND that
--     address is VERIFIED now (session_email_verified_v1 - the existing
--     mailbox-proof boundary; an unverified account sees nothing);
--   * the caller's account was created BEFORE the referral's expires_at
--     (registered while it was live), AND - for EVERY account, whenever it
--     was opened - the account holds a PROOF OF THIS ADDRESS older than the
--     referral's expires_at. The earliest of:
--       - email_verifications_v1.verified_at for the address, ONLY rows of
--         method 'mailbox_proof'. A repeat proof preserves the earliest
--         genuine time. A social or legacy record is upgraded only at proof.
--       - a Google observation for this address on the account's first
--         identity while this referral was live. A retained provider record
--         qualifies only when the last observation predates expiration.
--         Otherwise the database needs the original live receipt.
--     A later sign-in or mailbox challenge cannot backdate an observation.
--     FAIL-SAFE: LinkedIn and every other provider need the mailbox proof
--     (email_verifications_v1) from before the lapse; their identity is
--     never proof here.
--     TRADE-OFF: a person who signed up with such a provider and never
--     completed the e-mail proof before the lapse is not revived.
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
--   * list_invitations_for_me_v1() -> list_invitations_for_me_v1(
--     p_include_revived boolean default false, p_invitation_id uuid default
--     null) (review round 22): REVIVED ROWS ONLY WHEN ASKED. The
--     zero-argument call - every app deployed before this migration - reads
--     LIVE rows only, exactly the rows it read before (an old app that saw a
--     revived join_platform row beside the live one would find two and lose
--     the live referral's onboarding context). The new app passes
--     p_include_revived = true on every read (each of its surfaces handles a
--     revived row); on a database before this migration it falls back to the
--     zero-argument call. p_invitation_id narrows the SAME read to one row,
--     so a page can tell an invitation past the 50-row cap from one that is
--     gone (review round 22). Re-created like the by-id door below (drop
--     after the md5 and dependency guards; exactly the production ACL: owner
--     and authenticated); the rollback drops the two-argument inbox and
--     restores the zero-argument body. With p_include_revived = true it is
--     the 20261027231000 body with the filter
--     `status = 'pending' and expires_at > now()` widened by
--     `or invitation_registered_in_time_v1(i.id)`, actionable rows (not
--     already answered by the same partner; review round 12), then live rows,
--     ordered BEFORE the 50-row cap (neither an answered nor a revived row
--     crowds out an actionable or live one), and one more read-only
--     field per item, `same_source_accepted` (the caller already accepted
--     another referral from the same partner), and `accept_until` - the last
--     moment it can be accepted, by the database clock: a live row's own
--     date, a revived row's expires_at + 90 days (review round 6). The app never auto-accepts
--     such an item (pickAddressedJoinPlatform); the person still sees it.
--   * list_my_referral_context_v1(uuid, timestamptz, uuid, integer) ->
--     list_my_referral_context_v1(..., p_include_revived boolean default
--     false) (review round 23): the 20261201090000 body with the same
--     widening in its 'pending' branch only, and ONLY WHEN ASKED, exactly as
--     the inbox (round 22). The call without it - every app deployed before
--     this migration - reads the 'pending' branch as before: live rows only
--     (an old onboarding that saw a revived row beside a live one would offer
--     both referrals' trades as one context). The new app passes
--     p_include_revived = true on every read and falls back to the call
--     without it on a database before this migration (PGRST202 / 42883).
--     Re-created like the inbox: dropped after its md5 guard and a dependency
--     guard, exactly the production ACL restored (owner and authenticated);
--     the rollback drops the five-argument function and restores the
--     four-argument body.
--   * accept_invitation_by_id_v2(uuid) -> accept_invitation_by_id_v2(uuid,
--     p_allow_revival boolean default false) (review rounds 20 and 21): the
--     SAME door with one parameter. SAFE BY DEFAULT (review round 21): the
--     one-argument call - every caller of the app deployed before this
--     migration, and the new app's sign-in retry - accepts a LIVE row only,
--     exactly as before: the revival step is not run, and the shared core
--     refuses a lapsed row under its own row lock ('expired'), however
--     recently the caller saw it live. Only an explicit p_allow_revival =
--     true revives - the new app passes it from the surfaces where the
--     person accepts that row themselves (the Network list's Accept, the
--     chat's accept, and onboarding of a not-yet-onboarded account). So
--     either deploy order is safe: an old app on the new database never
--     revives silently, and a new app on the old database falls back to the
--     one-argument call (which never revives there). A new argument list cannot be CREATE OR REPLACEd, so the
--     one-argument function is dropped (after its md5 guard and a dependency
--     guard) and re-created with the parameter, its production grants
--     restored exactly (EXECUTE: owner and authenticated only). The rollback
--     drops the two-argument door and restores the one-argument body.
--     The production body plus one branch:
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
--     ANOTHER referral from the same partner, nothing is written - live link
--     or lapsed, token or id; the row stays as it is. THE ANSWER (review
--     rounds 6 and 23): outcome 'already_accepted' - the code every deployed
--     app already understands (an app deployed before this migration has no
--     translation for a new code, and its onboarding would record a failed
--     acceptance and retry it at every sign-in) - WITH "same_source_accepted":
--     true, which says it was ANOTHER referral from the partner, not this
--     row (review round 6). An acceptance of THIS row ('already_accepted' from
--     the revival step or the shared core) never carries that field. The new
--     app reads the pair as its own notice, same_partner_already_accepted.
--     THE ROW'S OWN STATE FIRST (review round 24): the sibling answer is
--     given only for a row this call could still accept. A row that answers
--     for itself - withdrawn (revoked), declined, used up (accepted), its
--     organization archived, or lapsed and not revivable in this call (past
--     the 90-day window, not a personal partner referral, a retired link,
--     the by-id door without p_allow_revival, or - review round 27 - a row
--     THIS caller did not register in time for) - goes straight to the shared
--     core, which gives the row's own answer (revoked / declined /
--     already_accepted or exhausted / expired), exactly as without a sibling.
--     One internal check, invitation_closed_for_acceptance_v1(uuid, boolean)
--     (no client grant), shared by both doors.
--     No signature changes for it (the token door keeps its one argument). Two concurrent acceptances of two referrals
--     from the same partner therefore run one after the other, and the second
--     sees the first one's committed acceptance.
--     Every other case goes to accept_invitation_apply_v2 unchanged.
--     The revival writes live in ONE internal step,
--     accept_invitation_revival_v1(uuid) (no client grant), shared by both
--     doors (review round 6).
--   * accept_invitation_v2(text) (the token door): the production body plus
--     the same advisory lock, taken only when the session is the addressee;
--     then it locks the row and RE-READS its current token hash (a renewal
--     that replaced the token in between makes the old link answer not_found
--     - it never accepts the renewed row); only then the same sibling answer
--     (review round 12: a retired link answers not_found, never the partner
--     notice), and it runs the same revival step, so a lapsed link the person registered for
--     in time is accepted BY ITS TOKEN (review round 6); else the shared core.
--     AN ADDRESSLESS PARTNER LINK (review round 16): a join_platform row
--     with a partner slug and NO address takes the same lock and gets the
--     same sibling answer - one acceptance per partner, whether the row
--     the caller already accepted, or this one, carries an address or not.
--     An ADDRESSED row opened by someone else is still answered by the
--     core exactly as before (email_mismatch).
--   * decline_invitation_v2(text) (the token door's decline): the
--     production body plus one branch (review round 16): a lapsed row the
--     caller may still accept under the SAME rule
--     (invitation_registered_in_time_v1) may also be declined - the
--     decline is recorded (acceptance row 'declined', status 'declined',
--     declined_at, audit with "registered_in_time": true and
--     "previous_status") instead of answering 'expired'. A declined row is
--     never revivable again (the rule requires declined_at null). Every
--     other case: the production body, unchanged. The decline writes live in
--     ONE internal step, decline_invitation_revival_v1(uuid) (no client
--     grant), shared with the by-id door below (review round 19).
--   * decline_invitation_by_id_v1(uuid) (new, review round 19): the Network
--     list holds no token, so a revived row listed there could only be
--     accepted. This door declines BY ID, and ONLY a row the SAME rule
--     revives (invitation_registered_in_time_v1, through the shared decline
--     step): addressed to the caller's verified session e-mail, locked FOR
--     UPDATE, never an addressless link, never a row the caller accepted.
--     Any other row (a live one, one not revivable) is not declined here and
--     nothing is written: it answers its status (declined / revoked /
--     expired), 'expired' for a lapsed pending row, 'not_found' otherwise.
--   * revoke_invitation_v1(uuid): an EXPIRED personal partner referral
--     (join_platform, partner slug, max_uses = 1, its one use unspent, never
--     accepted) may be revoked WITHIN its 90-day revival window (now() <
--     expires_at + 90 days, the same bound as the rule; review round 8) - it
--     is revivable then, so a mistaken referral must be withdrawable. Every
--     other expired row, and this one after the window, keeps the old answer
--     (not_pending). ONLY A ROW THE RULE COULD REVIVE (review round 29): an
--     ADDRESSED personal partner referral (invited_email set, no
--     organization, never declined or revoked) - an expired ADDRESSLESS
--     partner link is never revived, so it keeps not_pending too. The row is read FOR UPDATE before previous_status is
--     taken for the audit (review round 8). The write is conditional on the same state, so a
--     revoke never overwrites an acceptance that committed first. Same
--     callers as before (inviter, admin, organization authority).
--
--   * invitation_same_source_accepted_v1(uuid) (new, read-only, review round
--     11): the `same_source_accepted` answer for ONE partner join_platform
--     row the caller's session e-mail matches - addressed to it, or with no
--     address (review round 18) - by the SAME helper the token door applies
--     its same-partner rule with (invitation_session_email_matches_v1; review
--     round 20: the read and the acceptance agree on whom the rule covers);
--     the list's field calls it (one definition).
--   * invitation_account_email_current_v1() (new, internal, review round
--     29; no client grant): the session e-mail is the account's CURRENT
--     e-mail (auth.users.email, lower/trim). For an ADDRESSED partner row the
--     same-partner read above, the by-id door and the token door ask it
--     before any answer: a session issued before an e-mail change carries
--     the old address in its JWT, and is never answered as that address
--     (the read is false; the by-id door answers not_found, the token door
--     email_mismatch; nothing is written) - the same current-address rule
--     invitation_registered_in_time_v1 applies since review round 11. The
--     inbox (every call, by id or not), the onboarding suggestions' pending
--     rows, the by-id door for EVERY invitation, and the token accept and
--     decline doors for EVERY addressed invitation ask it too (review round
--     30): one identity rule on every path - session e-mail = the account's
--     current e-mail = the invited address. A session from before an e-mail
--     change gets no row, not_found (by id) or email_mismatch (token).
--
-- INDEXES (additive, review round 17): the inbox and the onboarding
-- suggestions now read expired rows too, so the pending-only address index
-- no longer covers them. Two new indexes:
--   * invitations_invited_email_open_idx - lower(invited_email) for rows in
--     status pending or expired (both list queries name that status set);
--   * audit_logs_invitation_link_retired_idx - entity_id of the partner
--     renewal's 'link_retired' audit rows (the rule's retired-link check).
-- Plain CREATE INDEX IF NOT EXISTS (inside the migration's transaction); the
-- rollback drops both.
-- @plan-cache-proof: scripts/db-proof/plan-cache-probe.sql, auto + force_generic_plan, scratch PG16, 10 calls per address on one connection through list_invitations_for_me_v1 + list_my_referral_context_v1 (no rows, few rows, a 300-row stress address), worst call in the PR description
--
-- PRIVILEGES: authenticated EXECUTE on the two new read-only predicates and
-- on the new decline door by id (decline_invitation_by_id_v1); anon/public
-- none. The trigger function and the two revival steps are not callable by
-- anon/authenticated. The six
-- re-created functions keep exactly their production grants (the by-id door,
-- re-created with its new parameter, gets exactly the one-argument door's
-- production ACL: owner and authenticated; so does the inbox, re-created
-- with its two new parameters, and the onboarding suggestions, re-created
-- with p_include_revived).
--
-- ROLLBACK: supabase/rollbacks/20261204130000_invitation_registered_in_time_v1.down.sql

begin;

set local lock_timeout = '10s';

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
      ('public.confirm_my_email_v1()', array['1992e335ff95e3090e32e2d815df8c54']),
      -- The two previews: production's body (read 2026-12-08) is the
      -- rollback's body without its comment lines; the second is the
      -- repository body with comments (from-scratch replay).
      ('public.get_invitation_preview_v1(text)',
         array['8ee57c48f189e5ba21c707c1b9dd788f', '4e58675ae925997f46adc180e0c08d39']),
      ('public.get_invitation_preview_v2(text)',
         array['0b50ab01392144c12d9df8ab7d927fe6', '0c3542fa0854b911f6715297b9d77fd1']),
      ('public.list_invitations_for_me_v1()',
         array['839f2a25e4cbe2a48bea9d9d2e555f29']),
      ('public.list_my_referral_context_v1(uuid,timestamp with time zone,uuid,integer)',
         array['97be23ed68132171a233ad653c08df77']),
      ('public.accept_invitation_by_id_v2(uuid)',
         array['60ddcd117be7c627a05a0d5b8ec8603d', '1e387cee707dfdbe468fd70b486462cd']),
      ('public.accept_invitation_v2(text)',
         array['92f6a26a658627ed7cfd4ad78ee714d1']),
      ('public.revoke_invitation_v1(uuid)',
         array['1d3957b55e2ae3dbf2d1b64653f3cd1c']),
      -- production's body; the second is the repository's 20261003151100
      -- body, which differs from it only by a comment (from-scratch replay).
      ('public.decline_invitation_v2(text)',
         array['ff419d8d931e4e1f03905e6aba11a31a', 'c152e246a2a0dbe0769693f180e8b935'])
    ) as v(sig, ok)
  loop
    if not exists (
      select 1 from pg_catalog.pg_proc p
       where p.oid = to_regprocedure(r.sig)
         and md5(p.prosrc) = any (r.ok)) then
      raise exception 'Unexpected definition of %: reconcile 20261204130000 with the deployed body.', r.sig;
    end if;
  end loop;
end
$guard$;

-- INDEXES (additive; see the header).
create index if not exists invitations_invited_email_open_idx
  on public.invitations (lower(invited_email))
  where status in ('pending', 'expired');

create index if not exists audit_logs_invitation_link_retired_idx
  on public.audit_logs (entity_id)
  where entity = 'invitations'
    and action = 'resend_invitation_v1'
    and (payload ->> 'result') = 'link_retired';

-- Invitation proof reuses the private email boundary and the existing
-- verification request. A new confirmation binds this address to the
-- verified session without moving the first genuine mailbox proof in time.
alter table public.email_verifications_v1
  add column if not exists invitation_proof_session uuid;

-- Google is authoritative for Gmail and for a signed hosted-domain claim.
-- Both require the provider's own subject, the current address and a unique
-- first identity. Supabase stores Google's hd under custom_claims.
-- A session can rely on Google directly only on a matching, recent OAuth
-- sign-in. If correlation is ambiguous the existing email challenge is used.
create or replace function public.invitation_google_identity_v1(p_current boolean)
returns uuid
language sql stable security definer
set search_path = public, pg_temp
as $$
  select ai.id
    from auth.users u
    join auth.identities ai on ai.user_id = u.id
   where u.id = auth.uid()
     and nullif(lower(trim(u.email)), '') = lower(trim(auth.jwt() ->> 'email'))
     and ai.provider = 'google'
     and nullif(trim(ai.provider_id), '') = ai.identity_data ->> 'sub'
     and lower(trim(ai.identity_data ->> 'email')) = lower(trim(u.email))
     and ai.identity_data -> 'email_verified' = 'true'::jsonb
     and (lower(trim(u.email)) like '%@gmail.com'
          or (jsonb_typeof(ai.identity_data #> '{custom_claims,hd}') = 'string'
              and nullif(trim(ai.identity_data #>> '{custom_claims,hd}'), '') is not null))
     and not exists (
       select 1 from auth.identities j
        where j.user_id = ai.user_id and j.id <> ai.id
          and (j.created_at is null or j.created_at <= ai.created_at
               or (p_current and j.provider <> 'email')))
     and ai.created_at is not null
     and (not p_current or (
       nullif(auth.jwt() ->> 'session_id', '') is not null
       and ai.last_sign_in_at between statement_timestamp() - interval '1 hour' and statement_timestamp()
       and exists (
         select 1
           from jsonb_array_elements(case when jsonb_typeof(auth.jwt() -> 'amr') = 'array'
                                      then auth.jwt() -> 'amr' else '[]'::jsonb end) a
          where a ->> 'method' = 'oauth'
            and case when a ->> 'timestamp' ~ '^[0-9]{1,11}$'
                     then to_timestamp((a ->> 'timestamp')::double precision)
                          between date_trunc('second',ai.last_sign_in_at)
                              and least(ai.last_sign_in_at + interval '5 minutes', statement_timestamp())
                     else false end)))
   limit 1;
$$;
revoke all on function public.invitation_google_identity_v1(boolean) from public, anon, authenticated;

-- An existing non-Google session keeps its normal verification rules.
-- For a Google account, a current OAuth assertion or this session's actual
-- mailbox confirmation is required even if a legacy row says "verified".
create or replace function public.invitation_mailbox_current_v1()
returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from auth.users u
     where u.id = auth.uid()
       and nullif(lower(trim(u.email)), '') = lower(trim(auth.jwt() ->> 'email'))
       and (not exists (select 1 from auth.identities g where g.user_id = u.id and g.provider = 'google')
            or public.invitation_google_identity_v1(true) is not null
            or exists (
              select 1 from public.email_verifications_v1 v
               where v.profile_id = u.id and v.email = lower(trim(u.email))
                 and v.method = 'mailbox_proof'
                 and v.invitation_proof_session::text = auth.jwt() ->> 'session_id')));
$$;
revoke all on function public.invitation_mailbox_current_v1() from public, anon, authenticated;

-- The zero-argument request keeps its existing behavior for all other flows.
-- An explicit invitation challenge can re-prove a social/legacy address.
create or replace function public.request_email_verification_v1(p_invitation boolean)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_email text;
begin
  if p_invitation is not true then return public.request_email_verification_v1(); end if;
  if auth.uid() is null then raise exception 'Not authenticated' using errcode = '42501'; end if;
  select nullif(lower(trim(email)), '') into v_email from auth.users where id = auth.uid();
  if v_email is null or v_email is distinct from lower(trim(auth.jwt() ->> 'email')) then
    return jsonb_build_object('outcome', 'no_email');
  end if;
  if public.invitation_mailbox_current_v1() then return public.request_email_verification_v1(); end if;
  insert into public.email_verification_requests_v1 (profile_id, email, requested_at)
    values (auth.uid(), v_email, clock_timestamp())
    on conflict (profile_id) do update set email = excluded.email, requested_at = excluded.requested_at;
  return jsonb_build_object('outcome', 'requested', 'email', v_email);
end;
$$;
revoke all on function public.request_email_verification_v1(boolean) from public, anon;
grant execute on function public.request_email_verification_v1(boolean) to authenticated;

-- Capture a time-bound provider observation only for an existing live
-- referral. The caller supplies no email, identity, invitation or timestamp.
-- A receipt never changes the general verification state of an account.
create index if not exists audit_logs_invitation_google_proof_idx
  on public.audit_logs (actor_id, entity_id, created_at)
  where entity = 'invitations' and action = 'invitation_google_verified';

create or replace function public.confirm_my_email_v1(p_invitation_google boolean)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_identity uuid;
begin
  if p_invitation_google is not true then return public.confirm_my_email_v1(); end if;
  v_identity := public.invitation_google_identity_v1(true);
  if v_identity is not null then
    insert into public.audit_logs (actor_id, action, entity, entity_id, payload, created_at)
    select u.id, 'invitation_google_verified', 'invitations', i.id,
           jsonb_build_object('identity_id', v_identity, 'address_digest',
             encode(sha256(convert_to(u.id::text || ':' || lower(trim(u.email)), 'UTF8')), 'hex')),
           clock_timestamp()
      from auth.users u
      join public.invitations i on lower(i.invited_email) = lower(trim(u.email))
     where u.id = auth.uid() and u.created_at >= i.created_at
       and lower(trim(u.email)) = lower(trim(auth.jwt() ->> 'email'))
       and i.status = 'pending' and i.expires_at > clock_timestamp()
       and i.invitation_type = 'join_platform' and i.external_source_slug is not null
       and i.organization_id is null and i.max_uses = 1
       and not exists (
         select 1 from public.audit_logs a
          where a.entity = 'invitations' and a.action = 'invitation_google_verified'
            and a.actor_id = u.id and a.entity_id = i.id
            and a.payload ->> 'identity_id' = v_identity::text);
  end if;
  -- No invitation existence, identity or outcome is disclosed.
  return jsonb_build_object('outcome', 'checked');
end;
$$;
revoke all on function public.confirm_my_email_v1(boolean) from public, anon;
grant execute on function public.confirm_my_email_v1(boolean) to authenticated;

create or replace function public.confirm_my_email_v1()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_jwt_email text := lower(nullif(trim(coalesce(auth.jwt() ->> 'email', '')), ''));
  v_live text;
  v_confirmed_at timestamptz;
  v_req public.email_verification_requests_v1%rowtype;
  v_amr jsonb := auth.jwt() -> 'amr';
  v_proof_at timestamptz;
  v_signup_at timestamptz;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  select lower(nullif(trim(u.email), '')), u.email_confirmed_at
    into v_live, v_confirmed_at
    from auth.users u where u.id = v_uid;
  if v_live is null or v_jwt_email is null or v_live <> v_jwt_email then
    return jsonb_build_object('outcome', 'email_changed');
  end if;
  -- Verification of a provider account is distinct from a requested proof
  -- of the current mailbox. Serialize consumers of the same request.
  select * into v_req from public.email_verification_requests_v1 where profile_id = v_uid for update;
  if public.email_is_verified_v1(v_uid, v_live)
     and (v_req.profile_id is null or v_req.email <> v_live or v_req.requested_at < now() - interval '1 hour') then
    return jsonb_build_object('outcome', 'already_verified');
  end if;
  -- OWNER DECISION 2026-12-01: the session was minted by verifying the mailed
  -- SIGNUP CONFIRMATION link ('email/signup' in the signed amr claim).
  if v_req.profile_id is null and v_amr is not null and jsonb_typeof(v_amr) = 'array' and v_confirmed_at is not null then
    select max(to_timestamp((e ->> 'timestamp')::double precision)) into v_signup_at
      from jsonb_array_elements(v_amr) e
     where jsonb_typeof(e) = 'object'
       and (e ->> 'method') = 'email/signup'
       and (e ->> 'timestamp') ~ '^[0-9]+$';
    if v_signup_at is not null
       and v_signup_at >= now() - interval '1 hour'
       and v_signup_at >= v_confirmed_at - interval '1 minute' then
      insert into public.email_verifications_v1 as existing
        (profile_id, email, method, verified_at, invitation_proof_session)
      values (v_uid, v_live, 'mailbox_proof', clock_timestamp(),
              nullif(auth.jwt() ->> 'session_id', '')::uuid)
      on conflict (profile_id, email) do update
        set method = 'mailbox_proof',
            verified_at = case when existing.method = 'mailbox_proof'
                          then least(existing.verified_at, excluded.verified_at)
                          else excluded.verified_at end,
            invitation_proof_session = excluded.invitation_proof_session;
      delete from public.email_verification_requests_v1 where profile_id = v_uid;
      insert into public.audit_logs (actor_id, action, entity, payload)
      values (v_uid, 'email_verified', 'email_verifications_v1',
              jsonb_build_object('method', 'mailbox_proof', 'proof', 'signup_confirmation'));
      return jsonb_build_object('outcome', 'verified', 'email', v_live);
    end if;
  end if;
  if v_req.profile_id is null or v_req.requested_at < now() - interval '1 hour' then
    return jsonb_build_object('outcome', 'no_request');
  end if;
  if v_req.email <> v_live then
    return jsonb_build_object('outcome', 'email_changed');
  end if;
  if v_amr is null or jsonb_typeof(v_amr) <> 'array' then
    return jsonb_build_object('outcome', 'no_proof');
  end if;
  select max(to_timestamp((e ->> 'timestamp')::double precision)) into v_proof_at
    from jsonb_array_elements(v_amr) e
   where jsonb_typeof(e) = 'object'
     and (e ->> 'method') in ('otp', 'magiclink')
     and (e ->> 'timestamp') ~ '^[0-9]+$';
  if v_proof_at is null
     or v_proof_at < date_trunc('second', v_req.requested_at)
     or v_proof_at > clock_timestamp()
     or v_proof_at < now() - interval '1 hour' then
    return jsonb_build_object('outcome', 'no_proof');
  end if;
  -- Auth serializes AMR updated_at to whole seconds. Resolve only the
  -- ambiguous fraction against the same account, signed session and method.
  -- A request later in that second still needs its own subsequent proof.
  if v_proof_at < v_req.requested_at and not exists (
    select 1
      from auth.sessions s
      join auth.mfa_amr_claims a on a.session_id = s.id
     where s.id = nullif(auth.jwt() ->> 'session_id', '')::uuid
       and s.user_id = v_uid
       and a.authentication_method in ('otp', 'magiclink')
       and a.updated_at >= v_req.requested_at and a.updated_at <= clock_timestamp()
       and date_trunc('second', a.updated_at) = v_proof_at
       and exists (
         select 1 from jsonb_array_elements(v_amr) e
          where e ->> 'method' = a.authentication_method
            and e ->> 'timestamp' = extract(epoch from v_proof_at)::bigint::text)
  ) then
    return jsonb_build_object('outcome', 'no_proof');
  end if;
  insert into public.email_verifications_v1 as existing
        (profile_id, email, method, verified_at, invitation_proof_session)
      values (v_uid, v_live, 'mailbox_proof', clock_timestamp(),
              nullif(auth.jwt() ->> 'session_id', '')::uuid)
      on conflict (profile_id, email) do update
        set method = 'mailbox_proof',
            verified_at = case when existing.method = 'mailbox_proof'
                          then least(existing.verified_at, excluded.verified_at)
                          else excluded.verified_at end,
            invitation_proof_session = excluded.invitation_proof_session;
  delete from public.email_verification_requests_v1 where profile_id = v_uid;
  insert into public.audit_logs (actor_id, action, entity, payload)
  values (v_uid, 'email_verified', 'email_verifications_v1',
          jsonb_build_object('method', 'mailbox_proof'));
  return jsonb_build_object('outcome', 'verified', 'email', v_live);
end $$;

revoke all on function public.confirm_my_email_v1() from public, anon;
grant execute on function public.confirm_my_email_v1() to authenticated;

-- THE RULE'S ONE BODY (review round 27): invitation_registered_in_time_v1
-- below is this with p_partner_rule true. With p_partner_rule false the two
-- clauses about the partner's OTHER referrals (one still live, one already
-- accepted) are left out, so invitation_closed_for_acceptance_v1 can ask
-- "did THIS caller register in time for this lapsed row" and still give the
-- sibling answer instead of "expired". NOT callable by any client role (no
-- grant).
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

create or replace function public.invitation_registered_in_time_v1(p_invitation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select public.invitation_registered_in_time_core_v1(p_invitation_id, true);
$$;

revoke all on function public.invitation_registered_in_time_v1(uuid) from public, anon;
grant execute on function public.invitation_registered_in_time_v1(uuid) to authenticated;

-- THE SESSION E-MAIL IS THE ACCOUNT'S CURRENT E-MAIL (review round 29):
-- auth.users.email equals the JWT e-mail (lower/trim, both non-empty). A
-- session issued before an e-mail change still carries the OLD address; the
-- same-partner read and both acceptance doors ask this before answering an
-- ADDRESSED partner row, as invitation_registered_in_time_core_v1 does
-- (review round 11). Internal: NOT callable by any client role (no grant).
create or replace function public.invitation_account_email_current_v1()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce((
    select true
      from auth.users u
     where u.id = auth.uid()
       and nullif(lower(trim(coalesce(u.email, ''))), '') is not null
       and lower(trim(coalesce(u.email, '')))
           = lower(trim(coalesce(auth.jwt() ->> 'email', '')))
     limit 1
  ), false);
$$;

revoke all on function public.invitation_account_email_current_v1() from public, anon, authenticated;

-- Existing token previews. CREATE OR REPLACE preserves the existing grants.
create or replace function public.get_invitation_preview_v1(p_token text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  uid uuid := auth.uid();
  v_row public.invitations%rowtype;
  v_org_name text;
  v_project_title text;
  v_inviter_name text;
  v_status text;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  select * into v_row from public.invitations
   where token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex');
  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  v_status := case
    when v_row.status = 'pending' and v_row.expires_at <= now() then 'expired'
    else v_row.status
  end;

  select coalesce(display_name, legal_name) into v_org_name
    from public.organizations where id = v_row.organization_id;
  select title into v_project_title
    from public.projects where id = v_row.project_id;
  select coalesce(full_name, 'LabourMarket.ai') into v_inviter_name
    from public.profiles where id = v_row.inviter_profile_id;

  if not public.invitation_session_email_matches_v1(v_row.invited_email) then
    -- Addressed to someone else: the minimal public shape plus a MASKED
    -- addressee hint. No full address, no invited name, no personal message,
    -- no declared context, no demand detail.
    return jsonb_build_object(
      'outcome', 'email_mismatch',
      'invitation_type', v_row.invitation_type,
      'status', v_status,
      'organization_name', v_org_name,
      'project_title', v_project_title,
      'inviter_name', v_inviter_name,
      'relationship_slug', v_row.relationship_slug,
      'expires_at', v_row.expires_at,
      'invited_email_hint', public.invitation_mask_email_v1(v_row.invited_email));
  end if;
  -- The signed-in preview is the same token door used during onboarding.
  -- Check a matching addressed Google session before returning any details.
  -- A shared link, a different addressee and an ordinary token keep their
  -- existing contract. A stale signed-in address reveals no invitation ID.
  if nullif(trim(v_row.invited_email), '') is not null then
    if not public.invitation_account_email_current_v1() then
      return jsonb_build_object('outcome', 'not_found');
    end if;
    if not public.invitation_mailbox_current_v1() then
      return jsonb_build_object('outcome', 'email_unverified', 'invitation_id', v_row.id);
    end if;
  end if;

  return jsonb_build_object(
    'outcome', 'ok',
    'invitation_type', v_row.invitation_type,
    'status', v_status,
    'invited_email', v_row.invited_email,
    'invited_name', v_row.invited_name,
    'proposed_role', v_row.proposed_role,
    'personal_message', v_row.personal_message,
    'expires_at', v_row.expires_at,
    'organization_name', v_org_name,
    'project_title', v_project_title,
    'inviter_name', v_inviter_name,
    -- NEW 20260827200000. NULL for every pre-existing invitation.
    'relationship_slug', v_row.relationship_slug
  );
end $function$;

create or replace function public.get_invitation_preview_v2(p_token text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  uid uuid := auth.uid();
  v_row public.invitations%rowtype;
  v_org_name text;
  v_project_title text;
  v_inviter_name text;
  v_status text;
  v_demand_role text;
  v_demand_country text;
  v_demand_org uuid;
  v_my_decision text;
  v_my_review jsonb;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  select * into v_row from public.invitations
   where token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex');
  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  v_status := case
    when v_row.status = 'pending' and v_row.expires_at <= now() then 'expired'
    else v_row.status
  end;

  select coalesce(display_name, legal_name) into v_org_name
    from public.organizations where id = v_row.organization_id;
  select title into v_project_title
    from public.projects where id = v_row.project_id;
  select coalesce(full_name, 'LabourMarket.ai') into v_inviter_name
    from public.profiles where id = v_row.inviter_profile_id;
  if not public.invitation_session_email_matches_v1(v_row.invited_email) then
    -- Addressed to someone else: the minimal public shape plus a MASKED
    -- addressee hint. No full address, no invited name, no personal message,
    -- no declared context, no demand detail.
    return jsonb_build_object(
      'outcome', 'email_mismatch',
      'invitation_type', v_row.invitation_type,
      'status', v_status,
      'organization_name', v_org_name,
      'project_title', v_project_title,
      'inviter_name', case when v_row.inviter_profile_id is null then null else v_inviter_name end,
      'relationship_slug', v_row.relationship_slug,
      'expires_at', v_row.expires_at,
      'invited_email_hint', public.invitation_mask_email_v1(v_row.invited_email));
  end if;
  -- The signed-in preview is the same token door used during onboarding.
  -- Check a matching addressed Google session before returning any details.
  -- A shared link, a different addressee and an ordinary token keep their
  -- existing contract. A stale signed-in address reveals no invitation ID.
  if nullif(trim(v_row.invited_email), '') is not null then
    if not public.invitation_account_email_current_v1() then
      return jsonb_build_object('outcome', 'not_found');
    end if;
    if not public.invitation_mailbox_current_v1() then
      return jsonb_build_object('outcome', 'email_unverified', 'invitation_id', v_row.id);
    end if;
  end if;
  if v_row.target_request_id is not null then
    -- CORRECTED: the table's column is role_or_work_type (role_text is the
    -- worker-board RPC's projection name and does not exist here).
    select role_or_work_type, country, organization_id
      into v_demand_role, v_demand_country, v_demand_org
      from public.customer_requests where id = v_row.target_request_id;
    if v_org_name is null and v_demand_org is not null then
      select coalesce(display_name, legal_name) into v_org_name
        from public.organizations where id = v_demand_org;
    end if;
  end if;
  select decision, context_review into v_my_decision, v_my_review
    from public.invitation_acceptances
   where invitation_id = v_row.id and profile_id = uid;

  return jsonb_build_object(
    'outcome', 'ok',
    'invitation_id', v_row.id,
    'invitation_type', v_row.invitation_type,
    'status', v_status,
    'invited_email', v_row.invited_email,
    'invited_name', v_row.invited_name,
    'proposed_role', v_row.proposed_role,
    'personal_message', v_row.personal_message,
    'expires_at', v_row.expires_at,
    'organization_name', v_org_name,
    'project_title', v_project_title,
    'inviter_name', case when v_row.inviter_profile_id is null then null else v_inviter_name end,
    'relationship_slug', v_row.relationship_slug,
    'max_uses', v_row.max_uses,
    'use_count', v_row.use_count,
    'campaign_label', v_row.campaign_label,
    'demand_role_text', v_demand_role,
    'demand_country', v_demand_country,
    'external_source_slug', v_row.external_source_slug,
    'my_decision', v_my_decision,
    'has_declared_context', v_row.declared_context is not null,
    'declared_context', case when v_my_decision = 'accepted' then v_row.declared_context else null end,
    'context_review', case when v_my_decision = 'accepted' then coalesce(v_my_review, '{}'::jsonb) else null end
  );
end $function$;

-- Restate the original preview restrictions on a clean database reset.
-- Existing authenticated EXECUTE grants survive CREATE OR REPLACE.
revoke all on function public.get_invitation_preview_v1(text) from public, anon;
revoke all on function public.get_invitation_preview_v2(text) from public, anon;

-- ANSWERED BY THE SAME PARTNER, FOR ONE ROW (review round 11): the caller
-- already accepted ANOTHER referral from the partner of this invitation. The
-- one definition behind list_invitations_for_me_v1 `same_source_accepted`,
-- and asked for ONE id by the invitation page (a row past the list's 50-row
-- cap is never assumed unanswered). Read-only; false unless the invitation
-- is a partner join_platform row the caller's session e-mail matches -
-- addressed to it, or with NO address (review round 18) - by
-- invitation_session_email_matches_v1, the SAME helper and the SAME rule the
-- token door (accept_invitation_v2) applies the same-partner answer with
-- (review round 20: a verified-only read let a matching, not yet verified
-- session be offered Accept the token door then refused). The by-id door
-- answers an unverified session 'email_unverified' before any of this.
-- THE CURRENT ADDRESS TOO (review round 29): an ADDRESSED row is answered
-- only when the session e-mail is also the account's current e-mail
-- (invitation_account_email_current_v1); a session from before an e-mail
-- change reads false, as both doors refuse it.
create or replace function public.invitation_same_source_accepted_v1(p_invitation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce((
    select true
      from public.invitations i
     where i.id = p_invitation_id
       and i.external_source_slug is not null
       and i.invitation_type = 'join_platform'
       and auth.uid() is not null
       and public.invitation_session_email_matches_v1(i.invited_email)
       and (nullif(trim(coalesce(i.invited_email, '')), '') is null
            or (public.invitation_account_email_current_v1() and public.invitation_mailbox_current_v1()))
       and exists (
             select 1
               from public.invitation_acceptances a
               join public.invitations s on s.id = a.invitation_id
              where a.profile_id = auth.uid()
                and a.decision = 'accepted'
                and s.id <> i.id
                and s.external_source_slug = i.external_source_slug)
     limit 1
  ), false);
$$;

revoke all on function public.invitation_same_source_accepted_v1(uuid) from public, anon;
grant execute on function public.invitation_same_source_accepted_v1(uuid) to authenticated;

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

-- THE INBOX GAINS p_include_revived AND p_invitation_id (review round 22;
-- see the header). Its zero-argument body was md5-guarded above; nothing may
-- depend on it.
do $$
begin
  if (select count(*) from pg_depend d
        join pg_proc p on p.oid = d.refobjid
       where p.oid = 'public.list_invitations_for_me_v1()'::regprocedure
         and d.deptype = 'n') > 0 then
    raise exception 'list_invitations_for_me_v1() has dependants; refusing to drop';
  end if;
end $$;

drop function if exists public.list_invitations_for_me_v1();

create or replace function public.list_invitations_for_me_v1(
  p_include_revived boolean default false,
  p_invitation_id   uuid    default null)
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
  -- ONLY FOR THE CURRENT ADDRESS (review round 30): a session issued before
  -- an e-mail change carries the old address in its JWT. It is answered
  -- nothing - no row by id, live or revived, and no list - so no private
  -- message or inviter detail of an invitation to the old address is shown.
  if not public.invitation_account_email_current_v1() then
    return jsonb_build_object('items', '[]'::jsonb);
  end if;
  if not public.invitation_mailbox_current_v1() then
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
        -- the app never auto-accepts this one (20261204130000). One
        -- definition: invitation_same_source_accepted_v1.
        'same_source_accepted', ans.answered,
        -- The LAST day it can be accepted, decided HERE, by the database
        -- clock (review round 6): a live row's own date; a row listed only
        -- because it is registered in time (it is past its date), the end of
        -- its 90-day revival window. The client never computes it.
        'accept_until', case when i.status = 'pending' and i.expires_at > now()
                             then i.expires_at
                             else i.expires_at + interval '90 days' end
      ) as item
      from public.invitations i
      cross join lateral (
        select public.invitation_same_source_accepted_v1(i.id) as answered
      ) ans
      where lower(i.invited_email) = v_email
        -- Only these two states can qualify; naming them lets the partial
        -- address index serve the query (review round 17).
        and i.status in ('pending', 'expired')
        and ((i.status = 'pending' and i.expires_at > now())
             -- A REVIVED row only when the caller asks (review round 22):
             -- the zero-argument call - every app deployed before this
             -- migration - reads live rows only, exactly as before.
             or (coalesce(p_include_revived, false)
                 and public.invitation_registered_in_time_v1(i.id)))
        -- ONE ROW BY ID (review round 22): the same rules for one invitation,
        -- so a page can tell a row past the 50-row cap from a row gone.
        and (p_invitation_id is null or i.id = p_invitation_id)
      -- ACTIONABLE rows first (review round 12): a row already answered by
      -- the same partner never pushes an actionable one out of the 50. Then
      -- LIVE rows (review round 4): a revived row can never push a live one
      -- out. Then the newest. The same columns, the same cap.
      order by ans.answered asc,
               (i.status = 'pending' and i.expires_at > now()) desc,
               i.created_at desc
      limit 50
    ) sub;
  return jsonb_build_object('items', v_items);
end $function$;

-- THE ONBOARDING SUGGESTIONS GAIN p_include_revived (review round 23; see
-- the header). The four-argument body was md5-guarded above; nothing may
-- depend on it.
do $$
begin
  if (select count(*) from pg_depend d
        join pg_proc p on p.oid = d.refobjid
       where p.oid = 'public.list_my_referral_context_v1(uuid,timestamp with time zone,uuid,integer)'::regprocedure
         and d.deptype = 'n') > 0 then
    raise exception 'list_my_referral_context_v1(uuid, timestamptz, uuid, integer) has dependants; refusing to drop';
  end if;
end $$;

drop function if exists public.list_my_referral_context_v1(uuid, timestamptz, uuid, integer);

create or replace function public.list_my_referral_context_v1(
  p_invitation_id   uuid        default null,
  p_before          timestamptz default null,
  p_before_id       uuid        default null,
  p_limit           integer     default 20,
  p_include_revived boolean     default false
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
         -- The CURRENT address only (review round 30), as the inbox.
         and public.invitation_account_email_current_v1()
         and public.invitation_mailbox_current_v1()
         and lower(i.invited_email) = v_email
         and i.status in ('pending', 'expired')
         and ((i.status = 'pending' and i.expires_at > now())
              -- A REVIVED row only when the caller asks (review round 23):
              -- the call without it - every app deployed before this
              -- migration - reads live rows only, exactly as before.
              or (coalesce(p_include_revived, false)
                  and public.invitation_registered_in_time_v1(i.id)))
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

-- THE ROW ANSWERS FOR ITSELF (review round 24), shared by both acceptance
-- doors: true when the row is closed to an acceptance by this call whatever
-- the caller accepted elsewhere - withdrawn (revoked), declined, used up
-- (accepted), its organization archived, or lapsed and not revivable in this
-- call. Revivable here means the intrinsic shape the revival step needs
-- (personal partner referral: join_platform, partner slug, no organization,
-- max_uses 1, unspent, never accepted/revoked/declined, not a retired link)
-- within the 90-day window, and only when the call allows revival (the token
-- door always; the by-id door with p_allow_revival). The caller-specific
-- proof IS asked here (review round 27): a lapsed row is open only when THIS
-- caller registered in time for it (invitation_registered_in_time_core_v1
-- without its two clauses about the partner's other referrals); otherwise it
-- answers 'expired'. Only those clauses are left out, so a person who
-- registered in time and already accepted another referral from the partner
-- is told so (the sibling answer) rather than "expired". Read-only; called by the two doors after
-- they lock the row.
-- NOT callable by any client role (no grant).
create or replace function public.invitation_closed_for_acceptance_v1(
  p_invitation_id uuid,
  p_allow_revival boolean)
returns boolean
language sql
stable
set search_path = public, pg_temp
as $$
  select coalesce((
    select i.status in ('revoked', 'declined', 'accepted')
        or i.revoked_at is not null
        or i.declined_at is not null
        or coalesce(i.use_count >= i.max_uses, false)
        or (i.organization_id is not null and exists (
              select 1 from public.organizations o
               where o.id = i.organization_id and o.archived_at is not null))
        or ((i.status = 'expired' or coalesce(i.expires_at <= now(), false))
            and not (coalesce(p_allow_revival, false)
                     and i.invitation_type = 'join_platform'
                     and i.external_source_slug is not null
                     and i.organization_id is null
                     and i.max_uses = 1
                     and i.accepted_at is null
                     and i.expires_at is not null
                     and now() < i.expires_at + interval '90 days'
                     and not exists (
                           select 1
                             from public.audit_logs al
                            where al.entity = 'invitations'
                              and al.entity_id = i.id
                              and al.action = 'resend_invitation_v1'
                              and al.payload ->> 'result' = 'link_retired')
                     and public.invitation_registered_in_time_core_v1(i.id, false)))
      from public.invitations i
     where i.id = p_invitation_id
  ), true);
$$;

revoke all on function public.invitation_closed_for_acceptance_v1(uuid, boolean) from public, anon, authenticated;

-- THE REVIVAL STEP, shared by both acceptance doors (review round 6): the
-- by-id door (the Network list, onboarding, the sign-in retry) and the token
-- door (the lapsed link itself). For a registered-in-time row it locks the
-- row (FOR UPDATE), answers already_accepted for a recorded acceptance,
-- RE-CHECKS the rule and the date under the lock (a concurrent request has
-- committed by now), and only then makes the SAME three writes
-- accept_invitation_apply_v2 makes for join_platform (acceptance row
-- relationship 'none', use_count/status/accepted_at, audit
-- 'accept_invitation_v2' with "registered_in_time": true). Returns NULL when
-- the row is not a revival case: the caller then goes to the shared core,
-- unchanged. NOT callable by any client role (no grant): it runs only
-- inside the two SECURITY DEFINER doors, as their owner, with the caller's
-- own auth.uid() / JWT.
create or replace function public.accept_invitation_revival_v1(p_invitation_id uuid)
 returns jsonb
 language plpgsql
 set search_path to 'public'
as $function$
declare
  uid uuid := auth.uid();
  v_row public.invitations%rowtype;
  v_prior public.invitation_acceptances%rowtype;
  v_uses int;
begin
  if uid is null or not public.invitation_registered_in_time_v1(p_invitation_id) then
    return null;
  end if;
  select * into v_row from public.invitations
   where id = p_invitation_id
   for update;
  if not found then
    return null;
  end if;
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
  if not (v_row.expires_at <= now()
          and public.invitation_registered_in_time_v1(v_row.id)) then
    return null;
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
end $function$;

revoke all on function public.accept_invitation_revival_v1(uuid) from public, anon, authenticated;

-- THE BY-ID DOOR GAINS p_allow_revival (review round 20; see the header). Its
-- one-argument body was md5-guarded above; nothing may depend on it.
do $$
begin
  if (select count(*) from pg_depend d
        join pg_proc p on p.oid = d.refobjid
       where p.oid = 'public.accept_invitation_by_id_v2(uuid)'::regprocedure
         and d.deptype = 'n') > 0 then
    raise exception 'accept_invitation_by_id_v2(uuid) has dependants; refusing to drop';
  end if;
end $$;

drop function if exists public.accept_invitation_by_id_v2(uuid);

create or replace function public.accept_invitation_by_id_v2(
  p_invitation_id uuid,
  p_allow_revival boolean default false)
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
  v_revived jsonb;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if not public.session_email_verified_v1() then
    return jsonb_build_object('outcome', 'email_unverified');
  end if;
  if not public.invitation_mailbox_current_v1() then
    return jsonb_build_object('outcome', 'email_unverified');
  end if;
  select lower(invited_email), invitation_type, external_source_slug
    into v_invited, v_type, v_slug
    from public.invitations
   where id = p_invitation_id;
  if not found or v_invited is null or v_email = '' or v_invited <> v_email then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  -- THE ACCOUNT'S CURRENT ADDRESS (review round 29; EVERY invitation since
  -- review round 30): a row is answered - the sibling notice included - only
  -- when the session e-mail is also the account's current e-mail. A session
  -- from before an e-mail change gets not_found, as for any address that is
  -- not the caller's; nothing is written.
  if not public.invitation_account_email_current_v1() then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  -- ONE PARTNER, ONE ACCEPTANCE (20261204130000, review rounds 3 and 5):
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
    -- THE ROW'S OWN STATE FIRST (review round 24): lock the row (the lock
    -- order is unchanged: the advisory lock, THEN the row lock the shared
    -- core takes again) and read its state before the sibling rule. A row
    -- that answers for itself - withdrawn, declined, used up, lapsed and not
    -- revivable in this call - is answered by the shared core below, never
    -- masked by the partner notice.
    select * into v_row from public.invitations where id = p_invitation_id for update;
    -- The caller already accepted ANOTHER referral from this partner: one
    -- partner referring one person is one referral. Its own answer
    -- (review rounds 6 and 23): 'already_accepted' WITH same_source_accepted
    -- true - the code every deployed app understands; the field says it was
    -- ANOTHER referral (THIS row was never accepted and stays as it is;
    -- nothing written). The new app reads the pair as its own notice.
    if not public.invitation_closed_for_acceptance_v1(p_invitation_id, p_allow_revival)
       and exists (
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
      return jsonb_build_object('outcome', 'already_accepted',
        'relationship', 'none', 'relationship_id', null,
        'invitation_type', v_row.invitation_type,
        'organization_id', v_row.organization_id, 'project_id', v_row.project_id,
        'target_request_id', v_row.target_request_id,
        'external_source_slug', v_row.external_source_slug,
        'same_source_accepted', true);
    end if;
  end if;
  -- REGISTERED IN TIME (20261204130000): a lapsed partner referral its
  -- verified addressee registered for in time is accepted by the shared
  -- revival step (the same one the token door uses). Null: not that case,
  -- the shared core answers, unchanged.
  -- LIVE ONLY unless the caller asks (p_allow_revival defaults to false;
  -- review rounds 20 and 21): the revival step is not run. The shared core
  -- locks the row and refuses it when it has lapsed by now ('expired'),
  -- however recently the caller saw it live. A one-argument call (an app
  -- deployed before this migration, the sign-in retry) never revives.
  if coalesce(p_allow_revival, false) then
    v_revived := public.accept_invitation_revival_v1(p_invitation_id);
    if v_revived is not null then
      return v_revived;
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
  v_hash text := encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex');
  v_row public.invitations%rowtype;
  v_revived jsonb;
  v_addressee boolean;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  select id, lower(invited_email), invitation_type, external_source_slug
    into v_id, v_invited, v_type, v_slug
    from public.invitations
   where token_hash = v_hash;
  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  -- THE PARTNER RULE APPLIES (review round 16): a partner join_platform row
  -- addressed to this session, OR one with no address at all (a partner link
  -- anyone may open). Only an ADDRESSED row opened by somebody else is left
  -- to the core's own answer (email_mismatch), as before.
  -- The SAME helper as the read (invitation_same_source_accepted_v1; review
  -- round 20): an addressless row, or an address the session e-mail matches.
  v_addressee := coalesce(v_type = 'join_platform' and v_slug is not null
     and public.invitation_session_email_matches_v1(v_invited), false);
  if v_addressee then
    perform pg_advisory_xact_lock(
      hashtextextended('invitation_partner_accept:' || uid::text || ':' || v_slug, 0));
  end if;
  -- THE LINK IS STILL THIS ROW'S LINK (review round 6): the id was found by
  -- the token's hash in an earlier statement; a renewal (resend_invitation_v1)
  -- may have replaced the token since. Lock the row - the same row lock the
  -- shared core takes first, so the lock order is unchanged (the advisory
  -- lock, THEN the row lock) - and re-read its CURRENT hash: a link that no
  -- longer names it accepts nothing (not_found, as for an unknown link),
  -- never the renewed invitation. Checked BEFORE any other answer (review
  -- round 12): a retired link answers not_found, never the partner notice.
  select * into v_row from public.invitations where id = v_id for update;
  if not found or v_row.token_hash is distinct from v_hash then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  -- THE ACCOUNT'S CURRENT ADDRESS (review round 29): an ADDRESSED partner row
  -- the session e-mail matches is answered - the sibling notice included -
  -- only when that e-mail is also the account's current one. A session from
  -- before an e-mail change gets the core's own answer for a session that is
  -- not the addressee, email_mismatch; nothing is written. (After the token
  -- re-check: a retired link still answers not_found first.)
  -- EVERY ADDRESSED ROW since review round 30 (not only a partner's): an
  -- addressed invitation of any kind is never accepted by a session whose
  -- e-mail is no longer the account's. An addressless link is unchanged.
  if nullif(trim(coalesce(v_invited, '')), '') is not null
     and public.invitation_session_email_matches_v1(v_invited)
     and not public.invitation_account_email_current_v1() then
    return jsonb_build_object('outcome', 'email_mismatch');
  end if;
  if nullif(trim(coalesce(v_invited, '')), '') is not null
     and public.invitation_session_email_matches_v1(v_invited)
     and not public.invitation_mailbox_current_v1() then
    return jsonb_build_object('outcome', 'email_unverified');
  end if;
  -- The SAME answer as the by-id door, under the row lock and after the
  -- token re-check: another referral from this partner already accepted by
  -- the caller -> 'already_accepted' with same_source_accepted true (review
  -- round 23: the code every deployed app understands), nothing written.
  -- THE ROW'S OWN STATE FIRST (review round 24): only for a row this link
  -- could still accept (the link always allows revival); a withdrawn,
  -- declined, used-up or no-longer-revivable row gets its own answer from
  -- the shared core, never the partner notice.
  if v_addressee
     and not public.invitation_closed_for_acceptance_v1(v_id, true)
     and exists (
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
    return jsonb_build_object('outcome', 'already_accepted',
      'relationship', 'none', 'relationship_id', null,
      'invitation_type', v_row.invitation_type,
      'organization_id', v_row.organization_id, 'project_id', v_row.project_id,
      'target_request_id', v_row.target_request_id,
      'external_source_slug', v_row.external_source_slug,
      'same_source_accepted', true);
  end if;
  -- REGISTERED IN TIME through the lapsed link itself (review round 6): the
  -- SAME revival step as the by-id door, under the row lock just taken, so
  -- the invite page accepts by the TOKEN it was given and never by an id
  -- resolved from it earlier. Null: the shared core, unchanged.
  v_revived := public.accept_invitation_revival_v1(v_id);
  if v_revived is not null then
    return v_revived;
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
-- revoked one. THE SAME WINDOW (review round 8): an expired referral is
-- revocable only while it is revivable - now() < expires_at + 90 days, the
-- predicate invitation_registered_in_time_v1 uses; after it, not_pending as
-- before. THE ROW IS LOCKED (review round 8): after the authority check the
-- row is read FOR UPDATE, so the previous_status the audit records is the
-- status the revoke replaced (a concurrent acceptance or revoke commits
-- first, and this one then reads its result). Lock order: the row only - the
-- accept paths take the advisory lock, then the same row lock, so no cycle.
-- ONLY A ROW THE RULE COULD REVIVE (review round 29): the expanded revoke
-- covers an ADDRESSED personal partner referral (invited_email set, no
-- organization, never declined or revoked); an expired addressless partner
-- link can never be revived (the rule reads the caller's address), so it
-- keeps the previous answer, not_pending.
-- Otherwise the production body, unchanged.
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
  select inviter_profile_id, organization_id
    into v_inviter, v_org
    from public.invitations where id = p_invitation_id;
  if not found then return 'not_found'; end if;
  if v_inviter is distinct from uid
     and not public.is_admin()
     and not public.invitation_org_authority_v1(v_org) then
    return 'not_authorized';
  end if;
  -- The state the revoke replaces, read under the row lock (round 8).
  select status,
         (status = 'expired' and accepted_at is null
          and invitation_type = 'join_platform'
          and external_source_slug is not null
          and nullif(trim(coalesce(invited_email, '')), '') is not null
          and organization_id is null
          and declined_at is null and revoked_at is null
          and max_uses = 1 and use_count = 0
          and expires_at is not null
          and now() < expires_at + interval '90 days')
    into v_status, v_revivable
    from public.invitations where id = p_invitation_id
     for update;
  if not found then return 'not_found'; end if;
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
              and nullif(trim(coalesce(invited_email, '')), '') is not null
              and organization_id is null
              and declined_at is null and revoked_at is null
              and max_uses = 1 and use_count = 0
              and expires_at is not null
              and now() < expires_at + interval '90 days'));
  if not found then return 'not_pending'; end if;

  insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
  values (uid, 'revoke_invitation_v1', 'invitations', p_invitation_id,
    jsonb_build_object('result', 'revoked', 'previous_status', v_status));
  return 'revoked';
end $function$;

-- THE DECLINE OF A REVIVED REFERRAL, ONE STEP (review round 19): the writes
-- the round-16 branch of decline_invitation_v2 made, moved here unchanged so
-- the token door and the by-id door (decline_invitation_by_id_v1) decline a
-- revived row the same way. The caller has already checked the session and
-- the address. The row is locked FOR UPDATE (again: the doors already hold
-- the lock in the same transaction) and the rule is read under that lock.
-- Null when the row is not a revival case (live, not revivable, gone): the
-- caller answers it itself and nothing is written here. NOT callable by any
-- client role (no grant): it runs only inside the two SECURITY DEFINER
-- doors, as their owner, with the caller's own auth.uid() / JWT.
create or replace function public.decline_invitation_revival_v1(p_invitation_id uuid)
 returns jsonb
 language plpgsql
 set search_path to 'public'
as $function$
declare
  uid uuid := auth.uid();
  v_row public.invitations%rowtype;
begin
  if uid is null then
    return null;
  end if;
  select * into v_row from public.invitations
   where id = p_invitation_id
   for update;
  if not found then
    return null;
  end if;
  if not (v_row.expires_at <= now()
          and v_row.status in ('pending', 'expired')
          and public.invitation_registered_in_time_v1(v_row.id)) then
    return null;
  end if;
  insert into public.invitation_acceptances (invitation_id, profile_id, decision)
  values (v_row.id, uid, 'declined')
  on conflict (invitation_id, profile_id) do update
    set decision = 'declined', decided_at = now();
  update public.invitations
     set status = 'declined', declined_at = now()
   where id = v_row.id;
  insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
  values (uid, 'decline_invitation_v2', 'invitations', v_row.id,
    jsonb_build_object('invitation_type', v_row.invitation_type,
      'max_uses', v_row.max_uses,
      'registered_in_time', true, 'previous_status', v_row.status));
  return jsonb_build_object('outcome', 'declined',
    'invitation_type', v_row.invitation_type);
end $function$;

revoke all on function public.decline_invitation_revival_v1(uuid) from public, anon, authenticated;

-- DECLINING A REVIVED REFERRAL (review round 16): a lapsed partner referral
-- the caller may still ACCEPT (invitation_registered_in_time_v1, the same
-- rule as both accept doors) may also be DECLINED. Before, the decline door
-- answered 'expired' and recorded nothing, so the person could only accept.
-- The row is locked first (FOR UPDATE, as before); the rule is read under
-- that lock, so a concurrent acceptance that committed first makes this
-- answer already_accepted (or the rule false), never a second answer. The
-- writes are the production decline's own (acceptance row 'declined',
-- status 'declined', declined_at, audit 'decline_invitation_v2') plus
-- "registered_in_time": true and "previous_status" in the audit. A declined
-- row is never revivable again (the rule requires declined_at null). Lock
-- order: the row only - the accept doors take the advisory lock, then the
-- same row lock, so no cycle. Otherwise the production body, unchanged.
create or replace function public.decline_invitation_v2(p_token text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  uid uuid := auth.uid();
  v_row public.invitations%rowtype;
  v_declined jsonb;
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
  -- THE ACCOUNT'S CURRENT ADDRESS (review round 30): an ADDRESSED row is
  -- declined only by a session whose e-mail is still the account's, as the
  -- accept doors require; nothing is written otherwise.
  if nullif(trim(coalesce(v_row.invited_email, '')), '') is not null
     and not public.invitation_account_email_current_v1() then
    return jsonb_build_object('outcome', 'email_mismatch');
  end if;
  if nullif(trim(coalesce(v_row.invited_email, '')), '') is not null
     and public.invitation_session_email_matches_v1(v_row.invited_email)
     and not public.invitation_mailbox_current_v1() then
    return jsonb_build_object('outcome', 'email_unverified');
  end if;
  if exists (select 1 from public.invitation_acceptances
              where invitation_id = v_row.id and profile_id = uid
                and decision = 'accepted') then
    return jsonb_build_object('outcome', 'already_accepted');
  end if;
  -- REGISTERED IN TIME: the lapsed row the caller may still accept may be
  -- declined too (20261204130000, review round 16), by the shared decline
  -- step (review round 19). Null: not that case, the production body below.
  v_declined := public.decline_invitation_revival_v1(v_row.id);
  if v_declined is not null then
    return v_declined;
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

-- DECLINING A REVIVED REFERRAL BY ID (review round 19): the Network list
-- holds rows by id, never their token, so a revived referral listed there
-- could only be accepted. This door declines ONLY a row the same rule
-- revives (the shared decline step above), for its addressee: the caller's
-- verified session e-mail equals the row's address (an addressless link is
-- never declined from a list). The row is locked FOR UPDATE first (as in the
-- token door; the accept doors take the advisory lock, then the same row
-- lock, so no cycle); a row the caller already accepted answers
-- already_accepted. Every other row is not declined here and nothing is
-- written: its own state (declined / revoked / expired), 'expired' for a
-- lapsed pending row, 'not_found' for anything else (a live row is answered
-- on its own page).
create or replace function public.decline_invitation_by_id_v1(p_invitation_id uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  uid uuid := auth.uid();
  v_row public.invitations%rowtype;
  v_declined jsonb;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if not public.session_email_verified_v1() then
    return jsonb_build_object('outcome', 'email_unverified');
  end if;
  if not public.invitation_mailbox_current_v1() then
    return jsonb_build_object('outcome', 'email_unverified');
  end if;
  select * into v_row from public.invitations
   where id = p_invitation_id
   for update;
  -- THE CURRENT ADDRESSEE ONLY (review round 27): a session issued before an
  -- e-mail change still carries the old address in its JWT; no status of the
  -- row is told unless the account's CURRENT auth.users e-mail is the row's
  -- address too (the same two-address check the revival rule makes).
  if not found
     or nullif(trim(coalesce(v_row.invited_email, '')), '') is null
     or not public.invitation_session_email_matches_v1(v_row.invited_email)
     or not exists (select 1 from auth.users u
                     where u.id = uid
                       and lower(trim(coalesce(u.email, ''))) = lower(trim(v_row.invited_email))) then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  if exists (select 1 from public.invitation_acceptances
              where invitation_id = v_row.id and profile_id = uid
                and decision = 'accepted') then
    return jsonb_build_object('outcome', 'already_accepted');
  end if;
  v_declined := public.decline_invitation_revival_v1(v_row.id);
  if v_declined is not null then
    return v_declined;
  end if;
  return jsonb_build_object('outcome', case
    when v_row.status in ('declined', 'revoked', 'expired') then v_row.status
    when v_row.status = 'pending' and v_row.expires_at <= now() then 'expired'
    else 'not_found' end);
end $function$;

-- The re-created door: exactly the one-argument door's production ACL
-- (owner and authenticated), whatever default privileges granted at create.
revoke all on function public.accept_invitation_by_id_v2(uuid, boolean) from public, anon, service_role;
grant execute on function public.accept_invitation_by_id_v2(uuid, boolean) to authenticated;
revoke all on function public.accept_invitation_v2(text) from public, anon;
grant execute on function public.accept_invitation_v2(text) to authenticated;
revoke all on function public.revoke_invitation_v1(uuid) from public, anon;
grant execute on function public.revoke_invitation_v1(uuid) to authenticated;
-- The re-created inbox: exactly the zero-argument inbox's production ACL
-- (owner and authenticated), whatever default privileges granted at create.
revoke all on function public.list_invitations_for_me_v1(boolean, uuid) from public, anon, service_role;
grant execute on function public.list_invitations_for_me_v1(boolean, uuid) to authenticated;
revoke all on function public.list_my_referral_context_v1(uuid, timestamptz, uuid, integer, boolean) from public, anon, service_role;
grant execute on function public.list_my_referral_context_v1(uuid, timestamptz, uuid, integer, boolean) to authenticated;
revoke all on function public.decline_invitation_v2(text) from public, anon;
grant execute on function public.decline_invitation_v2(text) to authenticated;
revoke all on function public.decline_invitation_by_id_v1(uuid) from public, anon;
grant execute on function public.decline_invitation_by_id_v1(uuid) to authenticated;

commit;
