-- 20261130210100_nonstop_referral_acceptance_repair_v1
--
-- RED tier — ONE-OFF DATA REPAIR (needs-human-gate). Writes rows; creates,
-- replaces and drops no function, table, column, policy or grant. NOT applied:
-- production apply needs the owner's explicit approval naming the PR.
--
-- WHAT IT REPAIRS (task 2026-11-30, P1 criterion 4): Nonstop Group partner
-- referrals (`join_platform`) whose invited person registered with THAT
-- address, finished onboarding, and never got the invitation accepted — the
-- acceptance depended on the invite token reaching onboarding, and the
-- server-side fallback without the token was missing (before 2026-10-28) or
-- refused by the verified-email boundary for password accounts. Exactly:
--   * external_source_slug = 'nonstop', invitation_type = 'join_platform';
--   * status 'pending' (or 'expired' — only an acceptance attempt on a row
--     already past its date writes that status, and the person registered in
--     time; the read-only dry run on 2026-11-30 found 0 such rows);
--   * an auth.users row with the invited address (lower/trim) whose profile
--     is onboarded, created AFTER the invitation and BEFORE its expires_at
--     (or expires_at is null), and whose address is confirmed
--     (email_confirmed_at is not null: production 2026-12-01, all 10 — the 6
--     password-only accounts by a real click, >= 2 s after signup; the other
--     4 through Google / LinkedIn);
--   * no invitation_acceptances row at all.
-- Dry run, production, read only, 2026-11-30: 10 rows (all 'pending').
--
-- HOW: the SAME three writes `accept_invitation_apply_v2` makes for a
-- `join_platform` invitation (relationship 'none', no relationship row):
--   1. invitation_acceptances (invitation, person, 'accepted', 'none');
--   2. invitations: use_count + 1, status 'accepted' at max_uses,
--      accepted_at, accepted_by_profile_id (max_uses = 1);
--   3. audit_logs action 'accept_invitation_v2' with the same payload keys,
--      plus "repair": this migration's name, so every repaired row stays
--      distinguishable from a live acceptance, and "previous_status" (pending
--      or expired), so the rollback restores exactly that.
-- The function itself cannot be called here: it reads the caller's JWT e-mail
-- and marks a row past its date 'expired' instead of accepting it.
--
-- WHAT IT DOES NOT DO: no mail, no notification, no queue row, no funnel
-- event, no declared-context copy, no profile change. Nothing is enqueued.
--
-- IDEMPOTENT: a repaired row has an acceptance row and is never selected
-- again; a second run changes 0 rows. It reports the count (RAISE NOTICE and a
-- summary audit row 'invitation_acceptance_repair_v1').
--
-- PRIVILEGES: none granted or revoked. The block runs as the migration owner.
--
-- ROLLBACK: supabase/rollbacks/20261130210100_nonstop_referral_acceptance_repair_v1.down.sql
--   (reverts exactly the rows this repair wrote, found through its audit
--   marker; audit_logs is append-only, so a compensating audit row is added).

begin;

do $$
declare
  v_repair constant text := '20261130210100_nonstop_referral_acceptance_repair_v1';
  v_row record;
  v_uses int;
  v_changed int := 0;
begin
  for v_row in
    select i.id, i.status, i.invitation_type, i.use_count, i.max_uses, i.organization_id,
           i.project_id, i.target_request_id, i.external_source_slug,
           u.id as profile_id
      from public.invitations i
      join auth.users u on lower(u.email) = lower(trim(i.invited_email))
      join public.profiles p on p.id = u.id
     where i.external_source_slug = 'nonstop'
       and i.invitation_type = 'join_platform'
       and i.status in ('pending', 'expired')
       and p.onboarded
       and u.email_confirmed_at is not null
       -- Pinned to the reviewed set (independent review L1): only accounts
       -- that existed when the 10-row dry run was reviewed (2026-12-01).
       and u.created_at < timestamptz '2026-12-01 05:00:00+00'
       and u.created_at > i.created_at
       and (i.expires_at is null or u.created_at < i.expires_at)
       and not exists (select 1 from public.invitation_acceptances a
                        where a.invitation_id = i.id)
     order by i.created_at
     for update of i
  loop
    insert into public.invitation_acceptances
      (invitation_id, profile_id, decision, relationship, relationship_id)
    values (v_row.id, v_row.profile_id, 'accepted', 'none', null)
    on conflict (invitation_id, profile_id) do nothing;
    if not found then
      continue;
    end if;

    v_uses := coalesce(v_row.use_count, 0) + 1;
    update public.invitations
       set use_count = v_uses,
           status = case when v_uses >= max_uses then 'accepted' else status end,
           accepted_at = case when v_uses >= max_uses then now() else accepted_at end,
           accepted_by_profile_id = case when max_uses = 1 then v_row.profile_id
                                         else accepted_by_profile_id end
     where id = v_row.id;

    insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
    values (v_row.profile_id, 'accept_invitation_v2', 'invitations', v_row.id,
      jsonb_build_object('invitation_type', v_row.invitation_type,
        'relationship', 'none', 'relationship_id', null,
        'relationship_slug', null, 'use_count', v_uses, 'max_uses', v_row.max_uses,
        'organization_id', v_row.organization_id, 'project_id', v_row.project_id,
        'target_request_id', v_row.target_request_id,
        'external_source_slug', v_row.external_source_slug,
        'repair', v_repair, 'previous_status', v_row.status));
    v_changed := v_changed + 1;
  end loop;

  -- The reviewed dry run found exactly 10 rows. Anything else means the data
  -- moved since the owner's review: abort the whole transaction (nothing is
  -- written). A re-run after a successful apply changes 0 rows and passes.
  if v_changed not in (0, 10) then
    raise exception '% would accept % invitation(s), expected 10 (reviewed dry run) — aborted, nothing written',
      v_repair, v_changed;
  end if;

  insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
  values (null, 'invitation_acceptance_repair_v1', 'invitations', null,
          jsonb_build_object('repair', v_repair, 'changed', v_changed));
  raise notice '% accepted % invitation(s)', v_repair, v_changed;
end $$;

commit;
