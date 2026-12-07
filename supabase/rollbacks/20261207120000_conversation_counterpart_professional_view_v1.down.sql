-- Rollback for 20261207120000_conversation_counterpart_professional_view_v1.sql
-- Writes nothing back because the migration wrote no data. It removes the
-- conversation view and the internal helper, and restores
-- worker_skill_confirmations_standing_v1 to its 20261021095500 body, copied
-- byte for byte (create or replace keeps its grants and comment). The thread
-- then shows its honest "not available" state.

begin;

drop function if exists public.conversation_counterpart_professional_view_v1(uuid);

-- the 20261021095500 body, verbatim
create or replace function public.worker_skill_confirmations_standing_v1(p_worker_ids uuid[])
 returns table (worker_id uuid, skill_id uuid, state text)
 language plpgsql
 stable
 security definer
 set search_path to 'public'
as $$
#variable_conflict use_column
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if p_worker_ids is null or coalesce(cardinality(p_worker_ids), 0) = 0 then
    return;
  end if;
  if cardinality(p_worker_ids) > 500 then
    raise exception 'too_many_workers' using errcode = '22023';
  end if;

  return query
  with req as (
    -- only workers the caller can already see (= worker_skills_select RLS)
    select w.id as wid, w.profile_id as subject
      from public.workers w
     where w.id = any (p_worker_ids)
       and public.can_view_worker(w.id)
  ),
  flagged as (
    select ws.worker_id as wid, ws.skill_id as sid, ws.verified_by, ws.verified_at, r.subject
      from public.worker_skills ws
      join req r on r.wid = ws.worker_id
     where ws.verified is true
       and ws.skill_id is not null
  ),
  live as (
    select e.id as eid, e.worker_id as wid, r.subject
      from public.journal_entries e
      join req r on r.wid = e.worker_id
     where e.deleted_at is null
       and e.superseded_by is null
       -- counted once: a corrected original is replaced by its live correction
       and not exists (
         select 1 from public.journal_entries c
          where c.correction_of = e.id
            and c.deleted_at is null
            and c.superseded_by is null)
  ),
  decisions as (
    -- recognised, employer-basis, independent decisions on live entries
    select c.entry_id, c.id as cid, c.created_at, c.confirmation_scope, l.wid,
           case
             when c.confirmation_scope ->> 'decision' in ('approved', 'rejected', 'changes_requested')
               then c.confirmation_scope ->> 'decision'
             when c.confirmation_scope ->> 'action' = 'confirm'         then 'approved'
             when c.confirmation_scope ->> 'action' = 'reject'          then 'rejected'
             when c.confirmation_scope ->> 'action' = 'request_changes' then 'changes_requested'
             else null
           end as decision
      from public.journal_entry_confirmations c
      join live l on l.eid = c.entry_id
     where coalesce(c.confirmation_scope #>> '{authority,basis}', '') <> 'counterparty'
       and (l.subject is null or c.confirmer_id is distinct from l.subject)
  ),
  latest as (
    select distinct on (d.entry_id) d.entry_id, d.wid, d.decision
      from decisions d
     where d.decision is not null
     order by d.entry_id, d.created_at desc, d.cid desc
  ),
  confirmed as (
    select l.entry_id, l.wid from latest l where l.decision = 'approved'
  ),
  standing as (
    -- (a) the confirmed entry is linked to the skill; dated by each
    --     independent approval of that entry
    select k.wid, jes.skill_id as sid, d.created_at as approved_at
      from confirmed k
      join public.journal_entry_skills jes on jes.journal_entry_id = k.entry_id
      join decisions d on d.entry_id = k.entry_id and d.decision = 'approved'
    union
    -- (b) an independent approving decision on the confirmed entry named it
    select k.wid, (s.v)::uuid as sid, d.created_at as approved_at
      from confirmed k
      join decisions d on d.entry_id = k.entry_id and d.decision = 'approved'
      cross join lateral jsonb_array_elements_text(
        case when jsonb_typeof(d.confirmation_scope -> 'skills_confirmed') = 'array'
             then d.confirmation_scope -> 'skills_confirmed'
             else '[]'::jsonb end) as s(v)
     where s.v ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  )
  select f.wid, f.sid,
         case
           when f.subject is not null and f.verified_by = f.subject then
             case
               when f.verified_at is not null
                and exists (select 1 from standing s
                             where s.wid = f.wid and s.sid = f.sid
                               and s.approved_at > f.verified_at)
                 then 'standing'
               else 'self_confirmed'
             end
           when exists (select 1 from standing s where s.wid = f.wid and s.sid = f.sid) then 'standing'
           else 'withdrawn'
         end::text
    from flagged f;
end $$;

drop function if exists public.worker_skill_confirmation_states_internal_v1(uuid[]);

commit;
