-- Rollback for 20261210095000_operator_alert_reads_v1.
--
-- The migration created two read-only functions and nothing else (no table, no column, no row),
-- so dropping them restores the earlier state exactly and loses no data. While they are absent
-- the platform e-mail sweep answers 503 needs_migration and raises no operator alert.
-- Run this BEFORE rolling back 20261210094000_platform_email_deliveries_v1. Safe to run twice.

begin;

drop function if exists public.operator_alert_recipients_v1(text, text);
drop function if exists public.waiting_applications_v1();

commit;
