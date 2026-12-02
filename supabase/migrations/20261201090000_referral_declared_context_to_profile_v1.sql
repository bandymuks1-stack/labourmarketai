-- 20261201090000_referral_declared_context_to_profile_v1.sql
-- @human-gate-approved — acknowledgement only: a SECURITY DEFINER read and a
-- SECURITY DEFINER stamp on the caller's own review entry, with their grants.
-- RED: draft + needs-human-gate, owner applies.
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
--   * Not a profile write: nothing here touches a worker table. Confirmed
--     lines reach the profile through the app's canonical profile writers,
--     in the person's own session, after their recorded decision. The one
--     write (PART B) stamps `applied_at` on the caller's OWN review entry.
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
--   list_my_referral_context_v1(uuid, timestamptz, uuid, integer)
--     authenticated: EXECUTE; anon/public: nothing.
--   mark_referral_context_applied_v1(uuid, text)
--     authenticated: EXECUTE; anon/public: nothing.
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
-- PAGED, NOT CAPPED (Codex P2 on #3888): the feed is read page by page
-- (keyset on the row's time and invitation id, newest first), so an older
-- acceptance is never cut off by a fixed limit. With `p_invitation_id` it
-- returns ONLY that invitation's row for the caller — the lookup the app uses
-- to apply a recorded decision, authorized by the same identity checks
-- (the caller's own acceptance, or their verified e-mail for a pending one).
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
         and i.status = 'pending'
         and i.expires_at > now()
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

revoke all on function public.list_my_referral_context_v1(uuid, timestamptz, uuid, integer) from public, anon;
grant execute on function public.list_my_referral_context_v1(uuid, timestamptz, uuid, integer) to authenticated;

-- ═════════════════════════════════════════════════════════════════════════
-- PART B — "applied to the profile" is recorded, apart from the decision
-- ═════════════════════════════════════════════════════════════════════════
-- The app writes a confirmed line through the canonical profile writers and
-- then marks THAT decision applied (`applied_at` inside the same
-- context_review entry). The review then re-offers only a confirmation that
-- was never applied — not one whose trade or skill the person later removed
-- on purpose. Only the caller's own accepted acceptance row, only an entry
-- that holds an accepted/corrected decision. Recording a new decision
-- (`review_referral_context_v1`) replaces the entry, so a new decision is
-- unapplied until it is applied again.
create or replace function public.mark_referral_context_applied_v1(
  p_invitation_id uuid,
  p_item_key      text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid   uuid := auth.uid();
  v_id  uuid;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if p_item_key is null or p_item_key !~ '^[a-z_]+:[0-9]{1,3}$' then
    return jsonb_build_object('outcome', 'invalid_item');
  end if;

  select a.id into v_id
    from public.invitation_acceptances a
   where a.invitation_id = p_invitation_id
     and a.profile_id = uid
     and a.decision = 'accepted'
     and a.context_review -> p_item_key ->> 'decision' in ('accepted', 'corrected')
   for update;
  if v_id is null then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  update public.invitation_acceptances
     set context_review = jsonb_set(context_review, array[p_item_key, 'applied_at'], to_jsonb(now()), true)
   where id = v_id;

  return jsonb_build_object('outcome', 'applied', 'item_key', p_item_key);
end $$;

revoke all on function public.mark_referral_context_applied_v1(uuid, text) from public, anon;
grant execute on function public.mark_referral_context_applied_v1(uuid, text) to authenticated;

commit;
