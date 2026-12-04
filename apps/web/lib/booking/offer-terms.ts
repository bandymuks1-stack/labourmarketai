/**
 * The offer's terms as the worker SAW them when they answered (3.35 review).
 *
 * An employer can reschedule an offer under the same booking id while a card
 * with the old dates is still on the worker's screen (a clash card above
 * all). An answer sent from that card carries the dates it showed; the server
 * compares them with the offer's current dates and refuses an answer to terms
 * the worker never saw ("this offer changed — review it again").
 *
 * Absent (undefined) means the caller did not say what it showed: nothing is
 * compared and the answer behaves exactly as before.
 */
export type OfferTermsSeen = { startDate: string | null; endDate: string | null };

const day = (v: string | null | undefined): string | null => {
  const s = typeof v === "string" ? v.trim().slice(0, 10) : "";
  return s === "" ? null : s;
};

/** The shown terms in the one comparable shape (ISO day or null). */
export function offerTermsSeen(
  startDate: string | null | undefined,
  endDate: string | null | undefined,
): OfferTermsSeen {
  return { startDate: day(startDate), endDate: day(endDate) };
}

/** True when the offer's current dates are not the ones the worker saw. */
export function offerTermsChanged(
  seen: OfferTermsSeen,
  current: { startDate: string | null | undefined; endDate: string | null | undefined },
): boolean {
  return day(seen.startDate) !== day(current.startDate) || day(seen.endDate) !== day(current.endDate);
}
