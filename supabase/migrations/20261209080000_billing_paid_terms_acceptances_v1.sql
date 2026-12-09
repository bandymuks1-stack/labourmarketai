-- @human-gate-approved — acknowledgement ONLY that this is an intentional RED
-- change (a trigger, an UPDATE inside a DO block / function body). It is NOT the
-- owner's approval: draft PR + needs-human-gate; the owner approves and applies.
-- ════════════════════════════════════════════════════════════════════════
-- 20261209080000 — billing_paid_terms_acceptances v1 (OI-188).
--
-- OWNER DIRECTIVE (2026-12-08): before any paid order the buyer accepts the
-- Paid Services Terms (a versioned acceptance) and confirms they buy as a
-- business (B2B, not a consumer). Both are recorded.
--
-- SAFETY CLASS: RED (billing + new table + GRANT/REVOKE + a DO block that
-- writes the erasure registry). Draft PR + `needs-human-gate`; apply ONLY via
-- Supabase MCP `apply_migration` after explicit owner approval of THIS SQL.
-- Never `supabase db push`.
--
-- WHY A NEW TABLE (duplicate check, 2026-12-09): the repository holds three
-- acceptance-like stores and none is a contract acceptance per organization:
--   - `consents` (0001): legacy, per profile, no version, owner-editable
--     (insert/update/delete policies), deprecated in code and unused;
--   - `privacy_consent_events` (20260711130000): the GDPR processing-consent
--     ledger. Its CHECK `pce_disclosure_shape` forbids an organization on any
--     purpose other than employer disclosure, its RLS is "the person only,
--     employers read nothing", and its purpose rows are pinned to texts in
--     lib/privacy/consent-definitions.ts. A paid order is a contract between
--     the Seller and an ORGANIZATION that its billing managers must be able to
--     read; bending that ledger would loosen a privacy table's invariants;
--   - sign-up stores no terms acceptance at all.
-- So: one append-only acceptance row per checkout attempt, next to the other
-- billing tables, with their exact posture (service role writes, RLS reads).
-- It REUSES their ideas, not their tables: version + document hash pinning
-- (privacy_consent_purposes), append-only by grants (payment_webhook_events),
-- the organization read predicate (billing_tax_evidence).
--
-- WHAT
--   billing_paid_terms_acceptances — written ONLY by the checkout route
--   (app/api/billing/test-checkout/route.ts, service role) BEFORE a Stripe
--   Checkout Session is created; the route refuses the session when the row
--   cannot be written (fail closed). Each row: organization, user, plan,
--   terms slug + version + sha256 of the document text, the business-buyer
--   confirmation (CHECK: must be true), the page locale, test mode, the
--   server-side checkout operation, accepted_at.
--
-- RLS: SELECT for an active member of the row's organization
--   (`public.is_active_org_member(organization_id)`) or a platform admin.
--   NO insert/update/delete policy; grants: authenticated SELECT only,
--   service_role SELECT + INSERT (no UPDATE, no DELETE for anyone: the
--   record is append-only by grants; FK actions on erasure still run).
--
-- ERASURE (v3 registry): user_id = sever_sentinel (contract evidence kept,
-- the person re-pointed to the sentinel, legal review pending — the same
-- decision as billing_subscriptions / billing_tax_evidence).
--
-- COMPATIBILITY / BACKFILL: none — new table, ships empty. Until it is
-- applied the checkout route answers 503 `terms_acceptance_unavailable` and
-- creates NO session (fail closed): apply BEFORE deploying the route change.
-- ROLLBACK: supabase/rollbacks/20261209080000_billing_paid_terms_acceptances_v1.down.sql
--   (refuses while the table holds rows — evidence is archived first).
-- @plan-cache-proof: n/a — new table, empty at apply, written only by the checkout route; no RPC or SQL function reads it, the indexes back plain PostgREST lookups (organization, user)
--
-- POST-APPLY VERIFICATION (read-only):
--   select count(*) from public.billing_paid_terms_acceptances;            -- 0
--   select polname, polcmd from pg_policy
--    where polrelid = 'public.billing_paid_terms_acceptances'::regclass;   -- 1 row, r
--   select grantee, privilege_type from information_schema.role_table_grants
--    where table_name = 'billing_paid_terms_acceptances' order by 1, 2;
--   -- authenticated: SELECT; service_role: INSERT, SELECT
-- ════════════════════════════════════════════════════════════════════════

begin;

-- The foreign keys below briefly lock profiles, organizations and the
-- checkout operations: give up rather than queue writes behind a long holder.
set local lock_timeout = '5s';

create table if not exists public.billing_paid_terms_acceptances (
  id                        uuid primary key default gen_random_uuid(),
  organization_id           uuid references public.organizations(id) on delete set null,
  user_id                   uuid references public.profiles(id) on delete set null,
  plan_key                  text not null check (char_length(plan_key) between 1 and 40),
  terms_slug                text not null check (terms_slug ~ '^[a-z0-9-]{1,60}$'),
  terms_version             text not null check (char_length(terms_version) between 1 and 60),
  terms_document_sha256     text not null check (terms_document_sha256 ~ '^[0-9a-f]{64}$'),
  business_buyer_confirmed  boolean not null check (business_buyer_confirmed),
  locale                    text check (locale is null or locale ~ '^[a-z]{2}$'),
  test_mode                 boolean not null,
  checkout_operation_id     uuid references public.billing_checkout_operations(id) on delete set null,
  source                    text not null default 'web' check (char_length(source) between 1 and 40),
  accepted_at               timestamptz not null default now()
);

create index if not exists billing_paid_terms_acceptances_org_idx
  on public.billing_paid_terms_acceptances (organization_id, accepted_at desc);
create index if not exists billing_paid_terms_acceptances_user_idx
  on public.billing_paid_terms_acceptances (user_id, accepted_at desc);

comment on table public.billing_paid_terms_acceptances is
  'Paid Services Terms acceptance + business-buyer (B2B) confirmation, one row per checkout '
  'attempt, recorded BEFORE the Stripe Checkout Session is created (owner directive 2026-12-08, '
  'OI-188). Append-only: written only by the checkout route (service role), no update or delete '
  'grant. Readable by active members of the organization and platform admins.';

alter table public.billing_paid_terms_acceptances enable row level security;

create policy billing_paid_terms_acceptances_select on public.billing_paid_terms_acceptances
  for select to authenticated
  using (
    (organization_id is not null and public.is_active_org_member(organization_id))
    or public.is_admin()
  );
-- No insert/update/delete policies: writes are SERVER-only via the service role.

revoke all on table public.billing_paid_terms_acceptances from public, anon, authenticated, service_role;
grant select on public.billing_paid_terms_acceptances to authenticated;
grant select, insert on public.billing_paid_terms_acceptances to service_role;

-- GDPR erasure v3 (20261019140000) refuses while a person-referencing FK has no
-- registry decision.
do $$
begin
  if to_regclass('public.privacy_erasure_registry_v3') is null then
    return;
  end if;
  insert into public.privacy_erasure_registry_v3
    (schema_name, table_name, column_name, parent, fk_rule_expected, treatment, decided_by, legal_review, legal_basis, requires_external, retention, note) values
  ('public', 'billing_paid_terms_acceptances', 'user_id', 'profiles', 'set null', 'sever_sentinel', 'engineering', true,
   'Art. 17(3)(e) / 6(1)(b): evidence of the contract terms accepted for a paid order - LEGAL TO CONFIRM', null,
   'as long as the paid contract and its limitation period - LEGAL TO CONFIRM',
   'paid terms acceptance; the row stays, the person is re-pointed to the sentinel (same decision as billing_subscriptions)')
  on conflict (schema_name, table_name, column_name) do nothing;
end $$;

commit;

-- ROLLBACK (paired file supabase/rollbacks/20261209080000_billing_paid_terms_acceptances_v1.down.sql):
--   -- refuses while billing_paid_terms_acceptances holds rows (archive first)
--   delete from public.privacy_erasure_registry_v3 where table_name = 'billing_paid_terms_acceptances';
--   drop policy if exists billing_paid_terms_acceptances_select on public.billing_paid_terms_acceptances;
--   drop table if exists public.billing_paid_terms_acceptances;
