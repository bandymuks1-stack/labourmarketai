# Paid Services Terms — DRAFT v3 (English translation)

> **DRAFT FOR ACCOUNTANT AND LAWYER REVIEW. DO NOT PUBLISH.**
> Not served on the site, not in `messages/*.json`, changes no code and
> enables no payment. Live payments are switched on only with a separate
> owner permission.
> Translation of `paid-services-terms-draft-v1.lt.md`; the **Lithuanian text
> is primary**, and the numbering is identical.
> v1: 2026-10-27 (QA matrix 7.28, 7.19). v2: 2026-11-03. v3: 2026-11-29, plan
> structure from the decision record
> `docs/commercial/paid-tiers-proposal-2026-11-23.md` (#3752) and the owner
> decisions of 2026-11-29. v3.1: 2026-12-09 (OI-193), corrected to the product
> as built: pilot pass removed (3.6), upgrade proration on the next invoice
> (5.4), plan limits, storage and support stated (2.2, 3.1–3.3), BUSINESS
> promise of AI actions and integrations removed (3.2); figures from
> `lib/commercial/plan-catalogue.ts`.
>
> - An accountant must check the VAT calculation, and a lawyer the final legal
>   text.
> - Every decision still open is marked **[DECISION: …]** (in Lithuanian:
>   **[SPRENDIMAS: …]**).
> - Legal references are indicative; a lawyer must verify the articles.
> - No price in this text changes any price in the product. A price in the
>   product changes only through a separate approved change
>   (`plans.price_eur_monthly`).
> - What the product needs before public selling:
>   `paid-services-checkout-implementation-checklist.md`.

## Open decisions

1. **VAT treatment** (for the accountant). The Seller has a VAT number.
   Confirm: Lithuanian VAT for a Lithuanian buyer; reverse charge for a buyer
   registered for VAT in another EU member state who gives a valid VAT number;
   the applicable rules for a buyer outside the EU. Confirm the Stripe Tax
   settings and i.SAF reporting as well (4.1, 4.4).
2. **Pilot pass**: closed. Retired as an offer and not sold (3.6).
3. The other open decisions are in the table at the end.

**Decided on 2026-11-29** (markers removed):

- **Buyers**: business customers only (B2B). Services are not sold to
  consumers. Only the consumer text required by law is kept (section 8).
- **Pro rata refund on cancellation**: none. Paid functions stay active until
  the end of the paid period. A pro rata refund is made only where the law
  requires one or a payment was made in error (7.2, 9.1).
- **Trial**: not offered publicly. Free use already exists without buying a
  plan.
- **Invoices**: issued by Stripe and reconciled with the Seller's accounting
  (4.4).
- **Prices**: FREE EUR 0 / START EUR 95 / BUSINESS EUR 495 / PREMIUM EUR 995 /
  ENTERPRISE by contract (per month, excluding VAT).

These terms supplement the platform's Terms of Service and apply only to paid
services. The seller and the governing law are set by the Terms of Service
and are not changed here.

## 1. Seller

1.1. Paid services are sold and collected by UAB “Nonstop Group”, company
code 302676973, VAT LT100010790613, registered office Mūšos g. 2C,
Aukštikalnių k., LT-39103 Pasvalio r. sav., Lithuania (the **Seller**).

1.2. Contact for payments and complaints: info@labourmarket.ai.
**[DECISION: use this address or a separate one, e.g. billing@ / complaints@; whether to give a phone number]**

1.3. Payments are processed by Stripe. The platform does not store card
details.

## 2. What is free

2.1. Registration and use of the platform are free for workers and other
individuals. The Work Journal, Living CV, skills, documents, job board,
bookings and work card stay free.

2.2. **FREE: EUR 0.** An organization can, free of charge, create its space,
search for and contact workers, create projects and confirm work. An
organization may have **1 open work need** at a time. FREE has no plan
figure for users, people managed or projects; file storage is under the
fair-use limit set by the Seller. Support: the help pages in the product.
**[DECISION: if RED #2474 is approved, add "3 unique worker-profile opens per organization; re-opens are free"]**

2.3. Free features are never switched off because a paid service was not
bought, has ended or was suspended.

## 3. Paid plans

All prices are **per month, excluding VAT**.

3.1. **START: EUR 95 per month excluding VAT (on sale now).** Includes
everything in 2.2 at operating scale: no fixed limit on open work needs,
project operations, readiness, reports, CSV export and journal review.
Limits: up to **5 users**, **50 people managed** and **10 open projects**;
**5 GB** of file storage. Support: e-mail, up to **30 minutes a month**.
Technical limits that protect against abuse apply (for example the number of
AI actions per organization per day). Copy says "no fixed limit", never
"unlimited".
**[DECISION: whether the existing request limits and the daily AI cap count as the fair-use bound (FIN-1 c), or a numeric fair-use limit must be stated]**

3.2. **BUSINESS: EUR 495 per month excluding VAT.** Offered only when the
function is available. For growing companies and agencies: everything in
START, with up to **25 users**, **500 people managed** and **100 open
projects**; **50 GB** of file storage; agency tools (inviting client
organizations and offering workers to them). Support: up to **2.5 hours a
month**, onboarding included.

3.3. **PREMIUM: EUR 995 per month excluding VAT.** Offered only when the
function is available. For large companies and agencies that use the
platform every day: everything in BUSINESS, with up to **100 users**,
**2,000 people managed** and **1,000 open projects**; **150 GB** of file
storage. Support: up to **3 hours a month**, with priority and a named
contact. Priority means an order of handling, not a response time.

3.4. **ENTERPRISE: by contract.** Offered only when the function is
available. Scope, allowances, support level and price are set in a separate
contract.

In 2.2 and 3.1–3.3, "users" are active members plus pending invitations,
"open projects" are projects that are not completed, and 1 GB is
1,000,000,000 bytes. Reaching a limit refuses only the new addition that would
pass it; nothing that already exists is deleted.

3.5. A plan, or a function in a plan, is sold only once the function really
works (the sale gate in #3752 §4). The allowances of each plan are shown on
the plan card before payment. A function that does not work yet is marked
"coming" on the card or left out, and is not charged for.

3.6. **Pilot pass**: not offered. The one-off pilot pass has been retired
and cannot be bought; paid use is by subscription only (section 5).

## 4. Prices, VAT and invoices

4.1. Prices are shown **excluding VAT**. VAT is calculated and added at
payment by the buyer's country and status: Lithuanian VAT for a Lithuanian
buyer; reverse charge for a VAT-registered buyer in another EU member state
who gives a valid VAT number; otherwise under the applicable rules. Stripe
Tax calculates the VAT.
**[DECISION: for the accountant. The Seller has a VAT number; confirm the VAT treatment (LT VAT, EU reverse charge, non-EU), the Stripe Tax settings and i.SAF; related to RED #2685 and #2701]**

4.2. At payment, the buyer's company name, address and company VAT or tax
number (where it has one) are collected.

4.3. Before payment the product always shows: the plan name, the price, that
the price excludes VAT, the VAT amount added, the billing period, that payment
renews, and the date of the first payment.

4.4. An invoice for every payment is **issued by Stripe**. It is delivered
electronically (by e-mail and in the account's billing section) and
reconciled with the Seller's accounting.

## 5. Billing period and automatic renewal

5.1. A subscription is paid **monthly in advance**. A period starts on the
day of payment. No trial period is given.

5.2. The subscription **renews automatically** at the end of each period and
the same plan's price is charged to the same payment method until it is
cancelled (section 7).
**[DECISION: whether to offer annual billing (deferred today)]**

5.3. **Failed payment.** If a payment fails, Stripe retries it and the Seller
informs the buyer by e-mail. If payment still fails after **[N] days**
**[PLACEHOLDER — OWNER TO FILL IN: N = the number of days of the retry
schedule set in the Stripe account; the two must match]**, paid features are
suspended and the organization returns
to FREE (section 10).

5.4. **Changing plan.** Moving to a more expensive plan takes effect
immediately. The prorated difference for the rest of the current period is
not charged at once: it is added to the **next invoice**. Moving to a cheaper
plan takes effect from the next period.
**[DECISION: keep this, which is how the product works today, or change the code; an immediate charge of the difference would need a code change]**

## 6. Who the buyer is

6.1. Paid plans are sold **to business customers only**: legal persons, and
individuals buying for their trade, business, craft or profession. Paid plans
are not sold to consumers. By buying, the person confirms that they buy on
behalf of an organization and may bind it.

6.2. If a buyer is nevertheless a consumer under mandatory law, section 8
applies.

## 7. How to cancel and when it takes effect

7.1. A subscription can be cancelled **at any time** in the account's billing
section ("Manage subscription", the Stripe customer portal) or by writing to
the address in 1.2. No reason is needed.

7.2. Paid functions stay active until the end of the paid period. There is no
pro rata refund, except where the law requires one or a payment was made in
error. Nothing is charged after the period ends.

7.3. Cancellation is confirmed by e-mail and shown in the billing section
with the date the paid features end.

7.4. What remains after cancellation: the organization's data, projects,
work records and confirmations are **not deleted**. Work needs already
published are not closed automatically, but a new need cannot be created, or
a closed one reopened, while there are more open needs than FREE allows.

7.5. The Seller may end a paid service if the buyer materially breaches the
terms (for example abuse or unlawful use), after notifying the buyer by
e-mail with the reason. For the unused paid period, 7.2 applies.

## 8. Consumers (mandatory minimum only)

> Services are not sold to consumers (6.1). This section is kept only because
> mandatory law requires it: consumer rights cannot be limited by contract.

8.1. If a buyer is a consumer under mandatory law, they keep every consumer
right, whatever these terms say. This includes the right to withdraw from a
distance contract within **14 days** (Directive 2011/83/EU art. 9 and
art. 14(3)), the right to an answer to a complaint within **14 days**, and
the right to apply to the State Consumer Rights Protection Authority (VVTAT,
www.vvtat.lt).
**[DECISION: for the lawyer. Confirm that this mandatory minimum is enough for B2B-only selling; exact Civil Code articles and VVTAT details on the publication date]**

## 9. Refunds

9.1. Payments are not refunded; cancellation works under section 7. A pro
rata refund is made only where the law requires one or a payment was made in
error.

9.2. An amount charged by mistake, twice or after cancellation is **always
refunded**, to the same payment method.

9.3. Refunds are made within **14 days** of the decision to refund; when the
money arrives depends on the bank or card issuer.

## 10. Payment disputes (chargebacks) and suspension

10.1. Before opening a payment dispute with your bank, please contact the
address in 1.2; most issues are resolved faster that way.

10.2. When a payment dispute is opened, the Seller responds through Stripe
with the payment and usage evidence it holds. **Paid features may be
suspended** until the dispute is resolved.

10.3. Suspension never deletes data or switches off free features. If the
dispute is resolved in the buyer's favour, paid features are restored.

10.4. Paid features may also be suspended after a failed payment (5.3) or on
reasonable suspicion of fraud; the buyer is told by e-mail, with the reason.

## 11. Complaints

11.1. Complaints can be made in writing to the address in 1.2. Give the
organization's name, the account e-mail, what happened and what you ask for.

11.2. Receipt is acknowledged within **[DECISION: 2 working days]**. A
complaint is examined and answered within **[DECISION: 14 / 30 days]**.

## 12. Liability

12.1. The platform helps find, present and coordinate labour-market
opportunities. It **does not guarantee** that workers or work will be found,
that a contract will be concluded, or any specific business result.

12.2. The Seller is responsible for providing paid services properly. The
Seller's total liability under a paid service is limited to the amount the
organization paid for that service in the **12 months** before the damage
arose, and indirect losses (lost profit, lost contracts) are not compensated.
**[DECISION: confirm the cap (12 months of payments) and the indirect-loss exclusion]**

12.3. Liability is **not limited** for damage caused intentionally or by
gross negligence, for harm to life or health, or wherever the law forbids
limiting it (Civil Code art. 6.252).

12.4. The Seller is not liable for outages of third parties (e.g. Stripe,
e-mail or internet providers) it could not control, but acts to reduce their
effect and informs buyers about them.

12.5. Information entered by workers, companies and other users, and the
contracts between them, are the responsibility of those who entered or
concluded them. The platform shows who recorded the information and whether
it was confirmed.

## 13. Changes to terms and prices

13.1. The Seller gives notice of a **price increase** or a material change to
a paid service's terms by e-mail and in the account at least **30 days**
before it takes effect.
**[DECISION: 30 days or longer]**

13.2. A new price applies only from the **next billing period** starting
after the change takes effect. A period already paid for is not changed.

13.3. A buyer who does not agree may **cancel the subscription** before the
change takes effect, at no extra cost (section 7). A buyer who does not
cancel is taken to accept from the next period.

13.4. A price reduction or a new option for the buyer may apply immediately.

13.5. Changes required by law may take effect sooner; notice is given as
early as possible.

## 14. Final provisions

14.1. The Seller, governing law and jurisdiction are set in the Terms of
Service.

14.2. Personal data is processed under the Privacy Policy.

14.3. The terms are published in all active platform languages; in case of
inconsistency the Lithuanian text prevails.
**[DECISION: for the lawyer. Confirm that the Lithuanian text prevails]**

14.4. Every version of the terms is dated; the buyer is e-mailed the version
in force at the time of purchase.

## Removed from public pages on publication

- The phrase that legal information is "being prepared", and the "legal
  review pending" banners, once a paid plan is sold (QA 7.28).

---

## All open decisions [DECISION]

The numbering matches the Lithuanian list.

| # | Where | Decision | Who |
|---|---|---|---|
| 1 | 4.1 | VAT treatment: the Seller has a VAT number. Confirm LT VAT, EU reverse charge, non-EU rules; Stripe Tax settings; i.SAF; #2685, #2701 | accountant |
| 2 | 3.6 | Closed: the pilot pass is retired and not sold | — |
| 3 | 1.2 | Contact address for payments and complaints; phone | owner |
| 4 | 2.2 | Add 3 free profile opens if RED #2474 is approved | owner |
| 5 | 3.1 | Do existing limits count as the fair-use bound (FIN-1 c) | owner |
| 6 | 5.2 | Annual billing | owner |
| 7 | 5.3 | Fill in [N] days after a failed payment, equal to the Stripe retry setting | owner |
| 8 | 5.4 | Plan change: keep the built rule (upgrade now, proration on the next invoice; downgrade from the next period) or change the code | owner |
| 9 | 8.1 | Is the mandatory consumer minimum enough for B2B selling; Civil Code articles; VVTAT details | lawyer |
| 10 | 11.2 | Acknowledgement time; complaint answer time | owner |
| 11 | 12.2 | Liability cap and indirect-loss exclusion | owner + lawyer |
| 12 | 13.1 | Notice period for changes (30 days or longer) | owner |
| 13 | 14.3 | Lithuanian text prevails | lawyer |

Decided on 2026-11-29 and removed from the list:
- buyers: B2B only;
- refunds on cancellation: no pro rata refund, except where the law requires one or a payment was made in error;
- trial: not offered publicly;
- invoices: issued by Stripe;
- prices: FREE / START / BUSINESS / PREMIUM / ENTERPRISE;
- the second paid plan: replaced by BUSINESS, PREMIUM and ENTERPRISE under #3752.

After the decisions: approval by the accountant and the lawyer → translation
into all active languages → publication in a separate PR together with the
code from the checklist. Live payments only with a separate owner permission.
