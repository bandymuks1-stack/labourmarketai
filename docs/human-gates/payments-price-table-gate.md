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

Only the owner does steps 1 to 5, 7 to 10 and 12. An agent never runs the switch of step 7.

1. **Stripe Dashboard (LIVE mode on)** → Products → the ONE existing LabourMarket.ai product (owner decision: no duplicate products). It carries three prices: START **€95.00**, BUSINESS **€495.00**, PREMIUM **€995.00**, each recurring **per month**, currency EUR, tax behaviour *exclusive* (a price left "unspecified" or "inclusive" is refused by the app). Give the product a plan-neutral name, because Stripe prints it on every invoice line; the app names the bought plan beside the pay button at checkout and in the subscription description. Copy the three **price ids** (`price_…`). Verify: three active monthly prices on one product. The START price exists since 2026-11-29.
2. **Stripe → Settings → Tax**: confirm the Lithuanian VAT registration and the origin address (EU B2B reverse charge). Without a registration Stripe adds 0 VAT and says nothing. Verify: Tax status *Active* and Lithuania listed under *Registrations*.
3. **Stripe → Developers → Webhooks** (LIVE): endpoint `https://labourmarket.ai/api/billing/webhook`; events `checkout.session.completed`, `checkout.session.expired`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.created` (the VAT check of a renewal before it is charged), `invoice.paid`, `invoice.payment_succeeded`, `invoice.payment_failed`, `invoice.upcoming`, `customer.tax_id.updated`, `charge.refunded`, `charge.dispute.created`, `charge.dispute.closed`. Copy the **signing secret** (`whsec_…`). Verify: endpoint status *Enabled*.
4. **Customer portal.** The app opens the portal for an organization only with its own configuration, marked `labourmarket_portal=organization_vat_v1`; the default configuration of the Dashboard is refused, because it may let a customer change the VAT number unchecked. In Stripe → Settings → Billing → Customer portal keep the login link off. Then create the configuration once, in a terminal of the owner (it asks for the live secret key and does not show it):

   ```sh
   printf 'Stripe live secret key: '; stty -echo; IFS= read -r SK; stty echo; echo
   printf 'user = "%s:"\n' "$SK" | curl -sS -K - https://api.stripe.com/v1/billing_portal/configurations \
     -d 'metadata[labourmarket_portal]=organization_vat_v1' \
     -d 'login_page[enabled]=false' \
     -d 'features[customer_update][enabled]=true' \
     -d 'features[customer_update][allowed_updates][]=email' \
     -d 'features[customer_update][allowed_updates][]=name' \
     -d 'features[invoice_history][enabled]=true' \
     -d 'features[payment_method_update][enabled]=true' \
     -d 'features[subscription_update][enabled]=false' \
     -d 'features[subscription_cancel][enabled]=true' \
     -d 'features[subscription_cancel][mode]=at_period_end' \
     -d 'features[subscription_cancel][proration_behavior]=none'
   unset SK
   ```

   Verify: the answer shows `"active": true`, `"is_default": false`, `"livemode": true`. Run it once: two marked configurations are refused as well. Without it a paying company cannot open the portal, so it cannot cancel there or change its card.
5. **Live publishable key:** GitHub → repository *variable* `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` = `pk_live_…`, then one normal deploy (the value is built into the release). Verify: step 8 stops by itself if the running release has no live key.
6. **PR #2441:** the owner approves its exact head and it is merged. Then its two migrations are applied through Supabase MCP `apply_migration`, in this order: `20261221230000_live_payments_owner_switch_v1`, `20261221231000_organization_invoice_plan_v1`. Neither switches anything on. From the merge until step 7 every new live checkout answers `live_not_enabled`; the webhook, the portal (with the configuration of step 4) and existing subscriptions keep working.
7. **The owner's second act, in the Supabase SQL editor** (the function runs for the database owner only; no app user, admin page or API key can call it). The profile id is an administrator's own, the reason is 10 to 500 characters:

   ```sql
   select public.live_payments_owner_switch_v1(
     true, '<your administrator profile id>', '<why live payments are switched on>');
   ```

   The answer is `on` (or `unchanged` if it was on already). Verify (read-only): `select enabled, updated_by, updated_at from public.lmc_settings where key = 'live_payments_enabled';` and one `audit_logs` row `live_payments_switched`. The same call with `false` switches new live checkouts off again.
8. **Arm the server for the first named company:** `sh /root/lm-prod/bin/lm-stripe-arm.sh live`. It asks for the organization id(s) that may pay, the live secret key, the signing secret of step 3 and the price ids of step 1, and it sets `PAYMENTS_ENABLED`, `BILLING_PROVIDER`, `STRIPE_MODE`, `STRIPE_LIVE_ACTIVATION` and `BILLING_PILOT_ORGANIZATION_IDS` itself. Values are typed at its prompts only, never into chat, a file or a PR. Billing is on ONLY for the named organizations; every other workspace and every public page behaves as with billing off. Leave `STRIPE_PRICE_WORKER_PLUS` / `STRIPE_PRICE_AGENCY_PILOT` unset.
9. **Schedule the repair of missed payment events:** copy the current `ops/vps/labourmarket.cron`, `lm-cron-install.sh` and `lm-env-set.sh` into `/root/lm-prod/bin`, then

   ```sh
   printf true | sh /root/lm-prod/bin/lm-env-set.sh BILLING_RECOVERY_ENABLED --restart
   sh /root/lm-prod/bin/lm-cron-install.sh --dry-run
   sh /root/lm-prod/bin/lm-cron-install.sh
   ```

   Verify: the output says `billing-recovery: scheduled (payments are on)`. While payments are off the script leaves that line out. After `lm-stripe-arm.sh off` run `lm-cron-install.sh` again and the line is gone.
10. **The first real subscription:** the owner of the named company signs in → `/dashboard/account` → "Activate the START plan" → Stripe Checkout → pays with a real card. Verify (agent, read-only): `payment_webhook_events` (signed, processed), a `billing_subscriptions` row `active` with `test_mode=false` bound to the organization, the account page shows the plan, the Customer Portal opens, and the checkout page and the invoice show which plan was bought and the 21% VAT line.
11. **If the payment is refunded, also cancel the subscription** in Stripe (Customers → the subscription → Cancel → *Immediately*). A refund alone is only recorded: the plan stays on and the card is charged again next month. Verify: `charge.refunded` recorded and the `billing_subscriptions` row `cancelled`.
12. **Public launch only, a separate owner act:** set `BILLING_PILOT_ORGANIZATION_IDS=ALL_ORGANIZATIONS` and, at that same instant, `BILLING_SALES_OPENED_AT` (UTC, for example `YYYY-MM-DDTHH:MM:SSZ`), never an earlier one. Until then it is unset and the FREE limit of one active position applies to nobody; organizations created before that instant never get it (owner decision 2026-12-09). `lm-stripe-arm.sh` refuses this value; use `lm-env-set.sh`. Verify: `/pricing` offers the plans.

A company that pays by invoice and bank transfer needs none of steps 1 to 5 and 7 to 12: after step 6 an administrator gives it the plan under "Plan paid by invoice" on `/dashboard/admin/billing` ([runbook](../launch/manual-paid-launch-runbook.md) §3).

**Switching off.** New live checkouts only: step 7 with `false`. Billing as a whole: `sh /root/lm-prod/bin/lm-stripe-arm.sh off`. No data migration is involved. Neither cancels a subscription in Stripe: a customer who already pays keeps being charged until the subscription is cancelled there.
