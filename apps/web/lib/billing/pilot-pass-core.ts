/**
 * Organization PILOT PASS — PURE core, READ side only (owner 2026-10-22;
 * offer RETIRED 2026-11-22, code retired in FN-7.6).
 *
 * The pass was one real 1 € payment that gave the pilot organization the FULL
 * paid Organization plan (`company_pilot`) for a fixed period (30 days),
 * activated by the signed webhook. It was a one-time Checkout Session in
 * `payment` mode, never a subscription: nothing renews, nothing is charged
 * again. It is stored as the organization's plan row in
 * `billing_subscriptions` (provider subscription id `pilotpass_<session>`)
 * with `cancel_at_period_end = true` and `current_period_end` = payment time +
 * PILOT_PASS_DAYS; once that moment passes the entitlement read treats the row
 * as `expired` (`effectivePilotPassStatus`).
 *
 * The offer is no longer SOLD: there is no switch, no gate, no CTA, and the
 * billing provider has no one-time session any more; /api/billing/pilot-pass
 * answers 410 `offer_ended`. What stays is what history needs:
 *   - the webhook still records a late event for an OLD pass session
 *     (parsePilotPassGrant / summarizePilotPassSession),
 *   - entitlements, billing history and admin still read a past pass row
 *     correctly (effectivePilotPassStatus, isPilotPassSubscriptionId),
 *   - admission, replacement and reconciliation never treat a pass row as a
 *     provider subscription (the `pilotpass_` prefix).
 */

/** The pilot period a past pass was granted for. */
export const PILOT_PASS_DAYS = 30;
/** The plan a past pass granted: the one paid Organization plan (plans.ts ORGANIZATION_PLAN_KEY). */
export const PILOT_PASS_PLAN_KEY = "company_pilot";
export const PILOT_PASS_PURPOSE = "lm_pilot_pass";
export const PILOT_PASS_ID_PREFIX = "pilotpass_";

export function isPilotPassSubscriptionId(id: unknown): boolean {
  return typeof id === "string" && id.startsWith(PILOT_PASS_ID_PREFIX);
}

export interface PilotPassGrant {
  readonly providerSubscriptionId: string;
  readonly providerCustomerId: string | null;
  readonly ownerId: string;
  readonly organizationId: string;
  readonly planKey: string;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly amountTotal: number | null;
  readonly currency: string | null;
}

const str = (v: unknown) => (typeof v === "string" && v.length > 0 ? v : null);
const idOf = (v: unknown) =>
  str(v) ?? (v && typeof v === "object" ? str((v as Record<string, unknown>).id) : null);

/**
 * A completed, PAID pilot-pass session → the plan grant the webhook stores.
 * Null for every other session, for an unpaid one, and for one whose
 * organization or owner is missing. The period starts at the event's own
 * `created` (Stripe's clock, signature-verified) — never the request time —
 * so a Stripe retry days later grants the same window, not a later one.
 */
export function parsePilotPassGrant(
  obj: Record<string, unknown> | null | undefined,
  eventCreatedUnix: number | null,
): PilotPassGrant | null {
  if (!obj) return null;
  const metadata = (obj.metadata ?? {}) as Record<string, unknown>;
  if (metadata.lm_purpose !== PILOT_PASS_PURPOSE) return null;
  if (obj.mode !== "payment" || obj.payment_status !== "paid") return null;
  const sessionId = str(obj.id);
  const organizationId = str(metadata.organization_id);
  const ownerId = str(obj.client_reference_id) ?? str(metadata.owner_id);
  if (!sessionId || !organizationId || !ownerId || eventCreatedUnix === null) return null;
  const startMs = eventCreatedUnix * 1000;
  return {
    providerSubscriptionId: `${PILOT_PASS_ID_PREFIX}${sessionId}`,
    providerCustomerId: idOf(obj.customer),
    ownerId,
    organizationId,
    planKey: PILOT_PASS_PLAN_KEY,
    periodStart: new Date(startMs).toISOString(),
    periodEnd: new Date(startMs + PILOT_PASS_DAYS * 86_400_000).toISOString(),
    amountTotal: typeof obj.amount_total === "number" ? obj.amount_total : null,
    currency: str(obj.currency),
  };
}

/**
 * The status the entitlement read uses for a plan row: a pilot pass past its
 * end is `expired` whatever the stored status says (nothing renews it, and no
 * provider event will arrive to end it). Every other row is unchanged.
 */
export function effectivePilotPassStatus(
  row: { provider_subscription_id?: unknown; status?: unknown; current_period_end?: unknown },
  now: Date,
): string | null {
  const status = typeof row.status === "string" ? row.status : null;
  if (!isPilotPassSubscriptionId(row.provider_subscription_id)) return status;
  const end = typeof row.current_period_end === "string" ? Date.parse(row.current_period_end) : NaN;
  if (!Number.isFinite(end) || end <= now.getTime()) return "expired";
  return status;
}

/**
 * A plan paid by invoice (`manual_` row) is over from its end date on: nothing
 * renews it and no provider event will arrive to end it. No end date = no end.
 */
export function invoicePlanEnded(
  row: { provider_subscription_id?: unknown; current_period_end?: unknown },
  now: Date,
): boolean {
  return (
    String(row.provider_subscription_id ?? "").startsWith("manual_") &&
    typeof row.current_period_end === "string" &&
    Date.parse(row.current_period_end) <= now.getTime()
  );
}

/** The webhook's evidence for a completed pass, kept with the idempotency record. */
export function summarizePilotPassSession(
  obj: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null {
  if (!obj) return null;
  const metadata = (obj.metadata ?? {}) as Record<string, unknown>;
  if (metadata.lm_purpose !== PILOT_PASS_PURPOSE) return null;
  return {
    purpose: PILOT_PASS_PURPOSE,
    session_id: str(obj.id),
    mode: str(obj.mode),
    payment_status: str(obj.payment_status),
    amount_total: typeof obj.amount_total === "number" ? obj.amount_total : null,
    currency: str(obj.currency),
    livemode: obj.livemode === true,
    organization_id: str(metadata.organization_id),
    plan_key: str(metadata.plan_key),
    pilot_days: str(metadata.pilot_days),
    payment_intent: idOf(obj.payment_intent),
  };
}
