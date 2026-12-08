-- vacancy_retention_protected_id_reads_v1: the vacancy-retention purge
-- (.github/workflows/vacancy-retention.yml) reads which public ads a person's
-- or company's record points at and never deletes those. It does that read as
-- service_role. Two of its three sources answer "permission denied" to that
-- role, so the purge fails closed and deletes nothing.
--
-- WHAT: one column, read only, on exactly those two tables: public_vacancy_id.
-- No other column, no write, no RLS policy, no grant to anon or authenticated,
-- no function. The third source (commercial_handoffs) is already readable.
-- RED: owner-approved apply only; nothing here deletes or changes a row.
--
-- @human-gate-approved — TIER: RED (privilege change). The annotation only
-- moves the CI finding to the human gate; it is NOT an approval, and this
-- file is NOT applied. The owner applies it manually after approval.
--
-- -- ROLLBACK
-- supabase/rollbacks/20261208150000_vacancy_retention_protected_id_reads_v1.down.sql

begin;

grant select (public_vacancy_id) on public.worker_saved_opportunities to service_role;
grant select (public_vacancy_id) on public.demand_interest_signals to service_role;

commit;
