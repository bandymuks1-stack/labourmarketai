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
2. **Settings → Billing → Customer portal**: cancel subscription on, with
   **cancel at end of billing period** (not "immediately"), update payment
   method on, invoice history on. Save.
3. **Settings → Tax**, still in TEST mode: origin address, the preset product
   tax code, and one TEST registration for Lithuania. Without a registration
   Checkout adds €0 tax and step 2 below cannot pass. Which tax rules are right
   for LIVE is the accountant's decision; this only makes the calculation run.
4. **Developers → API keys**: the TEST secret key (`sk_test_…`) and publishable
   key (`pk_test_…`). A restricted TEST key (`rk_test_…`) is not accepted.

Do all of this in a Stripe **sandbox made for this pilot**, not in a shared TEST
mode: the CLI forwards every event of the account it is signed in to, and the app
records an event before it knows whose it is.

## 3. Variables on the isolated stack

The database comes first. Without the first four rows the app falls back to the
**production** database address, so the pilot must not start until
`supabase status` and these rows agree (`billing-isolated.yml` does the same):

| Name | Value shape |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | exactly `http://127.0.0.1:54321` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | the local stack's own key |
| `SUPABASE_SERVICE_ROLE_KEY` | the local stack's own key |
| `LM_ACCEPTANCE_MODE` | `1` |
| `PAYMENTS_ENABLED` | `true` |
| `BILLING_PROVIDER` | `stripe` |
| `STRIPE_MODE` | `test` |
| `STRIPE_SECRET_KEY` | `sk_test_…` |
| `STRIPE_WEBHOOK_SECRET` | `whsec_…`, printed by `stripe listen` (§4) |
| `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | `pk_test_…` (read at build time) |
| the three `STRIPE_PRICE_COMPANY_*` | `price_…` from §2 |
| `BILLING_TRIAL_ENABLED` | `false`: a trial would leave step 3 without a charge and step 11 without a refund |
| `BILLING_STRIPE_TAX_ENABLED` | `true` (stores the tax evidence; Checkout asks Stripe for the tax either way) |
| `BILLING_PILOT_ORGANIZATION_IDS` | the id of the pilot organization on that stack |

Start in this order, from the repository root:

1. `pnpm supabase start`, then `pnpm supabase status`: the address must be
   `http://127.0.0.1:54321`. The launcher refuses every other address except
   `http://localhost:54321`, also another local port. Leave the `E2E_SUPABASE_*`
   variables unset: they would be read before `supabase status`. If an older local stack holds that port, stop it first
   (`supabase stop` keeps its data) instead of running the pilot in it.
   Then price START: a database built from migrations alone has no figure for it
   (the first one was set by hand in production), and Checkout answers
   `plan_not_active`. In the SQL editor of the **local** Studio
   (`http://127.0.0.1:54323`):

       update public.plans set price_eur_monthly = 95, name_en = 'START', name_lt = 'START'
        where slug = 'business' and price_eur_monthly is null;
       select slug, price_eur_monthly, active from public.plans
        where slug in ('business', 'org_business', 'org_premium');

   Go on only when it shows 95, 495 and 995, all active.
2. `pnpm -C apps/web dev:acceptance -- -H 127.0.0.1 -p 3000` with no Stripe variable set. It takes the first four rows
   from `supabase status` and refuses any other address. Wait for "Ready" on port 3000;
   if it says the port is in use, stop what holds it, never take another port:
   §4 sends the events to 3000.
3. Create the test people of §5 with the app's own sign-up (made-up addresses; this
   stack asks for no confirmation mail): the pilot
   organization's owner, a worker, a manager without the billing right, and the
   owner of a second organization. Set up both organizations.
4. Read the pilot organization's `id` in the `organizations` table of the local
   Studio: that is `BILLING_PILOT_ORGANIZATION_IDS`.
5. Stop the app. The owner sets the other rows in the **same terminal window**, as
   variables of that window only, and runs the command of step 2 there again. That
   command does not read `.env.local`, so values written to that file would leave
   Stripe unconfigured.

Any live-shaped key resolves to `stripe_live_blocked`. Leave
`STRIPE_PRICE_WORKER_PLUS`, `STRIPE_PRICE_AGENCY_PILOT`,
`BILLING_PERSON_ENABLED` and `STRIPE_LIVE_ACTIVATION` unset.

## 4. Event delivery

Stripe cannot reach `127.0.0.1`, so the Stripe CLI forwards TEST events:

    stripe login
    stripe listen --forward-to http://127.0.0.1:3000/api/billing/webhook

`stripe login` must name the same account (or sandbox) the TEST keys of §2 come
from; signed in to another one, the CLI forwards that one's events and none of
this pilot's. It prints the signing secret for `STRIPE_WEBHOOK_SECRET`, so run it
before step 5 of §3. A Dashboard endpoint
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

Card `4242 4242 4242 4242`, any future date, any CVC, a Lithuanian billing
address (the TEST tax registration). Only on a page whose address is
`checkout.stripe.com` and whose session starts `cs_test_`.

**After Checkout, do not use the page Stripe returns to.** That address is
always `https://labourmarket.ai` (a payment's return address is never taken from
the request), so it opens production, where this organization does not exist.
Close it and open `http://127.0.0.1:3000` again. The Customer Portal returns to
the address the app was opened at.

| # | Step | Passes when |
|---|---|---|
| 1 | Declined card `4000 0000 0000 0002`, then close Checkout | no plan is granted; this runs first, because an organization with a subscription is refused a new order |
| 2 | The organization owner orders START | Checkout shows START, €95.00 plus the calculated tax |
| 3 | Pays with the test card | the plan appears only after the webhook; the event row is `test_mode`, `processed` |
| 4 | Looks for the order button again, then sends the same order request directly | the button is gone; the request answers 409 `subscription_exists` |
| 5 | Changes to BUSINESS; waits until the webhook is `processed`, reloads; only then changes to PREMIUM | after each change Stripe and the reloaded account page name the new plan |
| 6 | The next invoice | it carries the new price and the proration. The app's customer has no test clock and a plan change issues no invoice, so this is read at the natural renewal; until then it is "pending", not passed. Keep this subscription until then: step 12 uses another one |
| 7 | The owner of another organization | sees none of this plan and cannot change it |
| 8 | A worker of the pilot organization (an engagement, no management role) | sees no plan and no billing controls |
| 9 | A manager without the billing right | may see the plan, cannot change it |
| 10 | The same signed, already processed `customer.subscription.updated` event sent again while the app runs, from a **second** terminal at the same checkout with the same window-scoped `PAYMENTS_ENABLED`, `BILLING_PROVIDER`, `STRIPE_MODE`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` and `BILLING_PILOT_ORGANIZATION_IDS`. Leave the app and listener running and the local ledger intact. Local Supabase credentials are resolved as in step 2. Close the second terminal afterwards: `pnpm -C apps/web exec tsx scripts/stripe-test-replay.ts <evt_…>` | it prints HTTP 200 and `duplicate: true`; one event row; the plan is unchanged |
| 11 | Refund and credit note in the Dashboard, while PREMIUM is active | both recorded; the plan does not change by itself |
| 12 | On the **second** organization (add its id to `BILLING_PILOT_ORGANIZATION_IDS`, restart): orders START, then cancels in the Customer Portal | Stripe shows "cancels at period end"; rights last to that day, then end ("pending" until that day) |

Any step that was not run is reported as not run.

## 6. Stopping and rolling back

In this order, because an event that arrives after billing is off is not applied:

1. While `stripe listen` and the app still run, cancel in the Dashboard,
   immediately, the subscriptions **this pilot created** (their ids are in the
   local `billing_subscriptions` table), and no other TEST subscription.
2. Check that each `customer.subscription.deleted` row is `processed` and the
   account page shows no paid plan.
3. Only then set `PAYMENTS_ENABLED=false` (or remove `BILLING_PROVIDER`; never
   leave it empty), restart the app and stop `stripe listen`. Close the terminal window: its
   variables go with it.

Nothing in production was touched, so there is nothing to restore there.

## 7. What this does not authorize

LIVE keys, a real charge, public sales
(`BILLING_PILOT_ORGANIZATION_IDS=ALL_ORGANIZATIONS`), or person add-ons. The LIVE
steps are in `docs/human-gates/payments-price-table-gate.md`.
