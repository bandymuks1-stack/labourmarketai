-- @human-gate-approved — acknowledgement ONLY that this is an intentional RED
-- change (a constraint remodel on billing_customers, an UPDATE that labels the
-- retired pilot-pass rows, new CHECKs and unique indexes on billing tables). It
-- is NOT the owner's approval: draft PR + needs-human-gate; the owner approves
-- and applies. Apply ONLY via Supabase MCP `apply_migration`; never `db push`.
-- ════════════════════════════════════════════════════════════════════════
-- 20261209210000 — per-subject Stripe customers + one-time purchases v1
-- (OI-197 RED steps 7 and 8).
--
-- OWNER DIRECTIVE (2026-12-09): ONE payment mechanism for persons and
-- organizations, supporting one-time AND recurring purchases. B2B and B2C
-- terms stay separate. Organization plan sales (FREE / START / BUSINESS /
-- PREMIUM) must not change behaviour.
--
-- SAFETY CLASS: RED (billing; constraint remodel; data UPDATE; CHECKs; a new
-- table with GRANT/REVOKE; an erasure-registry INSERT in a DO block).
--
-- ── STEP 7: a Stripe customer per BILLING SUBJECT ──────────────────────────
-- Today `billing_customers` holds ONE customer per PAYER profile
-- (unique (owner_id, provider, test_mode)), and every checkout the payer
-- starts — personal or for any organization — reuses it. A person's own
-- consumer purchase must never share a Stripe customer with an organization's
-- B2B purchases (different terms, VAT treatment, invoices, disputes).
--   subject_type
--     'payer'        — the EXISTING rows: the payer's customer that the
--                      organization checkout used before. Kept as is: the
--                      subscriptions bought on it keep working. Default of the
--                      column, so an older build's insert stays valid.
--     'profile'      — a person's OWN customer (subject = profiles.id =
--                      owner_id), used only for the person's purchases.
--     'organization' — an organization's own customer (subject =
--                      organization_id). New organization checkouts use it, so
--                      every billing manager can manage and cancel the plan.
--                      owner_id is NULL: it is nobody's personal row, so the
--                      erasure of the person who paid (owner_id cascade /
--                      registry 'delete_rows') never removes it, and the
--                      owner_id RLS never shows it to a former member.
--   organization_id — NO foreign key on purpose (same doctrine as
--     billing_subscriptions.origin_organization_id): the mapping of a deleted
--     organization must not be nulled into a person's scope.
--   Uniqueness: the payer constraint is replaced by three partial unique
--     indexes, one per subject kind and mode. The existing
--     unique (provider, provider_customer_id) STAYS: one Stripe customer id
--     can never be mapped to two subjects — a person and an organization can
--     never share a customer.
--
-- ── STEP 8: one-time purchases on the same ledger ──────────────────────────
-- billing_subscriptions stays the ONE ledger (plans and add-ons, recurring and
-- one-time). A one-time purchase is a paid Checkout Session in `payment` mode,
-- stored with provider_subscription_id = 'onetime_<checkout session id>'
-- (same idea as the retired pilot pass 'pilotpass_<session>').
--   kind ('one_time' | 'recurring', default 'recurring'): every existing row
--     and every subscription keeps 'recurring' by default; the retired pilot
--     pass rows (paid one-time sessions) are labelled 'one_time' below.
--   provider_checkout_session_id — idempotency on the Stripe session id
--     (unique per provider); required on a one-time row (CHECK).
--   provider_payment_intent_id — the payment a refund names (charge.refunded
--     carries the payment intent, not the session); unique per provider.
--   Duplicate ACTIVE purchases: one active (trialing / active / past_due) row
--     per billing subject + product + provider + mode. The subject key uses
--     the scope convention of billing_checkout_operations.scope_key
--     ('profile:<owner>' / 'organization:<origin org>'). The existing
--     personal and organization unique indexes (20260806220000) already allow
--     one row per subject + plan; this index keeps the ACTIVE rule even if
--     those are ever relaxed for repeatable add-ons.
--
-- RLS / GRANTS (steps 7 + 8): billing_customers keeps its policy.
-- billing_subscriptions keeps its policy too: a person still reads, exports
-- (lib/privacy/export-data runs under their own RLS) and can cancel the
-- subscriptions they started themself.
-- Their existing table grants already cover the new columns. The ONLY new table is billing_sale_records
-- (section SALE RECORDS below): RLS on, admin SELECT, explicit narrow grants
-- (service_role SELECT + INSERT only), one erasure registry row for owner_id.
--
-- COMPATIBILITY: the TypeScript ships tolerant of the columns being absent
-- (42703 → the legacy query / needs-migration) and writes the new columns only
-- for a one-time purchase, which no product sells today. Apply before any
-- one-time product is made sellable.
--
-- ROLLBACK LIMITS (honest): CODE ROLLBACK BOUNDARY (review of #4053). A build
-- from before this PR looks the payer customer up by (owner_id, provider,
-- test_mode) only, with no subject_type filter. An 'organization' customer
-- (owner_id NULL) can never match it. A 'profile' customer (owner_id = the
-- person) CAN: if that person has no payer row, the old build would hand the
-- person's OWN consumer customer to an organization checkout. So the code may
-- be rolled back to a pre-#4053 build ONLY while
--   select count(*) from public.billing_customers where subject_type = 'profile'
-- answers 0 — in practice: before BILLING_PERSON_ENABLED is first switched on
-- (the person add-on checkout is the only writer of 'profile' rows). After
-- that, fix forward (or roll back only to a build that has the subject_type
-- filter in findBillingCustomer). The current build's payer lookup reads
-- subject_type = 'payer' only, so it never picks a person's customer. The SCHEMA can be rolled back only
-- until the first real use: one organization customer (the first checkout
-- after the apply) or one sale record makes the down file refuse, because
-- dropping them would lose customer mappings and 10-year VAT records. After
-- that, fix forward.
--
-- ROLLBACK: supabase/rollbacks/20261209210000_billing_subject_customers_one_time_v1.down.sql
-- (refuses while 'profile' / 'organization' customer rows or one-time rows
-- other than the retired pilot passes exist).
-- ════════════════════════════════════════════════════════════════════════

-- @plan-cache-proof: n/a — unique/partial indexes for integrity on billing tables plus two plain indexes on a NEW table (empty at apply) read only by the service-role OSS total; no RPC or SQL function reads any of them.

begin;
-- Never queue behind a long transaction: with the locks not free in 5 seconds
-- the apply fails with nothing changed, and is simply run again.
set local lock_timeout = '5s';

do $$
begin
  if to_regclass('public.billing_customers') is null
     or to_regclass('public.billing_subscriptions') is null then
    raise exception 'billing tables missing — 20260613200000 expected before this migration';
  end if;
end $$;

-- ── STEP 7 ────────────────────────────────────────────────────────────────
alter table public.billing_customers
  add column if not exists subject_type text not null default 'payer',
  add column if not exists organization_id uuid;

alter table public.billing_customers
  drop constraint if exists billing_customers_subject_type_check;
alter table public.billing_customers
  add constraint billing_customers_subject_type_check
  check (subject_type in ('payer', 'profile', 'organization'));

-- An organization's customer has no owning person (owner_id NULL, see above).
alter table public.billing_customers
  alter column owner_id drop not null;

alter table public.billing_customers
  drop constraint if exists billing_customers_subject_shape_check;
alter table public.billing_customers
  add constraint billing_customers_subject_shape_check
  check (
    (subject_type = 'organization' and organization_id is not null and owner_id is null)
    or (subject_type in ('payer', 'profile') and organization_id is null and owner_id is not null)
  );

-- Uniqueness remodel: the payer key becomes one of three partial keys. The
-- payer index covers exactly the rows the dropped constraint covered.
alter table public.billing_customers
  drop constraint if exists billing_customers_owner_provider_mode_key;

create unique index if not exists billing_customers_payer_mode_uniq
  on public.billing_customers (owner_id, provider, test_mode)
  where subject_type = 'payer';

create unique index if not exists billing_customers_profile_mode_uniq
  on public.billing_customers (owner_id, provider, test_mode)
  where subject_type = 'profile';

create unique index if not exists billing_customers_organization_mode_uniq
  on public.billing_customers (organization_id, provider, test_mode)
  where subject_type = 'organization';

comment on column public.billing_customers.subject_type is
  'Which billing subject this Stripe customer belongs to (OI-197 step 7): '
  'payer = the payer profile''s customer (organization checkouts before this migration); '
  'profile = a person''s own customer (owner_id = the person), used only for '
  'the person''s purchases; organization = the organization''s own customer '
  '(organization_id). One provider customer id maps to ONE row (unique '
  '(provider, provider_customer_id)): a person and an organization never share.';

comment on column public.billing_customers.organization_id is
  'organizations.id of an organization-subject customer; NULL otherwise. No FK '
  'on purpose: a deleted organization''s mapping is never folded into a person''s scope.';

-- ── STEP 8 ────────────────────────────────────────────────────────────────
alter table public.billing_subscriptions
  add column if not exists kind text not null default 'recurring',
  add column if not exists provider_checkout_session_id text,
  add column if not exists provider_payment_intent_id text;

-- The retired pilot pass (pilot-pass-core.ts) was a paid one-time session; its
-- rows say so. 'pilotpass_' is 10 characters: the session id follows.
update public.billing_subscriptions
   set kind = 'one_time',
       provider_checkout_session_id = substr(provider_subscription_id, 11)
 where provider_subscription_id like 'pilotpass\_%'
   and provider_checkout_session_id is null;

alter table public.billing_subscriptions
  drop constraint if exists billing_subscriptions_kind_check;
alter table public.billing_subscriptions
  add constraint billing_subscriptions_kind_check
  check (kind in ('one_time', 'recurring'));

alter table public.billing_subscriptions
  drop constraint if exists billing_subscriptions_one_time_shape_check;
alter table public.billing_subscriptions
  add constraint billing_subscriptions_one_time_shape_check
  check (kind = 'recurring' or provider_checkout_session_id is not null);

-- Idempotency on the Stripe Checkout Session id and on the payment.
create unique index if not exists billing_subscriptions_checkout_session_uniq
  on public.billing_subscriptions (provider, provider_checkout_session_id)
  where provider_checkout_session_id is not null;

create unique index if not exists billing_subscriptions_payment_intent_uniq
  on public.billing_subscriptions (provider, provider_payment_intent_id)
  where provider_payment_intent_id is not null;

-- Preflight for the active-product index: report a duplicate instead of a bare
-- index build failure (read-only).
do $$
declare n bigint;
begin
  select count(*) into n from (
    select 1
      from public.billing_subscriptions
     where status in ('trialing', 'active', 'past_due')
     group by (case when origin_organization_id is null
                    then 'profile:' || owner_id::text
                    else 'organization:' || origin_organization_id::text end),
              plan_key, provider, test_mode
    having count(*) > 1
  ) d;
  if n > 0 then
    raise exception 'billing_subscriptions holds % duplicate active subject+product group(s) — resolve before applying', n;
  end if;
end $$;

create unique index if not exists billing_subscriptions_active_subject_product_uniq
  on public.billing_subscriptions (
    (case when origin_organization_id is null
          then 'profile:' || owner_id::text
          else 'organization:' || origin_organization_id::text end),
    plan_key, provider, test_mode)
  where status in ('trialing', 'active', 'past_due');

comment on column public.billing_subscriptions.kind is
  'one_time = a paid Checkout Session in payment mode (provider_subscription_id '
  '''onetime_<session>'', or a retired ''pilotpass_<session>''); a full refund ends '
  'a person''s one-time add-on. recurring = a Stripe subscription; cancellation '
  'ends it at period end through customer.subscription.* events (OI-197 step 8).';

comment on column public.billing_subscriptions.provider_checkout_session_id is
  'Stripe Checkout Session id of a one-time purchase (idempotency key, unique per provider).';

comment on column public.billing_subscriptions.provider_payment_intent_id is
  'Stripe PaymentIntent of a one-time purchase: the refund event names it (unique per provider).';

-- ── SALE RECORDS (owner decision 2026-12-09, docs/billing/SELLER_AND_VAT_2026-12-09.md) ──
-- Seller of every paid service: UAB „Nonstop Group“ (PLATFORM_OPERATOR in
-- apps/web/lib/legal/entity-identity.ts — its VAT code is stamped per row from
-- that constant, never typed here). Every completed paid sale — organization
-- plan or person add-on, one-time or recurring — gets ONE append-only row:
--   subject (organization / profile) + buyer type (business / consumer);
--   billing country + a second location proof (card issuer country, IP country
--     when known) and a conflict flag when either disagrees with the billing
--     country;
--   net / VAT rate / VAT / gross / currency (Stripe's amounts, smallest unit);
--   the VAT treatment, and for a business VAT number the VIES result + time:
--     reverse charge is recorded ONLY after a VIES-valid result (CHECK);
--   `vat_consumer` = treated as a consumer for VAT (a consumer, or a business
--     without a VIES-valid number) — the base of the OSS running total;
--   the Stripe ids.
-- One row per paid Stripe object (paid invoice for a subscription, paid
-- payment-mode Checkout Session for a one-time purchase); the unique key makes
-- a webhook redelivery a no-op.
--
-- WHY NOT billing_tax_evidence: that table is written only while the Stripe Tax
-- switch is on, keyed per checkout session OR invoice (a subscription's first
-- payment appears as both), carries review state that is updated, and has no
-- subject / buyer type / location proof / VIES time. The sale record is the
-- accounting fact, append-only, one per paid object.
--
-- RLS: SELECT for a platform admin only (operators read it; the person and the
-- organization see their invoices through Stripe). No insert/update/delete
-- policy. Grants: explicit revoke from public/anon/authenticated/service_role,
-- then SELECT to authenticated (RLS: admin), SELECT + INSERT to service_role.
-- No UPDATE and no DELETE for anyone: append-only. Retention: 10 years (LT VAT
-- records) — the erasure registry severs the person to the sentinel.
create table if not exists public.billing_sale_records (
  id                          uuid primary key default gen_random_uuid(),
  provider                    text not null default 'stripe' check (provider in ('stripe')),
  object_kind                 text not null check (object_kind in ('invoice', 'checkout_session')),
  provider_object_id          text not null check (char_length(provider_object_id) between 1 and 255),
  provider_customer_id        text,
  provider_subscription_id    text,
  provider_payment_intent_id  text,
  provider_charge_id          text,
  purchase_kind               text not null check (purchase_kind in ('one_time', 'recurring')),
  subject_type                text not null check (subject_type in ('organization', 'profile')),
  organization_id             uuid,
  owner_id                    uuid references public.profiles(id) on delete set null,
  plan_key                    text,
  buyer_type                  text not null check (buyer_type in ('business', 'consumer')),
  test_mode                   boolean not null default true,
  seller_vat_code             text not null check (char_length(seller_vat_code) between 4 and 20),
  billing_country             text check (billing_country is null or billing_country ~ '^[A-Z]{2}$'),
  card_country                text check (card_country is null or card_country ~ '^[A-Z]{2}$'),
  ip_country                  text check (ip_country is null or ip_country ~ '^[A-Z]{2}$'),
  location_conflict           boolean not null default false,
  currency                    text not null check (currency ~ '^[a-z]{3}$'),
  amount_net                  bigint not null,
  amount_vat                  bigint not null check (amount_vat >= 0),
  amount_gross                bigint not null,
  vat_rate_bps                integer check (vat_rate_bps is null or vat_rate_bps between 0 and 10000),
  vat_treatment               text not null check (vat_treatment in
                                ('domestic_standard', 'reverse_charge', 'oss_destination', 'outside_scope', 'review')),
  vat_consumer                boolean not null,
  buyer_vat_number            text check (buyer_vat_number is null or char_length(buyer_vat_number) <= 64),
  vies_result                 text check (vies_result is null or vies_result in ('valid', 'invalid', 'unavailable')),
  vies_checked_at             timestamptz,
  review_required             boolean not null default false,
  review_reason               text check (review_reason is null or char_length(review_reason) <= 200),
  sold_at                     timestamptz not null,
  event_id                    text,
  created_at                  timestamptz not null default now(),
  constraint billing_sale_records_subject_shape check (
    (subject_type = 'organization' and organization_id is not null)
    or (subject_type = 'profile' and organization_id is null)),
  constraint billing_sale_records_consumer_is_person check (buyer_type = 'business' or subject_type = 'profile'),
  constraint billing_sale_records_amounts check (amount_gross = amount_net + amount_vat),
  constraint billing_sale_records_reverse_charge_needs_vies check (
    vat_treatment <> 'reverse_charge'
    or (buyer_type = 'business' and vies_result = 'valid' and vies_checked_at is not null and buyer_vat_number is not null)),
  constraint billing_sale_records_vies_time check ((vies_result is null) = (vies_checked_at is null))
);

create unique index if not exists billing_sale_records_object_uniq
  on public.billing_sale_records (provider, object_kind, provider_object_id);

-- The OSS running total reads consumer-for-VAT rows by year.
create index if not exists billing_sale_records_vat_consumer_idx
  on public.billing_sale_records (test_mode, sold_at)
  where vat_consumer;

create index if not exists billing_sale_records_org_idx
  on public.billing_sale_records (organization_id, sold_at)
  where organization_id is not null;

comment on table public.billing_sale_records is
  'One append-only row per completed paid sale (paid invoice / paid one-time Checkout Session): '
  'seller VAT code (PLATFORM_OPERATOR), subject, buyer type, billing country + second location '
  'proof + conflict flag, net / VAT rate / VAT / gross / currency, VAT treatment, VIES result + time '
  '(reverse charge only after VIES-valid), Stripe ids. Written by the signed webhook (service role). '
  'Owner decision 2026-12-09 (docs/billing/SELLER_AND_VAT_2026-12-09.md). Retention 10 years.';

alter table public.billing_sale_records enable row level security;

drop policy if exists billing_sale_records_select on public.billing_sale_records;
create policy billing_sale_records_select on public.billing_sale_records
  for select to authenticated
  using (public.is_admin());

revoke all on table public.billing_sale_records from public, anon, authenticated, service_role;
grant select on public.billing_sale_records to authenticated;
grant select, insert on public.billing_sale_records to service_role;

do $$
begin
  if to_regclass('public.privacy_erasure_registry_v3') is null then
    return;
  end if;
  insert into public.privacy_erasure_registry_v3
    (schema_name, table_name, column_name, parent, fk_rule_expected, treatment, decided_by, legal_review, legal_basis, requires_external, retention, note) values
  ('public', 'billing_sale_records', 'owner_id', 'profiles', 'set null', 'sever_sentinel', 'engineering', true,
   'Art. 17(3)(b): accounting / VAT records (10 y LT) - LEGAL TO CONFIRM', 'stripe',
   '10 years (LT accounting and VAT records) - LEGAL TO CONFIRM',
   'sale record of a payment; the row stays, the person is re-pointed to the sentinel (same decision as billing_tax_evidence)')
  on conflict (schema_name, table_name, column_name) do nothing;
end $$;

commit;

-- ════════════════════════════════════════════════════════════════════════
-- ROLLBACK (mirror of supabase/rollbacks/20261209210000_billing_subject_customers_one_time_v1.down.sql)
--
--   -- refuses while profile/organization customers, non-pilot-pass one-time rows
--   -- or sale records exist
--   delete from public.privacy_erasure_registry_v3 where table_name = 'billing_sale_records';
--   drop table if exists public.billing_sale_records;
--   drop index if exists public.billing_subscriptions_active_subject_product_uniq;
--   drop index if exists public.billing_subscriptions_payment_intent_uniq;
--   drop index if exists public.billing_subscriptions_checkout_session_uniq;
--   alter table public.billing_subscriptions
--     drop constraint if exists billing_subscriptions_one_time_shape_check,
--     drop constraint if exists billing_subscriptions_kind_check,
--     drop column if exists provider_payment_intent_id,
--     drop column if exists provider_checkout_session_id,
--     drop column if exists kind;
--   drop index if exists public.billing_customers_organization_mode_uniq;
--   drop index if exists public.billing_customers_profile_mode_uniq;
--   drop index if exists public.billing_customers_payer_mode_uniq;
--   alter table public.billing_customers
--     add constraint billing_customers_owner_provider_mode_key unique (owner_id, provider, test_mode);
--   alter table public.billing_customers
--     drop constraint if exists billing_customers_subject_shape_check,
--     drop constraint if exists billing_customers_subject_type_check,
--     drop column if exists organization_id,
--     drop column if exists subject_type;
--   alter table public.billing_customers alter column owner_id set not null;
-- ════════════════════════════════════════════════════════════════════════
