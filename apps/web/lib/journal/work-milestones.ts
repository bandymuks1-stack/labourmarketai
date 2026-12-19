import type { HoursState } from "@/lib/journal/hours-ledger";
import {
  deriveProfessionalExperience,
  type ExperienceHourLine,
  type ExperienceRelationship,
  type ProfessionalExperience,
} from "@/lib/journal/professional-experience";
import type { JournalAllTimeLine, WorkIntelligence } from "@/lib/journal/work-intelligence";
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
 *  2. EVERY FACT ONCE (P8). One milestone per fact: one first recorded work,
 *     one per organization, per finished project, per competence. The
 *     confirmed figure is the hours ledger's own `byState.confirmed`, so work
 *     recorded twice is counted once here as it is there.
 *  3. STATES STAY APART. Each milestone carries the state of the record that
 *     states it: the person's own record, an organization's record, or
 *     confirmed by another party. A stronger state is never borrowed from a
 *     neighbouring line.
 *  4. NO INVENTED DATE. A fact is dated only by a day somebody stated: a work
 *     day stated on an entry, an organization's work day, a stated span, a
 *     project's stated end day. A fact whose own day is not stated is undated;
 *     the day an entry was merely typed in is no work date.
 *  5. UNKNOWN IS NOT ZERO. An unreadable journal yields no reading at all
 *     (`null`). A part that could not be read (older entries, the organization
 *     ledger, relationships, projects, skills) is named in `unknown`, and the
 *     "first …" facts that part could change are withheld, never guessed.
 *  6. NO LEVEL, NO SCORE. A mark of confirmed time is a plain figure of the
 *     ledger. Nothing here compares the person with anybody.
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

/** Whole hours of work confirmed by others that are named as a fact once the
 *  ledger holds them. Only the highest one reached is listed. */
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
  /** `month` = a span somebody chose or the system derived: shown to the month. */
  readonly datePrecision: "day" | "month" | null;
  readonly state: WorkMilestoneState;
  /** The organization the work was done for (journal) or that recorded it. */
  readonly organizationId: string | null;
  readonly organizationName: string | null;
  readonly projectId: string | null;
  readonly projectName: string | null;
  readonly skillSlug: string | null;
  /** `confirmed_hours_reached`: the mark, and the ledger's exact figure. */
  readonly hoursMark: number | null;
  readonly confirmedHours: number | null;
  readonly evidence: WorkMilestoneEvidence;
};

/** A project an organization marked finished, as the caller read it. */
export type FinishedProjectFact = {
  readonly projectId: string;
  readonly title: string | null;
  /** The project's stated end day, or null. */
  readonly endDate: string | null;
};

export type WorkMilestonesUnknown = {
  /** The entry read stopped at a ceiling: an older entry may exist. */
  readonly olderEntries: boolean;
  /** The organization ledger could not be read. */
  readonly organizationRecords: boolean;
  /** Relationships could not be read: entries are not placed in organizations. */
  readonly organizations: boolean;
  /** Finished projects were not read. */
  readonly projects: boolean;
  /** The skill figures do not cover the whole history. */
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
/** Sorts after every real day: a record the model places on no day. */
const NO_DAY = "9999-12-31";

type OrgRef = { readonly organizationId: string | null; readonly organizationName: string | null };
const NO_ORG: OrgRef = { organizationId: null, organizationName: null };

/** One record that could state a fact: the day it is accounted on, and
 *  whether somebody stated that day. */
type Candidate = {
  readonly day: string;
  readonly stated: boolean;
  readonly precision: "day" | "month";
  readonly state: WorkMilestoneState;
  readonly org: OrgRef;
  readonly evidence: WorkMilestoneEvidence;
  readonly order: string;
};

/** The earliest candidate: by day, then the stronger state, then a stable key. */
function earliest(candidates: readonly Candidate[]): Candidate | null {
  let best: Candidate | null = null;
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

/** The date a candidate gives its fact: its day when stated, else none. */
function dateOf(c: Candidate): Pick<WorkMilestone, "date" | "datePrecision"> {
  return c.stated ? { date: c.day, datePrecision: c.precision } : { date: null, datePrecision: null };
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

/** Journal entries of one line as candidates: every accounting day once. */
function journalCandidates(l: JournalAllTimeLine, org: OrgRef, confirmedOnly: boolean): Candidate[] {
  const confirmedByDay = new Map(l.hoursByDay.map((d) => [d.day, d.confirmedHours] as const));
  const order = `journal:${l.engagementContextId ?? ""}|${l.projectId ?? ""}`;
  const out: Candidate[] = [];
  for (const d of l.entryDays) {
    if (d.entries <= 0 || !isValidIsoDate(d.day)) continue;
    const confirmed = (confirmedByDay.get(d.day) ?? 0) > EPS;
    if (confirmedOnly && !confirmed) continue;
    out.push({
      day: d.day,
      stated: d.hasStatedWorkDay,
      precision: "day",
      state: confirmed ? "confirmed" : "recorded",
      org,
      evidence: { kind: "journal", day: d.hasStatedWorkDay ? d.day : null },
      order,
    });
  }
  // Entries with neither a duration nor a stated day sit on no day of the
  // model. They are still recorded work: when the line holds nothing else,
  // the fact stands undated; next to dated records they decide no "first".
  if (!confirmedOnly && out.length === 0 && l.entries > 0) {
    out.push({
      day: NO_DAY,
      stated: false,
      precision: "day",
      state: "recorded",
      org,
      evidence: { kind: "journal", day: null },
      order,
    });
  }
  return out;
}

/** An organization's line as a candidate. Its first day is confirmed only
 *  when the whole line is: a part-confirmed line does not say which days. */
function organizationCandidate(l: ExperienceHourLine, org: OrgRef, confirmedOnly: boolean): Candidate | null {
  if (!l.from || !isValidIsoDate(l.from)) return null;
  const attested = l.attestedHours ?? 0;
  const whole = l.hours > EPS && attested >= l.hours - EPS;
  if (confirmedOnly && attested <= EPS) return null;
  return {
    day: l.from,
    // A part-confirmed line holds confirmed work on a day it does not name.
    stated: confirmedOnly ? whole : true,
    precision: l.source === "organization_period" && l.spanProvenance !== "source" ? "month" : "day",
    state: whole ? "confirmed" : confirmedOnly ? "confirmed" : "organization_reported",
    org,
    evidence: { kind: "organization_history", organizationId: l.organizationId },
    order: l.key,
  };
}

export function deriveWorkMilestones(input: {
  /** The one professional-experience reading (null = journal unreadable). */
  readonly experience: ProfessionalExperience | null;
  /** The work model that reading was derived from. */
  readonly wi: WorkIntelligence | null;
  /** False when the person's relationships could not be read. */
  readonly relationshipsKnown: boolean;
  /** Finished projects as read; null / omitted = not read (UNKNOWN). */
  readonly finishedProjects?: readonly FinishedProjectFact[] | null;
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
    projects: input.finishedProjects == null,
    skills: !skillsWhole,
  };
  // A "first" is only a first when everything before it was read.
  const firstsKnown = !olderEntries && !organizationUnknown;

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
  const organizationLines = experience.lines.filter((l) => l.source !== "journal");
  /** The row an organization line stands in: the organization, or the
   *  earlier legal entity its stated period places it in. */
  const rowOfLine = (l: ExperienceHourLine): { key: string; ref: OrgRef } | null => {
    if (!l.organizationId) return null;
    const entity = l.periodLabel ? entityByPlacement.get(`${l.organizationId}|${l.periodLabel}`) : undefined;
    if (entity) return { key: entity.key, ref: { organizationId: l.organizationId, organizationName: entity.name } };
    return {
      key: l.organizationId,
      ref: { organizationId: l.organizationId, organizationName: l.organizationName ?? nameById.get(l.organizationId) ?? null },
    };
  };

  const milestones: WorkMilestone[] = [];

  // ── first recorded work · first confirmed work ────────────────────────
  if (firstsKnown) {
    const all: Candidate[] = [];
    const confirmed: Candidate[] = [];
    for (const l of wi.journalAllTime) {
      const org = orgOfContext(l.engagementContextId);
      all.push(...journalCandidates(l, org, false));
      confirmed.push(...journalCandidates(l, org, true));
    }
    for (const l of organizationLines) {
      const ref = rowOfLine(l)?.ref ?? NO_ORG;
      const any = organizationCandidate(l, ref, false);
      if (any) all.push(any);
      const conf = organizationCandidate(l, ref, true);
      if (conf) confirmed.push(conf);
    }
    const first = earliest(all);
    if (first) {
      milestones.push({
        ...blank,
        key: "first_recorded_work",
        kind: "first_recorded_work",
        ...dateOf(first),
        state: first.state,
        ...first.org,
        evidence: first.evidence,
      });
    }
    const firstConfirmed = earliest(confirmed);
    if (firstConfirmed) {
      milestones.push({
        ...blank,
        key: "first_confirmed_work",
        kind: "first_confirmed_work",
        ...dateOf(firstConfirmed),
        state: "confirmed",
        ...firstConfirmed.org,
        evidence: firstConfirmed.evidence,
      });
    }
  }

  // ── an organization worked with: its first recorded work ──────────────
  if (firstsKnown && input.relationshipsKnown) {
    const byRow = new Map<string, Candidate[]>();
    const add = (key: string, c: Candidate) => {
      const list = byRow.get(key) ?? [];
      list.push(c);
      byRow.set(key, list);
    };
    for (const l of wi.journalAllTime) {
      const org = orgOfContext(l.engagementContextId);
      if (!org.organizationId) continue;
      for (const c of journalCandidates(l, org, false)) add(org.organizationId, c);
    }
    for (const l of organizationLines) {
      const row = rowOfLine(l);
      const c = row ? organizationCandidate(l, row.ref, false) : null;
      if (row && c) add(row.key, c);
    }
    for (const [key, list] of byRow) {
      const first = earliest(list);
      if (!first) continue;
      milestones.push({
        ...blank,
        key: `organization_first_work:${key}`,
        kind: "organization_first_work",
        ...dateOf(first),
        state: first.state,
        ...first.org,
        evidence: first.evidence,
      });
    }
  }

  // ── a finished project the person has recorded work on ────────────────
  const seenProjects = new Set<string>();
  for (const f of input.finishedProjects ?? []) {
    if (seenProjects.has(f.projectId)) continue;
    const rows = experience.projects.filter((p) => p.projectId === f.projectId);
    if (rows.length === 0) continue;
    seenProjects.add(f.projectId);
    const states = rows.reduce<Record<HoursState, number>>(
      (acc, p) => ({
        actual: acc.actual + p.byState.actual,
        reported: acc.reported + p.byState.reported,
        estimated: acc.estimated + p.byState.estimated,
        confirmed: acc.confirmed + p.byState.confirmed,
      }),
      { actual: 0, reported: 0, estimated: 0, confirmed: 0 },
    );
    const ownRecord = experience.lines.some((l) => l.projectId === f.projectId && l.source === "journal");
    // A finish day that has not come yet is a plan, not a fact.
    const dated = f.endDate !== null && isValidIsoDate(f.endDate) && f.endDate <= asOfIso;
    milestones.push({
      ...blank,
      key: `project_finished:${f.projectId}`,
      kind: "project_finished",
      date: dated ? f.endDate : null,
      datePrecision: dated ? "day" : null,
      state: states.confirmed > EPS ? "confirmed" : ownRecord ? "recorded" : "organization_reported",
      organizationId: rows[0].organizationId,
      organizationName: rows[0].organizationName,
      projectId: f.projectId,
      projectName: f.title?.trim() || rows.find((p) => p.projectName)?.projectName || null,
      evidence: { kind: "project", projectId: f.projectId },
    });
  }

  // ── a competence first recorded in work · confirmed by another party ──
  const statedDays = new Set<string>();
  for (const l of wi.journalAllTime) for (const d of l.entryDays) if (d.hasStatedWorkDay) statedDays.add(d.day);
  for (const s of wi.skills) {
    if (skillsWhole && s.entries > 0) {
      const dated = s.firstWorkedDay !== null && statedDays.has(s.firstWorkedDay);
      milestones.push({
        ...blank,
        key: `skill_first_recorded:${s.slug}`,
        kind: "skill_first_recorded",
        date: dated ? s.firstWorkedDay : null,
        datePrecision: dated ? "day" : null,
        state: "recorded",
        skillSlug: s.slug,
        evidence: { kind: "journal", day: dated ? s.firstWorkedDay : null },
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

  // ── confirmed work time, as the ledger states it ──────────────────────
  if (input.relationshipsKnown && experience.hours !== null) {
    const confirmedHours = experience.ledger.byState.confirmed;
    const mark = [...CONFIRMED_HOURS_MARKS].reverse().find((m) => confirmedHours >= m - EPS);
    if (mark !== undefined) {
      milestones.push({
        ...blank,
        key: "confirmed_hours_reached",
        kind: "confirmed_hours_reached",
        date: null,
        datePrecision: null,
        state: "confirmed",
        hoursMark: mark,
        confirmedHours,
        evidence: { kind: "hours_ledger" },
      });
    }
  }

  milestones.sort((x, y) => {
    if (x.date !== null && y.date !== null && x.date !== y.date) return x.date < y.date ? 1 : -1;
    if ((x.date === null) !== (y.date === null)) return x.date === null ? 1 : -1;
    return (KIND_RANK.get(x.kind) ?? 0) - (KIND_RANK.get(y.kind) ?? 0) || x.key.localeCompare(y.key);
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
 * The milestones of a work model and the person's relationships, through the
 * one experience reading — for a surface that holds the model but not the
 * derived history. `relationships: null` = unreadable (see `unknown`).
 */
export function workMilestonesOf(
  wi: WorkIntelligence | null | undefined,
  relationships: readonly ExperienceRelationship[] | null | undefined,
  finishedProjects?: readonly FinishedProjectFact[] | null,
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
