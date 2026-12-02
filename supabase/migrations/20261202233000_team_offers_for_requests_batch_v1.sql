-- =====================================================================
-- 20261202233000_team_offers_for_requests_batch_v1
-- PERFORMANCE ONLY. A batch door over the ONE receiver read; no rule of its own.
--
-- The receiving company's team / brigade offers are read per demand through
-- list_team_offers_for_request_v2(p_request_id). The bell, the chat's
-- client offers and the scouting page ask for up to 20 demands at once, so
-- one page view sent up to 20 parallel RPCs (51k calls since May, 292-748 ms
-- each at the edge for the two employers who use it; 20 pooled connections
-- held at once on a 60-connection Micro database).
--
-- list_team_offers_for_requests_v1(p_request_ids uuid[]) answers the same
-- question for many demands in ONE call. It decides NOTHING itself:
--   - it is SECURITY INVOKER: it runs with the caller's own identity;
--   - for each asked id it returns exactly the rows that
--     list_team_offers_for_request_v2(id) returns to that caller, in v2's own
--     order, tagged with the id (it CALLS v2; there is no second rule);
--   - it reads at most the first 20 positions of the array (the callers'
--     own scan bound), each distinct id once, nulls ignored;
--   - an unauthenticated caller gets v2's own refusal ('Not authenticated').
-- EXECUTE: authenticated only (revoked from public and anon).
--
-- Proof (read-only, production 2026-12-02): batch vs per-id v2 calls over
-- all 279 demands in chunks of 20, compared row for row (to_jsonb, EXCEPT ALL
-- both ways): 10 named actors (worker x2, manager, organization admin,
-- company owner, agency owner, platform admin, linked person, stranger:
-- 0 differences; anonymous: both refuse) plus every active member and every
-- requester (73 actors): 0 differences.
--
-- RED CLASS (new function + grants): human gate before apply. Apply only via
-- Supabase MCP apply_migration, after approval.
-- @human-gate-approved
-- ROLLBACK: supabase/rollbacks/20261202233000_team_offers_for_requests_batch_v1.down.sql
--   drop function if exists public.list_team_offers_for_requests_v1(uuid[]);
--   (nothing else depends on it; the app falls back to the per-id read)
-- =====================================================================

begin;

create or replace function public.list_team_offers_for_requests_v1(p_request_ids uuid[])
returns table (
  request_id uuid,
  offer_id uuid,
  team_org_id uuid,
  team_name text,
  status text,
  note text,
  offered_at timestamp with time zone,
  responded_at timestamp with time zone,
  assignment_id uuid,
  member_count integer,
  deployable_min integer,
  deployable_max integer,
  availability_status text,
  available_from date,
  destination_countries text[],
  accommodation_needed boolean,
  transport_own boolean,
  details_updated_at timestamp with time zone,
  skills jsonb,
  languages jsonb,
  consented_members integer,
  offer_kind text
)
language sql
stable
security invoker
set search_path = public
as $$
  with asked as materialized (
    select u.id, min(u.ord) as ord
      from unnest(p_request_ids[1:20]) with ordinality as u(id, ord)
     where u.id is not null
     group by u.id
  )
  select a.id,
         o.offer_id, o.team_org_id, o.team_name, o.status, o.note,
         o.offered_at, o.responded_at, o.assignment_id, o.member_count,
         o.deployable_min, o.deployable_max, o.availability_status,
         o.available_from, o.destination_countries, o.accommodation_needed,
         o.transport_own, o.details_updated_at, o.skills, o.languages,
         o.consented_members, o.offer_kind
    from asked a
    cross join lateral public.list_team_offers_for_request_v2(a.id)
         with ordinality as o(offer_id, team_org_id, team_name, status, note,
                              offered_at, responded_at, assignment_id, member_count,
                              deployable_min, deployable_max, availability_status,
                              available_from, destination_countries, accommodation_needed,
                              transport_own, details_updated_at, skills, languages,
                              consented_members, offer_kind, n)
   order by a.ord, o.n
$$;

revoke all on function public.list_team_offers_for_requests_v1(uuid[]) from public;
revoke all on function public.list_team_offers_for_requests_v1(uuid[]) from anon;
grant execute on function public.list_team_offers_for_requests_v1(uuid[]) to authenticated;

commit;
