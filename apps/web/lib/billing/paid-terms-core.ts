/**
 * Paid Services Terms acceptance — PURE core (OI-188, owner directive
 * 2026-12-08). No IO; safe to import from client components.
 *
 * Before any paid order the buyer (1) accepts the CURRENT version of the Paid
 * Services Terms and (2) confirms they buy for a business, not as a consumer
 * (v3 of the terms: paid plans are sold to business customers only, 6.1).
 *
 * BUYER-NEUTRAL RECORD (owner directive 2026-12-09, OI-193). Organizations and
 * natural persons buy through ONE payment mechanism; B2B and B2C terms are
 * separate; a person's purchase binds to the identity (profiles.id). The
 * verdict therefore names the buyer type it accepted, and the store records
 * it next to the billing subject type. TODAY only the business path exists:
 * the organization plans are the only product sold, so every checkout is
 * `buyer_type = 'business'` and still requires `businessBuyerConfirmed`. The
 * schema already allows a consumer row; the consumer CHECKOUT does not exist
 * (see `resolveCheckoutBuyerType` — the one hook to change when it does).
 * The checkout route checks both on the server — the checkboxes in the UI are
 * a convenience, this verdict is the authority — and records the acceptance
 * (lib/billing/paid-terms-store.ts) before any Checkout Session exists.
 *
 * VERSION IDENTITY. `version` names the dated text; `documentSha256` is the
 * sha256 of the Lithuanian text (primary, 14.3) with LF line endings;
 * lib/billing/paid-terms-core.test.ts re-hashes that file, so any edit to the
 * text fails CI until the version and hash here move with it. Publishing the
 * final text = a new version + hash here (and the public page at `path`).
 */

export const PAID_TERMS_ANCHOR = "paid-services-terms";

export const PAID_SERVICES_TERMS = {
  slug: "paid-services-terms",
  /** Dated version of the text the buyer accepts. */
  version: "2026-12-10.v4",
  /** sha256 of the LT text (LF line endings) — pinned by the test. */
  documentSha256: "f8788ce964327ec0abb387d937722e50e649a252cdcb549a1ce253109b97d287",
  /** Repository source of the text the hash covers. */
  sourcePath: "docs/legal/paid-services-terms-v4.lt.md",
  /**
   * Where the terms are published (checklist F1/F3): a section of the Terms of
   * Service page, absent until PAID_TERMS_STATUS is `approved`.
   */
  path: `/legal/terms#${PAID_TERMS_ANCHOR}`,
} as const;

/**
 * Whether the pinned version above is the APPROVED text — the ONE switch.
 *
 * `draft` (deny by default): nothing is published, the consent box carries no
 * link, and no LIVE order or plan change is accepted.
 * `approved`: set ONLY by the PR that publishes the approved text
 * (docs/legal/drafts/paid-b2b-services-terms-v4-open-questions.md): the text in
 * content/legal/paid-terms-text.ts, its version and hash above, this constant.
 * lib/guards/paid-terms-publication.test.ts refuses `approved` without them.
 */
export type PaidTermsStatus = "draft" | "approved";
export const PAID_TERMS_STATUS: PaidTermsStatus = "approved" as PaidTermsStatus;

/** Mirrors `billing_paid_terms_acceptances.buyer_type`. */
export type PaidTermsBuyerType = "business" | "consumer";

/** Mirrors `BillingSubject["type"]` (billing-subject.ts) and `billing_paid_terms_acceptances.subject_type`. */
export type PaidTermsSubjectType = "organization" | "profile";

/**
 * The buyer type a checkout is for, decided on the SERVER (the client never
 * supplies it: the route's zod schema is `.strict()`).
 *
 * TODO(OI-193 consumer-checkout): a person buying a PERSON product as a
 * consumer (B2C terms, consumer VAT, withdrawal acknowledgement — record
 * `withdrawal_acknowledged_at` for an immediately supplied item) returns
 * "consumer" here, for a profile subject only. Not built: no consumer product
 * is sold and no consumer terms are published. Until then every PLAN
 * checkout, organization or profile subject, is a business purchase.
 *
 * OI-197: a person ADD-ON resolves to "consumer" already, so the verdict below
 * refuses it with `consumer_checkout_not_offered` (403) — the B2B terms never
 * cover a consumer.
 * TODO(OI-197 B2C terms): publish the lawyer-approved consumer terms (14-day
 * withdrawal + immediate-supply acknowledgement, VAT-inclusive price,
 * "order with obligation to pay" button, consumer dispute body) as their own
 * version + hash, and accept them in `evaluatePaidTermsAcceptance` for
 * buyerType "consumer". Needs RED step 6 first (buyer_type-aware CHECK and a
 * person-readable RLS on billing_paid_terms_acceptances).
 */
export function resolveCheckoutBuyerType(input: {
  subjectType: PaidTermsSubjectType;
  /**
   * OI-197: the product kind, decided by the server from the catalogue. A
   * person ADD-ON (`lib/commercial/plan-catalogue.ts` PERSON_ADDON_CATALOGUE)
   * bought by a profile subject is a CONSUMER purchase (coordinator decision
   * 2026-12-09: consumer prices are shown with VAT, B2B and B2C terms are
   * separate). Absent = a plan, exactly as before.
   */
  productKind?: "plan" | "addon";
}): PaidTermsBuyerType {
  if (input.productKind === "addon" && input.subjectType === "profile") return "consumer";
  return "business";
}

export type PaidTermsRejectReason =
  | "terms_not_accepted"
  | "terms_version_stale"
  | "business_buyer_required"
  | "consumer_checkout_not_offered";

export type PaidTermsVerdict =
  | { ok: true; version: string; documentSha256: string; buyerType: PaidTermsBuyerType }
  | { ok: false; status: number; reason: PaidTermsRejectReason };

/**
 * Server verdict on what the request carries. Missing acceptance → 400;
 * an acceptance of another version (an old tab, a stale bundle) → 409, so the
 * buyer reloads and accepts the text in force; a business buyer without the
 * business confirmation → 400 (only literal `true` counts). A consumer buyer
 * type is refused (403) until the consumer checkout exists — the B2B terms
 * the buyer accepted here do not cover a consumer.
 */
export function evaluatePaidTermsAcceptance(input: {
  acceptedTermsVersion?: string | null;
  businessBuyerConfirmed?: unknown;
  /** Server-decided (resolveCheckoutBuyerType); defaults to the only path sold: business. */
  buyerType?: PaidTermsBuyerType;
}): PaidTermsVerdict {
  const buyerType = input.buyerType ?? "business";
  const version = input.acceptedTermsVersion;
  if (typeof version !== "string" || version.length === 0) {
    return { ok: false, status: 400, reason: "terms_not_accepted" };
  }
  if (version !== PAID_SERVICES_TERMS.version) {
    return { ok: false, status: 409, reason: "terms_version_stale" };
  }
  if (buyerType !== "business") {
    // TODO(OI-193 consumer-checkout): consumer terms version + withdrawal
    // acknowledgement are checked here once a consumer product is sold.
    return { ok: false, status: 403, reason: "consumer_checkout_not_offered" };
  }
  if (input.businessBuyerConfirmed !== true) {
    return { ok: false, status: 400, reason: "business_buyer_required" };
  }
  return {
    ok: true,
    version: PAID_SERVICES_TERMS.version,
    documentSha256: PAID_SERVICES_TERMS.documentSha256,
    buyerType,
  };
}
