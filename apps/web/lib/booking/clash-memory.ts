/**
 * 3.35 — a booking clash survives "View in calendar" and a reload.
 *
 * The clash an accept came back with lives in component state; leaving for
 * the calendar (or reloading) dropped it, and the plain offer came back with
 * an accept that can only clash again. The clash is therefore remembered in
 * the page's own URL — `?clash=<bookingId>` or `?clash=<bookingId>~<day>` with
 * the first clashing day — through `history.replaceState`, so going back from
 * the calendar or reloading restores the warning, the override and the
 * alternatives. Accepting or declining removes it.
 *
 * Nothing here is a record: it only chooses which of the offer's own choices
 * is shown. The accept-anyway still goes through the server, which decides
 * again whether the dates collide.
 */

export const CLASH_PARAM = "clash";

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const SEP = "~";

function parse(search: string): URLSearchParams {
  try {
    return new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  } catch {
    return new URLSearchParams();
  }
}

function serialize(p: URLSearchParams): string {
  const s = p.toString();
  return s ? `?${s}` : "";
}

/** The remembered clash of this offer in a query string, or null. */
export function rememberedClash(search: string, bookingId: string): { clashFrom: string | null } | null {
  if (!bookingId) return null;
  for (const v of parse(search).getAll(CLASH_PARAM)) {
    const [id, day] = v.split(SEP);
    if (id !== bookingId) continue;
    return { clashFrom: day && ISO_DAY.test(day) ? day : null };
  }
  return null;
}

/** The query string with this offer's clash removed (other offers' kept). */
export function searchWithoutClash(search: string, bookingId: string): string {
  const p = parse(search);
  const kept = p.getAll(CLASH_PARAM).filter((v) => v.split(SEP)[0] !== bookingId);
  p.delete(CLASH_PARAM);
  for (const v of kept) p.append(CLASH_PARAM, v);
  return serialize(p);
}

/** The query string with this offer's clash remembered (replacing an older one). */
export function searchWithClash(search: string, bookingId: string, clashFrom: string | null | undefined): string {
  if (!bookingId) return search;
  const p = parse(searchWithoutClash(search, bookingId));
  p.append(CLASH_PARAM, clashFrom && ISO_DAY.test(clashFrom) ? `${bookingId}${SEP}${clashFrom}` : bookingId);
  return serialize(p);
}

function replaceSearch(next: (search: string) => string): void {
  try {
    if (typeof window === "undefined") return;
    const { pathname, search, hash } = window.location;
    const updated = next(search);
    if (updated === search) return;
    // Next syncs its router with history.replaceState; no navigation happens.
    window.history.replaceState(window.history.state, "", `${pathname}${updated}${hash}`);
  } catch {
    /* history refused: the clash is simply not remembered */
  }
}

/** Browser: remember this offer's clash in the current URL. */
export function rememberClashInUrl(bookingId: string, clashFrom: string | null | undefined): void {
  replaceSearch((s) => searchWithClash(s, bookingId, clashFrom));
}

/** Browser: forget this offer's clash (accepted or declined). */
export function forgetClashInUrl(bookingId: string): void {
  replaceSearch((s) => searchWithoutClash(s, bookingId));
}

/** Browser: the clash remembered for this offer in the current URL. */
export function readClashFromUrl(bookingId: string): { clashFrom: string | null } | null {
  try {
    return typeof window === "undefined" ? null : rememberedClash(window.location.search, bookingId);
  } catch {
    return null;
  }
}
