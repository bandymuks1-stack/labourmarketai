# Paid B2B Services Terms v4: open questions for the lawyer and the accountant

OI-192. Each is marked in the text at the clause shown. The text is
[`paid-b2b-services-terms-v4.lt.md`](paid-b2b-services-terms-v4.lt.md) (governing) / `.en.md`.

## Lawyer

| Clause | Question |
|---|---|
| 1.1 | Do the Provider's details match the Register of Legal Entities on publication day? |
| 2.3 | Is consumer law validly excluded for a B2B-only offer, and may the Provider end the contract on a false B2B statement? Is any consumer text still needed? |
| 4.4 | Is the contract concluded at the first payment, and do the two ticked boxes plus the stored record meet the form rules? |
| 5.6 | Keep "no late interest", or reserve statutory interest for late commercial payments? |
| 9.4 | Are the Provider's termination grounds, the 10-day cure period and the insolvency ground valid? |
| 11.4 | Claim or waive the unpaid amount for the grace period? |
| 12.1, 12.4, 12.6 | Is "contact us before a chargeback" enforceable; is it right that a lost dispute keeps paid functions off until a new payment; may the disputed sum and fee be recovered? |
| 14.2 | Roles (controller / processor / joint) for the data a customer enters; a data processing agreement is needed, none is published. |
| 14.5 | How long a closed organization account's data is kept, and the deletion procedure. |
| 15.3 | Liability cap (12 months of fees), exclusions and their validity under Lithuanian law. |
| 15.4 | Scope and procedure of the Customer's indemnity. |
| 15.7.5 | Does continued use accept a new version, or must the box be ticked again? |
| 15.9 | Name a specific court, or keep the Provider's seat? |
| 15.11 | Lithuanian text governs, other languages are translations: acceptable? |

## Accountant (with the lawyer where marked in the text)

| Clause | Question |
|---|---|
| 5.4 | Does the Stripe invoice with the Provider's VAT code meet Lithuanian invoice rules and i.SAF? |
| 6.2(c) | VAT for an EU business without a valid VAT number, and for a customer outside the EU. |
| 6.3 | Confirm the VAT model so that the Lithuanian registration can be entered in Stripe Tax. |
| 6.4 | How a corrected invoice is issued, and its deadline. |
| 6.5 | Is a gross-up clause needed for customers outside the EU? |

## Publishing, once answered (one PR)

1. Apply the answers; remove every marker, the `[N]` placeholder and the draft banner.
2. Put the final LT and EN text in `apps/web/content/legal/paid-terms-text.ts`.
3. In `apps/web/lib/billing/paid-terms-core.ts`: the new version, the SHA-256 of the LT text, the source path and
   `PAID_TERMS_STATUS = "approved"`.

CI refuses step 3 without steps 1 and 2 (`apps/web/lib/guards/paid-terms-publication.test.ts`).
