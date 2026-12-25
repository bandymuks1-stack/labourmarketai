/**
 * Company-need prefill adapter (European Work & Project Calculator v1).
 *
 * Parses OPTIONAL query parameters into bounded default values for the public
 * company-need form. Only fields the form's server action ALREADY accepts are
 * supported (number_of_workers, country, profession, expected_duration,
 * description, engagement) — the adapter adds no new backend capability, it only saves
 * retyping. Everything is validated and bounded here AND re-validated by the
 * server action on submit; an invalid or out-of-range parameter is silently
 * dropped (never an error page, never a fabricated value).
 *
 * Privacy: the calculator bridge only ever SENDS number_of_workers + country
 * (non-PII, non-price). The other fields are accepted for completeness but
 * every value is length-bounded and used purely as a form default the user
 * reviews before submitting. PURE — no fs, no net, client-safe.
 *
 * `from` (owner P0 2026-11-10, attribution): the id of the public button that
 * opened the form (e.g. `companies_market_lu`), so an inquiry records which
 * page it came from. A page's own button id, never a person's identifier or
 * a campaign tag; a bounded slug or nothing.
 */
import { ALL_ISO_COUNTRIES } from "@/lib/location/country-model";
import { isWorkTypeSlug } from "@/lib/taxonomy/work-categories";
import { companyNeedPasswordLink, companyNeedSelection, COMPANY_NEED_RETURN_MAX_CHARS, type PrefillEngagement } from "./company-need-auth-return";
export { COMPANY_NEED_RETURN_MAX_CHARS, PREFILL_ENGAGEMENTS, type PrefillEngagement } from "./company-need-auth-return";

export interface CompanyNeedPrefill {
  readonly numberOfWorkers?: number;
  readonly country?: string;
  readonly profession?: string;
  readonly expectedDuration?: string;
  readonly description?: string;
  readonly entry?: string;
  /** How the labour is supplied; an intent page (subcontractors, agencies) preselects it. */
  readonly engagement?: PrefillEngagement;
}

/** A public button id: lower-case slug, bounded. */
export const COMPANY_NEED_ENTRY = /^[a-z0-9_]{1,40}$/;

const MAX_DURATION_CHARS = 120; // mirrors the form input's maxLength
const MAX_DESCRIPTION_CHARS = 1000; // conservative slice of the 8000 textarea

function text(value: string | null, maxLen: number): string | undefined {
  if (value == null) return undefined;
  const trimmed = value.trim().slice(0, maxLen);
  return trimmed.length > 0 ? trimmed : undefined;
}

/** Parse + bound the supported prefill params from a URL query. */
export function parseCompanyNeedPrefill(
  params: URLSearchParams,
): CompanyNeedPrefill {
  const out: {
    numberOfWorkers?: number;
    country?: string;
    profession?: string;
    expectedDuration?: string;
    description?: string;
    entry?: string;
    engagement?: PrefillEngagement;
  } = companyNeedSelection(params);

  const countryRaw = params.get("country");
  if (countryRaw) {
    const code = countryRaw.trim().toUpperCase();
    // Any ISO country the form lists, so a market page can preselect it (LU is
    // not a readiness country, and the select offers every ISO code).
    if (ALL_ISO_COUNTRIES.includes(code)) {
      out.country = code;
    }
  }

  const professionRaw = params.get("profession");
  if (professionRaw && isWorkTypeSlug(professionRaw.trim())) {
    out.profession = professionRaw.trim();
  }

  const duration = text(params.get("expected_duration"), MAX_DURATION_CHARS);
  if (duration) out.expectedDuration = duration;

  const description = text(params.get("description"), MAX_DESCRIPTION_CHARS);
  if (description) out.description = description;

  const entry = params.get("from")?.trim();
  if (entry && COMPANY_NEED_ENTRY.test(entry)) out.entry = entry;
  return out;
}

/**
 * Where to come back to after signing in or signing up from the public form,
 * with the person's typed answers as the form's own prefill (employer path P0
 * 2026-11-15). Only the fields `parseCompanyNeedPrefill` reads come along, and the
 * page's own `from`; never a name, an e-mail address or a phone number. The
 * description is shortened until the whole value fits the sign-in limit, so a
 * long text never costs the person the return.
 */
export function companyNeedReturnPath(
  locale: string,
  read: (name: string) => string,
  currentSearch = "",
): string {
  const base = `/${locale}/company-need`;
  const p = new URLSearchParams();
  const set = (key: string, value: string) => {
    const v = value.trim();
    if (v) p.set(key, v);
  };
  set("country", read("country"));
  const workers = read("number_of_workers").trim();
  if (workers && workers !== "1") set("number_of_workers", workers);
  set("profession", read("profession"));
  set("expected_duration", read("expected_duration").slice(0, MAX_DURATION_CHARS));
  const engagement = read("engagement_model").trim();
  if (engagement && engagement !== "employment") set("engagement", engagement);
  const entry = new URLSearchParams(currentSearch).get("from")?.trim();
  if (entry && COMPANY_NEED_ENTRY.test(entry)) p.set("from", entry);

  const build = (description: string) => {
    const q = new URLSearchParams(p);
    if (description) q.set("description", description);
    const query = q.toString();
    return query ? `${base}?${query}` : base;
  };
  let description = read("description").trim().slice(0, MAX_DESCRIPTION_CHARS);
  let value = build(description);
  while (value.length > COMPANY_NEED_RETURN_MAX_CHARS && description.length > 0) {
    description = description.slice(0, Math.floor(description.length * 0.8)).trim();
    value = build(description);
  }
  return value;
}

/** Rebuild the public need form's return in the language just chosen. Other
 * navigation, including token, invitation and mixed auth queries, keeps its suffix. */
export function companyNeedLocaleSwitchSuffix(
  pathname: string,
  suffix: string,
  currentLocale: string,
  targetLocale: string,
): string {
  if (currentLocale === targetLocale || !suffix.startsWith("?") || suffix.includes("#")) return suffix;
  if (pathname !== "/auth/login" && pathname !== "/auth/signup" && pathname !== "/auth/forgot-password") return suffix;
  const query = new URLSearchParams(suffix);
  const next = query.get("next");
  const base = `/${currentLocale}/company-need`;
  if (query.size !== 1 || !next || next.length > COMPANY_NEED_RETURN_MAX_CHARS ||
      next.includes("#") || (next !== base && !next.startsWith(`${base}?`))) return suffix;

  const search = next.slice(base.length);
  if (pathname === "/auth/forgot-password") {
    const target = `/${targetLocale}/company-need${search}`;
    return companyNeedPasswordLink(pathname, targetLocale, target).slice(pathname.length);
  }
  const prefill = new URLSearchParams(search);
  const read = (field: string) => prefill.get(field === "engagement_model" ? "engagement" : field) ?? "";
  const destination = companyNeedReturnPath(targetLocale, read, search);
  return `?next=${encodeURIComponent(destination)}`;
}
