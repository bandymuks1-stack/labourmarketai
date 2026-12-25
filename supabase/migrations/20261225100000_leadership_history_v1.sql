-- @human-gate-approved — marks this SQL for the owner's review of the exact head;
-- it is not an approval by itself.
-- @plan-cache-proof: scripts/db-proof/plan-cache-probe.sql via scripts/db-proof/leadership-history-v1.sh (300 000 audit rows), auto + force_generic_plan, worst call 5.4 ms (50.3 ms without the index)
-- ============================================================================
-- leadership_history_v1 — leadership that ended stays in the person's history,
-- with its period (audit 2026-12-05 I1, OI-155; decision 0025 rule 4).
--
-- Today a person's leadership known only from a governing membership is read
-- from their live access: it disappears when the membership ends, the earlier
-- role is overwritten when the role changes, and it never carries a period.
-- The facts are already recorded: company_memberships keeps accepted_at and
-- revoked_at, and every role change is an audit row with the role before and
-- after. Nothing new is stored.
--
-- Change (read-only; no table, policy or data is changed):
--   1. my_leadership_history_v1() — the CALLER's own owner / manager roles:
--      organization, its name, the role, since when and until when. Only the
--      caller's own membership rows, only accepted ones. NOT returned: who
--      invited, changed or ended the role.
--      · started_on is stated only when it is known: an accepted invitation,
--        or a role change. A membership written by a backfill or when the
--        organization was created here carries the date it was recorded, not
--        the date the person began to lead; it is returned as NULL.
--      · A role that began and ended on one day is not a period and is left out.
--   2. my_worked_organization_periods_v1 — one more arm: the stated earlier
--      periods of an organization the caller led (same fields as before).
--   3. one partial index on audit_logs for the role changes of a membership.
--   SECURITY DEFINER, STABLE, search_path public, EXECUTE for authenticated only.
--
-- Rollback: supabase/rollbacks/20261225100000_leadership_history_v1.down.sql
-- ============================================================================

create index if not exists audit_logs_membership_role_change_idx
  on public.audit_logs (entity_id, occurred_at)
  where action = 'membership_change_role';

create or replace function public.my_leadership_history_v1()
 returns table (
   organization_id uuid,
   display_name text,
   legal_name text,
   relationship text,
   started_on date,
   ended_on date
 )
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  with mine as (
    select m.id, m.organization_id, m.role, m.accepted_at,
           case when m.source = 'invite' then m.accepted_at end as known_start,
           case when m.status = 'revoked' then m.revoked_at end as ended_at
      from public.company_memberships m
     where auth.uid() is not null
       and m.profile_id = auth.uid()
       and m.status in ('active', 'revoked')
       and m.accepted_at is not null
  ), changes as (
    select a.entity_id as id, a.payload ->> 'from_role' as from_role, a.occurred_at as changed_at,
           lag(a.occurred_at) over (partition by a.entity_id order by a.occurred_at, a.id) as previous_at
      from public.audit_logs a
     where a.action = 'membership_change_role'
       and a.entity_id in (select mine.id from mine)
       and a.entity = 'company_memberships'
       and a.payload ->> 'result' = 'role_changed'
  ), held as (
    -- each role before a change …
    select m.organization_id, c.from_role as held_role,
           coalesce(c.previous_at, m.known_start) as started_at,
           coalesce(c.previous_at, m.accepted_at) as recorded_at,
           c.changed_at as ended_at
      from changes c join mine m on m.id = c.id
    union all
    -- … and the last one, still held or ended with the membership.
    select m.organization_id, m.role,
           coalesce(l.last_at, m.known_start),
           coalesce(l.last_at, m.accepted_at),
           m.ended_at
      from mine m
      left join lateral (select max(c.changed_at) as last_at from changes c where c.id = m.id) l on true
  )
  select h.organization_id, o.display_name, o.legal_name, h.held_role,
         (h.started_at at time zone 'UTC')::date,
         (h.ended_at at time zone 'UTC')::date
    from held h
    join public.organizations o on o.id = h.organization_id
   where h.held_role in ('owner', 'manager')
     and (h.ended_at is null
          or (h.ended_at at time zone 'UTC')::date > (h.recorded_at at time zone 'UTC')::date)
   order by h.ended_at desc nulls first, h.recorded_at desc
   limit 200;
$function$;

revoke all on function public.my_leadership_history_v1() from public;
revoke all on function public.my_leadership_history_v1() from anon;
grant execute on function public.my_leadership_history_v1() to authenticated;

create or replace function public.my_worked_organization_periods_v1(p_org_ids uuid[])
 returns table (
   id uuid,
   organization_id uuid,
   period_label text,
   legal_entity_label text,
   legal_entity_relation text,
   basis text,
   period_start date,
   period_end date,
   continuity text,
   source_labels text[],
   supersedes_id uuid,
   created_at timestamptz
 )
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select p.id, p.organization_id, p.period_label, p.legal_entity_label,
         p.legal_entity_relation, p.basis, p.period_start, p.period_end, p.continuity,
         p.source_labels, p.supersedes_id, p.created_at
    from public.organization_history_periods p
   where auth.uid() is not null
     and p.organization_id = any (p_org_ids[1:100])
     and (
       exists (select 1 from public.engagement_contexts ec
                where ec.organization_id = p.organization_id
                  and ec.profile_id = auth.uid())
       or exists (select 1 from public.organization_people op
                   where op.organization_id = p.organization_id
                     and op.linked_profile_id = auth.uid()
                     and op.link_state = 'linked'
                     and op.link_method = 'worker_confirmed')
       or exists (select 1 from public.my_leadership_history_v1() l
                   where l.organization_id = p.organization_id))
   order by p.created_at, p.id;
$function$;

revoke all on function public.my_worked_organization_periods_v1(uuid[]) from public;
revoke all on function public.my_worked_organization_periods_v1(uuid[]) from anon;
grant execute on function public.my_worked_organization_periods_v1(uuid[]) to authenticated;
