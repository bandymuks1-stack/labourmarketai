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

const KEPT_PARAMS = ["q", "profession", "page", "saved"] as const;

/** The board URL a `?country=` request is answered with: every other board
 *  parameter kept, in a stable order, `country` dropped. */
export function boardHrefWithoutCountry(
  sp: Readonly<Record<string, string | string[] | undefined>>,
): string {
  const qs = new URLSearchParams();
  for (const key of KEPT_PARAMS) {
    const raw = sp[key];
    const value = Array.isArray(raw) ? raw[0] : raw;
    if (typeof value === "string" && value !== "") qs.set(key, value);
  }
  const s = qs.toString();
  return s ? `/jobs?${s}` : "/jobs";
}
