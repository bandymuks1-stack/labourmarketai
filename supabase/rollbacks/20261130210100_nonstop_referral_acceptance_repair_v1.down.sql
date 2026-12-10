-- Rollback for 20261130210100_nonstop_referral_acceptance_repair_v1
-- Reverts EXACTLY the rows that repair wrote: the invitations named by its own
-- audit rows (action 'accept_invitation_v2', payload repair = the migration
-- name), and only while each is still in the state the repair left it in
-- (status 'accepted', accepted by that same person, acceptance relationship
-- 'none', and NO referral-context review recorded on the acceptance:
-- context_review is NOT NULL DEFAULT '{}'::jsonb, so "untouched" is exactly
-- `= '{}'::jsonb`). Per row: its invitation_acceptances row is deleted and the
-- invitation returns to the status it had before the repair — the audit
-- payload's "previous_status" ('pending' or 'expired'; 'pending' when absent)
-- — with use_count - 1. A row that changed since (declined, a context review
-- recorded, accepted again elsewhere) is left alone.
-- audit_logs is append-only (audit_logs_immutable_guard_v1): the repair's
-- audit rows stay; a compensating audit row records the rollback and its count.
-- Sends nothing. Apply via Supabase MCP apply_migration.

begin;

do $$
declare
  v_repair constant text := '20261130210100_nonstop_referral_acceptance_repair_v1';
  v_row record;
  v_reverted int := 0;
begin
  for v_row in
    select distinct l.entity_id as invitation_id, l.actor_id as profile_id,
           case when l.payload ->> 'previous_status' in ('pending', 'expired')
                then l.payload ->> 'previous_status' else 'pending' end as previous_status
      from public.audit_logs l
     where l.action = 'accept_invitation_v2'
       and l.entity = 'invitations'
       and l.payload ->> 'repair' = v_repair
  loop
    delete from public.invitation_acceptances a
     using public.invitations i
     where a.invitation_id = v_row.invitation_id
       and a.profile_id = v_row.profile_id
       and a.decision = 'accepted'
       and a.relationship = 'none'
       and a.context_review = '{}'::jsonb
       and i.id = a.invitation_id
       and i.status = 'accepted'
       and i.accepted_by_profile_id = v_row.profile_id;
    if not found then
      continue;
    end if;
    update public.invitations
       set use_count = greatest(use_count - 1, 0),
           status = v_row.previous_status,
           accepted_at = null,
           accepted_by_profile_id = null
     where id = v_row.invitation_id;
    v_reverted := v_reverted + 1;
  end loop;

  insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
  values (null, 'invitation_acceptance_repair_v1_rolled_back', 'invitations', null,
          jsonb_build_object('repair', v_repair, 'reverted', v_reverted));
  raise notice '% rolled back % invitation(s)', v_repair, v_reverted;
end $$;

commit;
