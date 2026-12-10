/**
 * The PUBLISHED text of the Paid Services Terms (`/legal/paid-terms`), as
 * Markdown, per language. Lithuanian is the governing text.
 *
 * null = nothing is published. The drafts live in docs/legal/drafts/ and are
 * never copied here: only the approved text is, together with its version,
 * hash and status in lib/billing/paid-terms-core.ts
 * (docs/legal/drafts/paid-b2b-services-terms-v4-open-questions.md).
 */
export interface PaidTermsText {
  readonly lt: string;
  readonly en: string;
}

export const PAID_TERMS_TEXT: PaidTermsText | null = null as PaidTermsText | null;
