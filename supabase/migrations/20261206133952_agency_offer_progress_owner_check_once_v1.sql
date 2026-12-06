-- RED CLASS (SECURITY DEFINER body replacement): human gate before apply.
-- Draft, needs-human-gate, NOT applied. Apply only via Supabase MCP
-- `apply_migration` after the owner's approval; never `supabase db push`.
--
-- list_agency_offer_progress_v1: the caller's ownership check runs once per
-- offer instead of once per offer for every share x connection pair.
--
-- Production, read-only, 2026-12-02, as an agency owner (41 visible offers):
-- the planner put `agency_candidate_offers` on the inner side of a nested
-- loop over shares x connections (105 pairs) and re-ran
-- `owns_company(o.agency_company_id)` for every offer in every pair:
-- 105 x 45 calls, 44,989 buffers, 2,523 ms. Edge logs, last 24 h:
-- `/rpc/list_agency_offer_progress_v1` mean 3,032 ms, p95 3,625 ms.
-- With the caller's offers fixed first in a MATERIALIZED CTE the check runs
-- 45 times, the joins become a hash join + primary-key lookups:
-- 1,184 buffers, 31 ms, the same 41 rows.
--
-- Nothing else changes: the same columns and types, the same predicates
-- (owns_company on the offer's agency, active connection, active share), the
-- same review-stage CASE, the same order and limit, SECURITY DEFINER,
-- STABLE, search_path and grants (create or replace keeps the ACL).
--
-- Guard: the replacement only runs over the exact body production holds
-- today, or its repo-replay twin (md5 of prosrc). Any other body aborts, so a later change is never
-- overwritten blindly.
-- Rollback: supabase/rollbacks/20261206133952_agency_offer_progress_owner_check_once_v1.down.sql

do $guard$
declare
  v_md5 text;
begin
  select md5(p.prosrc) into v_md5
    from pg_catalog.pg_proc p
   where p.oid = 'public.list_agency_offer_progress_v1()'::regprocedure;
  -- a44a49…: production (read 2026-12-02). 4de803…: the same body as the repo
  -- replays it from 20260901052300, which keeps one inline SQL comment that
  -- production's copy does not have. Same statement, different bytes.
  if v_md5 is null or v_md5 not in ('a44a490a945410cdea6803c094804e58', '4de803ae5c69486399d2f2a36d7d859b') then
    raise exception 'list_agency_offer_progress_v1 body differs from the reviewed production body (md5 %); reconcile first', v_md5;
  end if;
end
$guard$;

create or replace function public.list_agency_offer_progress_v1()
returns table (
  offer_id     uuid,
  request_id   uuid,
  worker_id    uuid,
  offer_status text,
  review_stage text,
  created_at   timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  with mine as materialized (
    -- caller = agency owner; evaluated once per offer row
    select o.* from public.agency_candidate_offers o
     where public.owns_company(o.agency_company_id)
  )
  select o.id, o.request_id, o.worker_id, o.status,
    case
      when exists (select 1 from public.booking_requests b
                    where b.request_id = o.request_id and b.worker_id = o.worker_id
                      and b.status = 'accepted') then 'accepted'
      when exists (select 1 from public.booking_requests b
                    where b.request_id = o.request_id and b.worker_id = o.worker_id
                      and b.status = 'proposed') then 'booking_started'
      when exists (select 1 from public.demand_shortlist d
                    where d.request_id = o.request_id and d.worker_id = o.worker_id
                      and d.owner_id = (select r.profile_id from public.customer_requests r where r.id = o.request_id)
                      and d.status = 'not_fit') then 'rejected'
      when exists (select 1 from public.conversations cv
                    join public.workers w on w.id = o.worker_id
                    join public.conversation_participants cp
                      on cp.conversation_id = cv.id and cp.profile_id = w.profile_id
                    where cv.source_type = 'scouting' and cv.source_id = o.request_id) then 'contacted'
      when exists (select 1 from public.demand_shortlist d
                    where d.request_id = o.request_id and d.worker_id = o.worker_id
                      and d.owner_id = (select r.profile_id from public.customer_requests r where r.id = o.request_id)) then 'reviewed'
      else 'offered'
    end as review_stage,
    o.created_at
    from mine o
    join public.agency_client_request_shares s on s.id = o.request_share_id
    join public.agency_client_connections c on c.id = o.connection_id
   where c.status = 'active'
     and s.status = 'active'
   order by o.created_at desc
   limit 200;
$$;

-- Grant hygiene, re-asserted exactly as 20260901052300 did (fail-closed on a
-- database where the bridge grants never ran). Production's ACL today is
-- {postgres=X, authenticated=X}; these three statements leave it unchanged.
revoke all on function public.list_agency_offer_progress_v1() from public;
revoke all on function public.list_agency_offer_progress_v1() from anon;
grant execute on function public.list_agency_offer_progress_v1() to authenticated;
