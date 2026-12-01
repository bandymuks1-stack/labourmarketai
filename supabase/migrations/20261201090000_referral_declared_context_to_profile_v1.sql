-- 20261201090000_referral_declared_context_to_profile_v1.sql
-- @human-gate-approved — acknowledgement only: SECURITY DEFINER read, a new
-- function with its grants. RED: draft + needs-human-gate, owner applies.
--
-- NONSTOP REFERRAL P2 — the person reads what a partner declared about them
-- without the invitation link, so the review can be offered at every
-- sign-in (profile, home) and as suggestions in onboarding.
--
-- Why a read RPC: `invitations` RLS does not let the invited person read the
-- row, and `get_invitation_preview_v2(token)` needs the token, which a person
-- who signs in later does not have.
--
-- WHAT THIS IS NOT
--   * Not a write: nothing here touches a worker table or any existing row.
--     Confirmed lines reach the profile through the app's canonical profile
--     writers, in the person's own session, after their recorded decision.
--   * No mapping table: partner codes resolve through the EXISTING profession
--     lexicon (PROFESSION_HINTS_LT) in the app.
--   * No policy on an existing table changes. `anon` receives nothing.
--
-- OWNER DECISION FLAGGED: the 'pending' branch below discloses a partner's
-- declared_context to the person it is about BEFORE they accept, bound to
-- their VERIFIED e-mail (session_email_verified_v1). That widens the
-- get_invitation_preview_v2 rule ("only after acceptance"). It exists only so
-- onboarding can offer the declared trades as suggestions; drop the branch if
-- the owner keeps the old boundary (the app then offers no suggestions).
--
-- PRIVILEGES
--   list_my_referral_context_v1 authenticated: EXECUTE; anon/public: nothing.
--
-- ROLLBACK: supabase/rollbacks/20261201090000_referral_declared_context_to_profile_v1.down.sql

begin;

-- ═════════════════════════════════════════════════════════════════════════
-- PART A — the person reads what was declared about them, without the link
-- ═════════════════════════════════════════════════════════════════════════
-- `get_invitation_preview_v2(token)` discloses the declared context only to
-- the person who accepted, and only to a holder of the token. A person who
-- signs in later has no token; this returns the SAME disclosure from their
-- own acceptance rows, plus (for onboarding) a still-pending partner
-- referral addressed to their VERIFIED e-mail — the person the declaration
-- is about. Nothing else: no inviter, no consent record, no address.
create or replace function public.list_my_referral_context_v1()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  uid     uuid := auth.uid();
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_items jsonb;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(x.item order by x.ord desc), '[]'::jsonb) into v_items
    from (
      select a.created_at as ord,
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
      union all
      select i.created_at as ord,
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
         and i.status = 'pending'
         and i.expires_at > now()
         and i.external_source_slug is not null
         and i.declared_context is not null
         and not exists (select 1 from public.invitation_acceptances a2
                          where a2.invitation_id = i.id and a2.profile_id = uid)
      order by 1 desc
      limit 20
    ) x;

  return jsonb_build_object('items', v_items);
end $$;

revoke all on function public.list_my_referral_context_v1() from public, anon;
grant execute on function public.list_my_referral_context_v1() to authenticated;

commit;
