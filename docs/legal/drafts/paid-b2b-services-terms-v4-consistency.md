# Paid B2B Services Terms v4: consistency with the built product

Work item OI-192. Checks every plan fact in `../paid-services-terms-v4.{lt,en}.md` against the code
and the pricing copy. Read on 2026-12-09; updated 2026-12-10 after the whole payment chain (#4056: #4042,
#4043, #4044, #4045, #4046, #4047 and #2704) landed on `main` @ `1b2ad1ad97`. The `#40xx` file references
below all resolve on `main`; line numbers are those of the original reading.

“Match” compares the **v4 text** with the code. “ext.” means the behaviour is set in the Stripe dashboard, not in the repository,
so it cannot be verified from code.

## Prices and billing

| Fact | Terms clause | Code location | Pricing copy key | Match |
|---|---|---|---|---|
| FREE €0 | Annex A | `#4047` `apps/web/lib/commercial/plan-catalogue.ts:306` (price ref `plans.free`) | `pricing.plans.free.*` | yes |
| START €95 / month | Annex A, 5.1 | `main` `supabase/migrations/20261129124056_plans_start_95_v1.sql:6`; catalogue `#4047` `plan-catalogue.ts:351` | `pricing.plans.business.name` (“START”), `pricing.pricePerMonth` | yes |
| BUSINESS €495 / month | Annex A, 5.1 | `#4044` `supabase/migrations/20261209090000_plans_business_premium_v1.sql:34`; catalogue `#4047` `plan-catalogue.ts:397` | `pricing.plans.org_business.*` | yes (migration NOT applied; slot empty) |
| PREMIUM €995 / month | Annex A, 5.1 | `#4044` same migration `:35`; catalogue `#4047` `plan-catalogue.ts:436` | `pricing.plans.org_premium.*` | yes (migration NOT applied; slot empty) |
| Currency EUR, monthly interval | 5.1 | `#4047` `plan-catalogue.ts:352-353, 398-399, 437-438` | `pricing.pricePerMonth` | yes |
| Prices exclude VAT | 5.1, 6.1 | `#4047` `plan-catalogue.ts:358, 400, 439` (`taxBasis exclusive`) | `pricing.priceState.owner_confirmed` | yes |
| No annual billing | 7.3 | `#4047` `plan-catalogue.ts:212` (`annualDeferred`) | — | yes |
| Paid monthly in advance, auto-renewal | 5.2, 7.1 | `main` `apps/web/lib/billing/providers/stripe-test.ts:151` (`mode: "subscription"`) | `accountBilling.subscribe.chargedToday` (`main`) | yes |
| No trial | 5.2 | `main` `apps/web/lib/env.ts:113` (`BILLING_TRIAL_ENABLED` default false); `trial-core.ts:19,44` | `pricing.trialNote` (`main` `en.json:5776`, shown only when the switch is on: `components/marketing/pricing-table.tsx:107`) | yes while the switch stays off |
| Payment method always collected | 5.3 | `main` `stripe-test.ts:130` (`payment_method_collection: "always"`) | `pricing.faq.2.a` (“Card payment through Stripe”) | yes |
| Address and VAT id collected | 5.5, 6.3 | `main` `stripe-test.ts:167-169` | — | yes |
| VAT calculated by Stripe Tax | 6.3 | `main` `stripe-test.ts:167` (`automatic_tax` on); owner decision 2026-10-23, `docs/billing/OWNER_DECISION_VAT_STRIPE_TAX_2026-10-23.md` | none | yes |
| VAT follows seller, buyer and transaction | 6.2 | the same owner decision; Stripe Tax at payment | — | yes |
| Payment-received e-mail with hosted invoice link | 5.4(a) | `#4045` `apps/web/lib/billing/billing-notice-core.ts:8, 43-52` | — | yes |
| Invoices in the account | 5.4(b) | `#2704` `apps/web/lib/billing/org-invoices-core.ts:1-30` | `pricing.faq.2.a` | yes |
| Billing portal (“Manage subscription”) | 5.4(c), 9.1 | `main` `stripe-test.ts:256-263`; `components/app/account-billing-section.tsx:14` | `pricing.faq.2.a` | yes |
| Billing e-mail recipient and language | 5.4 | `#4045` `apps/web/lib/billing/billing-notices.ts:9-17` | — | yes |

## Ordering and acceptance

| Fact | Terms clause | Code location | Pricing copy key | Match |
|---|---|---|---|---|
| Terms checkbox with version | 4.2(a) | `#4046` `apps/web/lib/billing/paid-terms-core.ts:21-34, 51-61` | `paidTermsConsent.terms`, `.termsLink` | yes (version still a v3 draft; no link while the text is unpublished) |
| B2B checkbox | 4.2(b), 2.2 | `#4046` `paid-terms-core.ts:62-64` | `paidTermsConsent.business` | yes |
| Server refuses missing / stale acceptance | 4.2 | `#4046` `paid-terms-core.ts:51-64`; route `app/api/billing/test-checkout/route.ts` | `paidTermsConsent.required` | yes |
| Acceptance record contents | 4.3 | `#4046` `supabase/migrations/20261209080000_billing_paid_terms_acceptances_v1.sql:76-88` | — | yes |
| Record stored before any payment page; else no order | 4.3 | `#4046` route (503 `terms_acceptance_unavailable`) | — | yes |
| Only a Billing Manager orders | 4.1 | `main` `apps/web/lib/billing/billing-subject.ts:32` (`manage-billing`) | — | yes |
| Accepted version named in the first payment e-mail | 4.5 | `lib/billing/billing-notices.ts` (version + SHA-256; not the full text) | — | yes |
| Plan change records an acceptance | 4.6 | `app/api/billing/change-plan/route.ts` (`acceptPaidTermsForOrder`; not for `keep`) | same as the order | yes |
| Configured Stripe price equals the plan figure (EUR, monthly, excl. VAT), or the order is refused | 5.1, Annex A | `lib/billing/checkout-price-check.ts`, before checkout and before a plan change | — | yes |

## Limits and features

| Fact | Terms clause | Code location | Pricing copy key | Match |
|---|---|---|---|---|
| FREE: 1 open work need | Annex A | `#4047` `plan-catalogue.ts:283`; `main` `lib/billing/open-needs-gate.ts:14` | `pricing.plans.free.features.0` | yes |
| Paid: no fixed limit on needs | Annex A, 3.4 | `#4047` `plan-catalogue.ts:333, 380, 419` | `pricing.plans.business.features.0`, `org_business.features.0`, `org_premium.features.0`, `pricing.faq.3.a` | yes |
| Users START 5 / BUSINESS 25 / PREMIUM 100; FREE none | Annex A | `#4047` `plan-catalogue.ts:298, 345, 391, 430` | `pricing.plans.business.features.3`, `org_business.features.2`, `org_premium.features.2` | yes |
| Users = active + invited | Annex A | `#4047` `lib/billing/plan-caps-gate.ts:37-38, 105-110` | — | yes |
| People 50 / 500 / 2,000; FREE none | Annex A | `#4047` `plan-catalogue.ts:299, 346, 392, 431` | same keys as users | yes |
| People counted | Annex A | `#4047` `plan-caps-gate.ts:40-42, 115-153` | — | yes |
| Open projects 10 / 100 / 1,000; FREE none | Annex A | `#4047` `plan-catalogue.ts:300, 347, 393, 432`; count `plan-caps-gate.ts:161-166` (`status <> completed`) | same keys | yes |
| Unreadable count refuses | Annex A part 2 | `#4047` `lib/billing/plan-caps-core.ts:112-113` | — | yes |
| Limit refuses only the new action; nothing deleted | 3.3, 8.5 | `#4047` `plan-caps-core.ts:19-22` | — | yes |
| Storage START 5 / BUSINESS 50 / PREMIUM 150 GB, 1 GB = 10⁹ B | Annex A | `#4047` `plan-catalogue.ts:348, 394, 433`; `lib/billing/storage-allowance-core.ts:8, 11` | `pricing.plans.{business,org_business,org_premium}.features` | yes |
| FREE storage: fair-use limit | Annex A note 1 | `main` `lib/storage/org-storage-quota.ts:34` (default 2 GiB); `#4047` `storage-allowance-core.ts:12-14` | — | yes vs code; no vs proposal 1 GB |
| Agency tools in every plan, no client limit | Annex A note 2 | `lib/commercial/plan-catalogue.ts` (`agency_multi_company: true` on every plan; the BUSINESS-only gate was removed) | — | yes |
| Support per plan | 13.3, Annex A | `#4047` `docs/commercial/priority-support-process.md` §1-§2 (process, not code) | same | yes |
| Priority = order, not response time | 13.3(d) | `#4047` `priority-support-process.md` §2 | `org_premium.features.4` | yes |
| No availability commitment | 13.2 | none documented (`docs/operations/observability-v1.md` = monitoring only) | — | yes |

## Plan change, renewal, cancellation, refund, failed payment, dispute

| Fact | Terms clause | Code location | Pricing copy key | Match |
|---|---|---|---|---|
| One subscription; no second paid plan | 8.1 | `#4044` `app/api/billing/test-checkout/route.ts:190` (`plan_change_required`) | — | yes |
| Upgrade now, pro rata on next invoice | 8.2 | `#4044` `lib/billing/providers/stripe-test.ts:278-279, 310-314` (Stripe default proration, no `proration_behavior`) | — | yes |
| Downgrade at period end | 8.3 | `#4044` `stripe-test.ts:316-351` (subscription schedule, `effective: "period_end"`) | — | yes |
| Plan change only while active | 8.6 | `#4044` `lib/billing/plan-change-core.ts:125-130` | — | yes |
| Undo a pending downgrade | 8.6 | `change-plan/route.ts`, direction `keep` | `accountBilling.planChange` | yes |
| Renewal reminder e-mail | 7.2 | `#4045` `billing-notice-core.ts:10, 43-47` (`invoice.upcoming`) + ext. Stripe setting | — | ext. |
| Cancel at any time in the portal | 9.1 | `main` `stripe-test.ts:256-263` | `pricing.faq.2.a` | yes |
| Cancellation at period end, access until then | 9.2 | `main` `lib/billing/webhook-core.ts:247` (`cancel_at_period_end` read); `effective-entitlements.ts:234-235`; portal mode ext. | — | ext. |
| Cancellation confirmation e-mail | 9.3 | `lib/billing/billing-notice-core.ts` (`cancellation_scheduled`) | — | yes |
| After the period: back to FREE | 9.2, 11.3 | `main` `lib/billing/entitlements-v1.ts:129-136`; `webhook-core.ts:95-97` (`canceled` → `cancelled`) | — | yes |
| No refund for a started period; error refunds | 10.1-10.2 | `main` `webhook-core.ts:78-85` (`charge.refunded` record-only; refunds made manually in Stripe) | — | yes (policy, not code) |
| Provider-fault refund | 10.4 | not built (manual); no owner decision | — | open, see the open-questions file |
| Failed payment → retries + e-mail | 11.1 | `main` `subscription-store.ts:397-398`; `#4045` `billing-notice-core.ts:9, 43-52` | — | yes |
| Grace while past_due | 11.2 | `main` `entitlements-v1.ts:8-9, 103-116` | `accountBilling.graceNotice` (`main`) | yes; length ext. |
| After retries end → FREE | 11.3 | `main` `webhook-core.ts:93-97`; `entitlements-v1.ts:129-136` | — | yes; timing ext. |
| Dispute open → paid functions held (FREE) | 12.2 | `#4045` `lib/billing/dispute-state-core.ts:13, 80`; `effective-entitlements.ts:249-260` | in-app `account-billing-dispute-hold` | yes |
| Dispute won / warning_closed → restored | 12.3 | `#4045` `dispute-state-core.ts:14, 40` | — | yes |
| Dispute lost → held until a new payment | 12.4 | `#4045` `dispute-state-core.ts:15-17, 74-92` | — | yes |
| Dispute e-mails | 12.5 | `#4045` `billing-notice-core.ts:11-13, 56-65` | — | yes |
| Data kept after cancellation / downgrade | 8.5, 14.4 | `#4047` `plan-caps-core.ts:19-22`; `#4045` PR (hold deletes nothing) | — | yes |
| Pilot pass not offered | (removed) | `#4042` `app/api/billing/pilot-pass/route.ts` (410 `offer_ended`) | pass copy removed | yes |

## Still open

- **Stripe account settings** (not readable from the repository): payment retries of at most 14 days
  (11.2), cancellation at period end (9.2), renewal reminder 7 days before (7.2).
- **Trial switch:** `BILLING_TRIAL_ENABLED=true` would contradict 5.2. It is off by default.
- **Recorded version:** `paid-terms-core.ts` still pins `2026-12-09.v3.1-draft`; it moves to v4 when the
  owner approves the text.
- Clauses with no owner decision and no code: `paid-b2b-services-terms-v4-open-questions.md`.
