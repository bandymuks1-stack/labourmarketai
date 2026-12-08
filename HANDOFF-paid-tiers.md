# Handoff: paid tiers (START €95) work in progress

Preserved 2026-12-08 for the coordinator, on owner instruction (do not lose the work; no new pricing PR).
**Work in progress, not reviewed, no PR.** Branched from `origin/main` on 2026-11-29; merge current main before resuming.

## Goal
Implement the owner-approved pricing (FREE €0, START €95, BUSINESS €495, PREMIUM €995; ENTERPRISE by contract)
through the EXISTING billing path. No second payment system and no new plan key: START is the existing paid
organization plan (`company_pilot` key, `public.plans` row `business`). BUSINESS and PREMIUM are not sold
until their caps exist (sale gate, `docs/commercial/paid-tiers-proposal-2026-11-23.md` §4, merged in #3752).

## Done (in this commit)
- **Copy, 11 catalogs** (`apps/web/messages/*.json`): the paid plan is named "Start", and €99 becomes €95, in
  11 keys only: `pricing.plans.business.name`, `pricing.faq.0.a`, `pricing.faq.3.a`, `pricing.faqClosed.3`,
  `accountBilling.subscribe.title|cta`, `auth.dashboard.wow.demand.errorOpenNeedLimitUpgrade|openNeedUsageUpgradeCta`,
  `scouting.lifecycle.limitUpgrade`, `conversation.forms.ui.errorOpenNeedLimitUpgrade`,
  `conciergeOffer.banner.bodyLive`. The historical €1 pilot-pass strings are deliberately unchanged.
- **Guards:**
  - `plan-catalogue-consistency.test.ts`: approved figure 95; it reads the LATEST plans-price section of
    `docs/APPLIED_LEDGER.md` (`lastIndexOf`).
  - `i18n-untranslated-ratchet.test.ts`: one named exemption for the plan name "Start" (a proper noun by
    owner decision; the baseline file is NOT raised).
  - `prod-billing-walk-safety.test.ts` and `tests/e2e/prod-billing-test-mode.spec.ts`: the expected checkout total
    is €95.00, or €114.95 with LT 21 % VAT.
- **Checkout amount check (safety):**
  - `lib/billing/provider.ts`: new optional `expectedUnitAmountCents`.
  - `lib/billing/providers/stripe-test.ts`: reads the Stripe price and refuses `price_mismatch` unless it is
    exactly that amount, EUR, monthly. The same retrieved price now also serves the trial text.
  - `app/api/billing/test-checkout/route.ts`: passes the DB figure (`plans.price_eur_monthly` via the catalogue's
    `dbSlug`) and fails closed with 503 when it is unreadable.
  - Why: without this, a Stripe price still at €99 would charge a figure the page no longer shows.
- **Comments and test titles:**
  - comments in `lib/billing/plans.ts` and `lib/public-claims/registry.ts`: the claim id stays pinned, with a note;
  - test titles in `lib/billing/launch-pricing.test.ts`;
  - `.github/scripts/product-map/*`: €99 → €95.

## State of the checks (at preservation)
- `tsc --noEmit`: passes.
- vitest on `lib/billing lib/guards lib/public-claims lib/i18n lib/commercial`: only **one expected failure**
  before the checkout edit. `plan-catalogue-consistency` fails until the plans DATA update is applied and recorded
  in `docs/APPLIED_LEDGER.md` (by design, the ledger records only applied facts).
- **NOT yet run after the checkout edit:** `test-checkout-route.test.ts` and `trial.test.ts` (the route now calls
  `getPlans()`, so it must be mocked there), plus lint and build.

## Unfinished
1. The route tests: mock `@/lib/marketing/plans` `getPlans` in `lib/billing/test-checkout-route.test.ts`, and add
   tests for `price_mismatch` and the 503 fail-closed case.
2. The plans DATA update (production write, **owner permission required, not run**). It does what the SQL
   below shows: a guard on the measured state, then the update, then a rollback. Apply it via Supabase MCP
   `execute_sql`, then add a ledger section titled `## Applied <date> — START €95 pricing DATA update on
   \`public.plans\`` with the 4-row table (agency NULL false · business 95 true · enterprise NULL false · free 0 true).
   ```sql
   -- guard: exactly one row slug='business', price 99, active, names Organization/Organizacija; else raise
   update public.plans set price_eur_monthly = 95, name_en = 'Start', name_lt = 'Start', updated_at = now()
    where slug = 'business' and price_eur_monthly = 99;
   -- rollback: set 99 / 'Organization' / 'Organizacija' / updated_at '2026-09-05 13:20:36.590679+00'
   ```
3. Owner acts in Stripe:
   - a €95 EUR monthly tax-exclusive price in TEST, and `STRIPE_PRICE_COMPANY_PILOT` set to it;
   - LIVE only with separate owner permission.
   With the checkout amount check in place, an old €99 price is refused instead of being charged.
4. Order: data update applied → this branch merged right after (copy, guard and ledger move together) → the Stripe
   price switched. BUSINESS and PREMIUM: catalogue entries, Stripe slots and DB rows only when their caps exist.

## Relation to other PRs
- **#3614** (paid card copy, `pricing.plans.business.features`): it touches the same card. This branch changes the
  card's **name** and the €99 figures, not `features`. Rebase whichever lands second, then check the card reads well.
- **#3252** (Stripe test lifecycle, parked 2026-12-08): independent of this work; not reopened.
- **#3752** (merged): the approved structure and the sale gate this branch implements.
