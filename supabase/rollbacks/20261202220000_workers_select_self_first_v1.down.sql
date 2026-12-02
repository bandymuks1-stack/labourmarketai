-- Rollback for 20261202220000_workers_select_self_first_v1: the policy body
-- exactly as production held it on 2026-12-02 (pg_policies.qual =
-- 'caller_has_worker_relation_v1(id)').

begin;

alter policy workers_select on public.workers
  using (caller_has_worker_relation_v1(id));

commit;
