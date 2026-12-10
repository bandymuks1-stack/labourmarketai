# Paid B2B Services Terms v4: approval and open questions

OI-192. The candidate text is [`paid-services-terms-v4.lt.md`](../paid-services-terms-v4.lt.md)
(governing) and `.en.md`, version `2026-12-10.v4`. It carries no markers and **waits for the owner's
approval**. The seller and the VAT basis are settled (owner, 2026-12-10). No lawyer or accountant has
confirmed the points below; each clause already has a wording, and an answer may change it.

## Lawyer

| Clause | Question |
|---|---|
| 1.1 | Do the Provider's details match the Register of Legal Entities on publication day? |
| 2.3 | Is consumer law validly excluded for a B2B-only offer, and may the Provider end the contract on a false B2B statement? Is any consumer text still needed? |
| 4.4 | Is the contract concluded at the first payment, and do the two ticked boxes plus the stored record meet the form rules? |
| 5.6 | Keep "no late interest", or reserve statutory interest for late commercial payments? |
| 9.4 | Are the Provider's termination grounds, the 10-day cure period and the insolvency ground valid? |
| 11.4 | Claim or waive the unpaid amount for the grace period? |
| 12.4, 12.6 | Is it right that a lost dispute keeps paid functions off until a new payment; may the disputed sum and fee be recovered? |
| 14.2 | Is this wording enough as the data processing terms (GDPR Art. 28), or is a separate agreement needed? |
| 14.5 | How long a closed organization account's data is kept, and the deletion procedure. |
| 15.3 | Liability cap (12 months of fees), exclusions and their validity under Lithuanian law. |
| 15.4 | Scope and procedure of the Customer's indemnity. |
| 15.7.5 | Does continued use accept a new version, or must the box be ticked again? |
| 15.9 | Name a specific court, or keep the Provider's seat? |
| 15.11 | Lithuanian text governs, other languages are translations: acceptable? |

## Accountant

| Clause | Question |
|---|---|
| 5.4 | Does the Stripe invoice with the Provider's VAT code meet Lithuanian invoice rules and i.SAF? |
| 6.4 | How a corrected invoice is issued, and its deadline. |

## Stripe settings the text relies on

Set them before the first live order: cancellation at period end in the customer portal (9.2); renewal
reminder 7 days before (7.2); payment retries that end within 14 days (11.2); Stripe Tax on, with the
Lithuanian registration (6.3).

## Publishing, once the owner approves (one small PR)

1. `apps/web/content/legal/paid-terms-text.ts`: `PAID_TERMS_TEXT = PAID_TERMS_V4`.
2. `apps/web/lib/billing/paid-terms-core.ts`: version `2026-12-10.v4`; source
   `docs/legal/paid-services-terms-v4.lt.md`; `PAID_TERMS_STATUS = "approved"`; SHA-256
   `d0363396ef985a69d0ef9583d978f3ccc93b1c8c8b0cdc540b19b5054913d133`.

If the owner changes the text, change the `.md`, its copy in `apps/web/content/legal/paid-terms-v4.ts` and
the hash together. CI refuses a mismatch (`apps/web/lib/guards/paid-terms-publication.test.ts`).
