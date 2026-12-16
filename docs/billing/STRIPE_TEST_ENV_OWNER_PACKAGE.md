# Stripe TEST pilot — owner package (names only; never paste values into chat, a file in git, or a log)

Status: `STRIPE_TEST_PILOT_PREPARED_NOT_RUN`. Rewritten 2026-12-16; the earlier
version listed plans that are not sold and missed BUSINESS and PREMIUM.

No real money moves anywhere in this document.

## 1. Where the pilot runs, and why not in production

On an **isolated stack**: its own local Supabase database and the app on
`http://127.0.0.1:3000`. Not on labourmarket.ai, for three reasons:

- the owner decided on 2026-11-12 that production Stripe is not switched from
  LIVE to TEST;
- the production build carries a LIVE publishable key, so `lm-stripe-arm.sh test`
  refuses to run there by design;
- while TEST is armed the webhook refuses LIVE events, so a real customer's
  payment event would be refused.

What is already proven without a Stripe account (`billing-isolated.yml`):
signature verification, the webhook route, the subscription store, entitlements
and the need limit. What only this pilot can prove: Stripe's hosted Checkout,
the Customer Portal, and Stripe's own event delivery.

## 2. What the owner does once, in the Stripe Dashboard with TEST mode on

1. **One product** (plan-neutral name) with three prices. Each is recurring
   monthly, EUR, tax behaviour **exclusive**:

   | Plan | Price | Variable for the `price_…` id |
   |---|---|---|
   | START | €95.00 | `STRIPE_PRICE_COMPANY_PILOT` |
   | BUSINESS | €495.00 | `STRIPE_PRICE_COMPANY_BUSINESS` |
   | PREMIUM | €995.00 | `STRIPE_PRICE_COMPANY_PREMIUM` |

   Before every order the app reads the price from Stripe and refuses it unless
   it is active, EUR, monthly, tax-exclusive and equal to the figure in `plans`.
2. **Settings → Billing → Customer portal**: cancel subscription on, update
   payment method on, invoice history on. Save.
3. **Developers → API keys**: the TEST secret key (`sk_test_…`) and publishable
   key (`pk_test_…`). A restricted TEST key (`rk_test_…`) is not accepted.

## 3. Variables on the isolated stack

| Name | Value shape |
|---|---|
| `PAYMENTS_ENABLED` | `true` |
| `BILLING_PROVIDER` | `stripe` |
| `STRIPE_MODE` | `test` |
| `STRIPE_SECRET_KEY` | `sk_test_…` |
| `STRIPE_WEBHOOK_SECRET` | `whsec_…`, printed by `stripe listen` (§4) |
| `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | `pk_test_…` (read at build time) |
| the three `STRIPE_PRICE_COMPANY_*` | `price_…` from §2 |
| `BILLING_PILOT_ORGANIZATION_IDS` | the id of the pilot organization on that stack |

They go into the untracked `apps/web/.env.local`, entered by the owner. Any
live-shaped key there resolves to `stripe_live_blocked`. Leave
`STRIPE_PRICE_WORKER_PLUS`, `STRIPE_PRICE_AGENCY_PILOT`,
`BILLING_PERSON_ENABLED` and `STRIPE_LIVE_ACTIVATION` unset.

## 4. Event delivery

Stripe cannot reach `127.0.0.1`, so the Stripe CLI forwards TEST events:

    stripe listen --forward-to http://127.0.0.1:3000/api/billing/webhook

It prints the signing secret for `STRIPE_WEBHOOK_SECRET`. A Dashboard endpoint
(needed for LIVE) must be subscribed to every event the app handles:

<!-- webhook-events:start -->
- `checkout.session.completed`
- `checkout.session.expired`
- `checkout.session.async_payment_succeeded`
- `checkout.session.async_payment_failed`
- `customer.subscription.created`
- `customer.subscription.updated`
- `customer.subscription.deleted`
- `invoice.paid`
- `invoice.payment_succeeded`
- `invoice.payment_failed`
- `invoice.upcoming`
- `customer.tax_id.updated`
- `charge.refunded`
- `charge.dispute.created`
- `charge.dispute.closed`
- `credit_note.created`
- `credit_note.updated`
- `credit_note.voided`
<!-- webhook-events:end -->

`lib/guards/stripe-webhook-events-documented.test.ts` keeps this list, the LIVE
gate document and the code the same.

## 5. The pilot, step by step

Card `4242 4242 4242 4242`, any future date, any CVC. Only on a page whose
address is `checkout.stripe.com` and whose session starts `cs_test_`.

| # | Step | Passes when |
|---|---|---|
| 1 | The organization owner orders START | Checkout shows START, €95.00 plus tax |
| 2 | Pays with the test card | the plan appears only after the webhook; the event row is `test_mode`, `processed` |
| 3 | Orders again | refused: the organization already has a subscription |
| 4 | Changes to BUSINESS, then PREMIUM | the invoice and the account page name the new plan |
| 5 | Another organization, and an employee without billing rights | neither sees or can change the plan |
| 6 | Declined card `4000 0000 0000 0002` | no plan is granted |
| 7 | The same event sent twice (`stripe events resend`) | one record, no second effect |
| 8 | Cancels in the Customer Portal | rights last to the end of the paid period, then end |
| 9 | Refund and credit note in the Dashboard | both recorded; the plan does not change by itself |

Any step that was not run is reported as not run.

## 6. Stopping and rolling back

Set `PAYMENTS_ENABLED=false` (or remove `BILLING_PROVIDER`; never leave it
empty) and restart the app. Cancel the TEST subscriptions in the Dashboard.
Nothing in production was touched, so there is nothing to restore there.

## 7. What this does not authorize

LIVE keys, a real charge, public sales
(`BILLING_PILOT_ORGANIZATION_IDS=ALL_ORGANIZATIONS`), or person add-ons. The LIVE
steps are in `docs/human-gates/payments-price-table-gate.md`.
