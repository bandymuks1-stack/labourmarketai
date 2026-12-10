-- DOWN for 20261209080000_billing_paid_terms_acceptances_v1.sql
-- A terms acceptance is contract evidence: the rollback REFUSES while the table
-- holds rows (archive them first — nothing is dropped silently). Apply ONLY via
-- Supabase MCP apply_migration after human approval; never `db push`.
-- Deploy the previous checkout route first (the current one refuses every
-- session without this table).
-- The buyer-neutral columns (subject_type, buyer_type, withdrawal_acknowledged_at)
-- and the five billing_paid_terms_acceptances_* CHECK constraints (OI-193) go
-- with the table: nothing else to undo. The SELECT policy (billing managers:
-- public.org_owner_admin_v1, review of #4056 N1) is dropped below; the helper
-- function belongs to 20260817140000 and is NOT dropped here.
begin;
set local lock_timeout = '5s';
do $$
declare n bigint;
begin
  if to_regclass('public.billing_paid_terms_acceptances') is not null then
    -- Lock first, so no checkout insert can land between the count and the drop.
    execute 'lock table public.billing_paid_terms_acceptances in access exclusive mode';
    execute 'select count(*) from public.billing_paid_terms_acceptances' into n;
    if n > 0 then
      raise exception 'ROLLBACK REFUSED: billing_paid_terms_acceptances holds % row(s) - archive them first', n;
    end if;
  end if;
  if to_regclass('public.privacy_erasure_registry_v3') is not null then
    delete from public.privacy_erasure_registry_v3
     where schema_name = 'public' and table_name = 'billing_paid_terms_acceptances'
       and column_name = 'user_id';
  end if;
end $$;
drop policy if exists billing_paid_terms_acceptances_select on public.billing_paid_terms_acceptances;
drop index if exists public.billing_paid_terms_acceptances_user_idx;
drop index if exists public.billing_paid_terms_acceptances_org_idx;
drop table if exists public.billing_paid_terms_acceptances;
commit;
