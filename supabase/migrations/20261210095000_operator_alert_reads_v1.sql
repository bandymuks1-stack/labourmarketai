-- @human-gate-approved
-- The marker above is the human-gate ACKNOWLEDGEMENT the static gate reads, not an approval.
-- NO OWNER APPROVAL OF THIS SQL EXISTS YET. Draft PR + needs-human-gate. NOT applied.
-- Apply only via Supabase MCP apply_migration, after 20261210094000_platform_email_deliveries_v1.
-- ============================================================================
-- 20261210095000_operator_alert_reads_v1
--
-- THE TWO READS behind the operator alerts (owner decisions 2026-11-11 and 2026-12-09: an alert
-- on arrival, a reminder at 24 h, an escalation at 48 h, to every operator entitled to act).
-- Carried over from PR #3230 (20261112090000_operator_application_alerts_v1, never applied,
-- superseded) WITHOUT its ledger:
--   * waiting_applications_v1()                  WHAT waits on an operator (the one detection)
--   * operator_alert_recipients_v1(entity, stage) WHO may receive it (the one recipient lookup),
--                                                 from the rights valid NOW
--   * #3230's record_operator_alert_v1 (an audit_logs ledger) is NOT created: the one delivery
--     record is platform_email_deliveries_v1 (20261210094000), one event per alert, stage,
--     round and recipient;
--   * the stage is NOT decided here: the one waiting rule is `waitingStage` in
--     apps/web/lib/admin/company-need-intake-shared.ts, the rule that also marks a request overdue.
--
-- Two service-only SECURITY DEFINER functions, both STABLE (read only). No table, no column, no
-- policy, no trigger, no row written at apply time or at call time.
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
-- WHO RECEIVES IT — the people who can REVIEW that application, from the rights valid now:
--   company_need_public_intakes, companies   administrators, every stage (a stored request's arrival
--                                            alert, intake_immediate, included): both review pages sit
--                                            behind requireSuperadmin (dashboard/admin/layout.tsx),
--                                            so nobody else could act on the mail.
--   organization_claims                      immediate + reminder: administrators AND the active
--                                            holders of the capability the claim tools check
--                                            (has_platform_capability('marketplace_company_ingest'));
--                                            escalation: administrators.
-- "Administrator" is the same two signals as public.is_admin() and isSuperadmin():
-- profiles.active_role = 'admin' or a profile_roles row with role 'admin'. Only a profile with a
-- well-formed e-mail is returned. The e-mail is returned to the server sweep only (EXECUTE for
-- service_role); it is never stored in the delivery record, which keeps the profile id.
--
-- SAFETY CLASS: RED (SECURITY DEFINER + GRANT/REVOKE; EXECUTE for service_role only).
-- @plan-cache-proof: n/a — no index or extension is created
-- ROLLBACK: supabase/rollbacks/20261210095000_operator_alert_reads_v1.down.sql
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

create or replace function public.operator_alert_recipients_v1(p_entity text, p_stage text)
returns table (profile_id uuid, email text)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with admins as (
    select p.id from public.profiles p
     where p.active_role = 'admin'
        or exists (select 1 from public.profile_roles r where r.profile_id = p.id and r.role = 'admin')
  ), granted as (
    select g.profile_id as id from public.platform_capability_grants g
     where g.capability = 'marketplace_company_ingest' and g.revoked_at is null
  ), audience as (
    select id from admins
     where p_entity in ('company_need_public_intakes', 'companies', 'organization_claims')
       and p_stage in ('immediate', 'reminder', 'escalation')
    union
    select id from granted
     where p_entity = 'organization_claims' and p_stage in ('immediate', 'reminder')
  )
  select p.id, btrim(p.email)
    from public.profiles p
    join audience a on a.id = p.id
   where nullif(btrim(p.email), '') is not null
     and position('@' in p.email) > 1
   order by p.id;
$$;

comment on function public.operator_alert_recipients_v1(text, text) is
  'The operators entitled now to review an application of this type at this stage (administrators; for a claim before escalation also active marketplace_company_ingest holders): profile id and e-mail. service_role only; the one recipient lookup of the operator alerts.';

-- Service only. No client role may list what waits or read operators' addresses.
revoke all on function public.waiting_applications_v1() from public, anon, authenticated;
revoke all on function public.operator_alert_recipients_v1(text, text) from public, anon, authenticated;
grant execute on function public.waiting_applications_v1() to service_role;
grant execute on function public.operator_alert_recipients_v1(text, text) to service_role;

commit;
