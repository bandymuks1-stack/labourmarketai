import { BOOKING_TERMINAL, type BookingStatus } from "@/lib/booking/booking-state";

/** A booking that is no longer waiting for the worker's answer. */
export type SettledBookingStatus = Exclude<BookingStatus, "proposed">;

/**
 * 3.35 — what a failed decline from the clash shows once the offer has been
 * read again. A decline can fail because the offer stopped being an offer
 * meanwhile (the employer withdrew it, it expired, it was already answered in
 * another tab). Then its CURRENT state is shown, with the existing status
 * label, and the clash with its buttons goes away. Otherwise (still proposed,
 * or the fresh read failed or did not find it) null: the clash stays, with the
 * failure said beside it — unknown is never treated as settled.
 */
export function settledAfterFailedDecline(
  read:
    | { kind: "ok"; incoming: readonly { id: string; status: string }[] }
    | { kind: string }
    | null
    | undefined,
  bookingId: string,
): SettledBookingStatus | null {
  if (!read || read.kind !== "ok" || !("incoming" in read)) return null;
  const row = read.incoming.find((r) => r.id === bookingId);
  if (!row) return null;
  return (BOOKING_TERMINAL as readonly string[]).includes(row.status)
    ? (row.status as SettledBookingStatus)
    : null;
}
