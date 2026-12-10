/**
 * Dispute hold (OI-190, owner directive 2026-12-08) — PURE core. No IO.
 *
 * When Stripe reports a dispute / chargeback on an organization's payment, the
 * organization's PAID features are held until the dispute closes in its favour.
 * The state is NOT a new column: it is read from the signature-verified webhook
 * records the billing chain already keeps (`payment_webhook_events`), where
 *   - `charge.dispute.created` / `charge.dispute.closed` carry the dispute
 *     summary plus the provider customer the disputed charge belongs to;
 *   - `invoice.paid` carries the customer and whether money moved.
 *
 * Rules, per dispute id (the latest record of each dispute decides):
 *   - created, not closed            → OPEN  (paid features held);
 *   - closed `won` / `warning_closed` → over, nothing held;
 *   - closed `lost`                  → held until a NEW paid invoice of the
 *                                      same customer arrives after the loss.
 * Any open dispute holds; otherwise the latest unpaid loss holds.
 *
 * The hold only takes the paid plan away from the entitlement read: nothing is
 * deleted, and the free plan's caps refuse NEW additions only.
 */

export type DisputeLedgerEvent = {
  readonly eventType: string;
  /** Stripe's own `created` (unix seconds); null when the record has none. */
  readonly created: number | null;
  readonly summary: Readonly<Record<string, unknown>> | null;
};

export type DisputeHold =
  | { readonly kind: "none" }
  | { readonly kind: "open"; readonly since: number | null }
  | { readonly kind: "lost_unpaid"; readonly since: number | null };

const DISPUTE_CREATED = "charge.dispute.created";
const DISPUTE_CLOSED = "charge.dispute.closed";
const INVOICE_PAID = "invoice.paid";

/** Stripe dispute statuses that close a dispute in the organization's favour. */
const FAVOURABLE_CLOSE = new Set(["won", "warning_closed"]);

function str(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

/** Order with unknown times first: a record without a time never outranks a dated one. */
function byCreated(a: DisputeLedgerEvent, b: DisputeLedgerEvent): number {
  return (a.created ?? -1) - (b.created ?? -1);
}

export function resolveDisputeHold(events: readonly DisputeLedgerEvent[]): DisputeHold {
  const sorted = [...events].sort(byCreated);
  // Latest record per dispute id.
  const latest = new Map<string, DisputeLedgerEvent>();
  for (const e of sorted) {
    if (e.eventType !== DISPUTE_CREATED && e.eventType !== DISPUTE_CLOSED) continue;
    const id = str(e.summary?.disputeId);
    if (!id) continue;
    const prev = latest.get(id);
    // A `closed` record is final: a late-delivered `created` never reopens it.
    if (prev && prev.eventType === DISPUTE_CLOSED && e.eventType === DISPUTE_CREATED) continue;
    latest.set(id, e);
  }

  let openSince: number | null | undefined;
  let lostAt: number | null | undefined;
  for (const e of latest.values()) {
    if (e.eventType === DISPUTE_CREATED) {
      if (openSince === undefined || (e.created ?? 0) < (openSince ?? 0)) openSince = e.created;
      continue;
    }
    const status = str(e.summary?.status);
    if (status && FAVOURABLE_CLOSE.has(status)) continue;
    if (status === "lost") {
      if (lostAt === undefined || (e.created ?? 0) > (lostAt ?? 0)) lostAt = e.created;
    }
    // Any other closing status (none is documented) holds nothing new.
  }

  if (openSince !== undefined) return { kind: "open", since: openSince };
  if (lostAt === undefined) return { kind: "none" };

  // A NEW payment after the loss lifts the hold. A loss without a time cannot
  // be ordered against a payment: it is lifted by any dated paid invoice.
  const repaid = sorted.some(
    (e) =>
      e.eventType === INVOICE_PAID &&
      e.summary?.paid === true &&
      e.created !== null &&
      (lostAt === null || e.created > lostAt),
  );
  return repaid ? { kind: "none" } : { kind: "lost_unpaid", since: lostAt };
}
