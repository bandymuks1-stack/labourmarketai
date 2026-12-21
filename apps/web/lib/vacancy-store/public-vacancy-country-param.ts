/**
 * `?country=` ON THE PUBLIC BOARD, UNTIL THERE IS A COUNTRY FILTER.
 *
 * The board's search function has no country argument (the filter is the RED
 * draft that redoes #2209), so `/jobs?country=NO` used to render every
 * country's ads under a URL that says Norway, which reads as "these are the
 * Norwegian jobs". Owner 2026-11-09: the parameter must never be silently
 * pretended. Owner 2026-12-20: no explaining sentence either. So the board
 * answers such a URL with the URL of what it really shows: the same search
 * without `country`. The address bar, a reload and a share then all say "all
 * countries", which is the truth, and nothing has to be explained.
 *
 * Pure: reads the raw parameters, returns the honest board URL.
 */

export type CountryParamState =
  | { readonly requested: false }
  /** `code` is an ISO 3166 alpha-2 code when the value looks like one, else null. */
  | { readonly requested: true; readonly code: string | null };

export function readCountryParam(raw: unknown): CountryParamState {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== "string" || value.trim() === "") return { requested: false };
  const code = value.trim().toUpperCase();
  return { requested: true, code: /^[A-Z]{2}$/.test(code) ? code : null };
}

/** The board URL a `?country=` request is answered with: `country` dropped,
 *  every other parameter kept exactly as it came, repeated values and order
 *  included, so the redirect changes nothing but the claim of a filter (a
 *  campaign tag or a search the board reads later survives it). */
export function boardHrefWithoutCountry(
  sp: Readonly<Record<string, string | string[] | undefined>>,
): string {
  const qs = new URLSearchParams();
  for (const [key, raw] of Object.entries(sp)) {
    if (key === "country" || raw === undefined) continue;
    for (const value of Array.isArray(raw) ? raw : [raw]) qs.append(key, value);
  }
  const s = qs.toString();
  return s ? `/jobs?${s}` : "/jobs";
}
