const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

type DayRange = { startDate: string | null | undefined; endDate?: string | null | undefined };

/**
 * The first day the offered booking really collides with an already-accepted
 * one: for each accepted booking that overlaps the offer, the overlap starts
 * on the later of the two start dates; the earliest of those is the first
 * clashing day. A booking without an end date occupies its start day only
 * (the same `daterange(start, coalesce(end, start), '[]')` the database's
 * overlap constraint uses). Null when nothing usable overlaps.
 */
export function firstClashDay(offer: DayRange, accepted: readonly DayRange[]): string | null {
  const offerStart = offer.startDate;
  if (!offerStart || !ISO_DAY.test(offerStart)) return null;
  const offerEnd = offer.endDate && ISO_DAY.test(offer.endDate) ? offer.endDate : offerStart;
  let first: string | null = null;
  for (const b of accepted) {
    const start = b.startDate;
    if (!start || !ISO_DAY.test(start)) continue;
    const end = b.endDate && ISO_DAY.test(b.endDate) ? b.endDate : start;
    // ISO days compare correctly as strings.
    if (start > offerEnd || end < offerStart) continue;
    const overlapStart = start > offerStart ? start : offerStart;
    if (first === null || overlapStart < first) first = overlapStart;
  }
  return first;
}

/**
 * Where "View in calendar" leads from a booking clash (3.35): the planning
 * calendar's DAY view (`?view=day&date=`, the calendar's own parameters) on
 * the first clashing day when it is known, so one activation shows the
 * booking it clashes with — an offer from 17 December to 20 January that
 * clashes on 15 January opens 15 January. Otherwise the day view of the
 * offered booking's start date. Without a usable date, the calendar as it
 * opens by default.
 */
export function bookingClashCalendarHref(
  startDate: string | null | undefined,
  clashFrom?: string | null,
): string {
  const day = clashFrom && ISO_DAY.test(clashFrom) ? clashFrom : startDate;
  return day && ISO_DAY.test(day) ? `/dashboard/planning?view=day&date=${day}` : "/dashboard/planning";
}
