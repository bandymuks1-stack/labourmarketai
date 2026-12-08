-- ROLLBACK of 20261208150000_vacancy_retention_protected_id_reads_v1:
-- withdraw exactly the two column reads it granted. No row changes.
-- Afterwards the vacancy-retention purge fails closed again (deletes nothing).

begin;

revoke select (public_vacancy_id) on public.worker_saved_opportunities from service_role;
revoke select (public_vacancy_id) on public.demand_interest_signals from service_role;

commit;
