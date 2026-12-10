-- ============================================================================
-- ROLLBACK for 20261209200000_roster_history_claim_v1.sql
--
-- REFUSES while any claim row exists: a claim is part of the record of who was
-- offered whose history, who came and who decided. Dropping the table would
-- delete that trail. To roll back deliberately, the rows must be dealt with
-- first, by the owner, as a separate decision.
--
-- It touches NO roster row and NO history record: a link made through a claim
-- and confirmed by the person is an ordinary confirmed roster link and stays
-- (it can be reversed by the person or, before this rollback, by the
-- organization). ONE transaction: when the guard refuses, nothing below runs.
-- Apply via Supabase MCP apply_migration, never `db push`.
-- ============================================================================

begin;

do $$
declare
  n bigint;
begin
  select count(*) into n from public.organization_person_history_claims;
  if n > 0 then
    raise exception
      'ROLLBACK REFUSED: % history claim(s) exist; dropping the table would delete the trail of who was offered, who redeemed and who decided.', n;
  end if;
end $$;

-- The two notification types this migration added: refuse while any row of
-- them exists (a narrower CHECK would reject them), then restore the
-- 20261111230000 list verbatim.
do $$
declare
  n bigint;
begin
  select count(*) into n from public.notification_events
   where event_type in ('history_link_ended', 'history_link_withdrawn');
  if n > 0 then
    raise exception 'ROLLBACK REFUSED: % link-ended notification(s) exist.', n;
  end if;
end $$;

alter table public.notification_events
  drop constraint notification_events_type_check;
alter table public.notification_events
  add constraint notification_events_type_check check (event_type in (
    'booking_proposed',
    'booking_accepted',
    'booking_declined',
    'booking_withdrawn',
    'absence_requested',
    'absence_approved',
    'absence_rejected',
    'engagement_created',
    'engagement_ended',
    'workflow_step_pending',
    'workflow_decided',
    'workflow_delegated',
    'workflow_escalated',
    'document_ack_assigned',
    'document_ack_completed',
    'document_expiring',
    'work_task_assigned',
    'demand_interest_expressed',
    'demand_interest_reviewed',
    'weekly_digest',
    'saved_search_match',
    'invitation_accepted',
    'job_alert',
    'message_received',
    'journal_review_decided',
    'history_link_offered',
    'team_offer_received',
    'team_offer_answered',
    'candidate_offer_received',
    'candidate_offer_answered'
  ));

do $$
begin
  if to_regclass('public.privacy_erasure_registry_v3') is not null then
    delete from public.privacy_erasure_registry_v3
     where table_name = 'organization_person_history_claims';
  end if;
end $$;

-- my_historical_organization_names_v2: back to its 20261020100000 definition, verbatim.
create or replace function public.my_historical_organization_names_v2(p_org_ids uuid[])
 returns table (organization_id uuid, display_name text, legal_name text)
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select o.id, o.display_name, o.legal_name
    from public.organizations o
   where auth.uid() is not null
     and o.id = any (p_org_ids[1:100])
     and (
       exists (select 1 from public.engagement_contexts ec
                where ec.organization_id = o.id
                  and ec.profile_id = auth.uid())
       or exists (select 1 from public.organization_people op
                   where op.organization_id = o.id
                     and op.linked_profile_id = auth.uid()
                     and op.link_state = 'linked'
                     and op.link_method = 'worker_confirmed'));
$function$;
drop function if exists public.unlink_roster_person_v1(uuid, text);
drop function if exists public.revoke_roster_history_claim_v1(uuid);
drop function if exists public.decide_roster_history_claim_v1(uuid, text, text);
drop function if exists public.list_roster_history_claims_v1(uuid);
drop function if exists public.redeem_roster_history_claim_v1(text);
drop function if exists public.get_roster_history_claim_preview_v1(text);
drop function if exists public.create_roster_history_claim_v1(uuid, text, text);

drop policy if exists organization_person_history_claims_select on public.organization_person_history_claims;
drop index if exists public.organization_person_history_claims_one_live_uq;
drop table if exists public.organization_person_history_claims;

commit;
