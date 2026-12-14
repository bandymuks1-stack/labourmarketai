-- @human-gate-approved — acknowledgement ONLY that this is an intentional RED
-- change (a new billing table with GRANT/REVOKE, a new column on
-- billing_checkout_operations, two BEFORE triggers on
-- billing_subscriptions, three SQL functions that write billing rows, a unique
-- index on billing_sale_records, a narrowed personal unique index). It is NOT the owner's approval: draft PR +
-- needs-human-gate; the owner approves and applies. Apply ONLY via Supabase MCP
-- `apply_migration`, AFTER 20261209210000 and after this file is on main;
-- never `db push`.
-- ════════════════════════════════════════════════════════════════════════
-- 20261214120000 — billing payment atomicity v1 (OI-197, review of #4053).
--
-- Four write paths of the person add-on / sale-record work decided in TWO
-- steps (read, then write) with no lock between them. Each is now ONE
-- transaction in the database, serialised on a transaction advisory lock:
--
-- 1. REFUND STATE PER PAYMENT INTENT (billing_payment_refunds).
--    A charge.refunded event that arrived BEFORE the one-time purchase row
--    existed matched no row, was acknowledged, and was forgotten; the later
--    checkout.session.completed then granted an ACTIVE add-on for a payment
--    that was already refunded. Now every charge.refunded with a payment
--    intent is recorded durably (record_payment_refund_v1), full OR partial:
--      amount_refunded_cents = the HIGHEST cumulative amount Stripe reported
--      fully_refunded        = once true, stays true
--    so a replay, or an older event delivered late, never lowers the state.
--    A FULL refund ends the person's one-time row paid by that payment intent
--    in the same transaction. A partial refund ends nothing (it is recorded).
--    TEST and LIVE never meet: the key, the lock, the revocation and the
--    trigger lookup all include test_mode.
--    Revocation is scoped to rows whose provider_payment_intent_id IS this
--    payment intent: only one-time purchases carry one; a refund of a
--    SUBSCRIPTION invoice (any organization plan, any recurring add-on) is
--    recorded and changes no entitlement, exactly as before.
--
--    BOTH ORDERS. The BEFORE INSERT/UPDATE trigger on billing_subscriptions
--    (billing_one_time_refund_guard_v1) takes the SAME per-payment-intent lock
--    and reads the refund state: a person's one-time row that would become
--    live for a fully refunded payment is written `cancelled` instead.
--      refund -> checkout : the row is born cancelled (trigger).
--      checkout -> refund : the refund function cancels the row.
--      concurrent         : the lock orders them; the second one sees the
--                           first one's commit (READ COMMITTED, a fresh
--                           snapshot per statement after the lock is taken).
--
-- 2. ONE SALE RECORD PER PAYMENT (billing_sale_records_payment_intent_uniq).
--    A one-time Checkout Session with invoice_creation also produces a paid
--    invoice: invoice.paid and checkout.session.completed had different keys
--    (object_kind + object id) for the SAME payment. The payment intent is now
--    unique per provider: whichever event (or the backfill) comes first
--    records the sale, the other is a duplicate. Subscription invoices each
--    have their own payment intent, so B2B rows are unaffected.
--
-- 3. OSS DECISION + INSERT IN ONE TRANSACTION (record_billing_sale_v1).
--    The cumulative cross-border consumer total was read in one request and
--    the row inserted in another: two concurrent sales near EUR 10,000 could
--    both be decided below the threshold. The function locks per mode, sums
--    the current calendar year CHRONOLOGICALLY (only sales sold before this
--    one) and the previous year in full, decides domestic_standard vs
--    oss_destination for an OSS candidate, and inserts — all under the lock.
--    A late event or a backfill (sales sold AFTER this one already recorded)
--    is flagged review_required 'oss_reconcile_out_of_order' and the answer
--    counts the later sales an operator must re-check: rows are append-only,
--    so no earlier decision is rewritten silently.
--    Every other treatment (reverse charge for a VIES-valid business, outside
--    scope, review) is passed through unchanged.
--
-- 4. ONE OPEN PERSON ADD-ON CHECKOUT PER OVERLAP SET
--    (open_person_addon_checkout_operation_v1). The "is another overlapping
--    session open?" read and the INSERT were separate, so two concurrent
--    requests (monthly + yearly, or a bundle + its part) could both open a
--    payable session. The function locks per person scope and, under the
--    lock and in ONE snapshot: refuses while a purchase of the same add-on or
--    an overlapping one exists — live, or still being paid (incomplete /
--    unpaid) — it may have completed after the caller's admission read;
--    refuses while an overlapping operation is open; reuses the person's own
--    open operation of the same key ONLY in the same mode and for the same
--    price (the open index is mode-blind: another mode's or price's open
--    session is refused, never reused); an operation past its local window
--    is never released on the clock alone (held_expired: the caller asks
--    Stripe); otherwise inserts.
--
-- 1b. One-time rows never move backwards (pending < live < ended), at the
--    write (trigger billing_one_time_status_order_v1), for the SAME purchase
--    (same provider id) only.
-- 1c. A new purchase after an ended one-time purchase gets its own row
--    (billing_subscriptions_personal_plan_uniq leaves ended one-time rows).
--
-- RLS / GRANTS: billing_payment_refunds — RLS on, platform-admin SELECT only,
-- service_role SELECT + INSERT + UPDATE (no DELETE). The three callable
-- functions are SECURITY INVOKER with an empty search_path and EXECUTE for
-- service_role only (revoked from public, anon, authenticated). The trigger
-- function is not callable by anyone. No SECURITY DEFINER.
-- No personal data: the refund table holds Stripe ids and amounts only.
--
-- COMPATIBILITY: the TypeScript calls the functions and degrades to the
-- schema-absent answer (42883 / PGRST202) the same way it does for the
-- 20261209210000 tables; nothing person-facing is sold before both are applied.
--
-- ROLLBACK: supabase/rollbacks/20261214120000_billing_payment_atomicity_v1.down.sql
-- (refuses while billing_payment_refunds holds rows).
-- ════════════════════════════════════════════════════════════════════════

-- @plan-cache-proof: n/a — one partial unique index for integrity on billing_sale_records (append-only, empty at apply), read only by its key; and the existing personal unique index on billing_subscriptions re-created with a narrower predicate (integrity only, no RPC or SQL function plans on it).

begin;
set local lock_timeout = '5s';

do $$
begin
  if to_regclass('public.billing_sale_records') is null
     or to_regclass('public.billing_checkout_operations') is null
     or not exists (
       select 1 from information_schema.columns
        where table_schema = 'public' and table_name = 'billing_subscriptions'
          and column_name = 'provider_payment_intent_id') then
    raise exception '20261209210000 expected before this migration';
  end if;
end $$;

-- ── 0. Checkout operation: "possibly sent to Stripe" ─────────────────────
-- Stamped (once) right BEFORE the session request leaves. An operation
-- without a session id and without this stamp was provably never sent: it can
-- be released at once. One with the stamp may have a session at Stripe and is
-- kept until Stripe proves it unpaid.
alter table public.billing_checkout_operations
  add column if not exists provider_request_started_at timestamptz;
comment on column public.billing_checkout_operations.provider_request_started_at is
  'When the Checkout Session request was first sent to the provider (review of #4053). '
  'NULL and no provider_session_id = never sent, safe to release.';

-- ── 1. Refund state per payment intent ────────────────────────────────────
create table if not exists public.billing_payment_refunds (
  provider                    text not null default 'stripe' check (provider in ('stripe')),
  provider_payment_intent_id  text not null check (char_length(provider_payment_intent_id) between 1 and 255),
  amount_refunded_cents       bigint not null default 0 check (amount_refunded_cents >= 0),
  fully_refunded              boolean not null default false,
  currency                    text check (currency is null or currency ~ '^[a-z]{3}$'),
  test_mode                   boolean not null default true,
  first_event_id              text,
  last_event_id               text,
  last_event_created_at       timestamptz,
  created_at                  timestamptz not null default now(),
  updated_at                  timestamptz not null default now(),
  primary key (provider, test_mode, provider_payment_intent_id)
);

comment on table public.billing_payment_refunds is
  'Durable refund state per Stripe PaymentIntent (OI-197, review of #4053): the highest cumulative '
  'refunded amount and whether it was refunded in full (never lowered by a replay or a late event). '
  'A full refund ends the person''s one-time purchase paid by that payment intent, in either event '
  'order (record_payment_refund_v1 + trigger billing_one_time_refund_guard_v1). Stripe ids and '
  'amounts only; written by the signed webhook (service role).';

alter table public.billing_payment_refunds enable row level security;

drop policy if exists billing_payment_refunds_select on public.billing_payment_refunds;
create policy billing_payment_refunds_select on public.billing_payment_refunds
  for select to authenticated
  using (public.is_admin());

revoke all on table public.billing_payment_refunds from public, anon, authenticated, service_role;
grant select on public.billing_payment_refunds to authenticated;
grant select, insert, update on public.billing_payment_refunds to service_role;

create or replace function public.record_payment_refund_v1(
  p_payment_intent_id     text,
  p_amount_refunded_cents bigint,
  p_fully_refunded        boolean,
  p_currency              text,
  p_test_mode             boolean,
  p_event_id              text,
  p_event_created_at      timestamptz
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_full   boolean;
  v_amount bigint;
  v_ended  integer := 0;
  v_at     timestamptz;
begin
  if p_payment_intent_id is null or char_length(p_payment_intent_id) = 0 then
    raise exception 'record_payment_refund_v1: payment intent required' using errcode = '22023';
  end if;
  -- The ONE serialisation point shared with the trigger below.
  perform pg_advisory_xact_lock(hashtextextended('billing_payment_intent:' || coalesce(p_test_mode, true)::text || ':' || p_payment_intent_id, 0));

  insert into public.billing_payment_refunds as r
    (provider, provider_payment_intent_id, amount_refunded_cents, fully_refunded,
     currency, test_mode, first_event_id, last_event_id, last_event_created_at)
  values
    ('stripe', p_payment_intent_id, greatest(coalesce(p_amount_refunded_cents, 0), 0),
     coalesce(p_fully_refunded, false), lower(p_currency), coalesce(p_test_mode, true),
     p_event_id, p_event_id, p_event_created_at)
  on conflict (provider, test_mode, provider_payment_intent_id) do update set
    amount_refunded_cents = greatest(r.amount_refunded_cents, excluded.amount_refunded_cents),
    fully_refunded        = r.fully_refunded or excluded.fully_refunded,
    currency              = coalesce(r.currency, excluded.currency),
    last_event_id         = case
                              when r.last_event_created_at is null
                                or excluded.last_event_created_at >= r.last_event_created_at
                              then excluded.last_event_id
                              else r.last_event_id
                            end,
    last_event_created_at = greatest(r.last_event_created_at, excluded.last_event_created_at),
    updated_at            = now()
  returning r.fully_refunded, r.amount_refunded_cents into v_full, v_amount;

  if v_full then
    v_at := coalesce(p_event_created_at, now());
    update public.billing_subscriptions s
       set status = 'cancelled',
           cancel_at_period_end = true,
           current_period_end = v_at,
           last_event_id = p_event_id,
           last_event_created_at = v_at,
           updated_at = now()
     where s.provider = 'stripe'
       and s.kind = 'one_time'
       and s.provider_payment_intent_id = p_payment_intent_id
       and s.test_mode = coalesce(p_test_mode, true)
       and s.organization_id is null
       and s.origin_organization_id is null
       and s.status not in ('cancelled', 'expired');
    get diagnostics v_ended = row_count;
  end if;

  return jsonb_build_object(
    'fully_refunded', v_full,
    'amount_refunded_cents', v_amount,
    'ended', v_ended);
end;
$$;

revoke all on function public.record_payment_refund_v1(text, bigint, boolean, text, boolean, text, timestamptz) from public;
revoke all on function public.record_payment_refund_v1(text, bigint, boolean, text, boolean, text, timestamptz) from anon;
revoke all on function public.record_payment_refund_v1(text, bigint, boolean, text, boolean, text, timestamptz) from authenticated;
grant execute on function public.record_payment_refund_v1(text, bigint, boolean, text, boolean, text, timestamptz) to service_role;

-- A person's one-time row never becomes (or stays) live for a payment that is
-- already refunded in full. INVOKER rights, empty search_path, touches only NEW.
create or replace function public.billing_one_time_refund_guard_v1()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_full boolean;
  v_at   timestamptz;
begin
  perform pg_advisory_xact_lock(hashtextextended('billing_payment_intent:' || new.test_mode::text || ':' || new.provider_payment_intent_id, 0));
  select r.fully_refunded, r.last_event_created_at
    into v_full, v_at
    from public.billing_payment_refunds r
   where r.provider = new.provider
     and r.test_mode = new.test_mode
     and r.provider_payment_intent_id = new.provider_payment_intent_id;
  if coalesce(v_full, false) then
    new.status := 'cancelled';
    new.cancel_at_period_end := true;
    new.current_period_end := coalesce(v_at, now());
  end if;
  return new;
end;
$$;
revoke all on function public.billing_one_time_refund_guard_v1() from public;
revoke all on function public.billing_one_time_refund_guard_v1() from anon;
revoke all on function public.billing_one_time_refund_guard_v1() from authenticated;

drop trigger if exists trg_billing_one_time_refund_guard on public.billing_subscriptions;
create trigger trg_billing_one_time_refund_guard
  before insert or update on public.billing_subscriptions
  for each row
  when (new.kind = 'one_time'
        and new.provider_payment_intent_id is not null
        and new.organization_id is null
        and new.origin_organization_id is null
        and new.status in ('trialing', 'active', 'past_due'))
  execute function public.billing_one_time_refund_guard_v1();

-- 1b. ONE-TIME STATUS ORDER, enforced at the write. Two webhook deliveries
-- (completed-unpaid -> pending, async_payment_succeeded -> active) can both
-- read "no row" and race; the row lock of the upsert serialises them, and
-- this trigger (named to fire BEFORE the refund guard) never lets a write
-- move a one-time row backwards: pending (incomplete/unpaid) < live
-- (trialing/active/past_due) < ended (cancelled/expired). A lower write keeps
-- the stored row unchanged.
create or replace function public.billing_one_time_status_order_v1()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_old int;
  v_new int;
begin
  v_old := case when old.status in ('cancelled', 'expired') then 2
                when old.status in ('trialing', 'active', 'past_due') then 1
                else 0 end;
  v_new := case when new.status in ('cancelled', 'expired') then 2
                when new.status in ('trialing', 'active', 'past_due') then 1
                else 0 end;
  if v_new < v_old then
    return old;
  end if;
  return new;
end;
$$;
revoke all on function public.billing_one_time_status_order_v1() from public;
revoke all on function public.billing_one_time_status_order_v1() from anon;
revoke all on function public.billing_one_time_status_order_v1() from authenticated;

drop trigger if exists trg_billing_one_time_order on public.billing_subscriptions;
create trigger trg_billing_one_time_order
  before update on public.billing_subscriptions
  for each row
  when (old.kind = 'one_time'
        and old.provider_subscription_id is not distinct from new.provider_subscription_id)
  execute function public.billing_one_time_status_order_v1();

-- 1c. A NEW purchase after an ENDED one-time purchase gets its OWN row. The
-- personal one-row-per-plan index (20260806220000) made the store supersede
-- the old row in place, overwriting its history (session, payment, refund
-- link). Ended one-time rows (cancelled / expired) leave that index; every
-- other row keeps it exactly. Less restrictive than before: it cannot fail.
-- The ACTIVE rule (billing_subscriptions_active_subject_product_uniq) is
-- untouched.
drop index if exists public.billing_subscriptions_personal_plan_uniq;
create unique index billing_subscriptions_personal_plan_uniq
  on public.billing_subscriptions (owner_id, plan_key, provider)
  where origin_organization_id is null
    and not (kind = 'one_time' and status in ('cancelled', 'expired'));

-- ── 2. One sale record per payment ────────────────────────────────────────
do $$
declare n bigint;
begin
  select count(*) into n from (
    select 1 from public.billing_sale_records
     where provider_payment_intent_id is not null
     group by provider, provider_payment_intent_id
    having count(*) > 1
  ) d;
  if n > 0 then
    raise exception 'billing_sale_records holds % payment intent(s) recorded twice — resolve before applying', n;
  end if;
end $$;

create unique index if not exists billing_sale_records_payment_intent_uniq
  on public.billing_sale_records (provider, provider_payment_intent_id)
  where provider_payment_intent_id is not null;

-- ── 3. OSS decision + insert in one transaction ───────────────────────────
create or replace function public.record_billing_sale_v1(
  p_row                    jsonb,
  p_oss_candidate          boolean,
  p_cross_border_countries text[],
  p_threshold_cents        bigint
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  r          public.billing_sale_records;
  v_year     integer;
  v_cur      bigint := 0;
  v_prev     bigint := 0;
  v_required boolean := false;
  v_later    bigint := 0;
  v_id       uuid;
begin
  r := jsonb_populate_record(null::public.billing_sale_records, p_row);
  if r.sold_at is null or r.test_mode is null then
    raise exception 'record_billing_sale_v1: sold_at and test_mode required' using errcode = '22023';
  end if;
  if coalesce(p_oss_candidate, false) then
    if p_threshold_cents is null or p_threshold_cents <= 0 or p_cross_border_countries is null then
      raise exception 'record_billing_sale_v1: OSS parameters required' using errcode = '22023';
    end if;
    -- One OSS decision at a time per mode: the total read and this insert
    -- commit together, so two sales can never both be decided below the line.
    perform pg_advisory_xact_lock(hashtextextended('billing_sale_records:oss:' || r.test_mode::text, 0));
    v_year := extract(year from (r.sold_at at time zone 'UTC'))::integer;
    -- CHRONOLOGICAL, not arrival order: the current-year total counts only
    -- sales SOLD before this one; the previous year counts in full.
    select coalesce(sum(s.amount_net) filter (where s.sold_at >= make_timestamptz(v_year, 1, 1, 0, 0, 0, 'UTC')
                                                and s.sold_at <= r.sold_at), 0),
           coalesce(sum(s.amount_net) filter (where s.sold_at <  make_timestamptz(v_year, 1, 1, 0, 0, 0, 'UTC')), 0)
      into v_cur, v_prev
      from public.billing_sale_records s
     where s.test_mode = r.test_mode
       and s.vat_consumer
       and s.currency = 'eur'
       and s.billing_country = any (p_cross_border_countries)
       and s.sold_at >= make_timestamptz(v_year - 1, 1, 1, 0, 0, 0, 'UTC')
       and s.sold_at <  make_timestamptz(v_year + 1, 1, 1, 0, 0, 0, 'UTC');
    -- A late event or a backfill: sales SOLD after this one are already
    -- recorded, and their OSS decision did not count this sale. Rows are
    -- append-only, so this record carries the reconciliation flag (and the
    -- answer names how many later sales an operator must re-check) instead of
    -- a silent final decision.
    select count(*) into v_later
      from public.billing_sale_records s
     where s.test_mode = r.test_mode
       and s.vat_consumer
       and s.currency = 'eur'
       and s.billing_country = any (p_cross_border_countries)
       and s.sold_at > r.sold_at;
    v_required := v_prev >= p_threshold_cents
               or v_cur >= p_threshold_cents
               or v_cur + greatest(r.amount_net, 0) >= p_threshold_cents;
    if v_required and r.vat_treatment = 'domestic_standard' then
      r.vat_treatment := 'oss_destination';
    end if;
    if v_later > 0 then
      r.review_required := true;
      r.review_reason := left(concat_ws(',', nullif(r.review_reason, ''), 'oss_reconcile_out_of_order'), 200);
    end if;
  end if;

  insert into public.billing_sale_records (
    provider, object_kind, provider_object_id, provider_customer_id, provider_subscription_id,
    provider_payment_intent_id, provider_charge_id, purchase_kind, subject_type, organization_id,
    owner_id, plan_key, buyer_type, test_mode, seller_vat_code, billing_country, card_country,
    ip_country, location_conflict, currency, amount_net, amount_vat, amount_gross, vat_rate_bps,
    vat_treatment, vat_consumer, buyer_vat_number, vies_result, vies_checked_at, review_required,
    review_reason, sold_at, event_id)
  values (
    r.provider, r.object_kind, r.provider_object_id, r.provider_customer_id, r.provider_subscription_id,
    r.provider_payment_intent_id, r.provider_charge_id, r.purchase_kind, r.subject_type, r.organization_id,
    r.owner_id, r.plan_key, r.buyer_type, r.test_mode, r.seller_vat_code, r.billing_country, r.card_country,
    r.ip_country, r.location_conflict, r.currency, r.amount_net, r.amount_vat, r.amount_gross, r.vat_rate_bps,
    r.vat_treatment, r.vat_consumer, r.buyer_vat_number, r.vies_result, r.vies_checked_at, r.review_required,
    r.review_reason, r.sold_at, r.event_id)
  on conflict do nothing
  returning id into v_id;

  return jsonb_build_object(
    'outcome', case when v_id is null then 'duplicate' else 'ok' end,
    'oss_required', v_required,
    'oss_net_before_cents', v_cur,
    'oss_later_sales', v_later,
    'vat_treatment', r.vat_treatment);
end;
$$;

revoke all on function public.record_billing_sale_v1(jsonb, boolean, text[], bigint) from public;
revoke all on function public.record_billing_sale_v1(jsonb, boolean, text[], bigint) from anon;
revoke all on function public.record_billing_sale_v1(jsonb, boolean, text[], bigint) from authenticated;
grant execute on function public.record_billing_sale_v1(jsonb, boolean, text[], bigint) to service_role;

-- ── 4. One open person add-on checkout per overlap set ────────────────────
create or replace function public.open_person_addon_checkout_operation_v1(
  p_owner_id          uuid,
  p_plan_key          text,
  p_conflicting_keys  text[],
  p_product_keys      text[],
  p_price_id          text,
  p_test_mode         boolean,
  p_source            text,
  p_operation_id      uuid,
  p_idempotency_key   text,
  p_expires_at        timestamptz
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_scope   text;
  v_sub     text;
  v_other_id uuid;
  v_other   public.billing_checkout_operations;
  v_held_id uuid;
  v_held    public.billing_checkout_operations;
begin
  if p_owner_id is null or p_plan_key is null or p_operation_id is null
     or p_idempotency_key is null or p_expires_at is null or p_price_id is null then
    raise exception 'open_person_addon_checkout_operation_v1: arguments required' using errcode = '22023';
  end if;
  v_scope := 'profile:' || p_owner_id::text;
  -- Every person add-on checkout of this person, one at a time.
  perform pg_advisory_xact_lock(hashtextextended('billing_checkout_scope:' || v_scope, 0));

  -- SET-BASED, under the lock, BEFORE the checks: every overlapping operation
  -- past its window that was provably never sent to Stripe (no session id, no
  -- request stamp) is closed — all of them, not one. What remains open after
  -- this statement (unexpired, or possibly sent) blocks below.
  update public.billing_checkout_operations o
     set status = 'expired', updated_at = now()
   where o.scope_key = v_scope
     and o.provider = 'stripe'
     and o.status = 'open'
     and o.plan_key <> p_plan_key
     and o.plan_key = any (coalesce(p_conflicting_keys, array[]::text[]))
     and o.expires_at <= now()
     and o.provider_session_id is null
     and o.provider_request_started_at is null;

  -- ONE statement, so ONE snapshot (READ COMMITTED): the purchase check and
  -- the open-operation checks can never straddle a webhook that grants the
  -- purchase and then completes its operation. The webhook writes the ledger
  -- row BEFORE it completes the operation, so this snapshot sees either the
  -- open operation or the row — never neither. A row still being paid
  -- (incomplete / unpaid) blocks as well as a live one.
  select
    (select b.plan_key
       from public.billing_subscriptions b
      where b.owner_id = p_owner_id
        and b.organization_id is null
        and b.origin_organization_id is null
        and b.provider = 'stripe'
        and b.test_mode = coalesce(p_test_mode, true)
        and b.status in ('trialing', 'active', 'past_due', 'incomplete', 'unpaid')
        and b.plan_key = any (coalesce(p_product_keys, array[]::text[]))
      limit 1),
    -- EVERY open overlapping operation still open after the release above,
    -- past its local window or not (a session paid just before expiry whose
    -- webhook has not arrived must still block another tariff). Any one of
    -- them blocks; which one is reported does not decide whether to block.
    (select o.id
       from public.billing_checkout_operations o
      where o.scope_key = v_scope
        and o.provider = 'stripe'
        and o.status = 'open'
        and o.plan_key <> p_plan_key
        and o.plan_key = any (coalesce(p_conflicting_keys, array[]::text[]))
      order by (o.expires_at > now()) desc, o.expires_at desc
      limit 1),
    (select o.id
       from public.billing_checkout_operations o
      where o.scope_key = v_scope
        and o.plan_key = p_plan_key
        and o.provider = 'stripe'
        and o.status = 'open'
      limit 1)
  into v_sub, v_other_id, v_held_id;
  if v_sub is not null then
    return jsonb_build_object('outcome', 'subscription_exists', 'plan_key', v_sub);
  end if;
  if v_other_id is not null then
    select o.* into v_other from public.billing_checkout_operations o where o.id = v_other_id;
    if v_other.expires_at > now() or v_other.status <> 'open' then
      return jsonb_build_object('outcome', 'conflict', 'plan_key', v_other.plan_key);
    end if;
    -- Past its window and possibly sent (the never-sent ones were closed
    -- above): payment state unknown, kept and blocking. The caller asks
    -- Stripe and closes it only on Stripe's proof that it is unpaid, then
    -- calls again — and every remaining conflict is checked again.
    return jsonb_build_object('outcome', 'held_expired', 'operation', to_jsonb(v_other));
  end if;

  if v_held_id is not null then
    select o.* into v_held
      from public.billing_checkout_operations o
     where o.id = v_held_id and o.status = 'open'
     for update;
    if not found then
      -- Completed / closed by a webhook after the snapshot: its purchase may
      -- be landing right now. Never open a second one on top of it.
      return jsonb_build_object('outcome', 'conflict', 'plan_key', p_plan_key, 'reason', 'operation_changed');
    end if;
    if v_held.expires_at > now() then
      -- The open-operation index is mode-blind (scope, plan, provider): an
      -- open session of the OTHER mode, or for another price, is never handed
      -- out (it may still be paid), and no second one is opened beside it.
      if v_held.test_mode is distinct from coalesce(p_test_mode, true)
         or v_held.provider_price_id is distinct from p_price_id then
        return jsonb_build_object('outcome', 'conflict', 'plan_key', v_held.plan_key, 'reason', 'open_in_other_mode_or_price');
      end if;
      return jsonb_build_object('outcome', 'reused', 'operation', to_jsonb(v_held));
    end if;
    -- Past its LOCAL window. That is no proof the Stripe session went unpaid:
    -- its completion webhook can be late. It is NEVER released here, on the
    -- clock: the caller asks Stripe (by its session id) and closes it only
    -- when Stripe says the session expired. Without a session id there is no
    -- proof either way: it stays blocking (ambiguous = kept) — unless it was
    -- provably never sent (no session id, no request stamp).
    if v_held.provider_session_id is not null or v_held.provider_request_started_at is not null then
      return jsonb_build_object('outcome', 'held_expired', 'operation', to_jsonb(v_held));
    end if;
    update public.billing_checkout_operations
       set status = 'expired', updated_at = now()
     where id = v_held.id and status = 'open';
  end if;

  insert into public.billing_checkout_operations
    (id, owner_id, organization_id, scope_key, plan_key, provider, provider_price_id,
     idempotency_key, status, test_mode, source, expires_at)
  values
    (p_operation_id, p_owner_id, null, v_scope, p_plan_key, 'stripe', p_price_id,
     p_idempotency_key, 'open', coalesce(p_test_mode, true), coalesce(p_source, 'web'), p_expires_at)
  returning * into v_held;
  return jsonb_build_object('outcome', 'opened', 'operation', to_jsonb(v_held));
end;
$$;

revoke all on function public.open_person_addon_checkout_operation_v1(uuid, text, text[], text[], text, boolean, text, uuid, text, timestamptz) from public;
revoke all on function public.open_person_addon_checkout_operation_v1(uuid, text, text[], text[], text, boolean, text, uuid, text, timestamptz) from anon;
revoke all on function public.open_person_addon_checkout_operation_v1(uuid, text, text[], text[], text, boolean, text, uuid, text, timestamptz) from authenticated;
grant execute on function public.open_person_addon_checkout_operation_v1(uuid, text, text[], text[], text, boolean, text, uuid, text, timestamptz) to service_role;

commit;

-- ════════════════════════════════════════════════════════════════════════
-- ROLLBACK (mirror of supabase/rollbacks/20261214120000_billing_payment_atomicity_v1.down.sql)
--
--   -- refuses while billing_payment_refunds holds rows
--   drop function if exists public.open_person_addon_checkout_operation_v1(uuid, text, text[], text[], text, boolean, text, uuid, text, timestamptz);
--   drop function if exists public.record_billing_sale_v1(jsonb, boolean, text[], bigint);
--   drop index if exists public.billing_sale_records_payment_intent_uniq;
--   (refuses while two personal rows share owner + plan + provider)
--   drop index public.billing_subscriptions_personal_plan_uniq; recreate it as in 20260806220000
--   drop trigger if exists trg_billing_one_time_order on public.billing_subscriptions;
--   drop function if exists public.billing_one_time_status_order_v1();
--   drop trigger if exists trg_billing_one_time_refund_guard on public.billing_subscriptions;
--   drop function if exists public.billing_one_time_refund_guard_v1();
--   drop function if exists public.record_payment_refund_v1(text, bigint, boolean, text, boolean, text, timestamptz);
--   drop table if exists public.billing_payment_refunds;
--   alter table public.billing_checkout_operations drop column if exists provider_request_started_at;
-- ════════════════════════════════════════════════════════════════════════
