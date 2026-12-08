-- Rollback for 20261208170000_workers_select_self_first_v1: the policy body
-- exactly as production holds it (pg_policies, read-only 2026-12-02 and
-- 2026-12-08): PERMISSIVE, roles {public}, SELECT,
-- qual = 'caller_has_worker_relation_v1(id)', with_check null.
-- Guard: refuses unless the policy is the forward body (or already restored),
-- so it never overwrites a body neither migration wrote.

begin;

do $guard$
begin
  if not exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'workers'
       and policyname = 'workers_select' and cmd = 'SELECT'
       and permissive = 'PERMISSIVE' and roles = '{public}'::name[] and with_check is null
       and qual in (
         '((profile_id = ( SELECT auth.uid() AS uid)) OR caller_has_worker_relation_v1(id))',
         'caller_has_worker_relation_v1(id)'
       )
  ) then
    raise exception '20261208170000 rollback: workers_select is neither the forward nor the original body; refusing';
  end if;
end
$guard$;

alter policy workers_select on public.workers
  using (caller_has_worker_relation_v1(id));

commit;
