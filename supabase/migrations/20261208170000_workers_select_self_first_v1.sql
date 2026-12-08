-- =====================================================================
-- 20261208170000_workers_select_self_first_v1
-- PERFORMANCE ONLY. Same rule, same rows, same roles, same command.
--
-- workers_select is `caller_has_worker_relation_v1(id)`. That SQL function
-- is not inlined: every statement that reads a `workers` row plans and runs
-- its whole body (owns_worker plus nine relation branches over
-- company_workers, agency_workers, engagements, projects and bookings).
-- Measured on production 2026-12-02: ONE worker reading their OWN row costs
-- 1,554 buffer hits and 18-44 ms, on every request that touches the row
-- (the session worker row, the shell, every policy sub-query on `workers`).
--
-- The rewrite puts the caller's own row first:
--   (profile_id = (select auth.uid())) OR caller_has_worker_relation_v1(id)
-- The first branch is exactly the function's own first branch,
-- owns_worker(id) = EXISTS (workers x WHERE x.id = id AND
-- x.profile_id = auth.uid()), which for the row itself is
-- profile_id = auth.uid(). So the predicate is the same boolean on every row.
-- OR stops at the first true branch, so the caller's own row never runs the
-- function: 3 buffer hits and 1 ms in the same measurement. For every other
-- row the function still decides, unchanged.
--
-- Proof (read-only, production 2026-12-02): old vs new predicate over all
-- 438 workers rows x 10 actors (worker, worker with documents, manager,
-- organization admin, company owner, agency owner, platform admin, linked
-- person, stranger, anonymous) = 4,380 evaluations, 0 mismatches.
--
-- RED CLASS (ALTER POLICY): human gate before apply. Apply only via
-- Supabase MCP apply_migration, after approval.
-- @human-gate-approved
-- Drift guard: refuses unless production's policy is exactly PERMISSIVE,
-- roles {public}, SELECT, qual 'caller_has_worker_relation_v1(id)', no WITH CHECK
-- (production read-only 2026-12-08: identical).
-- ROLLBACK: supabase/rollbacks/20261208170000_workers_select_self_first_v1.down.sql
--   restores the body exactly: alter policy workers_select on public.workers
--   using (caller_has_worker_relation_v1(id));
-- =====================================================================

begin;

do $guard$
begin
  if not exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'workers'
       and policyname = 'workers_select' and cmd = 'SELECT'
       and permissive = 'PERMISSIVE' and roles = '{public}'::name[]
       and qual = 'caller_has_worker_relation_v1(id)' and with_check is null
  ) then
    raise exception '20261208170000: workers_select is not the expected body; refusing to overwrite it';
  end if;
end
$guard$;

alter policy workers_select on public.workers
  using (((profile_id = (select auth.uid())) OR caller_has_worker_relation_v1(id)));

commit;
