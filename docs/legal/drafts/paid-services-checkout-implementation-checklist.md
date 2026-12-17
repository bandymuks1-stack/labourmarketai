# Lawful public checkout: implementation checklist (NOT BUILT)

> **Planning document only.** Nothing here is built, switched on or priced.
> It lists the code a lawful **public** checkout needs once the owner, the
> accountant and the lawyer have settled the open decisions in
> `paid-services-terms-draft-v1.lt.md` (v3). Section numbers and decision
> numbers below follow **v3** and its "All open decisions" table.
>
> **v3 scope (owner decisions 2026-11-29).** Paid plans are sold to business
> customers only (6.1); services are not sold to consumers, and only the
> mandatory consumer minimum is kept (8.1). No trial is offered publicly. Invoices
> are issued by Stripe (4.4). Prices: FREE €0 / START €95 / BUSINESS €495 /
> PREMIUM €995 per month excl. VAT; BUSINESS and PREMIUM are sold only once
> their functions exist (3.2–3.5, #3752). Items made unnecessary by these
> decisions are marked **N/A (v3)** and kept for the record.
>
> Today, live charging is limited to the pilot organization list, and no new
> payment is activated without a separate owner approval (register row J-14).
> The "On main" column was measured on 2026-11-03 and is not re-verified here.
>
> **Classification.** Billing, checkout and entitlement code is **RED**:
> draft PR, `needs-human-gate`, owner approval, no auto-merge. Copy-only items
> are GREEN, but are published only together with the approved terms.

## A. Before payment (checkout page)

| # | Item | Terms (v3) | On main 2026-11-03 |
|---|---|---|---|
| A1 | Show plan name, price, that VAT is added, billing period, automatic renewal and first charge date next to the pay button | 4.3, 5.1–5.2 | partly: the pricing page shows the plan and price; renewal and first-charge wording not verified |
| A2 | Trial: first-charge date before a trial starts | — | **N/A (v3)**: no public trial; `BILLING_TRIAL_ENABLED` is off by default and the pricing trial note shows only when it is on (#3867) |
| A3 | Required checkbox: accept the Paid Services Terms (links to the dated version), stored with the version id | 14.4 | absent: the Stripe Checkout session sets no terms-consent field |
| A4 | Consumer withdrawal notice and immediate-start consent | — | **N/A (v3)**: B2B only (6.1); the mandatory consumer minimum is text only (8.1, decision 9) |
| A5 | Buyer confirmation: "buying for a business"; collect company name, address and VAT or tax code | 6.1, 4.2 | partly: billing is per organization; Stripe Checkout collects tax ids; no business-buyer confirmation |
| A6 | VAT calculation (Stripe Tax) and the VAT line on the summary | 4.1, decision 1 (accountant) | **RED #2685** + #2701; owner Stripe-dashboard acts pending |
| A7 | Consumer price shown including VAT | — | **N/A (v3)**: B2B only |

## B. After payment

| # | Item | Terms (v3) | On main 2026-11-03 |
|---|---|---|---|
| B1 | **Confirmation e-mail** (durable medium) holding: seller identity, plan, price + VAT, period, renewal, how to cancel, and the dated terms version | 14.4, 5.2, 7.1 | **absent**: no purchase mail is sent from the billing code (needs working SMTP) |
| B2 | Invoice per payment, issued by Stripe, with the seller VAT code, the buyer VAT number and the reverse-charge note where it applies; reconciled with accounting | 4.4, decision 1 | partly: Stripe invoice events are read for subscription state; Stripe invoice issuing/sending settings not verified |
| B3 | Store per purchase: terms version id and buyer type | 14.4, 6.1 | absent |
| B4 | Trial conversion reminder | — | **N/A (v3)**: no public trial |

## C. Cancellation and changes

| # | Item | Terms (v3) | On main 2026-11-03 |
|---|---|---|---|
| C1 | "Manage subscription" in the billing section (Stripe customer portal): cancel at period end | 7.1 | **exists**: `app/api/billing/portal/route.ts` |
| C2 | Billing section shows "cancelled, paid features end on <date>"; no pro rata refund | 7.2 | partly: `cancel_at_period_end` and `current_period_end` are read in the entitlement path; the shown wording is not verified |
| C3 | Cancellation confirmation e-mail | 7.3 | absent |
| C4 | Mandatory-minimum consumer case (a buyer who is a consumer by law): operator runbook | 8.1, decision 9 (lawyer) | absent (runbook; only if the lawyer requires it) |
| C5 | Price or terms change: e-mail all subscribers ahead of the change, apply from the next period only, link to cancel | 13.1–13.3, decision 12 | absent |
| C6 | Plan change (upgrade / downgrade) behaviour | 5.4, decision 8 | not built (one plan on sale) |
| C7 | After cancellation or expiry: data kept, open needs not auto-closed, new or reopened needs gated to the free limit | 7.4 | **exists**: `lib/billing/open-needs-gate.ts` gates create and reopen; nothing auto-closes |

## D. Failed payment, disputes, suspension

| # | Item | Terms (v3) | On main 2026-11-03 |
|---|---|---|---|
| D1 | Failed payment: Stripe retries; e-mail the buyer; after the grace period the paid features stop and the organization falls to free | 5.3, decision 7 | partly: `app/api/cron/billing-recovery/route.ts` and webhook status handling exist; buyer e-mail absent |
| D2 | Chargeback (`charge.dispute.*`): suspend paid features only, never data or free features; restore on a won dispute; e-mail the reason | 10.2–10.4 | partly: `charge.dispute.created/closed` are read as financial events by reconciliation (`lib/billing/reconcile-core.ts`); no suspension of paid features and no buyer e-mail |
| D3 | Refund of a mistaken, double or post-cancellation charge: operator runbook through the Stripe dashboard, within the term | 9.2–9.3 | absent (runbook) |

## E. Complaints

| # | Item | Terms (v3) | On main 2026-11-03 |
|---|---|---|---|
| E1 | One complaints address; acknowledgement and answer times tracked by an operator | 1.2, 11.1–11.2, decisions 3 and 10 | absent (operator process) |
| E2 | VVTAT text kept as part of the mandatory consumer minimum; no ODR link | 8.1 | text only (this draft) |

## F. Publication (last, separate PR)

| # | Item |
|---|---|
| F1 | Lawyer-approved LT text into `messages/*.json` (`legal.paidTerms` or a section of `legal.terms`), translated into every active locale; dated version id (14.3–14.4, decision 13) |
| F2 | Remove the "being prepared" / "legal review pending" wording (QA 7.28) |
| F3 | Link the Paid Services Terms from the pricing page, checkout (A3), the billing section and the confirmation e-mail |
| F4 | Opening checkout to all organizations (`ALL_ORGANIZATIONS`) remains a separate owner act, after A–E |
| F5 | Production billing walk (J-14) with a test organization: buy, see the e-mail, cancel, see the end date |

## Order

1. Owner, accountant and lawyer settle the open decisions (v3 table, 1–13).
2. RED: A6 (#2685 / #2701) and B2.
3. RED: A1, A3, A5, B1, B3, C3, D1–D2. B1 needs working SMTP.
4. Runbooks: D3, E1 and, only if the lawyer requires it, C4.
5. Publication: F1–F3.
6. Billing walk: F5.
7. Owner act: F4.
