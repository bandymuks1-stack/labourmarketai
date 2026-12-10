/**
 * Publication of the Paid Services Terms — deny by default (OI-192).
 *
 * The terms section, the consent-box link and LIVE orders all ask
 * `isPaidTermsPublished()`. It is true only when the pinned version is
 * `approved` (lib/billing/paid-terms-core.ts) AND the approved text is in
 * content/legal/paid-terms-text.ts. Pure.
 */
import { PAID_TERMS_STATUS, type PaidTermsStatus } from "@/lib/billing/paid-terms-core";
import { PAID_TERMS_TEXT, type PaidTermsText } from "@/content/legal/paid-terms-text";

export function isPaidTermsPublished(): boolean {
  return PAID_TERMS_STATUS === "approved" && PAID_TERMS_TEXT !== null;
}

/**
 * Whether paid orders may be taken: TEST always, LIVE only once the buyer can
 * read the approved terms they accept. One rule for the checkout, the plan
 * change and the order buttons.
 */
export function paidOrdersOpen(config: { readonly testMode: boolean }): boolean {
  return config.testMode || isPaidTermsPublished();
}

/**
 * The text a reader of `locale` gets: their own language where the text exists
 * in it, English otherwise (`lang` says which). null = not published.
 */
export function readPublishedPaidTerms(
  locale: string,
): { readonly lang: keyof PaidTermsText; readonly markdown: string } | null {
  if (!isPaidTermsPublished() || !PAID_TERMS_TEXT) return null;
  const lang = locale in PAID_TERMS_TEXT ? (locale as keyof PaidTermsText) : "en";
  return { lang, markdown: PAID_TERMS_TEXT[lang] };
}

/**
 * What still stands between the pinned terms and publication. Used by the
 * guard: `approved` with any problem fails CI; `draft` publishes nothing.
 */
export function paidTermsPublicationProblems(input: {
  readonly status: PaidTermsStatus;
  readonly version: string;
  readonly documentSha256: string;
  readonly sourcePath: string;
  readonly text: PaidTermsText | null;
  /** sha256 of the LT text with LF line endings (hashed by the caller). */
  readonly ltSha256: string | null;
}): readonly string[] {
  const problems: string[] = [];
  if (input.status !== "approved") problems.push("status_is_draft");
  if (/draft/i.test(input.version)) problems.push("version_is_a_draft");
  if (/drafts\//.test(input.sourcePath)) problems.push("source_is_a_draft_file");
  if (!input.text) {
    problems.push("no_text");
    return problems;
  }
  if (input.ltSha256 !== input.documentSha256) problems.push("hash_mismatch");
  for (const lang of ["lt", "en"] as const) {
    const t = input.text[lang];
    if (t.trim().length === 0) problems.push(`${lang}_empty`);
    // Open markers of the drafts: a lawyer / accountant / owner question, the
    // [N] placeholder, or the draft banner itself.
    if (/\[(LAWYER|ACCOUNTANT|OWNER|TEISININKAS|BUHALTERIS|SAVININKO)\b/.test(t)) problems.push(`${lang}_open_question`);
    if (/\[N\]/.test(t)) problems.push(`${lang}_placeholder`);
    if (/\bDRAFT\b|JUODRAŠTIS|DO NOT PUBLISH|NEPUBLIKUOTI/.test(t)) problems.push(`${lang}_draft_banner`);
  }
  return problems;
}
