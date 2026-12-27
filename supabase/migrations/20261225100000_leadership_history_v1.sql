-- @human-gate-approved — marks this SQL for the owner's review of the exact head;
-- it is not an approval by itself.
-- @plan-cache-proof: scripts/db-proof/plan-cache-probe.sql via scripts/db-proof/leadership-history-v1.sh (300 000 audit rows), auto + force_generic_plan, 50 ms budget
-- OI-155, decision 0025 rule 4. A person's recorded leadership survives the
-- end of access. Same-day roles belong to the person’s history. Reading an
-- organization's own earlier periods keeps the separate, narrower eligibility
-- that was approved for that read.
-- Rollback: supabase/rollbacks/20261225100000_leadership_history_v1.down.sql

create index if not exists audit_logs_membership_role_change_idx
  on public.audit_logs (entity_id, occurred_at)
  where action = 'membership_change_role';

-- Only the two definer reads below use this reconstruction. Membership and
-- audit identifiers stay internal. A backfill records no known start date.
create or replace function public._my_leadership_episodes_v1()
 returns table (
   membership_id uuid, start_change_id uuid, organization_id uuid,
   display_name text, legal_name text, relationship text,
   started_at timestamptz, recorded_at timestamptz, ended_at timestamptz
 )
 language sql
 stable security invoker
 set search_path to ''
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
    select a.entity_id as id, a.id as change_id, a.payload ->> 'from_role' as from_role,
           a.occurred_at as changed_at, lag(a.id) over by_membership as previous_id,
           lag(a.occurred_at) over by_membership as previous_at
      from public.audit_logs a
     where a.action = 'membership_change_role'
       and a.entity_id in (select mine.id from mine)
       and a.entity = 'company_memberships'
       and a.payload ->> 'result' = 'role_changed'
    window by_membership as (partition by a.entity_id order by a.occurred_at, a.id)
  ), latest as (
    select distinct on (c.id) c.id, c.change_id, c.changed_at
      from changes c
     order by c.id, c.changed_at desc, c.change_id desc
  ), held as (
    select m.id, c.previous_id as start_change_id, m.organization_id, c.from_role as held_role,
           coalesce(c.previous_at, m.known_start) as started_at,
           coalesce(c.previous_at, m.accepted_at) as recorded_at, c.changed_at as ended_at
      from changes c join mine m on m.id = c.id
    union all
    select m.id, l.change_id, m.organization_id, m.role,
           coalesce(l.changed_at, m.known_start), coalesce(l.changed_at, m.accepted_at), m.ended_at
      from mine m left join latest l on l.id = m.id
  )
  select h.id, h.start_change_id, h.organization_id, o.display_name, o.legal_name,
         h.held_role, h.started_at, h.recorded_at, h.ended_at
    from held h
    join public.organizations o on o.id = h.organization_id
   where h.held_role in ('owner', 'manager');
$function$;

revoke all on function public._my_leadership_episodes_v1() from public, anon, authenticated, service_role;

create or replace function public.my_leadership_history_v1()
 returns table (
   organization_id uuid, display_name text, legal_name text, relationship text,
   started_on date, ended_on date, episode_id text
 )
 language sql
 stable security definer
 set search_path to ''
as $function$
  select h.organization_id, h.display_name, h.legal_name, h.relationship,
         (h.started_at at time zone 'UTC')::date, (h.ended_at at time zone 'UTC')::date,
         -- An episode is anchored to its beginning, even after it ends.
         encode(sha256(convert_to(h.membership_id::text || ':' ||
                                  coalesce(h.start_change_id::text, 'initial'), 'UTF8')), 'hex') as episode_id
    from public._my_leadership_episodes_v1() h
   where h.ended_at is null or h.ended_at >= h.recorded_at
   order by h.ended_at desc nulls first, h.recorded_at desc, episode_id;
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
 set search_path to ''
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
       or exists (
         -- Apply the original caller-wide cap before checking the requested
         -- organization. The complete personal read is never an access grant.
         select 1
           from (select h.organization_id
                   from public._my_leadership_episodes_v1() h
                  where h.ended_at is null
                     or (h.ended_at at time zone 'UTC')::date > (h.recorded_at at time zone 'UTC')::date
                  order by h.ended_at desc nulls first, h.recorded_at desc,
                           h.membership_id, h.start_change_id nulls first
                  limit 200) l
          where l.organization_id = p.organization_id))
   order by p.created_at, p.id;
$function$;

revoke all on function public.my_worked_organization_periods_v1(uuid[]) from public;
revoke all on function public.my_worked_organization_periods_v1(uuid[]) from anon;
grant execute on function public.my_worked_organization_periods_v1(uuid[]) to authenticated;
