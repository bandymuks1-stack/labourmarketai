-- Rollback for 20261210095000_waiting_applications_v1.
--
-- The migration created one read-only function and nothing else (no table, no column, no row),
-- so dropping it restores the earlier state exactly and loses no data. While it is absent the
-- platform e-mail sweep answers 503 needs_migration and raises no operator alert.
-- Safe to run twice.

begin;

drop function if exists public.waiting_applications_v1();

commit;
