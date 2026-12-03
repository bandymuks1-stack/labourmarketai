-- RED CLASS (new function + GRANT): human gate before apply.
-- Draft, needs-human-gate, NOT applied. Apply only via Supabase MCP
-- `apply_migration` after the owner's approval; never `supabase db push`.
--
-- worker_avatar_paths_v1: the roster's photo paths in ONE call.
--
-- The people roster asked `worker_avatar_path_v1` once per member (one HTTP
-- round trip and one signing call each; production edge logs, 2026-12-02:
-- 3 calls in one /dashboard/company/people load, up to the roster size).
--
-- ONE OWNER PER RULE: this function decides NOTHING. For every id it returns
-- exactly `public.worker_avatar_path_v1(id)` — the single function's own
-- answer, under the caller's own session — and leaves out the ids that
-- function answers NULL for. It holds no predicate of its own, so the two can
-- never disagree, and a future change of the photo rule is made in ONE place.
--
-- SECURITY INVOKER: it gains no privilege; the single (SECURITY DEFINER)
-- function keeps doing the authorization. Bounded: the first 200 distinct ids.
-- Each id's answer is computed ONCE (materialized), not once per clause.
--
-- Equivalence, production read-only 2026-12-02: for 5 actors (company owner,
-- manager, agency owner, worker, a stranger) over all 436 worker ids, the
-- set of (worker_id, path) from this body equals the single function's
-- answers: 0 mismatches.
--
-- Rollback: supabase/rollbacks/20261202200000_worker_avatar_paths_v1.down.sql

create or replace function public.worker_avatar_paths_v1(p_worker_ids uuid[])
returns table (worker_id uuid, avatar_path text)
language sql
stable
security invoker
set search_path = public
as $$
  with asked as materialized (
    select distinct unnest(p_worker_ids[1:200]) as worker_id
  ),
  answered as materialized (
    select a.worker_id, public.worker_avatar_path_v1(a.worker_id) as avatar_path
    from asked a
    where a.worker_id is not null
  )
  select answered.worker_id, answered.avatar_path
  from answered
  where answered.avatar_path is not null
$$;

revoke all on function public.worker_avatar_paths_v1(uuid[]) from public;
revoke all on function public.worker_avatar_paths_v1(uuid[]) from anon;
grant execute on function public.worker_avatar_paths_v1(uuid[]) to authenticated;
