const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type DayRange = { startDate: string | null | undefined; endDate?: string | null | undefined };

/** The first clashing day and the booking it clashes with there. */
export type FirstClash = { day: string; bookingId: string | null };

/**
 * The first day the offered booking really collides with an already-accepted
 * one, and that booking's id when the row carried one: for each accepted
 * booking that overlaps the offer, the overlap starts on the later of the two
 * start dates; the earliest of those is the first clashing day. A booking
 * without an end date occupies its start day only (the same
 * `daterange(start, coalesce(end, start), '[]')` the database's overlap
 * constraint uses). Null when nothing usable overlaps.
 */
export function firstClash(
  offer: DayRange,
  accepted: readonly (DayRange & { id?: string | null })[],
): FirstClash | null {
  const offerStart = offer.startDate;
  if (!offerStart || !ISO_DAY.test(offerStart)) return null;
  const offerEnd = offer.endDate && ISO_DAY.test(offer.endDate) ? offer.endDate : offerStart;
  let first: FirstClash | null = null;
  for (const b of accepted) {
    const start = b.startDate;
    if (!start || !ISO_DAY.test(start)) continue;
    const end = b.endDate && ISO_DAY.test(b.endDate) ? b.endDate : start;
    // ISO days compare correctly as strings.
    if (start > offerEnd || end < offerStart) continue;
    const overlapStart = start > offerStart ? start : offerStart;
    if (first === null || overlapStart < first.day) {
      first = { day: overlapStart, bookingId: b.id && UUID.test(b.id) ? b.id : null };
    }
  }
  return first;
}

/** The first clashing day alone (see `firstClash`). */
export function firstClashDay(offer: DayRange, accepted: readonly DayRange[]): string | null {
  return firstClash(offer, accepted)?.day ?? null;
}

/**
 * Where "View in calendar" leads from a booking clash (3.35): the planning
 * calendar's DAY view (`?view=day&date=`, the calendar's own parameters) on
 * the first clashing day when it is known, so one activation shows the
 * booking it clashes with — an offer from 17 December to 20 January that
 * clashes on 15 January opens 15 January.
 *
 * When the clash day is NOT known (the blocker lookup failed or found
 * nothing readable), the calendar opens in its plain default view at the
 * offer's start (`?date=`), never a day view: a single day would claim the
 * clash is on that day, which nothing proves. Without a usable date, the
 * calendar as it opens by default.
 *
 * `clashBookingId` — the booking that blocked the offer. It rides as
 * `&focus=<id>` on the clash's own day only: the day view then marks that
 * row, if it is one of the rows it already shows this person.
 */
export function bookingClashCalendarHref(
  startDate: string | null | undefined,
  clashFrom?: string | null,
  clashBookingId?: string | null,
): string {
  if (clashFrom && ISO_DAY.test(clashFrom)) {
    const focus = clashBookingId && UUID.test(clashBookingId) ? `&focus=${clashBookingId}` : "";
    return `/dashboard/planning?view=day&date=${clashFrom}${focus}`;
  }
  if (!startDate || !ISO_DAY.test(startDate)) return "/dashboard/planning";
  return `/dashboard/planning?date=${startDate}`;
}

/**
 * The day view's `?focus=` (3.35): the list id of the rendered booking row it
 * names, or null. Only a well-formed booking id that matches an ACCEPTED
 * booking row ALREADY on the page is honoured — only an accepted booking
 * blocks an offer, so a row that went back to `proposed` (rescheduled under
 * the same id), or was withdrawn or ended, is not marked. An unknown or
 * foreign id marks nothing and reveals nothing: the page reads nothing for it.
 */
export function planningFocusItemId(
  focus: unknown,
  rendered: readonly { id: string; sourceType: string; sourceId: string; status: string }[],
): string | null {
  if (typeof focus !== "string" || !UUID.test(focus)) return null;
  const hit = rendered.find(
    (it) => it.sourceType === "booking" && it.sourceId === focus && it.status === "accepted",
  );
  return hit ? hit.id : null;
}

/**
 * What the day view says when it was opened for a booking (`?focus=`) and no
 * accepted booking row for it is rendered, instead of marking nothing in
 * silence:
 * - `"missing"` — the bookings were read COMPLETELY, and that booking no
 *   longer blocks the day (confirmed absence);
 * - `"unread"` — the bookings could not be read (failed, or not available
 *   here), or the read answered the server's row cap and may be cut
 *   (`bookingReadMayBeCut`): unknown is not absence, so the page never says
 *   the booking stopped blocking (decision 0022, SEP-7);
 * - `null` — nothing to say (no `?focus=`, or its row is marked).
 */
export function planningFocusNote(
  focus: unknown,
  focusedId: string | null,
  bookingSource: string,
  bookingReadMayBeCut = false,
): "missing" | "unread" | null {
  if (typeof focus !== "string" || focus.trim() === "" || focusedId !== null) return null;
  return bookingSource === "ok" && !bookingReadMayBeCut ? "missing" : "unread";
}
