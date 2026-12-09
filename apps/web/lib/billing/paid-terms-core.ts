/**
 * Paid Services Terms acceptance — PURE core (OI-188, owner directive
 * 2026-12-08). No IO; safe to import from client components.
 *
 * Before any paid order the buyer (1) accepts the CURRENT version of the Paid
 * Services Terms and (2) confirms they buy for a business, not as a consumer
 * (v3 of the terms: paid plans are sold to business customers only, 6.1).
 * The checkout route checks both on the server — the checkboxes in the UI are
 * a convenience, this verdict is the authority — and records the acceptance
 * (lib/billing/paid-terms-store.ts) before any Checkout Session exists.
 *
 * VERSION IDENTITY. `version` names the dated text; `documentSha256` is the
 * sha256 of the Lithuanian text (primary, 14.3) with LF line endings. Until
 * the lawyer-approved text is published (checklist F1), the version points at
 * the v3 DRAFT (`docs/legal/drafts/paid-services-terms-draft-v1.lt.md`);
 * lib/billing/paid-terms-core.test.ts re-hashes that file, so any edit to the
 * text fails CI until the version and hash here move with it. Publishing the
 * final text = a new version + hash here (and the public page at `path`).
 */

export const PAID_SERVICES_TERMS = {
  slug: "paid-services-terms",
  /** Dated version of the text the buyer accepts (v3 draft of 2026-11-29, corrected to the built product on 2026-12-09, OI-193). */
  version: "2026-12-09.v3.1-draft",
  /** sha256 of the LT text (LF line endings) — pinned by the test. */
  documentSha256: "49ea3732337a7490e14efa6fd46b5a0243868047bd7eca8fff24aeca4c8a6fe5",
  /** Repository source of the text the hash covers. */
  sourcePath: "docs/legal/drafts/paid-services-terms-draft-v1.lt.md",
  /**
   * The public route the terms are published at (checklist F1/F3). NOT built
   * yet: the page ships with the lawyer-approved text, never the draft.
   */
  path: "/legal/paid-terms",
} as const;

export type PaidTermsRejectReason =
  | "terms_not_accepted"
  | "terms_version_stale"
  | "business_buyer_required";

export type PaidTermsVerdict =
  | { ok: true; version: string; documentSha256: string }
  | { ok: false; status: number; reason: PaidTermsRejectReason };

/**
 * Server verdict on what the request carries. Missing acceptance → 400;
 * an acceptance of another version (an old tab, a stale bundle) → 409, so the
 * buyer reloads and accepts the text in force; no business confirmation → 400.
 * Only literal `true` counts as a confirmation.
 */
export function evaluatePaidTermsAcceptance(input: {
  acceptedTermsVersion?: string | null;
  businessBuyerConfirmed?: unknown;
}): PaidTermsVerdict {
  const version = input.acceptedTermsVersion;
  if (typeof version !== "string" || version.length === 0) {
    return { ok: false, status: 400, reason: "terms_not_accepted" };
  }
  if (version !== PAID_SERVICES_TERMS.version) {
    return { ok: false, status: 409, reason: "terms_version_stale" };
  }
  if (input.businessBuyerConfirmed !== true) {
    return { ok: false, status: 400, reason: "business_buyer_required" };
  }
  return {
    ok: true,
    version: PAID_SERVICES_TERMS.version,
    documentSha256: PAID_SERVICES_TERMS.documentSha256,
  };
}
