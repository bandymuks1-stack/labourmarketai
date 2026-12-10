# Paid B2B Services Terms v4: approval and open questions

OI-192. The candidate text is [`paid-services-terms-v4.lt.md`](../paid-services-terms-v4.lt.md)
(governing) and `.en.md`, version `2026-12-10.v4`. It carries no markers and **waits for the owner's
approval**. The seller, its VAT registration and the use of Stripe Tax are decided
([owner, 2026-10-23](../../billing/OWNER_DECISION_VAT_STRIPE_TAX_2026-10-23.md)) and are not asked again.

## Clauses with no recorded owner decision and no code

The text proposes these; approving it decides them. None is a limit on free use.

| Clause | What the text promises or sets |
|---|---|
| 5.6, 11.4 | No late interest; unpaid amounts stay owed |
| 9.4 | 10 days to remedy a breach; insolvency ground |
| 9.5 | 30 days' notice before a plan is withdrawn |
| 10.4 | Refund or credit when paid functions fail for more than 3 days in a row (the 2026-11-29 decision was: no refund except by law or payment error) |
| 10.5 | Refund within 14 days of the decision |
| 11.2 | Grace of up to 14 days (the code follows Stripe's retries and sets no number) |
| 12.1 | Contact the Provider before a chargeback |
| 12.6 | Recovery of an unfounded chargeback and its fee |
| 13.3 | Unused support time does not carry over. Also: support by e-mail only, while `priority-support-process.md` includes the in-app conversation for BUSINESS and PREMIUM |
| 14.1 | "Customer Data remains the Customer's" does not say that each person's own work history stays with that person; the owner's principle keeps the two apart |
| 15.1 | Ban on sharing accounts and reselling access |
| 15.2 | No refund for paid time lost to a justified suspension |
| 15.3 | Liability capped at 12 months of fees; indirect loss excluded |
| 15.4 | Customer's indemnity |
| 15.6 | Confidentiality for 3 years |
| 15.7.1 | 30 days' notice of a price rise, by e-mail and in the account (no such notice is built; it would be sent by hand) |
| 15.7.5 | Continued use accepts a new version |
| 15.9 | 30 days of negotiation, then the court of the Provider's seat |
| 15.10 | Receipt confirmed in 2 working days, answer in 14 days |

## Legal review

No lawyer has reviewed the text. Points to check: 1.1 register details on publication day; 2.3 consumer
law in a B2B-only offer; 4.4 moment of contract; 5.6 late interest; 11.4 unpaid grace amount; 12.4 lost
dispute; 14.2 data processing terms (GDPR Art. 28); 14.5 retention after closure; 15.11 language.

## Clauses that depend on a Stripe setting

Set them before the first live order: cancellation at period end in the customer portal (9.2); renewal
reminder 7 days before (7.2); payment retries that end within 14 days (11.2).

## Publishing, once the owner approves (two files)

Until then no LIVE order or plan change is accepted (`paidOrdersOpen` in `apps/web/lib/legal/paid-terms.ts`).
Approving shows the text on `/legal/terms` and opens LIVE orders.

1. `apps/web/content/legal/paid-terms-text.ts`: `PAID_TERMS_TEXT = PAID_TERMS_V4`.
2. `apps/web/lib/billing/paid-terms-core.ts`: version `2026-12-10.v4`; source
   `docs/legal/paid-services-terms-v4.lt.md`; `PAID_TERMS_STATUS = "approved"`; SHA-256
   `d0363396ef985a69d0ef9583d978f3ccc93b1c8c8b0cdc540b19b5054913d133`.

If the owner changes the text, change the `.md`, its copy in `apps/web/content/legal/paid-terms-v4.ts` and
the hash together. CI refuses a mismatch (`apps/web/lib/guards/paid-terms-publication.test.ts`).
