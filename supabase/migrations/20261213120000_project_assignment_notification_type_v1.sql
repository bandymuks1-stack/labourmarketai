-- 20261213120000 - notification_events v13: the worker hears a PROJECT ASSIGNMENT.
--
-- WHY (cross-audience chain, 2026-12-13): a company puts a worker (hired
-- directly or placed by an agency) on its project and the worker learns of it
-- only by opening their projects list. No existing type fits: work_task_assigned
-- is a task, engagement_created is a booking's engagement.
--
--   project_assignment_added  -> the assigned worker   (entity project_assignment)
--
-- Same drop + re-add idiom as v2..v12. STRICT SUPERSET: every row valid before
-- is valid after. NO data change, NO RLS change, NO grant. The emitter is wired
-- in the app only after this is applied (lib/projects/actions.ts
-- assignWorkerToProjectAction; recipient = the assigned worker's profile, read
-- server-side, never from browser input).
-- NOT APPLIED. Needs the owner's SQL approval.
-- ROLLBACK: supabase/rollbacks/20261213120000_project_assignment_notification_type_v1.down.sql
--   (refuses while any such row exists).
-- POST-APPLY: select conname, pg_get_constraintdef(oid) from pg_constraint
--   where conname in ('notification_events_type_check','notification_events_entity_type_check');

begin;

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
    'candidate_offer_answered',
    'history_link_ended',
    'history_link_withdrawn',
    'project_assignment_added'
  ));

alter table public.notification_events
  drop constraint notification_events_entity_type_check;
alter table public.notification_events
  add constraint notification_events_entity_type_check check (entity_type in (
    'booking_request',
    'worker_absence',
    'engagement',
    'workflow_instance',
    'worker_document',
    'org_document',
    'document_acknowledgement',
    'work_task',
    'demand_interest_signal',
    'demand_interest_response',
    'weekly_digest',
    'saved_search',
    'invitation',
    'public_vacancy',
    'conversation',
    'journal_entry',
    'organization_person',
    'team_demand_offer',
    'team_demand_offer_response',
    'agency_candidate_offer',
    'agency_candidate_offer_response',
    'project_assignment'
  ));

commit;
