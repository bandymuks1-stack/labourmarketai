import {
  deriveProfessionalExperience,
  type ExperienceHourLine,
  type ExperienceRelationship,
  type ProfessionalExperience,
} from "@/lib/journal/professional-experience";
import type { WorkIntelligence } from "@/lib/journal/work-intelligence";
import { isValidIsoDate } from "@/lib/journal/work-date";

/**
 * WORK MILESTONES — dated facts read from the ONE professional history
 * (decision 0025, `professional-experience.ts`) and its work model. Pure: no
 * IO, no clock, no i18n; nothing is stored (decision 0024, a derived reading).
 *
 * The journal forms a person's achievements, and they rest only on real
 * activity (product vision lock). A self-declared achievement row stays what
 * it is, declared; these are the facts the recorded work itself states. Rules,
 * pinned by work-milestones.test.ts:
 *
 *  1. NOTHING FROM A DECLARATION. A declared skill, a declared job, a typed
 *     achievement or a role without recorded work produces no milestone. Only
 *     the journal's entries, an organization's records and another party's
 *     confirmation do.
 *  2. EVERY FACT ONCE (P8). One milestone per fact. The confirmed figure is
 *     the hours ledger's own `byState.confirmed`, so work recorded twice is
 *     counted once here as it is there.
 *  3. STATES STAY APART. Each milestone carries the state of the record that
 *     states it: the person's own record, an organization's record, or
 *     confirmed by another party. Every entry answers for itself: an approval
 *     or a stated day is never borrowed from a neighbouring entry or line.
 *  4. NO INVENTED DATE, AND NO FIRST LATER THAN AN EARLIER RECORD. A fact is
 *     dated only by a day somebody stated. The day an entry was typed in is
 *     no work date; the start of a span an organization stated is shown to
 *     the month, never as a work day. A "first" is dated only when EVERY
 *     record that could be it states its day: one entry or record without a
 *     stated day leaves the first undated instead of dating it by a later
 *     record. A project's planned end is not the day it was finished.
 *  5. UNKNOWN IS NOT ZERO. An unreadable journal yields no reading at all
 *     (`null`). A part that could not be read (older entries, the organization
 *     ledger, relationships, projects, skill links) is named in `unknown`, and
 *     the facts that part could change are withheld, never guessed.
 *  6. STEPS OF CONFIRMED WORK ARE FACTS OF THE LEDGER. A step says that the
 *     work other parties confirmed has reached a round figure. It is no
 *     verdict on the person and compares them with nobody.
 */

export type WorkMilestoneKind =
  | "first_recorded_work"
  | "first_confirmed_work"
  | "organization_first_work"
  | "project_finished"
  | "skill_first_recorded"
  | "skill_confirmed"
  | "confirmed_hours_reached";

/** Every kind, in the order equal-dated facts are listed. */
export const WORK_MILESTONE_KINDS: readonly WorkMilestoneKind[] = [
  "first_recorded_work",
  "first_confirmed_work",
  "organization_first_work",
  "project_finished",
  "skill_first_recorded",
  "skill_confirmed",
  "confirmed_hours_reached",
];

/** The state of the record that states the fact — the ledger's own split. */
export type WorkMilestoneState = "recorded" | "organization_reported" | "confirmed";

/** Steps of work confirmed by others, in whole hours. Each step the ledger's
 *  confirmed figure has reached is a fact; where the day it was reached
 *  cannot be read from stated days, only the highest one is listed. */
export const CONFIRMED_HOURS_MARKS: readonly number[] = [100, 500, 1000, 2000, 5000, 10000];

/** Where the record behind a milestone can be opened. The surface decides the
 *  address, and whether this viewer may open it at all. */
export type WorkMilestoneEvidence =
  | { readonly kind: "journal"; readonly day: string | null }
  | { readonly kind: "organization_history"; readonly organizationId: string | null }
  | { readonly kind: "project"; readonly projectId: string }
  | { readonly kind: "skill"; readonly slug: string }
  | { readonly kind: "hours_ledger" };

export type WorkMilestone = {
  readonly key: string;
  readonly kind: WorkMilestoneKind;
  /** ISO day, or null = undated (rule 4). */
  readonly date: string | null;
  /** `month` = the start of a span, not a work day: shown to the month. */
  readonly datePrecision: "day" | "month" | null;
  readonly state: WorkMilestoneState;
  /** The organization the work was done for (journal) or that recorded it. */
  readonly organizationId: string | null;
  readonly organizationName: string | null;
  readonly projectId: string | null;
  readonly projectName: string | null;
  readonly skillSlug: string | null;
  /** `confirmed_hours_reached`: the step, and (on the highest step only) the
   *  ledger's exact confirmed figure. */
  readonly hoursMark: number | null;
  readonly confirmedHours: number | null;
  readonly evidence: WorkMilestoneEvidence;
};

/** A project an organization marked finished, as the caller read it. */
export type FinishedProjectFact = {
  readonly projectId: string;
  readonly title: string | null;
};

/** The finished projects among those the work names, as far as the reader's
 *  own access showed them. */
export type FinishedProjectsRead = {
  readonly finished: readonly FinishedProjectFact[];
  /** Projects the work names whose state the reader could not see at all
   *  (not returned to it). They are UNKNOWN, never "not finished". */
  readonly unread: number;
};

/** The rows a status read returned for the project ids asked, as the fact
 *  the milestones use: finished = returned with the terminal status; unread =
 *  asked and not returned (not visible to this reader). */
export function finishedProjectsOf(
  asked: readonly string[],
  rows: readonly { readonly id: string; readonly title: string | null; readonly status: string | null }[],
): FinishedProjectsRead {
  const seen = new Map(rows.map((r) => [r.id, r] as const));
  const finished = asked.flatMap((id) => {
    const row = seen.get(id);
    return row && row.status === "completed" ? [{ projectId: row.id, title: row.title }] : [];
  });
  return { finished, unread: asked.filter((id) => !seen.has(id)).length };
}

export type WorkMilestonesUnknown = {
  /** The entry read stopped at a ceiling: an older entry may exist. */
  readonly olderEntries: boolean;
  /** The organization ledger could not be read. */
  readonly organizationRecords: boolean;
  /** Relationships could not be read: entries are not placed in organizations. */
  readonly organizations: boolean;
  /** Finished projects were not read, or not all of them could be seen. */
  readonly projects: boolean;
  /** The competence figures do not cover the whole history. */
  readonly skills: boolean;
};

export type WorkMilestonesReading = {
  /** The last day the history reaches (`WorkIntelligence.historyEndIso`). */
  readonly asOfIso: string;
  /** First day of the calendar year of `asOfIso`. */
  readonly yearStartIso: string;
  /** First day of the model's own 365-day year window. */
  readonly last365DaysStartIso: string;
  /** Dated newest first, then the undated ones. */
  readonly milestones: readonly WorkMilestone[];
  readonly unknown: WorkMilestonesUnknown;
};

export type WorkMilestonePeriod = "this_year" | "last_365_days" | "all";
export const WORK_MILESTONE_PERIODS: readonly WorkMilestonePeriod[] = ["this_year", "last_365_days", "all"];

const STATE_RANK: Readonly<Record<WorkMilestoneState, number>> = {
  recorded: 0,
  organization_reported: 1,
  confirmed: 2,
};
const KIND_RANK = new Map(WORK_MILESTONE_KINDS.map((k, i) => [k, i] as const));
const EPS = 1e-9;
/** Sums of figures rounded to the cent of an hour may differ by rounding. */
const HOURS_TOLERANCE = 0.05;

type OrgRef = { readonly organizationId: string | null; readonly organizationName: string | null };
const NO_ORG: OrgRef = { organizationId: null, organizationName: null };

/** One record that could state a fact. */
type Record_ = {
  readonly state: WorkMilestoneState;
  readonly org: OrgRef;
  readonly evidence: WorkMilestoneEvidence;
  readonly order: string;
};
/** A record whose day somebody stated. */
type Dated = Record_ & { readonly day: string; readonly precision: "day" | "month" };

/** Confirmed work inside a part-confirmed set of records: the day is one of
 *  the set's days, not earlier than `notBefore`, and the set does not say which. */
type Unnamed = Record_ & { readonly notBefore: string | null };

/**
 * The records that could be a "first":
 *  - `dated`: each states its day;
 *  - `undated`: each is real recorded work whose own day nobody stated. One
 *    of them may be earlier than every dated record, so while any exists the
 *    first is undated (rule 4);
 *  - `unnamed`: confirmed work inside a part-confirmed set of records, on a
 *    day the set does not name. It never displaces a stated confirmation the
 *    set cannot be earlier than; where it may be the earlier one, the first
 *    is undated rather than dated by the later record.
 */
type Pool = { readonly dated: Dated[]; readonly undated: Record_[]; readonly unnamed: Unnamed[] };
const emptyPool = (): Pool => ({ dated: [], undated: [], unnamed: [] });

/** The earliest dated record: by day, then the stronger state, then a stable key. */
function earliest(candidates: readonly Dated[]): Dated | null {
  let best: Dated | null = null;
  for (const c of candidates) {
    if (
      best === null ||
      c.day < best.day ||
      (c.day === best.day &&
        (STATE_RANK[c.state] > STATE_RANK[best.state] ||
          (STATE_RANK[c.state] === STATE_RANK[best.state] && c.order < best.order)))
    ) {
      best = c;
    }
  }
  return best;
}

/** The one organization every record names, or none. */
function commonOrg(records: readonly Record_[]): OrgRef {
  const first = records[0]?.org ?? NO_ORG;
  return records.every((r) => r.org.organizationId === first.organizationId) ? first : NO_ORG;
}

type First = Pick<WorkMilestone, "date" | "datePrecision" | "state" | "organizationId" | "organizationName" | "evidence">;

/** The "first" a pool states, or null when it holds no record at all. */
function firstOf(pool: Pool): First | null {
  const dated = earliest(pool.dated);
  // A part-confirmed set that begins before the earliest stated record may
  // hold the earlier one; a set that begins on or after it cannot.
  const mayBeEarlier = pool.unnamed.filter((r) => dated === null || r.notBefore === null || r.notBefore < dated.day);
  const withoutDay: Record_[] = [...pool.undated, ...mayBeEarlier];
  if (withoutDay.length > 0) {
    // Which record is the first is not known: the weakest state any of the
    // possible ones has, and an organization only when all name the same one.
    const possible: Record_[] = [...withoutDay, ...(dated ? [dated] : [])];
    const weakest = possible.reduce((w, r) => (STATE_RANK[r.state] < STATE_RANK[w.state] ? r : w));
    return { date: null, datePrecision: null, state: weakest.state, ...commonOrg(possible), evidence: withoutDay[0].evidence };
  }
  if (dated) {
    return { date: dated.day, datePrecision: dated.precision, state: dated.state, ...dated.org, evidence: dated.evidence };
  }
  return null;
}

function isoDayMinus(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

const blank = {
  organizationId: null,
  organizationName: null,
  projectId: null,
  projectName: null,
  skillSlug: null,
  hoursMark: null,
  confirmedHours: null,
} as const;

type JournalLine = WorkIntelligence["journalAllTime"][number];

/**
 * One journal line's entries into the two pools. Every entry answers for
 * itself: it is dated only by a day it states, and confirmed only when it was
 * approved — with or without a stated duration.
 */
function addJournalLine(l: JournalLine, org: OrgRef, asOfIso: string, recorded: Pool, confirmed: Pool): void {
  const order = `journal:${l.engagementContextId ?? ""}|${l.projectId ?? ""}`;
  const undatedRecord = (state: WorkMilestoneState): Record_ => ({ state, org, evidence: { kind: "journal", day: null }, order });
  let placed = 0;
  for (const d of l.entryDays) {
    if (d.entries <= 0) continue;
    placed += d.entries;
    const stated = Math.min(d.entries, Math.max(0, d.statedEntries ?? 0));
    const approved = Math.min(d.entries, Math.max(0, d.approvedEntries ?? 0));
    const approvedStated = Math.min(stated, approved, Math.max(0, d.approvedStatedEntries ?? 0));
    const usable = isValidIsoDate(d.day) && d.day <= asOfIso;
    const at = (state: WorkMilestoneState): Dated => ({
      day: d.day,
      precision: "day",
      state,
      org,
      evidence: { kind: "journal", day: d.day },
      order,
    });
    if (usable && stated > 0) recorded.dated.push(at(approvedStated > 0 ? "confirmed" : "recorded"));
    if (!usable || d.entries > stated) recorded.undated.push(undatedRecord("recorded"));
    if (usable && approvedStated > 0) confirmed.dated.push(at("confirmed"));
    if (approved > approvedStated || (!usable && approved > 0)) confirmed.undated.push(undatedRecord("confirmed"));
  }
  // Entries with neither a duration nor a stated day stand on no day at all.
  const unplaced = Math.max(0, l.unplacedEntries ?? l.entries - placed);
  if (unplaced > 0) recorded.undated.push(undatedRecord("recorded"));
  if (Math.max(0, l.unplacedApprovedEntries ?? 0) > 0) confirmed.undated.push(undatedRecord("confirmed"));
}

/**
 * One organization line into the two pools. Day records state their days; a
 * period record states a span, whose start is shown to the month. The line's
 * first day is confirmed only when the whole line is.
 */
function addOrganizationLine(l: ExperienceHourLine, org: OrgRef, asOfIso: string, recorded: Pool, confirmed: Pool): void {
  if (!l.from || !isValidIsoDate(l.from) || l.from > asOfIso) return;
  const attested = l.attestedHours ?? 0;
  const whole = l.hours > EPS && attested >= l.hours - EPS;
  const evidence: WorkMilestoneEvidence = { kind: "organization_history", organizationId: l.organizationId };
  const precision = l.source === "organization_period" ? "month" : "day";
  recorded.dated.push({
    day: l.from,
    precision,
    state: whole ? "confirmed" : "organization_reported",
    org,
    evidence,
    order: l.key,
  });
  if (whole) confirmed.dated.push({ day: l.from, precision, state: "confirmed", org, evidence, order: l.key });
  else if (attested > EPS) confirmed.unnamed.push({ state: "confirmed", org, evidence, order: l.key, notBefore: l.from });
}

/**
 * Recorded work whose duration is not stated (`durationPending`) is still
 * recorded work: it can be the first. Dated by the earliest day its records
 * cover — a work day only when every dated record is a day record — and
 * undated when a record carries no date at all.
 */
function addPendingRecords(
  p: ProfessionalExperience["durationPending"][number],
  org: OrgRef,
  asOfIso: string,
  recorded: Pool,
): void {
  const evidence: WorkMilestoneEvidence = { kind: "organization_history", organizationId: p.organizationId };
  const base: Record_ = { state: "organization_reported", org, evidence, order: p.key };
  if (p.from && isValidIsoDate(p.from) && p.from <= asOfIso) {
    const dayRecordsOnly = p.days > 0 && p.days === p.records - p.undated;
    recorded.dated.push({ ...base, day: p.from, precision: dayRecordsOnly ? "day" : "month" });
  }
  if (p.undated > 0) recorded.undated.push(base);
}

export function deriveWorkMilestones(input: {
  /** The one professional-experience reading (null = journal unreadable). */
  readonly experience: ProfessionalExperience | null;
  /** The work model that reading was derived from. */
  readonly wi: WorkIntelligence | null;
  /** False when the person's relationships could not be read. */
  readonly relationshipsKnown: boolean;
  /** Finished projects as read; null / omitted = not read (UNKNOWN). */
  readonly finishedProjects?: FinishedProjectsRead | null;
}): WorkMilestonesReading | null {
  const { experience, wi } = input;
  if (!experience || !wi) return null;

  const asOfIso = wi.historyEndIso;
  const organizationUnknown = wi.organizationRecords === null;
  const olderEntries = wi.coverage.truncated;
  const skillsWhole = wi.scope === "all" && !wi.coverage.truncated && !wi.coverage.linksTruncated;
  const unknown: WorkMilestonesUnknown = {
    olderEntries,
    organizationRecords: organizationUnknown,
    organizations: !input.relationshipsKnown,
    projects: input.finishedProjects == null || input.finishedProjects.unread > 0,
    skills: !skillsWhole,
  };
  // A "first", and a total, is only what it says when everything was read.
  const historyWhole = !olderEntries && !organizationUnknown;

  // ── who each context and each placed organization line belongs to ─────
  const orgByContext = new Map<string, OrgRef>();
  for (const r of experience.roles) {
    if (r.engagementContextId) {
      orgByContext.set(r.engagementContextId, {
        organizationId: r.organizationId,
        organizationName: r.organizationName,
      });
    }
  }
  const nameById = new Map<string, string>();
  const entityByPlacement = new Map<string, { key: string; name: string | null }>();
  for (const o of experience.organizations) {
    if (o.kind === "organization" && o.organizationId && o.organizationName) {
      nameById.set(o.organizationId, o.organizationName);
    }
    if (o.kind === "earlier_legal_entity" && o.organizationId) {
      for (const p of o.businessPeriods) {
        entityByPlacement.set(`${o.organizationId}|${p.label}`, { key: o.key, name: o.organizationName });
      }
    }
  }
  const orgOfContext = (contextId: string | null): OrgRef => {
    const ref = contextId ? orgByContext.get(contextId) : undefined;
    if (!ref) return NO_ORG;
    return {
      organizationId: ref.organizationId,
      organizationName: ref.organizationName ?? (ref.organizationId ? (nameById.get(ref.organizationId) ?? null) : null),
    };
  };
  /** The row a record stands in: the organization, or the earlier legal
   *  entity its stated period places it in. */
  const rowOf = (
    organizationId: string | null,
    organizationName: string | null,
    periodLabel: string | null,
  ): { key: string; ref: OrgRef } | null => {
    if (!organizationId) return null;
    const entity = periodLabel ? entityByPlacement.get(`${organizationId}|${periodLabel}`) : undefined;
    if (entity) return { key: entity.key, ref: { organizationId, organizationName: entity.name } };
    return { key: organizationId, ref: { organizationId, organizationName: organizationName ?? nameById.get(organizationId) ?? null } };
  };
  const organizationLines = experience.lines.filter((l) => l.source !== "journal");

  const milestones: WorkMilestone[] = [];

  // ── first recorded work · first confirmed work · per organization ─────
  if (historyWhole) {
    const recorded = emptyPool();
    const confirmed = emptyPool();
    const byRow = new Map<string, Pool>();
    const rowPool = (key: string): Pool => {
      let pool = byRow.get(key);
      if (!pool) {
        pool = emptyPool();
        byRow.set(key, pool);
      }
      return pool;
    };
    /** Per-organization confirmations are not a fact of this reading. */
    const unused = emptyPool();

    for (const l of wi.journalAllTime) {
      const org = orgOfContext(l.engagementContextId);
      addJournalLine(l, org, asOfIso, recorded, confirmed);
      if (org.organizationId) addJournalLine(l, org, asOfIso, rowPool(org.organizationId), unused);
    }
    for (const l of organizationLines) {
      const row = rowOf(l.organizationId, l.organizationName, l.periodLabel);
      addOrganizationLine(l, row?.ref ?? NO_ORG, asOfIso, recorded, confirmed);
      if (row) addOrganizationLine(l, row.ref, asOfIso, rowPool(row.key), unused);
    }
    for (const p of experience.durationPending) {
      const row = rowOf(p.organizationId, p.organizationName, p.periodLabel);
      addPendingRecords(p, row?.ref ?? NO_ORG, asOfIso, recorded);
      if (row) addPendingRecords(p, row.ref, asOfIso, rowPool(row.key));
    }

    const first = firstOf(recorded);
    if (first) milestones.push({ ...blank, key: "first_recorded_work", kind: "first_recorded_work", ...first });
    const firstConfirmed = firstOf(confirmed);
    if (firstConfirmed) {
      milestones.push({ ...blank, key: "first_confirmed_work", kind: "first_confirmed_work", ...firstConfirmed, state: "confirmed" });
    }
    // An organization worked with: named only when relationships were read.
    if (input.relationshipsKnown) {
      for (const [key, pool] of byRow) {
        const firstThere = firstOf(pool);
        if (!firstThere) continue;
        milestones.push({
          ...blank,
          key: `organization_first_work:${key}`,
          kind: "organization_first_work",
          ...firstThere,
        });
      }
    }
  }

  // ── a finished project the person has recorded work on ────────────────
  // The organization's own statement that the project is finished: its state
  // is the organization's, whatever was confirmed about the person's hours,
  // and it carries no date (a planned end is not the day it was finished).
  const seenProjects = new Set<string>();
  for (const f of input.finishedProjects?.finished ?? []) {
    if (seenProjects.has(f.projectId)) continue;
    const rows = experience.projects.filter((p) => p.projectId === f.projectId);
    if (rows.length === 0) continue;
    seenProjects.add(f.projectId);
    milestones.push({
      ...blank,
      key: `project_finished:${f.projectId}`,
      kind: "project_finished",
      date: null,
      datePrecision: null,
      state: "organization_reported",
      organizationId: rows[0].organizationId,
      organizationName: rows[0].organizationName,
      projectId: f.projectId,
      projectName: f.title?.trim() || rows.find((p) => p.projectName)?.projectName || null,
      evidence: { kind: "project", projectId: f.projectId },
    });
  }

  // ── a competence first recorded in work · confirmed by another party ──
  for (const s of wi.skills) {
    if (skillsWhole && s.entries > 0) {
      // Dated only when every linked entry states its own work day.
      const day = s.firstStatedWorkedDay ?? null;
      const dated = day !== null && isValidIsoDate(day) && day <= asOfIso && (s.unstatedEntries ?? s.entries) === 0;
      milestones.push({
        ...blank,
        key: `skill_first_recorded:${s.slug}`,
        kind: "skill_first_recorded",
        date: dated ? day : null,
        datePrecision: dated ? "day" : null,
        state: "recorded",
        skillSlug: s.slug,
        evidence: { kind: "journal", day: dated ? day : null },
      });
    }
    // The tier is the skill row's own standing confirmation by another
    // party; the day it was given is not part of this reading.
    if (s.tier === "manager_confirmed") {
      milestones.push({
        ...blank,
        key: `skill_confirmed:${s.slug}`,
        kind: "skill_confirmed",
        date: null,
        datePrecision: null,
        state: "confirmed",
        skillSlug: s.slug,
        evidence: { kind: "skill", slug: s.slug },
      });
    }
  }

  // ── steps of confirmed work, as the ledger states them ────────────────
  // Withheld with the total itself: when relationships, older entries or the
  // organizations' records were not read, the confirmed figure is not known.
  if (historyWhole && input.relationshipsKnown && experience.hours !== null) {
    const confirmedHours = experience.ledger.byState.confirmed;
    const reached = CONFIRMED_HOURS_MARKS.filter((m) => confirmedHours >= m - EPS);
    const highest = reached[reached.length - 1];
    if (highest !== undefined) {
      const crossed = confirmedStepDays(experience, wi, confirmedHours, reached);
      for (const mark of reached) {
        const day = crossed?.get(mark) ?? null;
        // A step with no day adds nothing below the highest one.
        if (day === null && mark !== highest) continue;
        milestones.push({
          ...blank,
          key: `confirmed_hours_reached:${mark}`,
          kind: "confirmed_hours_reached",
          date: day,
          datePrecision: day ? "day" : null,
          state: "confirmed",
          hoursMark: mark,
          confirmedHours: mark === highest ? confirmedHours : null,
          evidence: { kind: "hours_ledger" },
        });
      }
    }
  }

  milestones.sort((x, y) => {
    if (x.date !== null && y.date !== null && x.date !== y.date) return x.date < y.date ? 1 : -1;
    if ((x.date === null) !== (y.date === null)) return x.date === null ? 1 : -1;
    return (
      (KIND_RANK.get(x.kind) ?? 0) - (KIND_RANK.get(y.kind) ?? 0) ||
      (y.hoursMark ?? 0) - (x.hoursMark ?? 0) ||
      x.key.localeCompare(y.key)
    );
  });

  const yearRow = wi.periods.find((p) => p.key === "year");
  return {
    asOfIso,
    yearStartIso: `${asOfIso.slice(0, 4)}-01-01`,
    last365DaysStartIso: yearRow?.startIso ?? isoDayMinus(asOfIso, 364),
    milestones,
    unknown,
  };
}

/**
 * The day each step of confirmed work was reached — only when the ledger's
 * whole confirmed figure is the person's own approved entries on days those
 * entries state. Then the running sum by day is exact. With any confirmed
 * hour on an unstated day, in an organization's record, or left out of the
 * total, the day is not known: `null`, and the step stands undated.
 */
function confirmedStepDays(
  experience: ProfessionalExperience,
  wi: WorkIntelligence,
  confirmedHours: number,
  marks: readonly number[],
): Map<number, string> | null {
  for (const l of experience.lines) {
    if (l.source === "journal" ? !l.counted : l.counted && (l.attestedHours ?? 0) > EPS) return null;
  }
  const byDay = new Map<string, number>();
  let confirmed = 0;
  let statedConfirmed = 0;
  for (const l of wi.journalAllTime) {
    for (const d of l.hoursByDay) {
      confirmed += d.confirmedHours;
      const stated = d.statedConfirmedHours ?? 0;
      statedConfirmed += stated;
      if (stated > EPS) byDay.set(d.day, (byDay.get(d.day) ?? 0) + stated);
    }
  }
  if (Math.abs(confirmed - statedConfirmed) > HOURS_TOLERANCE) return null;
  if (Math.abs(statedConfirmed - confirmedHours) > HOURS_TOLERANCE) return null;
  const out = new Map<number, string>();
  let running = 0;
  for (const day of [...byDay.keys()].sort()) {
    if (!isValidIsoDate(day)) return null;
    running += byDay.get(day) ?? 0;
    for (const mark of marks) {
      if (!out.has(mark) && running >= mark - HOURS_TOLERANCE) out.set(mark, day);
    }
  }
  return out;
}

/**
 * The work model and relationships narrowed to ONE organization: the journal
 * lines written in that organization's engagement contexts and the records
 * that organization holds. A line whose organization is not known is left
 * out. For a viewer who may read the person's work in several organizations:
 * a figure worded "in your organization" is then that organization's alone.
 */
export function scopeWorkModelToOrganization(
  wi: WorkIntelligence,
  relationships: readonly ExperienceRelationship[],
  organizationId: string,
): { readonly wi: WorkIntelligence; readonly relationships: ExperienceRelationship[] } {
  // Ids are compared as ids, whatever case a pointer stored them in.
  const wanted = organizationId.toLowerCase();
  const isOwn = (id: string | null | undefined): boolean => typeof id === "string" && id.toLowerCase() === wanted;
  const own = relationships.filter((r) => isOwn(r.organizationId));
  const contexts = new Set(own.flatMap((r) => (r.engagementContextId ? [r.engagementContextId] : [])));
  const ofOrganization = <T extends { readonly organizationId: string }>(
    rows: readonly T[] | null | undefined,
  ): T[] | null | undefined => (rows == null ? rows : rows.filter((r) => isOwn(r.organizationId)));
  return {
    relationships: own,
    wi: {
      ...wi,
      // `organizationRecords` (per-period totals over every organization) is
      // kept as read: the experience reading only asks whether it is null.
      journalAllTime: wi.journalAllTime.filter((l) => l.engagementContextId !== null && contexts.has(l.engagementContextId)),
      // Competence figures are over everything this reader may see and cannot
      // be narrowed to one organization here: left out, never carried across.
      skills: [],
      organizationDayRecords: ofOrganization(wi.organizationDayRecords),
      organizationContextRecords: ofOrganization(wi.organizationContextRecords),
      organizationPeriodRecords: ofOrganization(wi.organizationPeriodRecords) ?? null,
      organizationPendingRecords: ofOrganization(wi.organizationPendingRecords),
    },
  };
}

/**
 * The milestones of a work model and the person's relationships, through the
 * one experience reading — for a surface that holds the model but not the
 * derived history. `relationships: null` = unreadable (see `unknown`).
 */
export function workMilestonesOf(
  wi: WorkIntelligence | null | undefined,
  relationships: readonly ExperienceRelationship[] | null | undefined,
  finishedProjects?: FinishedProjectsRead | null,
): WorkMilestonesReading | null {
  if (!wi) return null;
  return deriveWorkMilestones({
    experience: deriveProfessionalExperience({ wi, relationships: [...(relationships ?? [])] }),
    wi,
    relationshipsKnown: relationships != null,
    finishedProjects,
  });
}

/**
 * What was newly reached in a period: the dated milestones inside it, newest
 * first. An undated fact belongs to no period — it is listed under `all`
 * only, and counted apart elsewhere so it is never read as "nothing".
 */
export function milestonesInPeriod(
  reading: WorkMilestonesReading,
  period: WorkMilestonePeriod,
): { readonly dated: readonly WorkMilestone[]; readonly undated: readonly WorkMilestone[]; readonly undatedCount: number } {
  const undatedAll = reading.milestones.filter((m) => m.date === null);
  const datedAll = reading.milestones.filter((m) => m.date !== null);
  if (period === "all") return { dated: datedAll, undated: undatedAll, undatedCount: undatedAll.length };
  const start = period === "this_year" ? reading.yearStartIso : reading.last365DaysStartIso;
  return {
    dated: datedAll.filter((m) => (m.date as string) >= start && (m.date as string) <= reading.asOfIso),
    undated: [],
    undatedCount: undatedAll.length,
  };
}
