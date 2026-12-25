# Gate G-7 / G-8 — the one price table + live Stripe activation (OWNER_GATE + EXTERNAL_GATE)

**Opened:** 2026-09-02 (FINAL COMPLETION, Train D1). **G-7 CLOSED 2026-09-05** (owner approval + same-day correction). **G-8 OPEN** (owner-only external actions below).
**Register rows:** [`docs/launch/FINAL_COMPLETION_REGISTER.md`](../launch/FINAL_COMPLETION_REGISTER.md) §3 G-7, G-8.

## The approved LAUNCH pricing (owner, 2026-09-05; START €95 since 2026-11-29, BUSINESS and PREMIUM added by #4056) — canonical, not a permanent ceiling

| Plan | Monthly | Who | Real included value | Real limit | Enforcement |
|---|---|---|---|---|---|
| PERSON | €0 | every person / worker / learner | the whole identity loop (journal, CV, skills, documents, board, bookings, card, project asks) | none | free surfaces; no person plan is sellable (`worker_plus` deferred) |
| ORGANIZATION FREE | €0 | any organization — employer, staffing provider, contractor, training provider | matching shortlist, candidate contact, bookings, projects, instructions, confirmation | **1 concurrent active position / open workforce need** | `free_organization` (`company_create_needs: 1`) via the open-needs gate on the ONE demand creation path |
| START | **€95** | an organization at operating scale | everything above at scale, project operations, readiness, reports, CSV, journal review, agency tools | **no fixed limit** on concurrent active positions (owner decision 2026-10-06); 5 users, 50 people, 10 open projects, 5 GB | `company_pilot`; Stripe subscription bound to the organization |
| BUSINESS | **€495** | a growing company or agency | the same functions | no fixed limit on positions; 25 users, 500 people, 100 open projects, 50 GB | `company_business` |
| PREMIUM | **€995** | a large company or agency | the same functions, priority support, a named contact | no fixed limit on positions; 100 users, 2,000 people, 1,000 open projects, 150 GB | `company_premium` |
| ~~ORGANIZATION — INDIVIDUAL~~ | withdrawn 2026-10-06 | — | — | — | the ten-position ceiling no longer exists, so there is no "11th need" refusal and no individual-plan step; /pricing carries only a neutral "special requirements - contact us" card |

DEFERRED (not sold, not priced): ai_plus, vip_media, agency_start/growth/scale, the €299 alternative, LMC top-ups, priority visibility, media upsells, annual pricing, enterprise/custom pricing, institution pricing.

Where the truth lives (no second source): the FIGURE only in `public.plans.price_eur_monthly` (`free` = 0, `business` = 95 — START; `org_business` = 495; `org_premium` = 995; `agency` / `enterprise` rows inactive); the BOUNDARY in `lib/billing/plans.ts` (limits, never a figure); readiness in `lib/billing/readiness.ts` (`PRICING_READINESS_STATE = "owner_confirmed"`). Stripe price id slots: `STRIPE_PRICE_COMPANY_PILOT` = START, `STRIPE_PRICE_COMPANY_BUSINESS`, `STRIPE_PRICE_COMPANY_PREMIUM` (an empty slot = that plan is not sold; the worker and agency slots stay empty). Before every checkout and plan change the app reads the Stripe price and refuses the order unless it is active, EUR, monthly, tax-exclusive and equal to the figure in the plans row.

## What exists (inventory, do not rebuild)

| Piece | Where | State |
|---|---|---|
| Billing seam + Stripe adapter; live resolves ONLY through the owner-armed path (`STRIPE_MODE=live` + complete live keys + `STRIPE_LIVE_ACTIVATION=approved-by-owner` + `PRICING_READINESS_STATE=owner_confirmed`), and a new live checkout also needs the owner's database switch `live_payments_enabled` | `lib/billing/config-core.ts`, `provider.ts`, `providers/` | IMPLEMENTED (#1441) |
| Checkout (organization-bound, sellable plan only) → signature-verified idempotent webhook (mode-matched) → `billing_customers` / `billing_subscriptions` / `payment_webhook_events` → entitlements → account state → Customer Portal | `app/api/billing/{test-checkout,webhook,portal}`, `lib/billing/*`, `components/app/account-billing-section.tsx` | IMPLEMENTED; one-time LIVE payment proven 2026-10-23 (EUR 1 pilot); a monthly subscription not yet paid live |
| Open-needs seam FREE 1 / paid plans unmetered (2026-10-06) | `lib/billing/open-needs-gate.ts` → `lib/demand/demand-request.ts` (the ONE demand path; chat + visual form both) | IMPLEMENTED (#1441), enforced once a Stripe adapter state is active |
| Public `/pricing` — €0 / €95 / €495 / €995 from the DB figures + "Need more? Contact us" | `components/marketing/pricing-table.tsx` | IMPLEMENTED |
| LMC ledger | prod | PROVEN; top-ups DEFERRED |

## G-8 — the steps to live sales, in order

Two facts first. The first real LIVE payment succeeded on 2026-10-23 (EUR 1 pilot pass, one-time; webhook and pilot plan confirmed). A monthly subscription has not yet been paid live. Production is never switched to Stripe TEST mode (owner decision), so there is no TEST pass on production in this list; an isolated TEST walk runs outside production.

**Done:** steps 1 to 3 (the owner confirmed them on 2026-12-22; no agent has checked them in Stripe) and step 4. **Left for the owner:** steps 5 and 6 (one answer in the database, one command on the server) and the first real payment in step 7. An agent never runs the switch of step 5.

1. **Stripe Dashboard (LIVE mode on)** → Products → the ONE existing LabourMarket.ai product (owner decision: no duplicate products). It carries three prices: START **€95.00**, BUSINESS **€495.00**, PREMIUM **€995.00**, each recurring **per month**, currency EUR, tax behaviour *exclusive* (a price left "unspecified" or "inclusive" is refused by the app). Give the product a plan-neutral name, because Stripe prints it on every invoice line; the app names the bought plan beside the pay button at checkout and in the subscription description. Verify: three active monthly prices on one product. The START price exists since 2026-11-29.
2. **Stripe → Settings → Tax**: confirm the Lithuanian VAT registration and the origin address (EU B2B reverse charge). Without a registration Stripe adds 0 VAT and says nothing. Verify: Tax status *Active* and Lithuania listed under *Registrations*.
3. **Stripe → Developers → Webhooks** (LIVE): endpoint `https://labourmarket.ai/api/billing/webhook`; events `checkout.session.completed`, `checkout.session.expired`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.created` (the VAT check of a renewal before it is charged), `invoice.paid`, `invoice.payment_succeeded`, `invoice.payment_failed`, `invoice.upcoming`, `customer.tax_id.updated`, `charge.refunded`, `charge.dispute.created`, `charge.dispute.closed`, `refund.failed` (used only by the person add-ons, which are not sold; add it by their first sale). Copy the **signing secret** (`whsec_…`). Verify: endpoint status *Enabled*.
4. **The owner's switch in the database exists (done 2026-12-22):** #2441 is merged and its two migrations are applied (`20261221230000_live_payments_owner_switch_v1`, `20261221231000_organization_invoice_plan_v1`). The switch is off: until step 5 every new live checkout answers `live_not_enabled`; the webhook, the portal and existing subscriptions keep working.
5. **The owner's second act, in the Supabase SQL editor** (the function runs for the database owner only; no app user, admin page or API key can call it). The profile id is an administrator's own, the reason is 10 to 500 characters:

   ```sql
   select public.live_payments_owner_switch_v1(
     true, '<your administrator profile id>', '<why live payments are switched on>');
   ```

   The answer is `on` (or `unchanged` if it was on already). Verify (read-only): `select enabled, updated_by, updated_at from public.lmc_settings where key = 'live_payments_enabled';` and one `audit_logs` row `live_payments_switched`. The same call with `false` switches new live checkouts off again.
6. **Arm the server and open the sale, one command on the server as root.** The scripts on the server are not updated by a deploy, so the command first fetches the current ones from this repository and then starts the switch-on. The agent hands it over with `<commit>` filled in: the full id of the merged commit on `main`, never of a branch or an open PR. The release that runs must be that commit or a newer one.

   ```sh
   sh -ec 'cd /root/lm-prod/bin; F="labourmarket.cron lm-cron-install.sh lm-deploy-receive.sh lm-env-set.sh lm-prod-run.sh lm-stripe-arm.sh"
   for f in $F; do curl -fsSL -o "$f.new" "https://raw.githubusercontent.com/bandymuks1-stack/labourmarketai/<commit>/ops/vps/$f"; done
   for f in $F; do install -m 700 "$f.new" "$f"; rm "$f.new"; done' && sh /root/lm-prod/bin/lm-stripe-arm.sh live
   ```

   It asks, one after the other, for:
   - who may pay. `ALL_ORGANIZATIONS` opens the sale to every organization (owner order 2026-12-23: any real customer, no first company named in advance); organization ids separated by commas limit it to those. UAB „Nonstop Group“ and Labour market ai Sp. z o.o stay permanent VIP organizations and never pay: their ids are refused here and their orders in the app;
   - the live secret key (`sk_live_…`) and the live publishable key (`pk_live_…`), both under Stripe → Developers → API keys;
   - the signing secret of step 3 (`whsec_…`).

   A restricted key (`rk_live_…`) needs *Write* on Checkout Sessions, Customers, Tax IDs (without it a company with a VAT number cannot order), Customer portal, Subscriptions, Subscription Schedules and Invoices (a renewal with an invalid VAT number is held), and *Read* on Prices, Charges, Payment Intents and Events (the repair of missed payment events, and recognising a scheduled move to a lower plan that was cut off). Before the person add-ons are sold (they are not now) it also needs *Write* on Refunds, for the withdrawal of a consumer. A full key (`sk_live_…`) has all of these. Enter keeps a value the server already has, so the keys of the first live payment (2026-10-23) need not be typed again while they are valid. Keys are not shown while typed. Type them only there, never into chat, a file or a PR. The script then does the rest itself:
   - **Prices:** before it changes anything, it finds the three prices of the one product in Stripe itself: active, live, EUR, monthly, tax-exclusive and exactly the figure of step 1. It stops when a price has other facts or there are two of the same. BUSINESS or PREMIUM without a price stays not sold, and it says so.
   - **Customer portal:** it finds the one configuration the app accepts, marked `labourmarket_portal=organization_vat_v1`, or creates it. The customer can change the e-mail, the name and the card, see invoices and cancel at the end of the period, but not the plan or the VAT number. Keep the login link off (Stripe → Settings → Billing → Customer portal); the script stops if it is on, if two configurations carry the mark, or if the marked one has other settings.
   - **Publishable key:** stored on the server. The browser never uses it, so no GitHub variable and no extra deploy are needed.
   - **Settings:** `PAYMENTS_ENABLED`, `BILLING_PROVIDER`, `STRIPE_MODE`, `STRIPE_LIVE_ACTIVATION`, `BILLING_PILOT_ORGANIZATION_IDS`, `BILLING_SALES_OPENED_AT` (the moment the sale opens, only with `ALL_ORGANIZATIONS`, kept while the sale is on) and `BILLING_RECOVERY_ENABLED`, then one restart.
   - **Repair of missed payment events:** scheduled every 30 minutes. No other scheduled job is touched.

   A line that begins with `STOP:` says what is missing. If it stops before the settings are written, the server is unchanged; running the command again is always safe, also after a lost connection or Ctrl-C: a restart that was cut off is finished, and a deploy that is running is waited for. If it says that billing is on but the repair is not working yet, or that the app was not restarted, send that line to the agent (it holds no key). Verify: `organizations that may pay:` with the right answer, `customer portal: created` (or `found, kept`), `billing-recovery: scheduled (payments are on)`, `health=healthy` (or `health=starting`, which turns healthy within a minute) and the last line `billing live: done`. With named organizations billing is on ONLY for them; every other workspace and every public page behaves as with billing off. Leave `STRIPE_PRICE_WORKER_PLUS` / `STRIPE_PRICE_AGENCY_PILOT` unset.
7. **The first real subscription:** the owner of a customer company signs in → `/dashboard/account` → "Activate the START plan" → Stripe Checkout → pays with a real card. Verify (agent, read-only): `payment_webhook_events` (signed, processed), a `billing_subscriptions` row `active` with `test_mode=false` bound to the organization, the account page shows the plan, the Customer Portal opens, and the checkout page and the invoice show which plan was bought and the 21% VAT line.
8. **If the payment is refunded, also cancel the subscription** in Stripe (Customers → the subscription → Cancel → *Immediately*). A refund alone is only recorded: the plan stays on and the card is charged again next month. Verify: `charge.refunded` recorded and the `billing_subscriptions` row `cancelled`.
9. **What opening the sale changes for FREE:** nothing that works today is taken away. Organizations created before `BILLING_SALES_OPENED_AT` keep everything (owner decision 2026-12-09); an organization created later has the approved FREE plan (one active need, no limit on users, people or projects). To name companies first and open later: run step 6 again and answer `ALL_ORGANIZATIONS`. Verify: `/pricing` offers the plans.

A company that pays by invoice and bank transfer needs none of steps 1 to 3 and 5 to 9: an administrator gives it the plan under "Plan paid by invoice" on `/dashboard/admin/billing` ([runbook](../launch/manual-paid-launch-runbook.md) §3).

**Switching off.** New live checkouts only: step 5 with `false`. Billing as a whole: `sh /root/lm-prod/bin/lm-stripe-arm.sh off`; it also takes the repair of missed payment events out of the schedule. No data migration is involved. Neither cancels a subscription in Stripe: a customer who already pays keeps being charged until the subscription is cancelled there.
