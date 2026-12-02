import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { isSuperadmin } from "@/lib/auth/superadmin";
import {
  decideVerificationApply,
  evaluateTaxReview,
  isVerificationDowngrade,
  joinReviewReasons,
  normalizeTaxIdValue,
  reviewInputFromEvidence,
  type StoredEvidenceForReview,
  type TaxEvidence,
  type TaxIdVerificationStatus,
} from "@/lib/billing/stripe-tax-core";

/**
 * Stripe Tax evidence store — the SERVER-only write path for
 * `billing_tax_evidence` (migration 20261130090000). Same posture as every
 * billing table: the signed webhook has no user session, the table carries NO
 * authenticated write policy, so the service role is the only writer. Never
 * throws into the webhook; returns a status.
 *
 *   - `upsertTaxEvidence` — idempotent per Stripe object; an OLDER event never
 *     overwrites a newer one; a row a platform admin reviewed keeps its review
 *     state (the data columns still refresh). Every UPDATE here is
 *     conditional on the row version its decision read (see nextVersion).
 *   - `applyTaxIdVerification` — a `customer.tax_id.updated` result on the rows
 *     of that customer + VAT id (stripe-tax-core decideVerificationApply).
 *   - `listTaxEvidenceForAdmin` / `markTaxEvidenceReviewed` — the superadmin
 *     review list; both re-check `isSuperadmin()` themselves. Marking reviewed
 *     records who and when; it never touches an amount.
 */

const RELATION_ABSENT = "42P01";
/** Page size of the VAT-verification read (every page is read). */
export const VERIFICATION_PAGE = 500;
const UNIQUE_VIOLATION = "23505";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function admin(): any {
  return createAdminClient();
}

export type TaxEvidenceStoreResult = "ok" | "stale-event" | "needs-migration" | "error";

/**
 * A verification watermark: a provider read's START time floored to its
 * second, because Stripe event times have whole seconds. Used for the
 * capture-time read and for a fresh read that resolves a same-second tie.
 */
function readWatermarkMs(readStartedAt: number): number {
  return Math.floor(readStartedAt / 1000) * 1000;
}

function isoFromUnix(v: number | null | undefined): string | null {
  return typeof v === "number" && Number.isFinite(v) ? new Date(v * 1000).toISOString() : null;
}

const STORED_REVIEW_COLUMNS =
  "id, automatic_tax_requested, automatic_tax_status, billing_country, amount_subtotal, amount_total, amount_tax, taxes, tax_id_value, tax_id_verification_status, review_required, review_reason, reviewed_at, tax_id_verification_event_at, last_event_created_at, updated_at";

/**
 * ROW VERSION (optimistic concurrency). Every write to a row sets `updated_at`
 * to a value DIFFERENT from the one it read, and every UPDATE is conditional
 * on `updated_at` still being exactly the value its decision read. So any
 * write in between (a capture, a verification, an admin review) makes the
 * later UPDATE match no row; the caller re-reads and decides again. One check
 * covers every field the decision used: no per-field guards.
 */
function nextVersion(read: string | null | undefined): string {
  const now = Date.now();
  const prev = read ? Date.parse(read) : NaN;
  return new Date(Number.isFinite(prev) && now <= prev ? prev + 1 : now).toISOString();
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function atVersion(q: any, read: string | null | undefined): any {
  return read ? q.eq("updated_at", read) : q.is("updated_at", null);
}

/** An update matched no row: a concurrent write changed it; decide again. */
type Attempt = TaxEvidenceStoreResult | "retry";
const MAX_ATTEMPTS = 3;

type UpsertInput = {
  readonly evidence: TaxEvidence;
  readonly testMode: boolean;
  readonly verification: {
    readonly status: TaxIdVerificationStatus | null;
    readonly verifiedName: string | null;
    /** When the capture-time read of the VAT id started (ms); null = no read. */
    readonly readAt?: number | null;
  };
  readonly event: { readonly id: string; readonly created: number | null };
};

/**
 * Upsert the evidence of one Stripe object. `verification` is the VAT id's
 * status as read from Stripe at capture time (null = no VAT id collected;
 * "unknown" = the read failed / no matching id — never overrides a known one).
 * `readAt` is stored as the verification watermark, so an OLDER
 * `customer.tax_id.updated` cannot overwrite the result of a newer read.
 *
 * The UPDATE is conditional on the row version the decision read. If any
 * concurrent write changed the row, it matches no row and the decision is
 * taken again on the fresh row (at most MAX_ATTEMPTS).
 */
export async function upsertTaxEvidence(input: UpsertInput): Promise<TaxEvidenceStoreResult> {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const r = await upsertOnce(input);
    if (r !== "retry") return r;
  }
  return "error";
}

async function upsertOnce(input: UpsertInput): Promise<Attempt> {
  const e = input.evidence;
  const sb = admin();
  const { data: existing, error: selErr } = await sb
    .from("billing_tax_evidence")
    .select(STORED_REVIEW_COLUMNS)
    .eq("provider", "stripe")
    .eq("provider_object_id", e.providerObjectId)
    .maybeSingle();
  if (selErr) return selErr.code === RELATION_ABSENT ? "needs-migration" : "error";

  const eventAt = isoFromUnix(input.event.created);
  if (
    existing?.last_event_created_at &&
    eventAt &&
    Date.parse(eventAt) < Date.parse(existing.last_event_created_at)
  ) {
    return "stale-event";
  }

  // The verification to write. A status Stripe already gave is kept when this
  // read is unreadable ("unknown") or older than the stored result.
  // Stripe event times have whole seconds: the read time is floored to its
  // second, so a verification event in the SAME second as the read counts as
  // not older and is applied (the later result wins an ambiguous tie) —
  // except that a same-second read never downgrades a verified result
  // (isVerificationDowngrade: the read may have started before it).
  const readAt =
    typeof input.verification.readAt === "number" && Number.isFinite(input.verification.readAt)
      ? readWatermarkMs(input.verification.readAt)
      : null;
  const storedStatus = (existing?.tax_id_verification_status ?? null) as TaxIdVerificationStatus | null;
  const storedAt = existing?.tax_id_verification_event_at
    ? Date.parse(existing.tax_id_verification_event_at)
    : null;
  const keepStored =
    storedStatus !== null &&
    storedStatus !== "unknown" &&
    (input.verification.status === "unknown" ||
      (storedAt !== null &&
        (readAt === null ||
          storedAt > readAt ||
          (storedAt === readAt && isVerificationDowngrade(storedStatus, input.verification.status)))));
  const status = keepStored ? storedStatus : input.verification.status;
  const watermark =
    !keepStored && readAt !== null && status !== null && status !== "unknown"
      ? new Date(readAt).toISOString()
      : null;

  const decision = evaluateTaxReview(reviewInputFromEvidence(e, status));
  const data: Record<string, unknown> = {
    provider: "stripe",
    object_kind: e.objectKind,
    provider_object_id: e.providerObjectId,
    provider_customer_id: e.providerCustomerId,
    organization_id: e.organizationId,
    owner_id: e.ownerId,
    test_mode: input.testMode,
    customer_business_name: e.customerBusinessName ? e.customerBusinessName.slice(0, 300) : null,
    billing_country: e.billingCountry,
    tax_id_type: e.taxIdType,
    tax_id_value: e.taxIdValue ? e.taxIdValue.slice(0, 64) : null,
    automatic_tax_requested: e.automaticTaxRequested,
    automatic_tax_status: e.automaticTaxStatus,
    amount_subtotal: e.amountSubtotal,
    amount_tax: e.amountTax,
    amount_total: e.amountTotal,
    currency: e.currency,
    reverse_charge: e.reverseCharge,
    taxes: e.taxes,
    invoice_id: e.invoiceId,
    invoice_url: e.invoiceUrl,
    last_event_id: input.event.id,
    last_event_created_at: eventAt,
    updated_at: nextVersion(existing?.updated_at),
  };
  if (!keepStored) {
    data.tax_id_verification_status = status;
    data.tax_id_verified_name = input.verification.verifiedName;
    if (watermark) data.tax_id_verification_event_at = watermark;
  }
  // A human review decision stands: re-capturing the same object refreshes
  // the data columns but never re-opens a row an admin closed.
  const writesReview = !existing?.reviewed_at;
  if (writesReview) {
    data.review_required = decision.reviewRequired;
    data.review_reason = joinReviewReasons(decision.reasons);
  }

  if (!existing) {
    const { error } = await sb.from("billing_tax_evidence").insert(data);
    if (!error) return "ok";
    if (error.code === RELATION_ABSENT) return "needs-migration";
    // A concurrent delivery for the same object won the insert: decide again
    // against the row it wrote, at that row's version.
    if (error.code === UNIQUE_VIOLATION) return "retry";
    return "error";
  }

  const { data: hit, error } = await atVersion(
    sb.from("billing_tax_evidence").update(data).eq("id", existing.id),
    existing.updated_at,
  ).select("id");
  if (error) return error.code === RELATION_ABSENT ? "needs-migration" : "error";
  return Array.isArray(hit) && hit.length > 0 ? "ok" : "retry";
}

/**
 * Record a VAT id verification result (customer.tax_id.updated) on every
 * evidence row of that customer + VAT id. Rows are matched by the provider
 * customer and the NORMALIZED VAT id; no match = nothing to do ("ok").
 * An event older than the row's verification watermark (an earlier event or
 * the capture-time read) is ignored. An event in the SAME second as the
 * watermark with a different status is resolved by `readCurrent` — a fresh
 * READ-ONLY provider read of the VAT id, done at most once per call — and the
 * fresh status is applied with the read's start time as the watermark (so an
 * event created before that read is stale afterwards); without a fresh read the event applies unless it
 * downgrades a verified result. Each write is conditional on the row
 * version the decision read; a concurrent change re-reads the row and decides
 * again.
 */
export async function applyTaxIdVerification(input: {
  readonly providerCustomerId: string;
  readonly taxIdValue: string;
  readonly status: TaxIdVerificationStatus;
  readonly verifiedName: string | null;
  readonly event: { readonly id: string; readonly created: number | null };
  /** Fresh provider read of this VAT id's verification; null = not possible. */
  readonly readCurrent?: () => Promise<{ status: TaxIdVerificationStatus; verifiedName: string | null } | null>;
}): Promise<TaxEvidenceStoreResult> {
  const sb = admin();
  // The fresh read for a same-second tie: at most one per call, shared by rows.
  type Fresh = { status: TaxIdVerificationStatus; verifiedName: string | null; watermark: string };
  let fresh: Promise<Fresh | null> | null = null;
  const readFresh = (): Promise<Fresh | null> => {
    if (fresh) return fresh;
    const startedAt = Date.now();
    const read = input.readCurrent ? input.readCurrent() : Promise.resolve(null);
    return (fresh = read.then(
      (r) =>
        r && r.status !== "unknown"
          ? { status: r.status, verifiedName: r.verifiedName, watermark: new Date(readWatermarkMs(startedAt)).toISOString() }
          : null,
      () => null,
    ));
  };
  // EVERY row of this customer, paged in a stable order: the event is
  // acknowledged only after all matching rows were considered (Codex P2 on
  // #2685 — a single capped read silently skipped part of a long history).
  const rows: unknown[] = [];
  for (let from = 0; ; from += VERIFICATION_PAGE) {
    const { data: page, error } = await sb
      .from("billing_tax_evidence")
      .select(STORED_REVIEW_COLUMNS)
      .eq("provider", "stripe")
      .eq("provider_customer_id", input.providerCustomerId)
      .not("tax_id_value", "is", null)
      .order("id", { ascending: true })
      .range(from, from + VERIFICATION_PAGE - 1);
    if (error) return error.code === RELATION_ABSENT ? "needs-migration" : "error";
    const got = (page ?? []) as unknown[];
    rows.push(...got);
    if (got.length < VERIFICATION_PAGE) break;
  }
  const want = normalizeTaxIdValue(input.taxIdValue);
  const eventAt = isoFromUnix(input.event.created) ?? new Date().toISOString();
  type Row = StoredEvidenceForReview & { id: string; tax_id_value: string | null; updated_at?: string | null };
  for (const first of rows as Row[]) {
    if (normalizeTaxIdValue(first.tax_id_value) !== want) continue;
    let row: Row | null = first;
    for (let attempt = 0; row !== null; attempt++) {
      let result: { status: TaxIdVerificationStatus; verifiedName: string | null } = input;
      // The fresh read's start time, when its result is the one written.
      let resultAt = eventAt;
      let decision = decideVerificationApply(row, { status: input.status, eventCreated: input.event.created });
      if (!decision.apply && decision.reason === "same_second_tie") {
        const current = await readFresh();
        if (current) {
          result = current;
          // Never move the watermark back (a clock behind the event's time).
          if (Date.parse(current.watermark) > Date.parse(eventAt)) resultAt = current.watermark;
        }
        decision = decideVerificationApply(row, {
          status: result.status,
          eventCreated: input.event.created,
          tie: current ? "fresh_read" : "no_fresh_read",
        });
      }
      if (!decision.apply) break;
      const patch: Record<string, unknown> = {
        tax_id_verification_status: result.status,
        tax_id_verified_name: result.verifiedName,
        tax_id_verification_event_at: resultAt,
        updated_at: nextVersion(row.updated_at),
      };
      if (decision.review) {
        patch.review_required = decision.review.reviewRequired;
        patch.review_reason = decision.review.reviewReason;
      }
      const { data: hit, error: upErr } = await atVersion(
        sb.from("billing_tax_evidence").update(patch).eq("id", row.id),
        row.updated_at,
      ).select("id");
      if (upErr) return "error";
      if (Array.isArray(hit) && hit.length > 0) break;
      if (attempt >= MAX_ATTEMPTS - 1) return "error";
      const reread: { data: unknown; error: { code?: string } | null } = await sb
        .from("billing_tax_evidence")
        .select(STORED_REVIEW_COLUMNS)
        .eq("id", row.id)
        .maybeSingle();
      if (reread.error) return "error";
      row = (reread.data as Row | null) ?? null;
    }
  }
  return "ok";
}

// ─── Superadmin review list ────────────────────────────────────────────────

export interface AdminTaxEvidenceRow {
  readonly id: string;
  readonly objectKind: string;
  readonly providerObjectId: string;
  readonly organizationId: string | null;
  readonly testMode: boolean;
  readonly customerBusinessName: string | null;
  readonly billingCountry: string | null;
  readonly taxIdType: string | null;
  readonly taxIdValue: string | null;
  readonly taxIdVerificationStatus: string | null;
  readonly automaticTaxStatus: string | null;
  readonly amountSubtotal: number | null;
  readonly amountTax: number | null;
  readonly amountTotal: number | null;
  readonly currency: string | null;
  readonly reverseCharge: boolean;
  readonly invoiceUrl: string | null;
  readonly reviewRequired: boolean;
  readonly reviewReason: string | null;
  readonly reviewedAt: string | null;
  readonly createdAt: string;
}

export type AdminTaxEvidenceList =
  | { readonly status: "ok"; readonly rows: readonly AdminTaxEvidenceRow[] }
  | { readonly status: "not_admin" | "needs-migration" | "error" };

/**
 * Rows awaiting tax review (newest first). The service role is used because
 * the table's SELECT policy reads `public.is_admin()` (active_role only) while
 * the app's admin signal is dual — the same reason lib/billing/reconcile.ts
 * reads with it. Gated by `isSuperadmin()` here, not only by the page.
 */
export async function listTaxEvidenceForAdmin(limit = 50): Promise<AdminTaxEvidenceList> {
  if (!(await isSuperadmin())) return { status: "not_admin" };
  const { data, error } = await admin()
    .from("billing_tax_evidence")
    .select(
      "id, object_kind, provider_object_id, organization_id, test_mode, customer_business_name, billing_country, tax_id_type, tax_id_value, tax_id_verification_status, automatic_tax_status, amount_subtotal, amount_tax, amount_total, currency, reverse_charge, invoice_url, review_required, review_reason, reviewed_at, created_at",
    )
    .eq("review_required", true)
    .order("created_at", { ascending: false })
    .limit(Math.min(Math.max(limit, 1), 200));
  if (error) return { status: error.code === RELATION_ABSENT ? "needs-migration" : "error" };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows = ((data ?? []) as any[]).map((r) => ({
    id: String(r.id),
    objectKind: String(r.object_kind),
    providerObjectId: String(r.provider_object_id),
    organizationId: r.organization_id ?? null,
    testMode: r.test_mode === true,
    customerBusinessName: r.customer_business_name ?? null,
    billingCountry: r.billing_country ?? null,
    taxIdType: r.tax_id_type ?? null,
    taxIdValue: r.tax_id_value ?? null,
    taxIdVerificationStatus: r.tax_id_verification_status ?? null,
    automaticTaxStatus: r.automatic_tax_status ?? null,
    amountSubtotal: typeof r.amount_subtotal === "number" ? r.amount_subtotal : null,
    amountTax: typeof r.amount_tax === "number" ? r.amount_tax : null,
    amountTotal: typeof r.amount_total === "number" ? r.amount_total : null,
    currency: r.currency ?? null,
    reverseCharge: r.reverse_charge === true,
    invoiceUrl: r.invoice_url ?? null,
    reviewRequired: r.review_required === true,
    reviewReason: r.review_reason ?? null,
    reviewedAt: r.reviewed_at ?? null,
    createdAt: String(r.created_at),
  }));
  return { status: "ok", rows };
}

export type MarkReviewedResult = "ok" | "not_admin" | "not_found" | "needs-migration" | "error";

/**
 * A platform admin closes a review: review_required=false, reviewed_at/by
 * recorded. Amounts, tax lines and the stated reason stay as they were — the
 * row keeps showing WHY it was flagged.
 */
export async function markTaxEvidenceReviewed(input: {
  readonly id: string;
  readonly reviewerProfileId: string;
}): Promise<MarkReviewedResult> {
  if (!(await isSuperadmin())) return "not_admin";
  const sb = admin();
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const read: { data: { id: string; updated_at: string | null } | null; error: { code?: string } | null } = await sb
      .from("billing_tax_evidence")
      .select("id, updated_at")
      .eq("id", input.id)
      .maybeSingle();
    if (read.error) return read.error.code === RELATION_ABSENT ? "needs-migration" : "error";
    if (!read.data) return "not_found";
    const version = nextVersion(read.data.updated_at);
    const { data, error } = await atVersion(
      sb
        .from("billing_tax_evidence")
        .update({ review_required: false, reviewed_at: version, reviewed_by: input.reviewerProfileId, updated_at: version })
        .eq("id", input.id),
      read.data.updated_at,
    ).select("id");
    if (error) return error.code === RELATION_ABSENT ? "needs-migration" : "error";
    if (Array.isArray(data) && data.length > 0) return "ok";
  }
  return "error";
}
