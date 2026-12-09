-- @human-gate-approved
-- The marker above is the human-gate ACKNOWLEDGEMENT the static gate reads, not an approval.
-- NO OWNER APPROVAL OF THIS SQL EXISTS YET. Draft PR + needs-human-gate. NOT applied.
-- Apply only via Supabase MCP apply_migration, after 20261210094000_platform_email_deliveries_v1.
-- ============================================================================
-- 20261210095000_waiting_applications_v1
--
-- WHAT WAITS ON AN OPERATOR — the ONE detection behind the operator alerts (owner decision
-- 2026-11-11: a reminder at 24 h, an escalation at 48 h). Carried over from PR #3230
-- (20261112090000_operator_application_alerts_v1, never applied, superseded) and reduced to
-- the detection alone:
--   * #3230's ledger (record_operator_alert_v1 writing audit_logs) is NOT created — the one
--     delivery record is platform_email_deliveries_v1 (20261210094000);
--   * #3230's per-profile recipient function (operator_alert_recipients_v1) is NOT created —
--     internal notices go to the one configured administration mailbox (LM_OWNER_NOTIFY_EMAIL);
--   * the stage (reminder / escalation) is NOT decided here — the one waiting rule is
--     `waitingStage` in apps/web/lib/admin/company-need-intake-shared.ts, the same rule the
--     admin queue uses to mark a request overdue.
--
-- One service-only SECURITY DEFINER function. No table, no column, no policy, no row change.
--
-- WHAT WAITS ON A HUMAN (and nothing else):
--   company_need_public_intakes  status = 'new'. Any other status is an operator decision
--                                (contacted / qualified / rejected / converted). Since = created_at.
--   organization_claims          state = 'requested'. 'invited' waits on the representative;
--                                'representative_verified' means an operator already verified.
--                                Since = created_at.
--   companies                    verification_status = 'pending_verification' AND requested_at set
--                                (the company itself asked for manual review) AND no admin decision
--                                recorded since (audit action 'admin_set_company_verification').
--                                'needs_checks' is NOT included: an automated check failed and it
--                                waits on the company. Since = requested_at, never updated_at.
--                                GENERATION = requested_at in epoch seconds: a company that asks again
--                                after a decision is a new round, alerted afresh.
-- Only applications younger than 7 days are listed, so switching the sweep on never mails a backlog.
-- No name, no contact, no free text: the entity, its id, since when, the round and the country.
--
-- SAFETY CLASS: RED (SECURITY DEFINER + GRANT/REVOKE; EXECUTE for service_role only).
-- @plan-cache-proof: n/a — no index or extension is created
-- ROLLBACK: supabase/rollbacks/20261210095000_waiting_applications_v1.down.sql
-- ============================================================================

begin;

create or replace function public.waiting_applications_v1()
returns table (
  entity      text,
  entity_id   uuid,
  since       timestamptz,
  generation  text,
  country     text
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select 'company_need_public_intakes'::text, i.id, i.created_at, null::text, nullif(btrim(i.country), '')
    from public.company_need_public_intakes i
   where i.status = 'new'
     and i.created_at > now() - interval '7 days'
  union all
  select 'organization_claims', c.id, c.created_at, null::text, nullif(btrim(o.country), '')
    from public.organization_claims c
    join public.organizations o on o.id = c.organization_id
   where c.state = 'requested'
     and c.created_at > now() - interval '7 days'
  union all
  select 'companies', co.id, co.requested_at,
         floor(extract(epoch from co.requested_at))::bigint::text, nullif(btrim(co.country), '')
    from public.companies co
   where co.verification_status = 'pending_verification'
     and co.requested_at is not null
     and co.requested_at > now() - interval '7 days'
     and not exists (
           select 1 from public.audit_logs a
            where a.entity = 'companies' and a.entity_id = co.id
              and a.action = 'admin_set_company_verification'
              and a.occurred_at >= co.requested_at)
  order by 3;
$$;

comment on function public.waiting_applications_v1() is
  'Applications that wait on an operator (new intakes, requested claims, companies that asked for verification), younger than 7 days. No name or contact. service_role only; read by the platform e-mail sweep.';

-- Service only. No client role may list what waits.
revoke all on function public.waiting_applications_v1() from public, anon, authenticated;
grant execute on function public.waiting_applications_v1() to service_role;

commit;
