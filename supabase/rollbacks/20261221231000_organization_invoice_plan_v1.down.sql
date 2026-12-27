-- Rollback of 20261221231000_organization_invoice_plan_v1.
-- Drops the function only. Plans already given stay until their end date and the
-- audit rows stay: a company that paid never loses its plan to a rollback.
begin;
drop function if exists public.set_organization_invoice_plan_v1(uuid, text, timestamptz, text, uuid);
commit;
