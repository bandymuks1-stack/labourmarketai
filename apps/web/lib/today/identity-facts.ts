/**
 * WHAT THE PERSON HAS SAID ABOUT THEIR NEXT JOB, in the order a person thinks
 * it: when I can start · where I can work · what I expect. Pure: it reads the
 * `workers` row the home already holds and decides what each line says. It
 * never infers: a fact that was not stated is `missing`, and with no row at
 * all (none, or a failed read) there are no lines — "not stated" would be a
 * claim nobody checked.
 */
export type IdentityFactId = "availability" | "location" | "pay";

export type IdentityFact =
  | { readonly id: IdentityFactId; readonly kind: "missing" }
  | { readonly id: "availability"; readonly kind: "from"; readonly date: string }
  | { readonly id: "availability"; readonly kind: "status"; readonly status: "available" | "busy" | "unavailable" }
  | { readonly id: "location"; readonly kind: "countries"; readonly codes: readonly string[]; readonly more: number }
  | { readonly id: "pay"; readonly kind: "range"; readonly min: number | null; readonly max: number | null };

export interface IdentityFactsRow {
  readonly availability_status: string | null;
  readonly available_from: string | null;
  readonly current_location_country: string | null;
  readonly preferred_countries: readonly string[] | null;
  readonly salary_min_eur?: number | null;
  readonly salary_max_eur?: number | null;
}

/** Countries named in the line; the rest are counted. */
export const IDENTITY_COUNTRIES_SHOWN = 3;

const STATUSES = ["available", "busy", "unavailable"] as const;

function availability(row: IdentityFactsRow, today: string): IdentityFact {
  const date = row.available_from?.slice(0, 10) ?? null;
  // A future start date is the more exact answer to "when can I start". A date
  // that has passed no longer is: the stated status speaks, and without one
  // the date itself already means "now".
  if (date && date > today) return { id: "availability", kind: "from", date };
  const status = STATUSES.find((s) => s === row.availability_status);
  if (status) return { id: "availability", kind: "status", status };
  if (date) return { id: "availability", kind: "status", status: "available" };
  return { id: "availability", kind: "missing" };
}

function location(row: IdentityFactsRow): IdentityFact {
  const preferred = [
    ...new Set((row.preferred_countries ?? []).map((c) => c.trim().toUpperCase()).filter(Boolean)),
  ];
  const here = row.current_location_country?.trim().toUpperCase();
  const codes = preferred.length > 0 ? preferred : here ? [here] : [];
  if (codes.length === 0) return { id: "location", kind: "missing" };
  return {
    id: "location",
    kind: "countries",
    codes: codes.slice(0, IDENTITY_COUNTRIES_SHOWN),
    more: Math.max(0, codes.length - IDENTITY_COUNTRIES_SHOWN),
  };
}

function pay(row: IdentityFactsRow): IdentityFact {
  const min = row.salary_min_eur ?? null;
  const max = row.salary_max_eur ?? null;
  return min === null && max === null
    ? { id: "pay", kind: "missing" }
    : { id: "pay", kind: "range", min, max };
}

/** `today` is a UTC day key (`YYYY-MM-DD`). */
export function deriveIdentityFacts(row: IdentityFactsRow | null, today: string): readonly IdentityFact[] {
  return row ? [availability(row, today), location(row), pay(row)] : [];
}
