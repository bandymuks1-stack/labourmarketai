# Paid B2B Services Terms v4: approval and open questions

OI-192. The candidate text is [`paid-services-terms-v4.lt.md`](../paid-services-terms-v4.lt.md)
(governing) and `.en.md`, version `2026-12-10.v4`. It carries no markers. It has been
public on `/legal/terms` since #4048, and the **owner approved it in chat on 2026-12-22**. The seller, its VAT registration and the use of Stripe Tax are decided
([owner, 2026-10-23](../../billing/OWNER_DECISION_VAT_STRIPE_TAX_2026-10-23.md)) and are not asked again.

## Clauses with no recorded owner decision and no code

The text proposes these; approving it decides them. None is a limit on free use.

| Clause | What the text promises or sets |
|---|---|
| 5.6, 11.4 | No late interest; unpaid amounts stay owed |
| 9.4 | 10 days to remedy a breach; insolvency ground |
| 9.5 | 30 days' notice before a plan is withdrawn |
| 10.4 | Refund within 14 days of the decision |
| 11.2 | Grace of up to 14 days (the code follows Stripe's retries and sets no number) |
| 12.1 | Contact the Provider before a chargeback |
| 12.6 | Recovery of an unfounded chargeback and its fee |
| 13.3 | Unused support time does not carry over |
| 15.1 | Ban on sharing accounts and reselling access |
| 15.2 | No refund for paid time lost to a justified suspension |
| 15.3 | Liability capped at 12 months of fees; indirect loss excluded |
| 15.4 | Customer's indemnity |
| 15.6 | Confidentiality for 3 years |
| 15.7.1 | 30 days' notice of a price rise, by e-mail and in the account (no such notice is built; it would be sent by hand) |
| 15.7.5 | Continued use accepts a new version |
| 15.9 | 30 days of negotiation, then the court of the Provider's seat |
| 15.10 | Receipt confirmed in 2 working days, answer in 14 days |

Brought into line with recorded owner decisions on 2026-12-10: the provider-fault refund was removed
(no refund except by law or payment error, 2026-11-29); 13.3 names the in-app support conversation for
BUSINESS and PREMIUM (`docs/commercial/priority-support-process.md`); 14.1 says that a person's own work
history stays with that person.

## Legal review

No lawyer has reviewed the text. Points to check: 1.1 register details on publication day; 2.3 consumer
law in a B2B-only offer; 4.4 moment of contract; 5.6 late interest; 11.4 unpaid grace amount; 12.4 lost
dispute; 14.2 data processing terms (GDPR Art. 28); 14.5 retention after closure; 15.11 language.

## Clauses that depend on a Stripe setting

Set them before the first live order: cancellation at period end in the customer portal (9.2); renewal
reminder 7 days before (7.2); payment retries that end within 14 days (11.2).

## Publishing (done in #4048; the same steps apply to a new version)

Without an approved text no LIVE order or plan change is accepted (`paidOrdersOpen` in `apps/web/lib/legal/paid-terms.ts`).
Approving shows the text on `/legal/terms` and opens LIVE orders.

1. `apps/web/content/legal/paid-terms-text.ts`: `PAID_TERMS_TEXT = PAID_TERMS_V4`.
2. `apps/web/lib/billing/paid-terms-core.ts`: version `2026-12-10.v4`; source
   `docs/legal/paid-services-terms-v4.lt.md`; `PAID_TERMS_STATUS = "approved"`; SHA-256
   `f8788ce964327ec0abb387d937722e50e649a252cdcb549a1ce253109b97d287`.

If the owner changes the text, change the `.md`, its copy in `apps/web/content/legal/paid-terms-v4.ts` and
the hash together. CI refuses a mismatch (`apps/web/lib/guards/paid-terms-publication.test.ts`).
