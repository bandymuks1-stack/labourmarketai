/**
 * "Mano darbo kortelė" state engine (slice work-card-state-aware-v1).
 *
 * Pure decision logic — NO IO, NO DB, NO fake data. Maps a worker's REAL saved
 * signals to the calm continuity model the product needs:
 *
 *   - new       → the card is unstarted; show the short guided path once.
 *   - returning → the card is started; show a summary (what is clear / what is
 *                 missing) + ONE best next action + why it helps. Never re-ask
 *                 a dimension that is already saved.
 *   - stale     → the time-sensitive dimensions were last confirmed long ago;
 *                 do NOT restart onboarding — just ask "Ar tai vis dar galioja?".
 *
 * The five dimensions are the human path:
 *   work        → ką galiu dirbti  (primary profession + at least one skill)
 *   availability→ kada galiu pradėti
 *   location    → kur galiu dirbti
 *   pay         → kiek tikiuosi
 *   evidence    → kuo galiu įrodyti (work-journal entries)
 *
 * "Ask only what the system does not know": a dimension that is `set` is never
 * the next action and never re-asked (unless the user edits, or the card goes
 * stale).
 *
 * EVIDENCE FIRST (activation audit 2026-10-26, fix #4). Until the person has
 * recorded ONE piece of work, the next action is that first work entry — not
 * the profession again. Onboarding already asked for the profession and writes
 * no skills, so the human-path order put "Set what I do" first for nearly
 * every new worker, and the journal fifth with a "you can add it later" line.
 * A profession is never mandatory (`no-mandatory-profession`): evidence is
 * enough, and the Living CV INFERS from recorded work rather than being
 * narrowed by a declaration (decision 0023). The displaced dimension is not
 * hidden — it travels as `secondary`, which a surface may show as a quiet
 * link, never as a second primary action. After the first entry the
 * human-path order (work → availability → location → pay) applies unchanged.
 */

/**
 * Whether `save_worker_card` takes `p_stamp_confirmed` and
 * `p_expected_updated_at` (RED migration 20261202160000, owner decision
 * 2026-12-02 on #3903). OFF until the owner applies it; a guard refuses `true`
 * before docs/APPLIED_LEDGER.md lists that migration. Kept in this PURE
 * module so tests and the isolated e2e can read it. While off, no caller
 * may make a partial (unstamped) or concurrency-checked save.
 */
export const WORK_CARD_PARTIAL_STAMP_AVAILABLE = false;

export type WorkDim = "work" | "availability" | "location" | "pay" | "evidence";

export type WorkCardState = "new" | "returning" | "stale";

/** Real, already-saved signals. No score, no match, no fabricated value. */
export interface WorkCardSignals {
  /** ką galiu dirbti — a primary profession is set. */
  readonly hasProfession: boolean;
  /** ką moku — count of self-declared skills. */
  readonly skillsCount: number;
  /** kada galiu — availability_status and/or available_from saved. */
  readonly availabilitySet: boolean;
  /** kur galiu — current_location_country and/or preferred_countries saved. */
  readonly locationSet: boolean;
  /** kiek tikiuosi — salary_min_eur and/or salary_max_eur saved. */
  readonly paySet: boolean;
  /** kuo įrodau — number of work-journal entries; null = the count could
   *  not be read (UNKNOWN): neither set nor missing, never the first step. */
  readonly evidenceCount: number | null;
  /** work_card_confirmed_at as epoch ms, or null if never saved / not migrated. */
  readonly confirmedAtMs: number | null;
}

export interface WorkCardNext {
  readonly dim: WorkDim;
  /** A real route when the action lives on another page (work → profile,
   *  evidence/complete → journal); null when the action is an inline edit of a
   *  card field (availability / location / pay). */
  readonly href: string | null;
  /** i18n key for the one-sentence "why this helps". */
  readonly whyKey: string;
}

export interface WorkCardDerived {
  readonly state: WorkCardState;
  /** Dimensions already saved — shown as "kas jau aišku". */
  readonly clear: WorkDim[];
  /** Dimensions not yet saved — shown as "ko dar trūksta". */
  readonly missing: WorkDim[];
  /** The single best next action (never more than one). */
  readonly next: WorkCardNext;
  /** The dimension the evidence-first rule displaced (the first unmet
   *  human-path dimension other than evidence), or null when nothing was
   *  displaced. A surface may offer it as a QUIET secondary link so the
   *  profession / profile stays one tap away — never as a second primary. */
  readonly secondary: WorkCardNext | null;
  /** Time-sensitive dimensions to confirm when state === "stale". */
  readonly staleDims: WorkDim[];
}

/** How long a saved card stays "fresh" before we calmly ask if it still holds.
 *  90 days — availability / location / pay rarely change week to week, so a
 *  quarterly check is continuity, not nagging. */
export const STALE_AFTER_DAYS = 90;
const STALE_MS = STALE_AFTER_DAYS * 24 * 60 * 60 * 1000;

/** Dimensions that can become stale (a preference that ages). Profession and
 *  evidence do not "expire", so they never trigger the confirm prompt. */
const TIME_SENSITIVE: readonly WorkDim[] = ["availability", "location", "pay"];

/** All dimensions in human-path priority order. */
const ORDER: readonly WorkDim[] = [
  "work",
  "availability",
  "location",
  "pay",
  "evidence",
];

const WHY: Record<WorkDim, string> = {
  work: "why.work",
  availability: "why.availability",
  location: "why.location",
  pay: "why.pay",
  evidence: "why.evidence",
};

/** The first-entry line: no "you can add it later" — the first entry IS the
 *  start (activation audit fix #4). `why.evidence` stays in the catalogue for
 *  the copy guards; with evidence-first it is no longer the live next line. */
export const WHY_EVIDENCE_FIRST = "why.evidenceFirst";

/** Route for dimensions whose editing lives on another page; null = inline. */
const HREF: Record<WorkDim, string | null> = {
  work: "/dashboard/profile#profile-edit",
  availability: null,
  location: null,
  pay: null,
  evidence: "/dashboard/journal",
};

function isSet(s: WorkCardSignals, dim: WorkDim): boolean {
  switch (dim) {
    case "work":
      return s.hasProfession && s.skillsCount > 0;
    case "availability":
      return s.availabilitySet;
    case "location":
      return s.locationSet;
    case "pay":
      return s.paySet;
    case "evidence":
      return s.evidenceCount !== null && s.evidenceCount > 0;
  }
}

/** A dimension whose read did not answer is neither clear nor missing. */
function isKnown(s: WorkCardSignals, dim: WorkDim): boolean {
  return !(dim === "evidence" && s.evidenceCount === null);
}

export function deriveWorkCardState(
  s: WorkCardSignals,
  nowMs: number,
): WorkCardDerived {
  const clear = ORDER.filter((d) => isKnown(s, d) && isSet(s, d));
  const missing = ORDER.filter((d) => isKnown(s, d) && !isSet(s, d));

  // EVIDENCE FIRST: no recorded work yet → the first work entry leads, and the
  // human-path dimension it displaced stays reachable as `secondary`.
  // Otherwise the single best next action is the first unmet dimension in
  // human-path order; when all five are set, keep the record growing.
  const firstMissing = missing[0];
  let next: WorkCardNext;
  let secondary: WorkCardNext | null = null;
  if (isKnown(s, "evidence") && !isSet(s, "evidence")) {
    next = { dim: "evidence", href: HREF.evidence, whyKey: WHY_EVIDENCE_FIRST };
    const displaced = missing.find((d) => d !== "evidence");
    secondary = displaced
      ? { dim: displaced, href: HREF[displaced], whyKey: WHY[displaced] }
      : null;
  } else if (firstMissing) {
    next = { dim: firstMissing, href: HREF[firstMissing], whyKey: WHY[firstMissing] };
  } else {
    // "Complete" only when the evidence count was actually read: an unread
    // count keeps the plain evidence line, never "your card is complete".
    next = {
      dim: "evidence",
      href: "/dashboard/journal",
      whyKey: isKnown(s, "evidence") ? "why.complete" : WHY.evidence,
    };
  }

  // "new" = nothing meaningful saved yet → show the guided path once. After ANY
  // saved dimension we are in continuity (returning/stale), never re-running the
  // full questionnaire.
  const startedCount = (["work", "availability", "location", "pay"] as WorkDim[])
    .filter((d) => isSet(s, d)).length;
  const isNew = startedCount === 0;

  // "stale" = a time-sensitive dimension is set AND the card was confirmed long
  // ago. Never for a new card; never restarts onboarding.
  const staleDims = TIME_SENSITIVE.filter((d) => isSet(s, d));
  const isStale =
    !isNew &&
    staleDims.length > 0 &&
    s.confirmedAtMs !== null &&
    nowMs - s.confirmedAtMs > STALE_MS;

  const state: WorkCardState = isNew
    ? "new"
    : isStale
      ? "stale"
      : "returning";

  return { state, clear, missing, next, secondary, staleDims };
}

/**
 * An EXPLICIT clear of the preferred-countries list: the person had saved
 * countries and now submits the field blank. A field that was empty and stays
 * empty is "not touched" (keep), never a clear — the RPC coalesces null, so
 * only the explicit `[]` (carried by the `preferred_countries_clear` flag the
 * action already honours, W6) can remove a stored value. Preferences must be
 * removable: they are search filters, not profile facts.
 */
export function preferredCountriesCleared(
  saved: readonly string[],
  typed: string,
): boolean {
  return saved.length > 0 && typed.trim() === "";
}

/** The list the save keeps at most (`normalizeCountryList`). */
export const MAX_PREFERRED_COUNTRIES = 12;
