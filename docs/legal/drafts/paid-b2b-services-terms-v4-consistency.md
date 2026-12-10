# Paid B2B Services Terms v4: consistency with the built product

Work item OI-192. Checks every plan fact in `paid-b2b-services-terms-v4.{lt,en}.md` against the code
and the pricing copy. Read on 2026-12-09; updated 2026-12-10 after the whole payment chain (#4056: #4042,
#4043, #4044, #4045, #4046, #4047 and #2704) landed on `main` @ `1b2ad1ad97`. The `#40xx` file references
below now all resolve on `main`; line numbers are those of the original reading.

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
| No trial | 5.2 | `main` `apps/web/lib/env.ts:113` (`BILLING_TRIAL_ENABLED` default false); `trial-core.ts:19,44` | `pricing.trialNote` (`main` `en.json:5776`, shown only when the switch is on: `components/marketing/pricing-table.tsx:107`) | yes while the switch stays off (see M9) |
| Payment method always collected | 5.3 | `main` `stripe-test.ts:130` (`payment_method_collection: "always"`) | `pricing.faq.2.a` (“Card payment through Stripe”) | yes |
| Address and VAT id collected | 5.5, 6.3 | `main` `stripe-test.ts:167-169` | — | yes |
| VAT calculated by Stripe Tax | 6.3 | `main` `stripe-test.ts:167` (`automatic_tax` on); `docs/billing/stripe-tax-rollout.md` §2 (switch `BILLING_STRIPE_TAX_ENABLED` OFF, no live registration) | none (guard forbids public mention) | partial (M5) |
| LT VAT / EU reverse charge / others | 6.2 | ext. (Stripe Tax registrations); `docs/billing/OWNER_DECISION_VAT_STRIPE_TAX_2026-10-23.md` | — | ext.; 6.2(c) open |
| Payment-received e-mail with hosted invoice link | 5.4(a) | `#4045` `apps/web/lib/billing/billing-notice-core.ts:8, 43-52` | — | yes |
| Invoices in the account | 5.4(b) | `#2704` `apps/web/lib/billing/org-invoices-core.ts:1-30` | `pricing.faq.2.a` | yes (M10) |
| Billing portal (“Manage subscription”) | 5.4(c), 9.1 | `main` `stripe-test.ts:256-263`; `components/app/account-billing-section.tsx:14` | `pricing.faq.2.a` | yes |
| Billing e-mail recipient and language | 5.4 | `#4045` `apps/web/lib/billing/billing-notices.ts:9-17` | — | yes |

## Ordering and acceptance

| Fact | Terms clause | Code location | Pricing copy key | Match |
|---|---|---|---|---|
| Terms checkbox with version | 4.2(a) | `#4046` `apps/web/lib/billing/paid-terms-core.ts:21-34, 51-61` | `paidTermsConsent.terms`, `.termsLink` | yes (version still a v3 draft, M11; no link while the text is unpublished) |
| B2B checkbox | 4.2(b), 2.2 | `#4046` `paid-terms-core.ts:62-64` | `paidTermsConsent.business` | yes (M14 fixed) |
| Server refuses missing / stale acceptance | 4.2 | `#4046` `paid-terms-core.ts:51-64`; route `app/api/billing/test-checkout/route.ts` | `paidTermsConsent.required` | yes |
| Acceptance record contents | 4.3 | `#4046` `supabase/migrations/20261209080000_billing_paid_terms_acceptances_v1.sql:76-88` | — | yes |
| Record stored before any payment page; else no order | 4.3 | `#4046` route (503 `terms_acceptance_unavailable`) | — | yes |
| Only a Billing Manager orders | 4.1 | `main` `apps/web/lib/billing/billing-subject.ts:32` (`manage-billing`) | — | yes |
| Accepted version named in the first payment e-mail | 4.5 | `lib/billing/billing-notices.ts` (version + SHA-256; not the full text) | — | yes (M13 fixed) |
| Plan change records an acceptance | 4.6 | `app/api/billing/change-plan/route.ts` (`acceptPaidTermsForOrder`; not for `keep`) | same as the order | yes (M6 fixed) |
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
| Storage START 5 / BUSINESS 50 / PREMIUM 150 GB, 1 GB = 10⁹ B | Annex A | `#4047` `plan-catalogue.ts:348, 394, 433`; `lib/billing/storage-allowance-core.ts:8, 11` | `pricing.plans.{business,org_business,org_premium}.features` | yes (M7 fixed) |
| FREE storage: fair-use limit | Annex A note 1 | `main` `lib/storage/org-storage-quota.ts:34` (default 2 GiB); `#4047` `storage-allowance-core.ts:12-14` | — | yes vs code; no vs proposal 1 GB (M8) |
| Agency tools in every plan, no client limit | Annex A note 2 | `lib/commercial/plan-catalogue.ts` (`agency_multi_company: true` on every plan; the BUSINESS-only gate was removed) | — | yes |
| Support per plan | 13.3, Annex A | `#4047` `docs/commercial/priority-support-process.md` §1-§2 (process, not code) | same | yes (M7 fixed) |
| Priority = order, not response time | 13.3(d) | `#4047` `priority-support-process.md` §2 | `org_premium.features.4` | yes |
| AI not sold | Annex A part 3 | AI switched off (owner order 2026-10-27; `docs/commercial/paid-tiers-proposal-2026-11-23.md` §4.1) | no card lists AI | yes |
| Integrations, automations, calendar, webhooks not sold | Annex A part 3 | proposal §4.1 (no per-plan counter) | no card lists them | yes |
| No availability commitment | 13.2 | none documented (`docs/operations/observability-v1.md` = monitoring only) | — | yes |

## Plan change, renewal, cancellation, refund, failed payment, dispute

| Fact | Terms clause | Code location | Pricing copy key | Match |
|---|---|---|---|---|
| One subscription; no second paid plan | 8.1 | `#4044` `app/api/billing/test-checkout/route.ts:190` (`plan_change_required`) | — | yes |
| Upgrade now, pro rata on next invoice | 8.2 | `#4044` `lib/billing/providers/stripe-test.ts:278-279, 310-314` (Stripe default proration, no `proration_behavior`) | — | yes (differs from v3 5.4, M1) |
| Downgrade at period end | 8.3 | `#4044` `stripe-test.ts:316-351` (subscription schedule, `effective: "period_end"`) | — | yes |
| Plan change only while active | 8.6 | `#4044` `lib/billing/plan-change-core.ts:125-130` | — | yes |
| Undo a pending downgrade | 8.6 | `change-plan/route.ts`, direction `keep` | `accountBilling.planChange` | yes (M15 fixed) |
| Renewal reminder e-mail | 7.2 | `#4045` `billing-notice-core.ts:10, 43-47` (`invoice.upcoming`) + ext. Stripe setting | — | ext. (M4) |
| Cancel at any time in the portal | 9.1 | `main` `stripe-test.ts:256-263` | `pricing.faq.2.a` | yes |
| Cancellation at period end, access until then | 9.2 | `main` `lib/billing/webhook-core.ts:247` (`cancel_at_period_end` read); `effective-entitlements.ts:234-235`; portal mode ext. | — | ext. (M2) |
| Cancellation confirmation e-mail | 9.3 | `lib/billing/billing-notice-core.ts` (`cancellation_scheduled`) | — | yes (M3 fixed) |
| After the period: back to FREE | 9.2, 11.3 | `main` `lib/billing/entitlements-v1.ts:129-136`; `webhook-core.ts:95-97` (`canceled` → `cancelled`) | — | yes |
| No refund for a started period; error refunds | 10.1-10.2 | `main` `webhook-core.ts:78-85` (`charge.refunded` record-only; refunds made manually in Stripe) | — | yes (policy, not code) |
| Provider-fault refund | 10.4 | not built (manual) | — | proposal only, `[OWNER DECISION]` |
| Failed payment → retries + e-mail | 11.1 | `main` `subscription-store.ts:397-398`; `#4045` `billing-notice-core.ts:9, 43-52` | — | yes |
| Grace while past_due | 11.2 | `main` `entitlements-v1.ts:8-9, 103-116` | `accountBilling.graceNotice` (`main`) | yes; length ext. (M2) |
| After retries end → FREE | 11.3 | `main` `webhook-core.ts:93-97`; `entitlements-v1.ts:129-136` | — | yes; timing ext. |
| Dispute open → paid functions held (FREE) | 12.2 | `#4045` `lib/billing/dispute-state-core.ts:13, 80`; `effective-entitlements.ts:249-260` | in-app `account-billing-dispute-hold` | yes |
| Dispute won / warning_closed → restored | 12.3 | `#4045` `dispute-state-core.ts:14, 40` | — | yes |
| Dispute lost → held until a new payment | 12.4 | `#4045` `dispute-state-core.ts:15-17, 74-92` | — | yes (differs from v3 10.3, M12) |
| Dispute e-mails | 12.5 | `#4045` `billing-notice-core.ts:11-13, 56-65` | — | yes |
| Data kept after cancellation / downgrade | 8.5, 14.4 | `#4047` `plan-caps-core.ts:19-22`; `#4045` PR (hold deletes nothing) | — | yes |
| Pilot pass not offered | (removed) | `#4042` `app/api/billing/pilot-pass/route.ts` (410 `offer_ended`) | pass copy removed | yes |

## Mismatches found

Each item names who must act. **Closed by the payment chain on `main` (2026-12-10):** M3 (cancellation
e-mail), M6 (a plan change records the acceptance), M7 (cards match Annex A), M10 (invoices in the account),
M13 (the first payment e-mail names the version), M14 (the box confirms authority), M15 (self-service undo
of a downgrade). **Still open:** M2, M4, M5, M8, M9, M11. The notes below are the original reading.

- **M1 — v3 upgrade wording was wrong.** v3 5.4 said the prorated difference is charged at once. #4044 sends no
  `proration_behavior`, so Stripe adds the proration to the next invoice. v4 8.2 follows the code. If the owner
  wants an immediate charge, #4044 needs `proration_behavior: "always_invoice"`.
- **M2 — grace period and cancellation mode live in Stripe, not in code.** The code treats `past_due` as grace
  for as long as Stripe keeps the subscription `past_due`, and ends access when Stripe cancels it. The retry
  length and the portal's cancel-at-period-end setting are dashboard settings. Neither can be verified from
  the repository. Owner: set both and state the days (v4 11.2, 9.2).
- **M3 — no cancellation e-mail.** v3 7.3 promised one. #4045 sends paid, failed, upcoming and dispute notices
  only. v4 9.3 holds the promise as `[OWNER DECISION]`.
- **M4 — renewal reminder depends on a Stripe setting.** `invoice.upcoming` arrives only if the Stripe account
  sends upcoming-renewal events (#4045 owner steps 1-2).
- **M5 — VAT is not added today.** `automatic_tax` is on, but with no live registration Stripe computes 0 VAT,
  and `BILLING_STRIPE_TAX_ENABLED` stays off (owner decision 4, 2026-11-30). v4 section 6 must not be published
  before the accountant confirms and a live payment shows a correct VAT line.
- **M6 — a plan change records no terms acceptance.** `#4044` `change-plan/route.ts` has no terms check, and
  #4046 gates only `test-checkout`. A move to BUSINESS or PREMIUM is therefore not tied to a terms version.
- **M7 — the plan cards leave out allowances that the terms include.** START's card shows no 5 GB and no
  e-mail support line. BUSINESS's card shows no 50 GB and no 2.5 h support or onboarding. PREMIUM shows both.
  The terms say Annex A prevails (3.6), but the cards should match.
- **M8 — FREE storage.** The proposal §1 says 1 GB for new organizations. The code applies the old fair-use cap
  (default 2 GiB, `ORG_STORAGE_CAP_BYTES`). #4047 notes that this waits for an owner cut-off date.
- **M9 — trial code and copy are still live on `main`.** `trial-core.ts` offers 14 days when
  `BILLING_TRIAL_ENABLED=true`, and `pricing.trialNote` then shows. This is correct while the switch is off,
  but turning it on would contradict v4 5.2.
- **M10 — invoices in the account need #2704.** `pricing.faq.2.a` says invoices live in the organization
  account. On `main` they are reachable only through the Stripe portal.
- **M11 — the acceptance still points at the v3 draft.** `paid-terms-core.ts` holds version
  `2026-12-09.v3.1-draft` (the v3 draft corrected by OI-193, M17) and the hash of `paid-services-terms-draft-v1.lt.md`. The link `/legal/paid-terms` has
  no page yet. Publishing v4 needs a separate PR with a new version, a new hash and the page.
- **M12 — v3 dispute wording was wrong.** v3 10.3 said paid features are restored if the dispute is resolved
  in the buyer's favour. The code does the reverse: won → restored, lost → held until a new payment. v4 12.3-12.4
  follows the code.
- **M13 — accepted version not e-mailed.** v3 14.4 promised it. Nothing sends it. v4 4.5 is `[OWNER DECISION]`.
- **M14 — the B2B checkbox does not confirm authority.** `paidTermsConsent.business` says “I am buying for my
  business (a company), not as a consumer.” It does not cover v4 2.2(c), that the person may bind the Customer.
  It also says “a company”, which leaves out sole traders, whom v4 1.2 admits. The checkbox also names
  “Paid Services Terms”, while v4 is titled “Paid B2B Services Terms”.
- **M15 — no self-service undo for a pending downgrade.** This is a #4044 known limitation. v4 8.6 offers an
  undo on request.
- **M16 — "several sites" is not a plan difference in code.** The BUSINESS tagline
  (`pricing.plans.org_business.tagline`) mentions several sites or clients, but sites are not restricted by plan.
  v4 Annex A part 3 says so.
- **M17 — v3 draft corrected to the built behaviour (OI-193, 2026-12-09).** The v3 draft that the checkout
  still records (`paid-services-terms-draft-v1.{lt,en}.md`, on #4046) was brought in line with the code and
  with v4: L-1 the pilot pass clause (v3 3.6) is replaced by "not offered"; L-2 the upgrade (v3 5.4) is applied
  at once with the prorated difference on the next invoice; L-3 v3 2.2 and 3.1-3.3 now state the users /
  people / open projects caps, the storage (5 / 50 / 150 GB) and the support level of each plan, as in Annex A
  and `plan-catalogue.ts`; L-4 the BUSINESS promise of "more AI actions and integrations" is removed. The
  grace period stays an explicit **[N] days** placeholder for the owner in v3 5.3 and v4 11.2. Version moved
  to `2026-12-09.v3.1-draft` with a new hash. v4 needed no change for L-1 to L-4.
