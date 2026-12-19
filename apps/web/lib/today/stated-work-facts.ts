import { statedCountryCodes } from "@/lib/people/person-page-labels";
import { deriveWorkCardChecks } from "@/lib/worker/work-card-plausibility";

/**
 * WHAT THE PERSON HAS SAID ABOUT THEIR NEXT JOB, in the order a person thinks
 * it: when I can start · where I can work · what I expect. Pure: it reads the
 * `workers` row the home already holds and decides what each line says. It
 * never infers: a fact that was not stated is `missing`, and with no row at
 * all (none, or a failed read) there are no lines — "not stated" would be a
 * claim nobody checked.
 *
 * These are the WORK CARD's stated facts. The identity stage's fact strip
 * (recorded hours, confirmed hours, days) is another thing with its own one
 * rule, `lib/player-card/identity-facts.ts`; nothing here shares its name.
 */
export type StatedWorkFactId = "availability" | "location" | "pay";

export type StatedWorkFact =
  | { readonly id: StatedWorkFactId; readonly kind: "missing" }
  | { readonly id: "availability"; readonly kind: "from"; readonly date: string }
  | { readonly id: "availability"; readonly kind: "status"; readonly status: "available" | "busy" | "unavailable" }
  | { readonly id: "location"; readonly kind: "countries"; readonly codes: readonly string[]; readonly more: number }
  | { readonly id: "pay"; readonly kind: "range"; readonly min: number | null; readonly max: number | null };

export interface StatedWorkFactsRow {
  readonly availability_status: string | null;
  readonly available_from: string | null;
  readonly current_location_country: string | null;
  readonly preferred_countries: readonly string[] | null;
  readonly salary_min_eur?: number | null;
  readonly salary_max_eur?: number | null;
}

/** Countries named in the line; the rest are counted. */
export const STATED_COUNTRIES_SHOWN = 3;

const STATUSES = ["available", "busy", "unavailable"] as const;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The stored `date` as a day key, or null when it is not one. */
function dayKey(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const day = raw.slice(0, 10);
  return ISO_DAY.test(day) ? day : null;
}

/** A start date the work card itself reads as out of date — the ONE rule,
 *  `available_from_past` in `work-card-plausibility.ts`. */
function startDateIsStale(date: string, today: string): boolean {
  return deriveWorkCardChecks(
    { salaryMin: null, salaryMax: null, availabilityStatus: null, availableFrom: date },
    today,
  ).some((check) => check.code === "available_from_past");
}

function availability(row: StatedWorkFactsRow, today: string): StatedWorkFact {
  const date = dayKey(row.available_from);
  // A future start date is the more exact answer to "when can I start".
  if (date && date > today) return { id: "availability", kind: "from", date };
  // Once the date has passed, the status the person chose speaks.
  const status = STATUSES.find((s) => s === row.availability_status);
  if (status) return { id: "availability", kind: "status", status };
  // No status was chosen: the date is all the person said, so the date is all
  // that is shown — never "available", which nobody stated. A date the work
  // card already reads as out of date answers nothing any more.
  if (date && !startDateIsStale(date, today)) return { id: "availability", kind: "from", date };
  return { id: "availability", kind: "missing" };
}

function location(row: StatedWorkFactsRow): StatedWorkFact {
  const code = (c: string) => c.trim().toUpperCase();
  const preferred = [...new Set(statedCountryCodes(row.preferred_countries).map(code))];
  const here = statedCountryCodes([row.current_location_country]).map(code);
  const codes = preferred.length > 0 ? preferred : here;
  if (codes.length === 0) return { id: "location", kind: "missing" };
  return {
    id: "location",
    kind: "countries",
    codes: codes.slice(0, STATED_COUNTRIES_SHOWN),
    more: Math.max(0, codes.length - STATED_COUNTRIES_SHOWN),
  };
}

function amount(raw: unknown): number | null {
  return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
}

function pay(row: StatedWorkFactsRow): StatedWorkFact {
  const min = amount(row.salary_min_eur);
  const max = amount(row.salary_max_eur);
  return min === null && max === null
    ? { id: "pay", kind: "missing" }
    : { id: "pay", kind: "range", min, max };
}

/** `today` is a UTC day key (`YYYY-MM-DD`). */
export function deriveStatedWorkFacts(row: StatedWorkFactsRow | null, today: string): readonly StatedWorkFact[] {
  return row ? [availability(row, today), location(row), pay(row)] : [];
}
