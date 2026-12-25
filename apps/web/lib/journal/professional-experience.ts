import {
  capacityOf,
  deriveHoursLedger,
  type ConfidenceWeights,
  type HoursLedger,
  type HoursState,
  type LineStateSplit,
  type SkillLink,
} from "@/lib/journal/hours-ledger";
import type {
  JournalAllTimeLine,
  WorkIntelligence,
  WorkIntelligenceOrganizationPeriodRecord,
  WorkIntelligenceOrganizationRecord,
} from "@/lib/journal/work-intelligence";
import { isPlannedDay, periodExtendsBeyondHistory } from "@/lib/journal/organization-all-time";
import { isValidIsoDate } from "@/lib/journal/work-date";
import { innerPeriodBound } from "@/lib/organization-evidence/business-history";

/**
 * ONE PERSON = ONE CONTINUOUS PROFESSIONAL HISTORY (owner decision 0025,
 * 2026-10-17). Pure: no IO, no clock, no i18n.
 *
 * Until this module the product kept three readings of a person's work apart
 * and refused to add them: the journal (their own entries), the organization
 * ledger (day records and imported period records about them) and the
 * organizations they lead (ownership / management, no hours). The owner saw
 * "25.6 h in the journal" and "800 h in organization history" and no
 * figure that said what their professional experience adds up to.
 *
 * This reading answers that with ONE total and keeps every provenance apart
 * inside it. Rules, pinned by professional-experience.test.ts:
 *
 *  1. EVERY WORK HOUR ONCE. A journal entry counts once (the canonical
 *     work-time rule). An organization day record that describes a live
 *     journal entry (`journalEntryId`) is the SAME work — listed, not added.
 *     A period record whose span holds a same-organization day record may be
 *     a summary of those days — listed, not added (the pinned all-time rule
 *     of organization-all-time.ts). Journal hours on days inside a counted
 *     same-organization period are listed as "within the organization's
 *     period" and not added: the organization's figure stands, the person's
 *     entries stay the detail. Nothing is hidden: every line says whether it
 *     was counted and why not.
 *  2. NO INVENTED DAYS. A period record keeps its span and its one figure;
 *     it is never spread over days, weeks or months.
 *  3. PROVENANCE STAYS VISIBLE. Every line names its source (journal /
 *     organization day records / organization period record) and its
 *     evidence level (own record / manager-confirmed / organization-reported).
 *     A confirmation state never hides experience: recorded work counts, and
 *     the confirmed part is a sub-figure of it.
 *  4. ROLES ARE EXPERIENCE WITHOUT HOURS. Ownership, management and every
 *     other relationship to an organization is part of the person's history
 *     (a director without a roster row still led the company). A role carries
 *     the organization's stated business periods (an earlier trading name of
 *     the same business) but NEVER hours: the organization's project hours
 *     are its people's work, never the leader's personal hours (owner rule
 *     2026-10-17 §5).
 *  5. UNKNOWN ≠ ZERO. A journal that could not be read makes `hours` null;
 *     an organization ledger that could not be read sets
 *     `organizationUnknown` and adds nothing. Neither renders as "no work".
 *  6. NO SCORE, NO RANK. Hours and spans, as recorded.
 *  7. ONE HOURS LEDGER (owner order 2026-10-24). The total is the ledger's
 *     total (`hours-ledger.ts`): states (actual / reported / estimated /
 *     confirmed), confidence, the overlap-capacity check and the skill split
 *     are read over these same lines, never over a second ledger.
 *  9. SAME DAY IS NOT THE SAME WORK (owner 2026-12-05). A person can do
 *     several different jobs on one day in one organization. An organization
 *     day record and the person's journal on the same day and organization
 *     are CLASSIFIED, never assumed duplicates (`SameDayClass`): an explicit
 *     link is the same work (rule 1); clock spans on both sides decide
 *     overlap; the same project with a similar duration is PROBABLY the same
 *     work (listed, not added); a different named project is complementary
 *     (both counted); anything else is UNCERTAIN — both stay counted and the
 *     hours that may be the same work are carried as `mayOverlapHours`, so a
 *     surface shows the total as a RANGE (`hours.range`), never as a falsely
 *     precise figure. Personal-context journal days beside a counted
 *     organization record add to the same range; nothing is re-attributed.
 *     No source row is deleted, moved or relabelled.
 * 10. LEARNING, WORK AND OTHER PROFESSIONAL ACTIVITY APART (owner
 *     2026-12-05). Every line carries its `activityCategory` (from the
 *     relationship of its context or the record's own activity kind);
 *     `hours.byCategory` keeps the three apart. Their sum is professional
 *     activity time — never "work hours".
 *  8. PERFORMER AT THE TIME BY DATE. A record no source label places is
 *     placed in a stated EARLIER LEGAL ENTITY (sold / succeeded — never a
 *     former name) when its whole span lies inside that entity's DATED
 *     period (the bounds' precision respected: only a record certainly
 *     inside is placed). An undated period places nothing by date — UNKNOWN
 *     is never guessed.
 */

/** An earlier business period the organization states about itself
 *  (`organization_history_periods`): continuity of the SAME business history
 *  under another name. Not a legal-identity claim. */
export type ExperienceBusinessPeriod = {
  readonly id: string;
  readonly label: string;
  /** ISO day or null = not documented (never open-ended). */
  readonly from: string | null;
  readonly to: string | null;
  readonly basis: string;
  readonly legalEntityRelation: string;
  /** The legal entity as then named (null = the period label stands for it). */
  readonly legalEntityLabel: string | null;
  /** The source labels (sheet names) that place a record in this period. */
  readonly sourceLabels: readonly string[];
  /** How precisely each bound is known (absent = to the day, as stated). */
  readonly fromPrecision?: "day" | "month" | "year" | null;
  readonly toPrecision?: "day" | "month" | "year" | null;
};

/** The legal-entity relations under which an earlier period's label is a
 *  FORMER NAME of the same organization — the organization then carries ONE
 *  identity with a name history ("X, formerly Y"). `not_asserted`,
 *  `successor` and `sold_and_continued_by_new_entity` are continuity of the
 *  business history, not of the legal person, and never rename anything. */
export const FORMER_NAME_RELATIONS: ReadonlySet<string> = new Set(["renamed", "same_entity"]);

/** The former names an organization's live period statements establish. */
export function formerNamesOf(periods: readonly ExperienceBusinessPeriod[]): string[] {
  const out: string[] = [];
  for (const p of periods) {
    if (!FORMER_NAME_RELATIONS.has(p.legalEntityRelation)) continue;
    const name = p.label.trim();
    if (name && !out.includes(name)) out.push(name);
  }
  return out;
}

const normLabel = (s: string | null | undefined) => (s ?? "").normalize("NFKC").trim().toLocaleLowerCase();

/** The stated period a record's source label belongs to, or null. */
export function periodFor(
  sourceLabel: string | null | undefined,
  periods: readonly ExperienceBusinessPeriod[],
): ExperienceBusinessPeriod | null {
  const key = normLabel(sourceLabel);
  if (!key) return null;
  return periods.find((p) => p.sourceLabels.some((l) => normLabel(l) === key)) ?? null;
}

/** The ONE stated dated period whose span certainly holds [from, to], or
 *  null. A period with an unknown bound places nothing by date; when two
 *  dated periods hold the span (overlapping statements) none is chosen — the
 *  record stays with the organization that administers it. */
export function periodForDates(
  from: string | null,
  to: string | null,
  periods: readonly ExperienceBusinessPeriod[],
): ExperienceBusinessPeriod | null {
  if (!from || !to) return null;
  const holding = periods.filter((p) => {
    if (!p.from || !p.to) return false;
    const a = innerPeriodBound(p.from, p.fromPrecision, "start");
    const b = innerPeriodBound(p.to, p.toPrecision, "end");
    return a <= b && from >= a && to <= b;
  });
  return holding.length === 1 ? holding[0] : null;
}

/** The stated period LABEL a record's source label belongs to, or null. */
export function periodLabelFor(
  sourceLabel: string | null | undefined,
  periods: readonly ExperienceBusinessPeriod[],
): string | null {
  const key = normLabel(sourceLabel);
  if (!key) return null;
  for (const p of periods) {
    if (p.sourceLabels.some((l) => normLabel(l) === key)) return p.label;
  }
  return null;
}

/**
 * One relationship the person has or had with an organization: a job, a
 * placement, ownership, management. The membership spine as the profile and
 * the Living CV already read it (`engagement_contexts`, and for leadership
 * the governing membership). Carries NO hours of its own.
 */
export type ExperienceRelationship = {
  /** Stable identity of an ended membership period, never an engagement or permission. */
  readonly leadershipEpisodeId?: string;
  /** `engagement_contexts.id` when the relationship is an engagement row;
   *  null for a governing membership that has no engagement row. */
  readonly engagementContextId: string | null;
  readonly organizationId: string | null;
  readonly organizationName: string | null;
  /** Canonical relationship slug: employee / owner / manager / freelancer … */
  readonly relationship: string;
  readonly title: string | null;
  readonly startedAt: string | null;
  readonly endedAt: string | null;
  readonly current: boolean;
  readonly source: "engagement" | "membership";
  readonly businessPeriods: readonly ExperienceBusinessPeriod[];
  /** The engagement row's own country (ISO code), when it records one; a
   *  membership carries none. Optional: the hour model never reads it. */
  readonly countryCode?: string | null;
};

export type ExperienceHourSource = "journal" | "organization_day" | "organization_period";

export type ExperienceEvidence = "own_record" | "manager_confirmed" | "organization_reported";

/** How a line was placed in a stated business period. */
export type ExperiencePeriodPlacement = "source_label" | "date_within_period";

export type ExperienceNotCountedReason =
  | "describes_journal_entry"
  | "period_spans_day_records"
  | "journal_within_organization_period"
  /** Same organization, day and project as the person's journal, with a
   *  similar duration and no clock times: probably the same work described
   *  twice. Listed beside the journal, not added. */
  | "probable_same_work"
  /** The record's clock span lies inside the journal's clock spans of the
   *  same organization and day: the same time, already counted. */
  | "same_time_as_journal";

/** What an organization day record is to the person's journal on the same
 *  day and organization (owner 2026-12-05). */
export type SameDayClass =
  /** No journal hours of that organization on that day. */
  | "independent"
  /** The organization linked the record to the journal entry (rule 1). */
  | "linked_duplicate"
  /** Same project, similar duration, no clock times. Not added. */
  | "probable_duplicate"
  /** Clock spans: the record's time lies inside the journal's. Not added. */
  | "same_time"
  /** Clock spans overlap in part: the overlap may be counted twice. */
  | "overlapping_interval"
  /** Different named project, or clock spans that do not meet: different
   *  work on the same day. Both counted. */
  | "complementary"
  /** Not enough to tell: both counted, the possible overlap carried as a
   *  range (`mayOverlapHours`). */
  | "uncertain";

/** Learning (education / practice), work, or other professional activity
 *  (volunteering). Kept apart (owner 2026-12-05). */
export type ActivityCategory = "learning" | "work" | "other";

/** Relationships (`relationship_types`) whose time is learning: category
 *  `education` (student, intern). */
export const LEARNING_RELATIONSHIPS: ReadonlySet<string> = new Set(["student", "intern"]);
/** Relationships whose time is other professional activity, not work. What an
 *  owner or a manager writes in their own journal is their work (P5): only the
 *  relationship itself can say that the time was given as volunteering. */
export const OTHER_ACTIVITY_RELATIONSHIPS: ReadonlySet<string> = new Set(["volunteer"]);
/** Imported records' own activity kinds that are learning. */
export const LEARNING_ACTIVITY_KINDS: ReadonlySet<string> = new Set([
  "training",
  "study",
  "practice",
  "placement",
  "apprenticeship",
  "assessment",
]);
/** Imported records' own activity kinds that are other professional activity. */
export const OTHER_ACTIVITY_KINDS: ReadonlySet<string> = new Set(["volunteering", "other"]);

/** The category of a journal context by its relationship. No relationship
 *  read (a personal context) = the Work Journal's own record of work. */
export function activityCategoryOfRelationship(slug: string | null | undefined): ActivityCategory {
  if (slug && LEARNING_RELATIONSHIPS.has(slug)) return "learning";
  if (slug && OTHER_ACTIVITY_RELATIONSHIPS.has(slug)) return "other";
  return "work";
}

/** The category of an organization record by its own activity kind; a
 *  timesheet line (no kind) records work. */
export function activityCategoryOfKind(kind: string | null | undefined): ActivityCategory {
  if (kind && LEARNING_ACTIVITY_KINDS.has(kind)) return "learning";
  if (kind && OTHER_ACTIVITY_KINDS.has(kind)) return "other";
  return "work";
}

/** Two durations are "similar" when they differ by at most half an hour or
 *  a fifth of the larger one. A classification threshold only: it decides
 *  whether a same-project pair is listed as probably the same work, never a
 *  figure. */
export const SIMILAR_DURATION_ABS_HOURS = 0.5;
export const SIMILAR_DURATION_SHARE = 0.2;
export function similarDuration(a: number, b: number): boolean {
  return Math.abs(a - b) <= Math.max(SIMILAR_DURATION_ABS_HOURS, SIMILAR_DURATION_SHARE * Math.max(a, b)) + 1e-9;
}

/** Minutes of "HH:MM"; null when malformed. */
function clockMinutes(s: string): number | null {
  const m = /^(\d{2}):(\d{2})$/.exec(s.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h <= 24 && min < 60 ? h * 60 + min : null;
}
/** [start, end) in minutes of the day; an end before the start runs past
 *  midnight. null when malformed or empty. */
function clockInterval(c: { readonly start: string; readonly end: string }): [number, number] | null {
  const a = clockMinutes(c.start);
  let b = clockMinutes(c.end);
  if (a === null || b === null) return null;
  if (b <= a) b += 24 * 60;
  return b > a ? [a, b] : null;
}
/** Hours two sets of clock spans share. */
export function clockOverlapHours(
  xs: readonly { readonly start: string; readonly end: string }[],
  ys: readonly { readonly start: string; readonly end: string }[],
): number {
  let minutes = 0;
  for (const x of xs) {
    const a = clockInterval(x);
    if (!a) continue;
    for (const y of ys) {
      const b = clockInterval(y);
      if (!b) continue;
      minutes += Math.max(0, Math.min(a[1], b[1]) - Math.max(a[0], b[0]));
    }
  }
  return minutes / 60;
}

/** One line of the person's experience: a figure, where it came from, and
 *  whether the total holds it. */
export type ExperienceHourLine = {
  readonly key: string;
  readonly source: ExperienceHourSource;
  readonly evidence: ExperienceEvidence;
  readonly organizationId: string | null;
  readonly organizationName: string | null;
  readonly engagementContextId: string | null;
  readonly projectId: string | null;
  readonly projectName: string | null;
  readonly place: string | null;
  /** Free text the source gave for the work (a context cell, a title). */
  readonly label: string | null;
  /** The stated business period the record belongs to (resolved from its
   *  source label against the organization's period statements the viewer
   *  can read); null = not placed / no statements readable. */
  readonly periodLabel: string | null;
  readonly from: string | null;
  readonly to: string | null;
  readonly hours: number;
  /** Of `hours`, confirmed by a manager (journal lines only; 0 elsewhere). */
  readonly confirmedHours: number;
  readonly records: number;
  /** Of `records`, those another line lists too: one record can be partly
   *  the journal's work and partly more work. Absent = none. */
  readonly repeatedRecords?: number;
  readonly counted: boolean;
  readonly notCountedReason: ExperienceNotCountedReason | null;
  /** Period lines: how the span came to be (`source` | `human_choice` | `derived`). */
  readonly spanProvenance: "source" | "human_choice" | "derived" | null;
  /** How `periodLabel` was resolved (absent / null = not placed). */
  readonly periodPlacement?: ExperiencePeriodPlacement | null;
  /** Organization lines: of `hours`, attested by someone other than the
   *  person (employer, client, verifier) — the confirmed part. */
  readonly attestedHours?: number;
  /** Organization lines: of `hours`, attested by the person themselves —
   *  recorded as such, never a confirmation. */
  readonly selfAttestedHours?: number;
  /** Counted organization period lines: the person's own journal hours on the
   *  days this period covers (left out of the ledger because the period holds
   *  them); absent = none. Where periods overlap, a day fills them one after
   *  another, so no hour is held by two and none beyond a period's figure. */
  readonly journalInside?: { readonly hours: number; readonly confirmedHours: number };
  /** Organization period lines: the figure's stated basis
   *  (`derived.hoursBasis`, written by a correction); absent = not stated. */
  readonly hoursBasis?: { readonly value: string; readonly method: string | null; readonly note: string | null } | null;
  /** Somebody with standing contests (part of) the line right now. */
  readonly contested?: boolean;
  /** Learning, work or other professional activity (owner 2026-12-05). */
  readonly activityCategory: ActivityCategory;
  /** Organization day lines: what the records are to the journal of the
   *  same day and organization. null on journal and period lines. */
  readonly sameDay: SameDayClass | null;
  /** Of `hours` (counted lines only), the part that MAY be the same work as
   *  another counted line — the width of the total's range. 0 = none. */
  readonly mayOverlapHours: number;
};

export type ExperienceRole = Pick<
  ExperienceRelationship,
  "relationship" | "title" | "startedAt" | "endedAt" | "current" | "source" | "engagementContextId"
> & {
  /** True when the role is PROJECTED onto an earlier legal entity from the
   *  owner's role in the continuing organization, by the organization's own
   *  period statement — said as such, dated by the period. */
  readonly derived?: boolean;
};

export type ExperienceOrganization = {
  readonly key: string;
  /** `organization` = an organization on the platform; `earlier_legal_entity`
   *  = a separate legal entity the continuing organization states a period
   *  for (sold / succeeded / not asserted), with the work done under it and
   *  the leadership stated for it; `personal` = organization-less records. */
  readonly kind: "organization" | "earlier_legal_entity" | "personal";
  /** The organization that holds (administers) the records: for an earlier
   *  legal entity this is the CONTINUING organization's id — the records
   *  never move. null = the person's own, organization-less records. */
  readonly organizationId: string | null;
  /** The name shown for the row: the organization, or the earlier legal
   *  entity as then named. */
  readonly organizationName: string | null;
  readonly legalEntityLabel: string | null;
  readonly legalEntityRelation: string | null;
  readonly basis: string | null;
  readonly periodId: string | null;
  /** Earlier-entity rows: who administers the records today. */
  readonly administeredBy: { readonly organizationId: string; readonly organizationName: string | null } | null;
  /** Organization rows: the earlier legal entities it continues. */
  readonly earlierEntities: readonly { readonly periodId: string; readonly label: string }[];
  readonly roles: readonly ExperienceRole[];
  readonly businessPeriods: readonly ExperienceBusinessPeriod[];
  /** Earlier names of the SAME legal entity (`FORMER_NAME_RELATIONS`). */
  readonly formerNames: readonly string[];
  /** Counted organization hours per stated business period (by the records'
   *  source labels); records no statement places are under `null`. */
  readonly byPeriod: readonly { readonly periodLabel: string | null; readonly hours: number; readonly records: number }[];
  readonly journalHours: number;
  readonly journalConfirmedHours: number;
  readonly organizationHours: number;
  readonly notCountedHours: number;
  /** Hours of this row the overlap-capacity check took from estimates. */
  readonly capacityExcessHours: number;
  /** journalHours + organizationHours − capacityExcessHours — counted lines only. */
  readonly totalHours: number;
  /** `totalHours` by ledger state (actual / reported / estimated / confirmed). */
  readonly byState: Readonly<Record<HoursState, number>>;
  readonly entries: number;
  readonly records: number;
  readonly from: string | null;
  readonly to: string | null;
};

export type ExperienceProject = {
  readonly key: string;
  readonly projectId: string;
  readonly projectName: string | null;
  readonly organizationId: string | null;
  readonly organizationName: string | null;
  readonly journalHours: number;
  readonly organizationHours: number;
  /** The person's own hours here that an organization's period already holds:
   *  shown with the project, never in a total. */
  readonly listedApartHours: number;
  /** Hours of this project the overlap-capacity check took from estimates. */
  readonly capacityExcessHours: number;
  /** journalHours + organizationHours − capacityExcessHours. */
  readonly totalHours: number;
  /** Counted hours by ledger state. */
  readonly byState: Readonly<Record<HoursState, number>>;
  readonly from: string | null;
  readonly to: string | null;
};

export type ProfessionalExperienceHours = {
  /** Every counted line, once. */
  readonly total: number;
  readonly journal: number;
  readonly journalConfirmed: number;
  readonly organizationDays: number;
  readonly organizationPeriods: number;
  /** Hours listed but not added (overlaps, same work described twice). */
  readonly notCounted: number;
  /** Hours the overlap-capacity check took from estimated / reported lines
   *  (`hours-ledger.ts`); already out of `total`, itemised in `ledger`. */
  readonly capacityExcess: number;
  /** The organization ledger could not be read: the total holds the journal
   *  only and says so. */
  readonly organizationUnknown: boolean;
  /** Counted hours (after the capacity check) by activity category. The
   *  three add up to `total`; `total` is professional activity time, never
   *  "work hours" (owner 2026-12-05). */
  readonly byCategory: Readonly<Record<ActivityCategory, number>>;
  /** Hours inside `total` that may be the same work recorded twice (same
   *  day, not enough to tell — `SameDayClass` "uncertain" / overlapping
   *  clock spans, and personal journal days beside a counted organization
   *  record). 0 = the total is as precise as its sources. */
  readonly mayOverlap: number;
  /** The total as a range when `mayOverlap` > 0: `min` counts the uncertain
   *  hours once, `max` (= `total`) counts both records. Both on the capped
   *  basis (`min` passes the same capacity check, never above `total`);
   *  `mayOverlap` = `max - min`. null = precise. */
  readonly range: { readonly min: number; readonly max: number } | null;
};

/** Work an organization recorded about the person with NO stated duration,
 *  grouped per organization and stated period (SEP-7: unknown, never zero).
 *  Shown as "duration to be confirmed"; never a line, never in `hours`,
 *  never in the ledger — decision 0025 totals are unchanged by it. */
export type ExperienceDurationPending = {
  readonly key: string;
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly periodLabel: string | null;
  readonly records: number;
  /** Distinct recorded work days (day records only). */
  readonly days: number;
  /** Earliest / latest day the records cover (day or span), or null. */
  readonly from: string | null;
  readonly to: string | null;
  /** Records with no usable date at all (counted in `records`). */
  readonly undated: number;
  /** The records themselves, latest first; the undated last. Only for the
   *  person's own CV screen (`pendingRecords`); absent everywhere else. */
  readonly items?: readonly {
    readonly id: string;
    readonly from: string | null;
    readonly to: string | null;
    readonly project: string | null;
    readonly place: string | null;
  }[];
};

export type ProfessionalExperience = {
  /** null = the journal could not be read (UNKNOWN, never zero). */
  readonly hours: ProfessionalExperienceHours | null;
  readonly from: string | null;
  readonly to: string | null;
  readonly lines: readonly ExperienceHourLine[];
  readonly organizations: readonly ExperienceOrganization[];
  readonly projects: readonly ExperienceProject[];
  /** Every relationship, with or without hours — leadership included. */
  readonly roles: readonly ExperienceRelationship[];
  /** The ONE hours ledger over these lines: states, confidence, capacity,
   *  skill split. `ledger.total === hours.total` whenever `hours` is known. */
  readonly ledger: HoursLedger;
  /** Recorded work whose duration is not stated yet — beside the lines,
   *  added to nothing. Empty when the organization ledger is unknown. */
  readonly durationPending: readonly ExperienceDurationPending[];
};

const round2 = (n: number) => Math.round(n * 100) / 100;

/** The line's records that no earlier line already lists. */
const ownRecords = (l: ExperienceHourLine) => l.records - (l.repeatedRecords ?? 0);

const zeroStates = (): Record<HoursState, number> => ({ actual: 0, reported: 0, estimated: 0, confirmed: 0 });
const roundStates = (s: Readonly<Record<HoursState, number>>): Record<HoursState, number> => ({
  actual: round2(s.actual),
  reported: round2(s.reported),
  estimated: round2(s.estimated),
  confirmed: round2(s.confirmed),
});

const PERSONAL_KEY = "personal";

type OrgRef = { readonly organizationId: string | null; readonly organizationName: string | null };

function minDay(a: string | null, b: string | null): string | null {
  if (a === null) return b;
  if (b === null) return a;
  return a < b ? a : b;
}
function maxDay(a: string | null, b: string | null): string | null {
  if (a === null) return b;
  if (b === null) return a;
  return a > b ? a : b;
}

/** Allocation approvals live on the timesheet row; imported records carry proof. */
function attestationOf(
  record: WorkIntelligenceOrganizationRecord | WorkIntelligenceOrganizationPeriodRecord,
): { independent: boolean; self: boolean; contested: boolean } {
  const approved = "status" in record && record.status === "approved";
  const proof = record.context?.proof;
  if (!proof) return { independent: approved, self: false, contested: false };
  const independent =
    approved ||
    proof.attestedByRole !== null ||
    proof.concepts.includes("INDEPENDENTLY_VERIFIED") ||
    proof.concepts.includes("EMPLOYER_CONFIRMED") ||
    proof.concepts.includes("CLIENT_ACCEPTED");
  return { independent, self: !independent && proof.concepts.includes("SELF_DECLARED"), contested: proof.contested };
}

function recordLabel(r: WorkIntelligenceOrganizationRecord | WorkIntelligenceOrganizationPeriodRecord): string | null {
  const c = r.context;
  if (!c) return null;
  return c.project?.name ?? c.place?.name ?? null;
}

const EPS_H = 1e-9;
/** The pool key of journal hours that name no project. */
const UNPROJECTED = "";
/** Same-day classes whose hours the total holds. */
const COUNTED_CLASSES: ReadonlySet<SameDayClass> = new Set<SameDayClass>([
  "independent",
  "complementary",
  "uncertain",
  "overlapping_interval",
]);

/** The person's journal hours of one organization and day, consumed as
 *  organization records are matched to them: each journal hour (and each
 *  minute of its clock spans) can be matched to one record at most. */
class JournalPool {
  private readonly hoursBy = new Map<string, number>();
  private intervals: [number, number][] | null;

  constructor(
    byProject: ReadonlyMap<string, number>,
    unprojected: number,
    spans: readonly { readonly start: string; readonly end: string }[] | null,
  ) {
    for (const [p, h] of byProject) this.hoursBy.set(p, h);
    this.hoursBy.set(UNPROJECTED, (this.hoursBy.get(UNPROJECTED) ?? 0) + unprojected);
    const raw = (spans ?? [])
      .map((s) => clockInterval(s))
      .filter((x): x is [number, number] => x !== null)
      .sort((x, y) => x[0] - y[0]);
    // Union: two entries stating the same time are one stretch of time.
    const merged: [number, number][] = [];
    for (const [a, b] of raw) {
      const last = merged[merged.length - 1];
      if (last && a <= last[1]) last[1] = Math.max(last[1], b);
      else merged.push([a, b]);
    }
    this.intervals = merged.length > 0 ? merged : null;
  }

  hasSpans(): boolean {
    return this.intervals !== null;
  }

  /** Unmatched journal hours under one pool key. */
  left(key: string): number {
    return this.hoursBy.get(key) ?? 0;
  }

  /** The record's own project first, then unprojected hours, then the
   *  other projects (sorted: deterministic). */
  anyOrder(project: string | null): string[] {
    const others = [...this.hoursBy.keys()].filter((k) => k !== UNPROJECTED && k !== project).sort();
    return project ? [project, UNPROJECTED, ...others] : [UNPROJECTED, ...others];
  }

  /** Takes up to `amount` unmatched hours from the keys in order; returns
   *  what it took. */
  take(amount: number, order: readonly string[]): number {
    let need = amount;
    let got = 0;
    for (const k of order) {
      if (need <= EPS_H) break;
      const h = this.hoursBy.get(k) ?? 0;
      const t = Math.min(h, need);
      if (t > 0) {
        this.hoursBy.set(k, h - t);
        need -= t;
        got += t;
      }
    }
    return got;
  }

  /** Hours of `clock` inside the journal's not yet matched clock spans;
   *  those minutes are matched and removed. With `within`, only the part
   *  of `clock` inside `within` (a linked entry's own span). */
  takeTime(
    clock: { readonly start: string; readonly end: string },
    within?: { readonly start: string; readonly end: string },
  ): number {
    if (!this.intervals) return 0;
    let x = clockInterval(clock);
    if (!x) return 0;
    if (within) {
      const w = clockInterval(within);
      if (!w) return 0;
      x = [Math.max(x[0], w[0]), Math.min(x[1], w[1])];
      if (x[1] <= x[0]) return 0;
    }
    let minutes = 0;
    const next: [number, number][] = [];
    for (const [a, b] of this.intervals) {
      const s = Math.max(a, x[0]);
      const e = Math.min(b, x[1]);
      if (e <= s) {
        next.push([a, b]);
        continue;
      }
      minutes += e - s;
      if (a < s) next.push([a, s]);
      if (e < b) next.push([e, b]);
    }
    this.intervals = next;
    return minutes / 60;
  }
}

type OverlapRequest = {
  from: string;
  to: string;
  project: string | null;
  organizationDay: string | null;
  hours: number;
  organizationHours: number;
};

type JournalBucket = {
  hours: number;
  left: number;
  personal: boolean;
  assigned: Map<OverlapRequest, number>;
};

// Half-open ranges in the sorted list of actual personal journal days.
type DayRange = [number, number];
type SearchedDays = Map<string | null, DayRange[]>;

/** Unvisited portions of [from, to); optionally remember this search in
 *  sorted, disjoint ranges. One full-span search costs one stored range. */
function unsearched(ranges: DayRange[], from: number, to: number, remember: boolean): DayRange[] {
  if (from >= to) return [];
  let first = 0;
  while (first < ranges.length && ranges[first][1] < from) first++;
  let end = first;
  let cursor = from;
  const gaps: DayRange[] = [];
  while (end < ranges.length && ranges[end][0] <= to) {
    const [lo, hi] = ranges[end++];
    if (cursor < lo) gaps.push([cursor, lo]);
    cursor = Math.max(cursor, hi);
  }
  if (cursor < to) gaps.push([cursor, to]);
  if (remember && gaps.length) {
    const lo = end > first ? Math.min(from, ranges[first][0]) : from;
    ranges.splice(first, end - first, [lo, Math.max(to, cursor)]);
  }
  return gaps;
}

function dayIndex(days: readonly string[], target: string, after = false): number {
  let lo = 0;
  let hi = days.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (days[mid] < target || (after && days[mid] === target)) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Match possible overlaps after explicit links, clock spans and probable
 *  duplicates have taken their journal hours. A day record can match both
 *  personal hours and its own organization's hours; a period can match only
 *  personal hours in its span. Only actual assignments are stored. */
class JournalOverlap {
  private readonly personal = new Map<string, Map<string, JournalBucket>>();
  private readonly organizations = new Map<string, Map<string, JournalBucket>>();
  private personalDays: string[] | null = null;
  private readonly directJumps = new Map<string | null, Map<number, number>>();
  private freeHours = 0;
  private readonly closedBuckets = new Set<JournalBucket>();
  private readonly closedDays: SearchedDays = new Map();

  addPersonal(day: string, project: string, hours: number): void {
    this.personalDays = null;
    this.directJumps.clear();
    this.add(this.personal, day, project, hours);
  }

  addOrganization(organizationDay: string, project: string, hours: number): void {
    this.add(this.organizations, organizationDay, project, hours);
  }

  private add(groups: Map<string, Map<string, JournalBucket>>, day: string, project: string, hours: number): void {
    if (hours <= EPS_H) return;
    const projects = groups.get(day) ?? new Map<string, JournalBucket>();
    const bucket = projects.get(project) ?? { hours: 0, left: 0, personal: groups === this.personal, assigned: new Map() };
    bucket.hours += hours;
    bucket.left += hours;
    projects.set(project, bucket);
    groups.set(day, projects);
    this.freeHours += hours;
  }

  matchedFraction(day: string, project: string): number {
    const bucket = this.personal.get(day)?.get(project);
    return bucket ? (bucket.hours - bucket.left) / bucket.hours : 0;
  }

  private *projects(buckets: Map<string, JournalBucket> | undefined, project: string | null): Generator<JournalBucket> {
    if (!buckets) return;
    if (project === null && buckets.size === 1) {
      yield* buckets.values();
      return;
    }
    const keys = project === null ? [...buckets.keys()].sort() : [project, UNPROJECTED];
    for (const key of keys) {
      const bucket = buckets.get(key);
      if (bucket) yield bucket;
    }
  }

  /** Reassignments exchange equal hours in occupied buckets. Once a run
   *  of days has no free hours for this project constraint it stays full. */
  private firstDirectDay(days: readonly string[], project: string | null, first: number, end: number): number {
    const jumps = this.directJumps.get(project) ?? new Map<number, number>();
    let i = first;
    while (i < end) {
      const after = jumps.get(i);
      if (after !== undefined) {
        i = after;
        continue;
      }
      const buckets = this.personal.get(days[i])!;
      const free = project === null
        ? [...buckets.values()].some((bucket) => bucket.left > EPS_H)
        : (buckets.get(project)?.left ?? 0) > EPS_H || (buckets.get(UNPROJECTED)?.left ?? 0) > EPS_H;
      if (free) break;
      i++;
    }
    if (i > first) {
      jumps.set(first, i);
      this.directJumps.set(project, jumps);
    }
    return i;
  }

  private *eligible(r: OverlapRequest, directOnly = false, searched?: SearchedDays): Generator<JournalBucket> {
    if (r.organizationDay !== null) yield* this.projects(this.organizations.get(r.organizationDay), r.project);
    if (r.from === r.to) {
      yield* this.projects(this.personal.get(r.from), r.project);
    } else {
      this.personalDays ??= [...this.personal.keys()].sort();
      const first = dayIndex(this.personalDays, r.from);
      const end = dayIndex(this.personalDays, r.to, true);
      const closed = this.closedDays.get(r.project) ?? [];
      const visited = searched ? (searched.get(r.project) ?? [...closed]) : closed;
      if (searched) searched.set(r.project, visited);
      // A search without a project constraint also covered every named
      // project's candidates on those days.
      const allProjects = r.project === null ? [] : (searched?.get(null) ?? this.closedDays.get(null) ?? []);
      for (const [lo, hi] of unsearched(allProjects, first, end, false)) {
        for (const [a, b] of unsearched(visited, lo, hi, searched !== undefined)) {
          for (let i = a; i < b; i++) {
            if (directOnly) i = this.firstDirectDay(this.personalDays, r.project, i, b);
            if (i >= b) break;
            yield* this.projects(this.personal.get(this.personalDays[i]), r.project);
          }
        }
      }
    }
  }

  private assign(bucket: JournalBucket, request: OverlapRequest, hours: number): void {
    const share = (bucket.assigned.get(request) ?? 0) + hours;
    if (share <= EPS_H) bucket.assigned.delete(request);
    else bucket.assigned.set(request, share);
    bucket.left -= hours;
    if (!bucket.personal) request.organizationHours += hours;
  }

  /** Find a free bucket through a chain of reassignments. Each earlier
   *  request gains exactly the hours it releases at the next step. */
  private augment(start: OverlapRequest, limit: number): number {
    type Step = { request: OverlapRequest; limit: number; previous: { step: Step; bucket: JournalBucket } | null };
    const queue: Step[] = [{ request: start, limit, previous: null }];
    const seenRequests = new Set([start]);
    const seenBuckets = new Set<JournalBucket>();
    const searched: SearchedDays = new Map();
    for (let i = 0; i < queue.length; i++) {
      const step = queue[i];
      for (const bucket of this.eligible(step.request, false, searched)) {
        if (this.closedBuckets.has(bucket) || seenBuckets.has(bucket)) continue;
        seenBuckets.add(bucket);
        if (bucket.left > EPS_H) {
          const hours = Math.min(bucket.left, step.limit);
          let current = step;
          this.assign(bucket, current.request, hours);
          while (current.previous) {
            const previous = current.previous;
            this.assign(previous.bucket, current.request, -hours);
            this.assign(previous.bucket, previous.step.request, hours);
            current = previous.step;
          }
          return hours;
        }
        for (const [request, share] of bucket.assigned) {
          if (seenRequests.has(request)) continue;
          seenRequests.add(request);
          queue.push({ request, limit: Math.min(step.limit, share), previous: { step, bucket } });
        }
      }
    }
    // Every reachable bucket is full and every request occupying one has
    // exhausted its alternatives. Supplies and compatibilities are fixed
    // before matching starts: no later successful path can enter this set.
    for (const bucket of seenBuckets) this.closedBuckets.add(bucket);
    for (const [project, ranges] of searched) this.closedDays.set(project, ranges);
    return 0;
  }

  match(from: string, to: string, project: string | null, organizationDay: string | null, hours: number): OverlapRequest {
    const request = { from, to, project, organizationDay, hours: 0, organizationHours: 0 };
    let left = Math.min(hours, this.freeHours);
    if (left <= EPS_H) return request;
    for (const bucket of this.eligible(request, true)) {
      const taken = Math.min(left, bucket.left);
      if (taken <= EPS_H) continue;
      this.assign(bucket, request, taken);
      request.hours += taken;
      left -= taken;
      if (left <= EPS_H) break;
    }
    while (left > EPS_H) {
      const extra = this.augment(request, left);
      if (extra <= EPS_H) break;
      request.hours += extra;
      left -= extra;
    }
    this.freeHours -= request.hours;
    return request;
  }
}


export function deriveProfessionalExperience(input: {
  readonly wi: WorkIntelligence | null;
  readonly relationships?: readonly ExperienceRelationship[] | null;
  /** Project id → name, for journal lines (the records carry their own). */
  readonly projectNames?: ReadonlyMap<string, string> | null;
  /** Skill links per line key (P_ij), for the ledger's skill split. */
  readonly skillLinks?: readonly SkillLink[] | null;
  /** Private confidence weights, injected by the server-side caller from
   *  configuration outside this repository; absent = bands unrated. */
  readonly confidenceWeights?: ConfidenceWeights | null;
  /** Also name the single records behind each `durationPending` group. */
  readonly pendingRecords?: boolean;
}): ProfessionalExperience {
  const relationships = input.relationships ?? [];
  const projectNames = input.projectNames ?? new Map<string, string>();

  // ── who the person's contexts belong to ──────────────────────────────
  const orgByContext = new Map<string, OrgRef>();
  const relationshipByContext = new Map<string, string>();
  const orgNameById = new Map<string, string>();
  const periodsByOrg = new Map<string, ExperienceBusinessPeriod[]>();
  for (const r of relationships) {
    if (r.engagementContextId) {
      relationshipByContext.set(r.engagementContextId, r.relationship);
      orgByContext.set(r.engagementContextId, {
        organizationId: r.organizationId,
        organizationName: r.organizationName,
      });
    }
    if (r.organizationId) {
      if (r.organizationName && !orgNameById.has(r.organizationId)) {
        orgNameById.set(r.organizationId, r.organizationName);
      }
      const list = periodsByOrg.get(r.organizationId) ?? [];
      for (const p of r.businessPeriods) if (!list.some((x) => x.id === p.id)) list.push(p);
      periodsByOrg.set(r.organizationId, list);
    }
  }
  const nameOf = (organizationId: string | null, fallback: string | null): string | null =>
    (organizationId ? orgNameById.get(organizationId) : null) ?? fallback ?? null;
  const periodOf = (
    organizationId: string | null,
    sourceLabel: string | null | undefined,
    from: string | null,
    to: string | null,
  ): { label: string | null; placement: ExperiencePeriodPlacement | null } => {
    if (!organizationId) return { label: null, placement: null };
    const periods = periodsByOrg.get(organizationId) ?? [];
    const byLabel = periodLabelFor(sourceLabel, periods);
    if (byLabel) return { label: byLabel, placement: "source_label" };
    // By date only into an EARLIER LEGAL ENTITY: work dated inside the
    // predecessor's stated span was performed by the predecessor (the
    // continuing company did not perform it). A former NAME of the same
    // entity stays label-only — a name band is not a performer.
    const byDate = periodForDates(
      from,
      to,
      periods.filter((p) => !FORMER_NAME_RELATIONS.has(p.legalEntityRelation)),
    );
    return byDate ? { label: byDate.label, placement: "date_within_period" } : { label: null, placement: null };
  };

  const wi = input.wi;
  const lines: ExperienceHourLine[] = [];
  // The ACTUAL work days behind each day-made line (journal, organization
  // day records), for the ledger's capacity check only — never on a line.
  const daysByKey = new Map<string, { day: string; hours: number }[]>();
  // The hours of an ORGANIZATION line that may be the same work as the
  // person's own journal, for the range's lower end. The journal is the
  // person's actual record: it is never the side that is taken away.
  const sharedByKey = new Map<string, { hours: number; days: ReadonlyMap<string, number> | null }>();

  if (wi) {
    const liveEntryIds = new Set(wi.entryIds);
    const organizationUnknown = wi.organizationRecords === null;
    // Work that has not come yet is a plan, not history: it adds no hours.
    const notYet = (day: string) => isPlannedDay(day, wi.historyEndIso);
    const recordedDays = organizationUnknown
      ? []
      : (wi.organizationDayRecords ?? wi.organizationContextRecords ?? [])
          .filter((r) => r.status !== "rejected" && Number.isFinite(r.hours) && r.hours > 0)
          // A fixed order: the reading never depends on the order records arrive in.
          .sort((x, y) => x.workDate.localeCompare(y.workDate) || x.id.localeCompare(y.id));
    const dayRecords = recordedDays.filter((r) => !notYet(r.workDate));
    const periodRecords = organizationUnknown
      ? []
      : (wi.organizationPeriodRecords ?? []).filter((p) => !periodExtendsBeyondHistory(p, wi.historyEndIso));

    // A period whose span holds a same-organization day record may be their
    // summary — listed, not added (rule 1). Journal days inside a counted
    // same-organization period are the period's detail. Planned days still show
    // that the period is kept day by day.
    const periodSpansDayRecords = (p: WorkIntelligenceOrganizationPeriodRecord): boolean =>
      recordedDays.some(
        (d) => d.organizationId === p.organizationId && d.workDate >= p.periodStart && d.workDate <= p.periodEnd,
      );
    const countedPeriods = periodRecords.filter((p) => !periodSpansDayRecords(p));
    const insideCountedPeriod = (organizationId: string | null, day: string): boolean =>
      organizationId !== null &&
      isValidIsoDate(day) &&
      countedPeriods.some(
        (p) => p.organizationId === organizationId && day >= p.periodStart && day <= p.periodEnd,
      );
    const orgOfJournal = (l: JournalAllTimeLine): OrgRef =>
      (l.engagementContextId ? orgByContext.get(l.engagementContextId) : null) ?? {
        organizationId: null,
        organizationName: null,
      };

    // ── same day, same organization: classified, never assumed (rule 9) ──
    // The person's COUNTED journal hours per (organization, day), by project,
    // with the day's clock spans when every entry stated them.
    type JournalDay = {
      hours: number;
      byProject: Map<string, number>;
      unprojected: number;
      spans: { start: string; end: string }[] | null;
    };
    const journalByOrgDay = new Map<string, JournalDay>();
    const overlap = new JournalOverlap();
    for (const l of wi.journalAllTime) {
      const org = orgOfJournal(l);
      for (const d of l.hoursByDay) {
        if (!(d.hours > 0) || insideCountedPeriod(org.organizationId, d.day)) continue;
        if (org.organizationId === null) {
          overlap.addPersonal(d.day, l.projectId ?? UNPROJECTED, d.hours);
          continue;
        }
        const k = `${org.organizationId}|${d.day}`;
        let j = journalByOrgDay.get(k);
        if (!j) {
          j = { hours: 0, byProject: new Map(), unprojected: 0, spans: d.clockSpans ? [] : null };
          journalByOrgDay.set(k, j);
        }
        j.hours += d.hours;
        if (l.projectId) j.byProject.set(l.projectId, (j.byProject.get(l.projectId) ?? 0) + d.hours);
        else j.unprojected += d.hours;
        if (j.spans && d.clockSpans) j.spans.push(...d.clockSpans);
        else j.spans = null;
      }
    }
    // The linked entry's own day, hours and organization: a link consumes
    // only those journal hours (PR #4021 review, finding 2).
    const entryDayById = new Map(wi.journalEntryDays.map((e) => [e.entryId, e]));
    const orgOfEntry = (e: { readonly engagementContextId: string | null }): string | null =>
      (e.engagementContextId ? orgByContext.get(e.engagementContextId)?.organizationId : null) ?? null;
    // Hours of each linked entry not yet consumed (several records may link one entry).
    const linkedEntryLeft = new Map<string, number>();
    const projectOfRecord = (r: WorkIntelligenceOrganizationRecord): string | null =>
      r.context?.project?.id ?? r.projectId ?? null;
    // Each record is split into parts by what its hours are to the journal:
    // a record can be partly the same work and partly more work.
    type RecordPart = { cls: SameDayClass; hours: number; mayOverlap: number };
    const partsOf = new Map<string, RecordPart[]>();
    const setParts = (r: WorkIntelligenceOrganizationRecord, parts: RecordPart[]) =>
      partsOf.set(r.id, parts.filter((p) => p.hours > EPS_H));
    {
      const byOrgDay = new Map<string, WorkIntelligenceOrganizationRecord[]>();
      for (const r of dayRecords) {
        const k = `${r.organizationId}|${r.workDate}`;
        byOrgDay.set(k, [...(byOrgDay.get(k) ?? []), r]);
      }
      for (const k of [...byOrgDay.keys()].sort()) {
        const recs = byOrgDay.get(k)!;
        const isLinked = (r: WorkIntelligenceOrganizationRecord) =>
          r.journalEntryId !== null && liveEntryIds.has(r.journalEntryId);
        const j = journalByOrgDay.get(k);
        if (!j || j.hours <= 0) {
          for (const r of recs) setParts(r, [{ cls: isLinked(r) ? "linked_duplicate" : "independent", hours: r.hours, mayOverlap: 0 }]);
          continue;
        }
        // The journal hours of the day, CONSUMED as they are matched: each
        // journal hour is matched at most once — explicit links first, then
        // clock overlaps, then probable matches, then what stays ambiguous.
        const pool = new JournalPool(j.byProject, j.unprojected, j.spans);
        const linked = recs.filter(isLinked);
        const rest = recs.filter((r) => !isLinked(r));
        // 1. Explicit links (rule 1): the record IS the journal entry. It
        // consumes that entry's OWN hours of this day only — at most the
        // entry's hours, and nothing when the entry is of another day or
        // organization (its hours are not in this day's pool).
        for (const r of linked) {
          setParts(r, [{ cls: "linked_duplicate", hours: r.hours, mayOverlap: 0 }]);
          const e = entryDayById.get(r.journalEntryId!);
          if (!e || e.day !== r.workDate || orgOfEntry(e) !== r.organizationId) continue;
          const left = linkedEntryLeft.get(e.entryId) ?? e.hours;
          if (left <= EPS_H) continue;
          linkedEntryLeft.set(e.entryId, left - pool.take(Math.min(r.hours, left), [e.projectId ?? UNPROJECTED]));
          // Only the minutes the record shares with ITS entry's own span: the
          // day's other entries keep their time.
          if (r.clock && e.clock) pool.takeTime(r.clock, e.clock);
        }
        // 2. Clock spans on both sides: the strongest signal there is.
        const unclocked: WorkIntelligenceOrganizationRecord[] = [];
        for (const r of rest) {
          if (!pool.hasSpans() || !r.clock) {
            unclocked.push(r);
            continue;
          }
          const shared = Math.min(r.hours, pool.takeTime(r.clock));
          const ov = pool.take(shared, pool.anyOrder(projectOfRecord(r)));
          if (ov >= r.hours - EPS_H) setParts(r, [{ cls: "same_time", hours: r.hours, mayOverlap: 0 }]);
          else if (ov > EPS_H) setParts(r, [{ cls: "overlapping_interval", hours: r.hours, mayOverlap: ov }]);
          else setParts(r, [{ cls: "complementary", hours: r.hours, mayOverlap: 0 }]);
        }
        // 3. Same project, similar duration, no clock: probably the same
        //    work — but only the part the journal's hours of that project
        //    cover; the rest of the record is more work and counts.
        const byProject = new Map<string, WorkIntelligenceOrganizationRecord[]>();
        const ambiguous: WorkIntelligenceOrganizationRecord[] = [];
        for (const r of unclocked) {
          const p = projectOfRecord(r);
          if (p) byProject.set(p, [...(byProject.get(p) ?? []), r]);
          else ambiguous.push(r);
        }
        for (const p of [...byProject.keys()].sort()) {
          const group = byProject.get(p)!;
          const groupHours = group.reduce((s, r) => s + r.hours, 0);
          const onProject = pool.left(p);
          // A confirmation by another party is never set aside on a likelihood:
          // such a record stays counted, and the total says the range.
          const attested = group.some((r) => attestationOf(r).independent);
          if (!attested && onProject > EPS_H && similarDuration(onProject, groupHours)) {
            let dup = pool.take(Math.min(onProject, groupHours), [p]);
            for (const r of group) {
              const d = Math.min(r.hours, dup);
              dup -= d;
              setParts(r, [
                { cls: "probable_duplicate", hours: d, mayOverlap: 0 },
                { cls: "complementary", hours: r.hours - d, mayOverlap: 0 },
              ]);
            }
          } else {
            ambiguous.push(...group);
          }
        }
        // Match the remaining organization journal hours together with the
        // personal journal. An early assignment to one context can otherwise
        // prevent another day record from using its only compatible hours.
        if (ambiguous.length > 0) {
          for (const project of pool.anyOrder(null)) overlap.addOrganization(k, project, pool.left(project));
          for (const r of ambiguous) setParts(r, [{ cls: "uncertain", hours: r.hours, mayOverlap: 0 }]);
        }
      }
    }
    // Personal-context journal days (no organization) beside a counted
    // organization record may describe that organization's work: never
    // re-attributed, carried in the same range (H2).
    // An entry that names a project can be the work only of a record that
    // names the same project or none, exactly as inside one organization.
    const dayMatches = new Map<RecordPart, OverlapRequest>();
    const personalShareOfPeriod = new Map<string, number>();
    {
      // Records and periods that name a project first: they can match only
      // their own project and entries that name none.
      const namedFirst = (x: string | null, y: string | null) => Number(x === null) - Number(y === null);
      const records = [...dayRecords].sort(
        (x, y) =>
          x.workDate.localeCompare(y.workDate) ||
          namedFirst(projectOfRecord(x), projectOfRecord(y)) ||
          (projectOfRecord(x) ?? "").localeCompare(projectOfRecord(y) ?? "") ||
          x.id.localeCompare(y.id),
      );
      for (const r of records) {
        for (const part of partsOf.get(r.id) ?? []) {
          if (!COUNTED_CLASSES.has(part.cls)) continue;
          const orgDay = part.cls === "uncertain" ? `${r.organizationId}|${r.workDate}` : null;
          const match = overlap.match(r.workDate, r.workDate, projectOfRecord(r), orgDay, part.hours - part.mayOverlap);
          if (match.hours > EPS_H) dayMatches.set(part, match);
        }
      }
      // Stable tie-breaking for equally large matches. Periods may also
      // displace earlier matches to other compatible days or projects.
      const projectOfPeriod = (p: WorkIntelligenceOrganizationPeriodRecord) => p.context?.project?.id ?? null;
      const periodsInOrder = [...countedPeriods].sort(
        (x, y) =>
          namedFirst(projectOfPeriod(x), projectOfPeriod(y)) ||
          x.periodEnd.localeCompare(y.periodEnd) ||
          y.periodStart.localeCompare(x.periodStart) ||
          x.id.localeCompare(y.id),
      );
      for (const per of periodsInOrder) {
        const match = overlap.match(per.periodStart, per.periodEnd, projectOfPeriod(per), null, per.hours);
        if (match.hours > EPS_H) personalShareOfPeriod.set(per.id, match.hours);
      }
    }

    // ── organization day records, grouped by what they describe ──────────
    type DayAcc = {
      organizationId: string;
      sameDay: SameDayClass;
      category: ActivityCategory;
      mayOverlap: number;
      projectId: string | null;
      projectName: string | null;
      place: string | null;
      describesJournal: boolean;
      supplierName: string | null;
      periodLabel: string | null;
      placement: ExperiencePeriodPlacement | null;
      hours: number;
      attested: number;
      selfAttested: number;
      contested: boolean;
      records: number;
      repeated: number;
      days: Map<string, number>;
      /** Per day: the hours that may be the journal's work (any context). */
      sharedDays: Map<string, number>;
      from: string | null;
      to: string | null;
    };
    const dayAcc = new Map<string, DayAcc>();
    for (const r of dayRecords) {
      for (const part of partsOf.get(r.id) ?? []) {
        const match = dayMatches.get(part);
        const organizationShare = part.mayOverlap + (match?.organizationHours ?? 0);
        const sameDay = part.cls === "uncertain" && organizationShare <= EPS_H ? "complementary" : part.cls;
        const describesJournal = sameDay === "linked_duplicate";
        const projectId = r.context?.project?.id ?? null;
        const place = r.context?.place?.name ?? null;
        const category = activityCategoryOfKind(r.context?.activityKind);
        const { label: periodLabel, placement } = periodOf(r.organizationId, r.context?.source.label, r.workDate, r.workDate);
        // The class is part of the line: a line is counted or listed as a whole.
        const classKey =
          sameDay === "linked_duplicate"
            ? "j"
            : sameDay === "probable_duplicate"
              ? "d"
              : sameDay === "same_time"
                ? "s"
                : sameDay === "uncertain" || sameDay === "overlapping_interval"
                  ? "u"
                  : sameDay === "complementary"
                    ? "c"
                    : "o";
        const key = [r.organizationId, projectId ?? "", place ?? "", periodLabel ?? "", classKey, category].join("|");
        let a = dayAcc.get(key);
        if (!a) {
          a = {
            organizationId: r.organizationId,
            sameDay,
            category,
            mayOverlap: 0,
            projectId,
            projectName: r.context?.project?.name ?? null,
            place,
            describesJournal,
            supplierName: r.context?.source.supplierName ?? null,
            periodLabel,
            placement,
            hours: 0,
            attested: 0,
            selfAttested: 0,
            contested: false,
            records: 0,
            repeated: 0,
            days: new Map<string, number>(),
            sharedDays: new Map<string, number>(),
            from: null,
            to: null,
          };
          dayAcc.set(key, a);
        }
        a.hours += part.hours;
        a.mayOverlap += organizationShare;
        const shared = part.mayOverlap + (match?.hours ?? 0);
        if (shared > 0) a.sharedDays.set(r.workDate, (a.sharedDays.get(r.workDate) ?? 0) + shared);
        // A group holding only overlapping clock spans says so; any mix with
        // plain uncertainty is said as uncertain (order-independent).
        if (sameDay !== a.sameDay) a.sameDay = "uncertain";
        const att = attestationOf(r);
        if (att.independent) a.attested += part.hours;
        else if (att.self) a.selfAttested += part.hours;
        if (att.contested) a.contested = true;
        a.records += 1;
        if (part !== partsOf.get(r.id)?.[0]) a.repeated += 1;
        a.days.set(r.workDate, (a.days.get(r.workDate) ?? 0) + part.hours);
        a.from = minDay(a.from, r.workDate);
        a.to = maxDay(a.to, r.workDate);
      }
    }
    for (const [key, a] of dayAcc) {
      daysByKey.set(`day:${key}`, [...a.days].map(([day, h]) => ({ day, hours: h })));
      if (a.sharedDays.size > 0) {
        sharedByKey.set(`day:${key}`, { hours: [...a.sharedDays.values()].reduce((x, h) => x + h, 0), days: a.sharedDays });
      }
      lines.push({
        key: `day:${key}`,
        source: "organization_day",
        evidence: "organization_reported",
        organizationId: a.organizationId,
        organizationName: nameOf(a.organizationId, a.supplierName),
        engagementContextId: null,
        projectId: a.projectId,
        projectName: a.projectName,
        place: a.place,
        label: null,
        periodLabel: a.periodLabel,
        from: a.from,
        to: a.to,
        hours: round2(a.hours),
        confirmedHours: 0,
        records: a.records,
        ...(a.repeated > 0 ? { repeatedRecords: a.repeated } : {}),
        counted: !a.describesJournal && a.sameDay !== "probable_duplicate" && a.sameDay !== "same_time",
        notCountedReason: a.describesJournal
          ? "describes_journal_entry"
          : a.sameDay === "probable_duplicate"
            ? "probable_same_work"
            : a.sameDay === "same_time"
              ? "same_time_as_journal"
              : null,
        spanProvenance: null,
        periodPlacement: a.placement,
        attestedHours: round2(a.attested),
        selfAttestedHours: round2(a.selfAttested),
        contested: a.contested,
        activityCategory: a.category,
        sameDay: a.sameDay,
        mayOverlapHours: round2(a.mayOverlap),
      });
    }

    // ── period records: one figure over a span, never spread ─────────────
    for (const p of periodRecords) {
      const personalShare = personalShareOfPeriod.get(p.id) ?? 0;
      if (personalShare > 0) sharedByKey.set(`period:${p.id}`, { hours: personalShare, days: null });
      const spansDayRecords = periodSpansDayRecords(p);
      const placed = periodOf(p.organizationId, p.context?.source.label, p.periodStart, p.periodEnd);
      const att = attestationOf(p);
      lines.push({
        key: `period:${p.id}`,
        source: "organization_period",
        evidence: "organization_reported",
        organizationId: p.organizationId,
        organizationName: nameOf(p.organizationId, p.context?.source.supplierName ?? null),
        engagementContextId: null,
        projectId: p.context?.project?.id ?? null,
        projectName: p.context?.project?.name ?? null,
        place: p.context?.place?.name ?? null,
        label: recordLabel(p),
        periodLabel: placed.label,
        from: p.periodStart,
        to: p.periodEnd,
        hours: round2(p.hours),
        confirmedHours: 0,
        records: 1,
        counted: !spansDayRecords,
        notCountedReason: spansDayRecords ? "period_spans_day_records" : null,
        spanProvenance: p.provenance,
        periodPlacement: placed.placement,
        attestedHours: att.independent ? round2(p.hours) : 0,
        selfAttestedHours: att.self ? round2(p.hours) : 0,
        hoursBasis: p.hoursBasis ?? null,
        contested: att.contested,
        activityCategory: activityCategoryOfKind(p.context?.activityKind),
        sameDay: null,
        mayOverlapHours: 0,
      });
    }

    // ── journal lines: the person's own record, once per entry ───────────
    const insideJournalDays: { organizationId: string | null; day: string; hours: number; confirmedHours: number }[] = [];
    const journalLine = (
      l: JournalAllTimeLine,
      org: OrgRef,
      days: JournalAllTimeLine["hoursByDay"],
      counted: boolean,
      entries: number,
      entryDays: JournalAllTimeLine["entryDays"],
    ): ExperienceHourLine => {
      const hours = round2(days.reduce((s, d) => s + d.hours, 0));
      const confirmed = round2(days.reduce((s, d) => s + d.confirmedHours, 0));
      const span = entryDays.filter((d) => d.hasStatedWorkDay);
      // What of a personal line may be an organization's record (H2). A line
      // holds one project, or none, so its day's pool says its own share.
      let mayOverlap = 0;
      if (counted && org.organizationId === null) {
        const projectKey = l.projectId ?? UNPROJECTED;
        for (const d of days) {
          mayOverlap += d.hours * overlap.matchedFraction(d.day, projectKey);
        }
      }
      const key = `journal:${l.engagementContextId ?? ""}|${l.projectId ?? ""}|${counted ? "c" : "p"}`;
      daysByKey.set(key, days.map((d) => ({ day: d.day, hours: d.hours })));
      return {
        key,
        source: "journal",
        evidence: confirmed > 0 ? "manager_confirmed" : "own_record",
        organizationId: org.organizationId,
        organizationName: org.organizationName,
        engagementContextId: l.engagementContextId,
        projectId: l.projectId,
        projectName: l.projectId ? (projectNames.get(l.projectId) ?? null) : null,
        place: null,
        label: null,
        periodLabel: null,
        // The span of the person's records, timed or not: an entry without a
        // duration adds no hour, but the day it describes is their history.
        from: span[0]?.day ?? null,
        to: span[span.length - 1]?.day ?? null,
        hours,
        confirmedHours: confirmed,
        records: entries,
        counted,
        notCountedReason: counted ? null : "journal_within_organization_period",
        spanProvenance: null,
        activityCategory: activityCategoryOfRelationship(
          l.engagementContextId ? relationshipByContext.get(l.engagementContextId) : null,
        ),
        sameDay: null,
        mayOverlapHours: round2(mayOverlap),
      };
    };
    for (const l of wi.journalAllTime) {
      const org = orgOfJournal(l);
      const outside = l.hoursByDay.filter((d) => !insideCountedPeriod(org.organizationId, d.day));
      const inside = l.hoursByDay.filter((d) => insideCountedPeriod(org.organizationId, d.day));
      insideJournalDays.push(...inside.map((d) => ({ ...d, organizationId: org.organizationId })));
      // Split hours and records by the same accounting day, including timed
      // entries whose date was inferred. Only stated days extend the span.
      // An untimed entry without a day stays outside all organization periods.
      const insideDays = l.entryDays.filter((d) => insideCountedPeriod(org.organizationId, d.day));
      const outsideDays = l.entryDays.filter((d) => !insideCountedPeriod(org.organizationId, d.day));
      const insideEntries = insideDays.reduce((n, d) => n + d.entries, 0);
      const outsideEntries = l.entries - insideEntries;
      if (outsideEntries > 0) {
        lines.push(journalLine(l, org, outside, true, outsideEntries, outsideDays));
      }
      if (insideEntries > 0) {
        lines.push(journalLine(l, org, inside, false, insideEntries, insideDays));
      }
    }
    // Days in order, the period that ends first filled first: overlapping
    // periods then hold as many of the journal's hours as they can.
    const journalInside = new Map<string, { hours: number; confirmedHours: number }>();
    const byEnd = [...countedPeriods].sort((a, b) => a.periodEnd.localeCompare(b.periodEnd) || a.id.localeCompare(b.id));
    for (const d of insideJournalDays.sort((a, b) => a.day.localeCompare(b.day))) {
      let hours = d.hours;
      let confirmedHours = d.confirmedHours;
      for (const p of byEnd) {
        if (hours <= 0) break;
        if (p.organizationId !== d.organizationId || d.day < p.periodStart || d.day > p.periodEnd) continue;
        const sum = journalInside.get(`period:${p.id}`) ?? { hours: 0, confirmedHours: 0 };
        const held = Math.min(hours, Math.max(0, p.hours - sum.hours));
        const heldConfirmed = Math.min(held, confirmedHours);
        journalInside.set(`period:${p.id}`, { hours: sum.hours + held, confirmedHours: sum.confirmedHours + heldConfirmed });
        hours -= held;
        confirmedHours -= heldConfirmed;
      }
    }
    lines.forEach((l, i) => {
      const sum = journalInside.get(l.key);
      if (sum && sum.hours > 0) {
        lines[i] = { ...l, journalInside: { hours: round2(sum.hours), confirmedHours: round2(sum.confirmedHours) } };
      }
    });
  }

  // ── the one hours ledger over the same lines ─────────────────────────
  const ledger = deriveHoursLedger({
    lines: lines.map((l) => (daysByKey.has(l.key) ? { ...l, days: daysByKey.get(l.key) } : l)),
    skillLinks: input.skillLinks ?? null,
    confidenceWeights: input.confidenceWeights ?? null,
  });

  // ── totals ───────────────────────────────────────────────────────────
  let hours: ProfessionalExperienceHours | null = null;
  if (wi) {
    let journal = 0;
    let journalConfirmed = 0;
    let organizationDays = 0;
    let organizationPeriods = 0;
    let notCounted = 0;
    const byCategory: Record<ActivityCategory, number> = { learning: 0, work: 0, other: 0 };
    const cuts = new Map(ledger.capacity.reductions.map((r) => [r.key, r.hours]));
    for (const l of lines) {
      if (!l.counted) {
        notCounted += l.hours;
        continue;
      }
      byCategory[l.activityCategory] += l.hours - (cuts.get(l.key) ?? 0);
      if (l.source === "journal") {
        journal += l.hours;
        journalConfirmed += l.confirmedHours;
      } else if (l.source === "organization_day") organizationDays += l.hours;
      else organizationPeriods += l.hours;
    }
    const total = round2(journal + organizationDays + organizationPeriods - ledger.capacity.excessHours);
    // The range's lower end on the SAME basis as the total: every possibly
    // shared hour counted once, by the person's own journal, then the same
    // capacity check over what is left of the organization's figures. Never
    // above the capped total (an overlap the cap has already removed is not
    // removed twice).
    let lower = total;
    if (sharedByKey.size > 0) {
      const deduplicated = lines
        .filter((l) => l.counted)
        .map((l) => {
          const days = daysByKey.get(l.key);
          const shared = sharedByKey.get(l.key);
          if (!shared) return days ? { ...l, days } : l;
          return {
            ...l,
            hours: Math.max(0, l.hours - shared.hours),
            days: days?.map((d) => ({ day: d.day, hours: Math.max(0, d.hours - (shared.days?.get(d.day) ?? 0)) })),
          };
        });
      const before = deduplicated.reduce((s, l) => s + l.hours, 0);
      lower = Math.max(0, Math.min(total, round2(before - capacityOf(deduplicated).excessHours)));
    }
    const uncertain = round2(total - lower);
    hours = {
      // The ledger's total: every counted line once, minus what the overlap
      // capacity check took from estimates (0 when nothing overlaps).
      total,
      journal: round2(journal),
      journalConfirmed: round2(journalConfirmed),
      organizationDays: round2(organizationDays),
      organizationPeriods: round2(organizationPeriods),
      notCounted: round2(notCounted),
      capacityExcess: ledger.capacity.excessHours,
      organizationUnknown: wi.organizationRecords === null,
      byCategory: {
        learning: round2(byCategory.learning),
        work: round2(byCategory.work),
        other: round2(byCategory.other),
      },
      mayOverlap: uncertain,
      range: uncertain > 0 ? { min: round2(lower), max: total } : null,
    };
  }

  let from: string | null = null;
  let to: string | null = null;
  for (const l of lines) {
    if (!l.counted) continue;
    from = minDay(from, l.from);
    to = maxDay(to, l.to);
  }

  // ── per organization AND per earlier legal entity ───────────────────
  // SEPARATE LEGAL ENTITIES, ONE PERSON HISTORY (owner 2026-10-17, final):
  // a stated period whose legal relation is NOT a former name (sold and
  // continued by a new entity, successor, not asserted, other) is an EARLIER
  // LEGAL ENTITY of its own — its own row in the person's history, named by
  // the entity label, holding the work done under it (the records whose
  // source label places them in that period) and the leadership stated for
  // it. The records stay where they are, administered by the continuing
  // organization; the row says both. A period that IS a former name
  // (renamed / same_entity) stays inside the continuing organization's row
  // with the name history.
  const orgAcc = new Map<string, ExperienceOrganization>();
  const stateOfLine = new Map<string, LineStateSplit>(ledger.lines.map((x) => [x.key, x]));
  const cutOfLine = new Map<string, number>(ledger.capacity.reductions.map((r) => [r.key, r.hours]));
  const addStates = (
    acc: Readonly<Record<HoursState, number>>,
    l: ExperienceHourLine,
  ): Readonly<Record<HoursState, number>> => {
    const split = l.counted ? stateOfLine.get(l.key) : undefined;
    if (!split) return acc;
    return {
      actual: acc.actual + split.byState.actual,
      reported: acc.reported + split.byState.reported,
      estimated: acc.estimated + split.byState.estimated,
      confirmed: acc.confirmed + split.byState.confirmed,
    };
  };
  const orgKey = (id: string | null) => id ?? PERSONAL_KEY;
  const entityKey = (periodId: string) => `entity:${periodId}`;
  const earlierEntitiesOf = (id: string | null): ExperienceBusinessPeriod[] =>
    id ? (periodsByOrg.get(id) ?? []).filter((p) => !FORMER_NAME_RELATIONS.has(p.legalEntityRelation)) : [];
  const emptyRow = (
    key: string,
    kind: ExperienceOrganization["kind"],
    id: string | null,
    name: string | null,
  ): ExperienceOrganization => ({
    key,
    kind,
    organizationId: id,
    organizationName: name,
    legalEntityLabel: null,
    legalEntityRelation: null,
    basis: null,
    periodId: null,
    administeredBy: null,
    earlierEntities: [],
    roles: [],
    businessPeriods: [],
    formerNames: [],
    byPeriod: [],
    journalHours: 0,
    journalConfirmedHours: 0,
    organizationHours: 0,
    notCountedHours: 0,
    capacityExcessHours: 0,
    totalHours: 0,
    byState: zeroStates(),
    entries: 0,
    records: 0,
    from: null,
    to: null,
  });
  const ensureOrg = (id: string | null, name: string | null): ExperienceOrganization => {
    const key = orgKey(id);
    let o = orgAcc.get(key);
    if (!o) {
      const periods = id ? (periodsByOrg.get(id) ?? []) : [];
      o = {
        ...emptyRow(key, id ? "organization" : "personal", id, nameOf(id, name)),
        businessPeriods: periods,
        formerNames: formerNamesOf(periods),
        earlierEntities: earlierEntitiesOf(id).map((p) => ({ periodId: p.id, label: p.legalEntityLabel ?? p.label })),
      };
      orgAcc.set(key, o);
    } else if (o.organizationName === null && name) {
      o = { ...o, organizationName: name };
      orgAcc.set(key, o);
    }
    return o;
  };
  const ensureEntity = (org: ExperienceOrganization, p: ExperienceBusinessPeriod): ExperienceOrganization => {
    const key = entityKey(p.id);
    let e = orgAcc.get(key);
    if (!e) {
      e = {
        ...emptyRow(key, "earlier_legal_entity", org.organizationId, p.legalEntityLabel ?? p.label),
        legalEntityLabel: p.legalEntityLabel ?? p.label,
        legalEntityRelation: p.legalEntityRelation,
        basis: p.basis,
        periodId: p.id,
        administeredBy: org.organizationId
          ? { organizationId: org.organizationId, organizationName: org.organizationName }
          : null,
        businessPeriods: [p],
        from: p.from,
        to: p.to,
      };
      orgAcc.set(key, e);
    }
    return e;
  };
  for (const r of relationships) {
    const o = ensureOrg(r.organizationId, r.organizationName);
    const role: ExperienceRole = {
      relationship: r.relationship,
      title: r.title,
      startedAt: r.startedAt,
      endedAt: r.endedAt,
      current: r.current,
      source: r.source,
      engagementContextId: r.engagementContextId,
    };
    orgAcc.set(o.key, { ...o, roles: [...o.roles, role] });
    // The OWNER of the continuing organization led the earlier entity too —
    // that is what the period statement (its basis is named on the row)
    // says; the role is marked DERIVED and dated by the period, never by the
    // engagement. A manager appointed to the continuing organization is NOT
    // projected: the statement says nothing about them.
    if (r.relationship === "owner") {
      for (const p of earlierEntitiesOf(r.organizationId)) {
        const e = ensureEntity(orgAcc.get(o.key)!, p);
        if (e.roles.some((x) => x.relationship === "owner" && x.derived)) continue;
        orgAcc.set(e.key, {
          ...e,
          roles: [
            ...e.roles,
            { ...role, startedAt: p.from, endedAt: p.to, current: false, derived: true, engagementContextId: null },
          ],
        });
      }
    }
  }
  const rowFor = (l: ExperienceHourLine): ExperienceOrganization => {
    const org = ensureOrg(l.organizationId, l.organizationName);
    if (l.periodLabel && l.source !== "journal") {
      const p = earlierEntitiesOf(l.organizationId).find((x) => x.label === l.periodLabel);
      if (p) return ensureEntity(org, p);
    }
    return org;
  };
  for (const l of lines) {
    const o = rowFor(l);
    const byPeriod =
      l.counted && l.source !== "journal"
        ? (() => {
            const existing = o.byPeriod.find((b) => b.periodLabel === l.periodLabel);
            return existing
              ? o.byPeriod.map((b) =>
                  b === existing ? { ...b, hours: b.hours + l.hours, records: b.records + ownRecords(l) } : b,
                )
              : [...o.byPeriod, { periodLabel: l.periodLabel, hours: l.hours, records: ownRecords(l) }];
          })()
        : o.byPeriod;
    const next: ExperienceOrganization = {
      ...o,
      byPeriod,
      journalHours: o.journalHours + (l.counted && l.source === "journal" ? l.hours : 0),
      journalConfirmedHours: o.journalConfirmedHours + (l.counted && l.source === "journal" ? l.confirmedHours : 0),
      organizationHours: o.organizationHours + (l.counted && l.source !== "journal" ? l.hours : 0),
      notCountedHours: o.notCountedHours + (l.counted ? 0 : l.hours),
      capacityExcessHours: o.capacityExcessHours + (l.counted ? (cutOfLine.get(l.key) ?? 0) : 0),
      totalHours: 0,
      byState: addStates(o.byState, l),
      entries: o.entries + (l.source === "journal" ? l.records : 0),
      records: o.records + (l.source === "journal" ? 0 : ownRecords(l)),
      from: l.counted ? minDay(o.from, l.from) : o.from,
      to: l.counted ? maxDay(o.to, l.to) : o.to,
    };
    orgAcc.set(o.key, next);
  }
  const organizations = [...orgAcc.values()]
    .map((o) => ({
      ...o,
      byPeriod: o.byPeriod
        .map((b) => ({ ...b, hours: round2(b.hours) }))
        .sort((x, y) => y.hours - x.hours || (x.periodLabel ?? "").localeCompare(y.periodLabel ?? "")),
      journalHours: round2(o.journalHours),
      journalConfirmedHours: round2(o.journalConfirmedHours),
      organizationHours: round2(o.organizationHours),
      notCountedHours: round2(o.notCountedHours),
      capacityExcessHours: round2(o.capacityExcessHours),
      totalHours: round2(o.journalHours + o.organizationHours - o.capacityExcessHours),
      byState: roundStates(o.byState),
    }))
    .sort(
      (x, y) =>
        y.totalHours - x.totalHours ||
        y.roles.length - x.roles.length ||
        (x.organizationName ?? "").localeCompare(y.organizationName ?? "") ||
        x.key.localeCompare(y.key),
    );

  // ── per project: counted hours only; a project the records name ──────
  // A project the person wrote down stays a project of the history even when an
  // organization's period covers its days: those hours stand apart, uncounted.
  const projAcc = new Map<string, ExperienceProject>();
  for (const l of lines) {
    if (!l.projectId || (!l.counted && l.source !== "journal")) continue;
    const countedHours = l.counted ? l.hours : 0;
    const key = `${l.organizationId ?? ""}|${l.projectId}`;
    const p = projAcc.get(key) ?? {
      key,
      projectId: l.projectId,
      projectName: l.projectName,
      organizationId: l.organizationId,
      organizationName: l.organizationName,
      journalHours: 0,
      organizationHours: 0,
      listedApartHours: 0,
      capacityExcessHours: 0,
      totalHours: 0,
      byState: zeroStates(),
      from: null,
      to: null,
    };
    projAcc.set(key, {
      ...p,
      projectName: p.projectName ?? l.projectName,
      journalHours: p.journalHours + (l.source === "journal" ? countedHours : 0),
      organizationHours: p.organizationHours + (l.source === "journal" ? 0 : countedHours),
      listedApartHours: p.listedApartHours + (l.hours - countedHours),
      capacityExcessHours: p.capacityExcessHours + (cutOfLine.get(l.key) ?? 0),
      totalHours: 0,
      byState: addStates(p.byState, l),
      from: minDay(p.from, l.from),
      to: maxDay(p.to, l.to),
    });
  }
  const projects = [...projAcc.values()]
    .map((p) => ({
      ...p,
      journalHours: round2(p.journalHours),
      organizationHours: round2(p.organizationHours),
      listedApartHours: round2(p.listedApartHours),
      capacityExcessHours: round2(p.capacityExcessHours),
      totalHours: round2(p.journalHours + p.organizationHours - p.capacityExcessHours),
      byState: roundStates(p.byState),
    }))
    .sort((x, y) => y.totalHours - x.totalHours || (x.projectName ?? "").localeCompare(y.projectName ?? ""));

  const sortedLines = lines
    .slice()
    .sort(
      (x, y) =>
        Number(y.counted) - Number(x.counted) ||
        y.hours - x.hours ||
        (y.to ?? "").localeCompare(x.to ?? "") ||
        x.key.localeCompare(y.key),
    );

  // ── recorded work with no stated duration (SEP-7) ─────────────────────
  // The work happened and an organization recorded it; its length is
  // unknown. Shown beside the history, never an hour: not a line, not in
  // `hours`, not in the ledger, so every total above is unchanged.
  const durationPending: ExperienceDurationPending[] = [];
  if (wi && wi.organizationRecords !== null) {
    type PendAcc = {
      organizationId: string;
      supplierName: string | null;
      periodLabel: string | null;
      records: number;
      days: Set<string>;
      from: string | null;
      to: string | null;
      undated: number;
      items: NonNullable<ExperienceDurationPending["items"]>[number][];
    };
    const acc = new Map<string, PendAcc>();
    for (const r of wi.organizationPendingRecords ?? []) {
      const first = r.workDate ?? r.periodStart;
      const last = r.workDate ?? r.periodEnd;
      // Source label first, then dates (periodOf accepts none): an undated
      // record whose sheet names a business period is still placed in it.
      const { label: periodLabel } = periodOf(r.organizationId, r.context?.source.label, first, last ?? first);
      const key = `pending:${r.organizationId}|${periodLabel ?? ""}`;
      let a = acc.get(key);
      if (!a) {
        a = {
          organizationId: r.organizationId,
          supplierName: r.context?.source.supplierName ?? null,
          periodLabel,
          records: 0,
          days: new Set(),
          from: null,
          to: null,
          undated: 0,
          items: [],
        };
        acc.set(key, a);
      }
      a.records += 1;
      a.items.push({ id: r.id, from: first, to: last, project: r.context?.project?.name ?? null, place: r.context?.place?.name ?? null });
      if (r.workDate) a.days.add(r.workDate);
      if (!first) a.undated += 1;
      a.from = minDay(a.from, first);
      a.to = maxDay(a.to, last);
    }
    for (const [key, a] of acc) {
      durationPending.push({
        key,
        organizationId: a.organizationId,
        organizationName: nameOf(a.organizationId, a.supplierName),
        periodLabel: a.periodLabel,
        records: a.records,
        days: a.days.size,
        from: a.from,
        to: a.to,
        undated: a.undated,
        ...(input.pendingRecords
          ? { items: a.items.sort((x, y) => (y.to ?? "").localeCompare(x.to ?? "") || x.id.localeCompare(y.id)) }
          : {}),
      });
    }
    durationPending.sort((x, y) => (y.to ?? "").localeCompare(x.to ?? "") || x.key.localeCompare(y.key));
  }

  return {
    hours,
    from,
    to,
    lines: sortedLines,
    organizations,
    projects,
    roles: relationships,
    ledger,
    durationPending,
  };
}
