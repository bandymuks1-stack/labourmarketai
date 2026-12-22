import {
  CONFIRMED_HOURS_STEPS,
  confirmedHoursStanding,
  type ConfirmedHoursStep,
} from "@/lib/journal/confirmed-hours-steps";
import type { ProfessionalExperience } from "@/lib/journal/professional-experience";
import {
  deriveWorkIntelligence,
  workPeriodBounds,
  type WorkIntelligence,
  type WorkIntelligenceEntry,
  type WorkRange,
} from "@/lib/journal/work-intelligence";

/**
 * DIVISIONS AND LEAGUES — derived readings of real work (decision 0035).
 * Pure: no IO, no clock, no i18n; nothing is stored (decision 0024).
 *
 * Every figure here comes from the ONE work model (`deriveWorkIntelligence`,
 * the model behind the one history of decision 0025): the hours a record
 * names a kind of work for, and the part of them another party confirmed.
 *
 * Rules, each pinned by divisions.test.ts:
 *
 *  1. ONE KIND OF WORK AT A TIME. A division belongs to one kind of work (the
 *     label the record itself carries: a profession of the catalogue or the
 *     person's own wording). A person or a team holds one per kind of work.
 *     Nothing here adds two kinds of work together, and no field describes a
 *     person, a team or an organization across kinds of work.
 *  2. CONFIRMED BY ANOTHER PARTY ONLY. The step is read from confirmed hours:
 *     hours on entries somebody other than the person approved. The person's
 *     own record is shown beside it and moves no step.
 *  3. NO CONFIRMED WORK, NO DIVISION. Below the first step there is no
 *     division, and it is said so; there is no "lowest" one.
 *  4. UNKNOWN IS NOT ZERO. An unreadable or cut-short history yields no
 *     reading; unreadable projects leave the project figure null.
 *  5. WORK THAT NAMES NO KIND OF WORK stands apart. An organization's hour
 *     records carry no kind of work, so their confirmed hours are stated as
 *     unattributed and enter no division.
 *  6. A TEAM'S WORK IS ITS MEMBERS' WORK WHILE THEY WERE MEMBERS. Hours a
 *     person recorded before joining or after leaving are not the team's.
 *  7. A TABLE NAMES ITS MEASURE. Teams are ordered by one named measure of
 *     one kind of work in one period. People are never ordered against each
 *     other: inside a division they stand by name.
 */

export { CONFIRMED_HOURS_STEPS, type ConfirmedHoursStep };

/**
 * What a figure measures, in the one order every row states it (decision
 * 0035): kind of work · measure · period. Each part arrives already in the
 * viewer's language; the joint is a separator, not a sentence.
 */
export function figureLabel(activity: string, measure: string, period: string): string {
  return `${activity} · ${measure} · ${period}`;
}

const round2 = (n: number): number => Math.round(n * 100) / 100;
const DAY_RX = /^\d{4}-\d{2}-\d{2}$/;

/** One kind of work as the work model states it. */
export type ActivityFigures = {
  /** The model's own key: a profession slug or the person's own wording. */
  readonly activityKey: string;
  /** Hours whose record names this kind of work. */
  readonly recordedHours: number;
  /** Of them, hours on entries another party approved. */
  readonly confirmedHours: number;
  readonly entries: number;
  readonly lastWorkedDay: string | null;
  readonly projectIds: readonly string[];
  /** The records behind the hours, so the row can open exactly them. */
  readonly entryIds: readonly string[];
};

export function activityFiguresOf(wi: Pick<WorkIntelligence, "activities">): ActivityFigures[] {
  return wi.activities.map((a) => ({
    activityKey: a.key,
    recordedHours: a.hours,
    confirmedHours: a.confirmedHours,
    entries: a.entries,
    lastWorkedDay: a.lastWorkedDay,
    projectIds: a.projectIds,
    entryIds: a.entryIds,
  }));
}

/** One stretch of the path between two steps, and how much of it is walked (0..1). */
export type StepStretch = {
  readonly step: ConfirmedHoursStep;
  /** Walked with hours another party confirmed. */
  readonly confirmed: number;
  /** Walked with recorded hours, the confirmed ones included. */
  readonly recorded: number;
};

/**
 * One kind of work drawn on the shared steps. Every stretch has the same
 * width, so a first hundred hours is as visible as the last five thousand.
 * The step itself is still read from confirmed hours only (rule 2).
 */
export function stepPath(figures: Pick<ActivityFigures, "confirmedHours" | "recordedHours">): StepStretch[] {
  const walked = (hours: number, from: number, to: number): number =>
    Math.min(1, Math.max(0, (hours - from) / (to - from)));
  const recorded = Math.max(figures.recordedHours, figures.confirmedHours);
  return CONFIRMED_HOURS_STEPS.map((step, i) => {
    const from = i === 0 ? 0 : CONFIRMED_HOURS_STEPS[i - 1]!;
    return { step, confirmed: walked(figures.confirmedHours, from, step), recorded: walked(recorded, from, step) };
  });
}

// ── a person ────────────────────────────────────────────────────────────

/** One kind of work and where its confirmed hours stand. */
export type ActivityDivision = ActivityFigures & {
  /** The step reached in THIS kind of work; null = no division. */
  readonly step: ConfirmedHoursStep | null;
  readonly nextStep: ConfirmedHoursStep | null;
  readonly hoursToNextStep: number | null;
};

export type PersonDivisions =
  | {
      readonly status: "unknown";
      /** `unread` = the history could not be read; `partial` = the read
       *  stopped short, so a step stated from it could be too low. */
      readonly reason: "unread" | "partial";
    }
  | {
      readonly status: "read";
      /** Kinds of work with a division, most confirmed hours first. */
      readonly divisions: readonly ActivityDivision[];
      /** Kinds of work with recorded hours and no division. */
      readonly withoutDivision: readonly ActivityDivision[];
      /** Hours whose record names no kind of work (rule 5): stated, so the
       *  person sees where the rest of their history stands. */
      readonly unattributed: {
        readonly journalRecordedHours: number;
        readonly journalConfirmedHours: number;
        /** null = the organization records were not read. */
        readonly organizationRecordedHours: number | null;
        /** Hours the organization estimated: kept apart, never "recorded". */
        readonly organizationEstimatedHours: number | null;
        /** null = the organization records were not read. */
        readonly organizationConfirmedHours: number | null;
      };
    };

function divisionOf(figures: ActivityFigures): ActivityDivision {
  const standing = confirmedHoursStanding(figures.confirmedHours)!;
  return { ...figures, ...standing };
}

/**
 * A person's divisions from their all-time work model. `organizationHours` is
 * what the organization records hold in the one hours ledger
 * (`ProfessionalExperience.ledger`), or null when it was not read.
 */
export function derivePersonDivisions(input: {
  readonly wi: WorkIntelligence | null;
  readonly organizationHours: OrganizationHours | null;
}): PersonDivisions {
  const wi = input.wi;
  // A window is not a history: a division is never stated from one.
  if (!wi || wi.scope !== "all") return { status: "unknown", reason: "unread" };
  if (wi.coverage.truncated) return { status: "unknown", reason: "partial" };
  const all = activityFiguresOf(wi).map(divisionOf);
  const byConfirmed = (a: ActivityDivision, b: ActivityDivision) =>
    b.confirmedHours - a.confirmedHours ||
    b.recordedHours - a.recordedHours ||
    a.activityKey.localeCompare(b.activityKey);
  const journal = wi.periods.find((p) => p.key === "all");
  const named = (hoursOf: (a: ActivityDivision) => number) => all.reduce((sum, a) => sum + hoursOf(a), 0);
  const org = input.organizationHours;
  return {
    status: "read",
    divisions: all.filter((a) => a.step !== null).sort(byConfirmed),
    withoutDivision: all.filter((a) => a.step === null).sort(byConfirmed),
    unattributed: {
      journalRecordedHours: Math.max(0, round2((journal?.hours ?? 0) - named((a) => a.recordedHours))),
      journalConfirmedHours: Math.max(0, round2((journal?.confirmedHours ?? 0) - named((a) => a.confirmedHours))),
      organizationRecordedHours: org === null ? null : org.recorded,
      organizationEstimatedHours: org === null ? null : org.estimated,
      organizationConfirmedHours: org === null ? null : org.confirmed,
    },
  };
}

/** The organization records of one history: recorded hours, the attested part of them, and estimates. */
export type OrganizationHours = {
  readonly recorded: number;
  readonly confirmed: number;
  readonly estimated: number;
};

/**
 * The hours of the ORGANIZATION records in a person's one history, as the one
 * hours ledger states them (after its capacity check). null when the history
 * or its organization records were not read.
 *
 * EVERY HOUR ONCE (decision 0025). A counted period already holds the hours
 * the person's own journal states on its days, and the ledger leaves those
 * journal hours out. The divisions list them under their own kind of work, so
 * they come off here: off the SAME period only, never below zero, and hours
 * confirmed in the journal come off the attested part.
 */
export function organizationHoursOf(
  experience: Pick<ProfessionalExperience, "lines" | "ledger" | "hours"> | null | undefined,
): OrganizationHours | null {
  if (!experience || !experience.hours || experience.hours.organizationUnknown) return null;
  const organizationLines = new Map(experience.lines.filter((l) => l.source !== "journal").map((l) => [l.key, l] as const));
  let recorded = 0;
  let confirmed = 0;
  let estimated = 0;
  for (const own of experience.ledger.lines) {
    const line = organizationLines.get(own.key);
    if (line === undefined) continue;
    const inside = line.journalInside ?? { hours: 0, confirmedHours: 0 };
    const all = own.byState.actual + own.byState.reported + own.byState.estimated + own.byState.confirmed;
    const left = Math.max(0, all - inside.hours);
    const leftConfirmed = Math.min(left, Math.max(0, own.byState.confirmed - inside.confirmedHours));
    const leftEstimated = Math.min(left - leftConfirmed, own.byState.estimated);
    recorded += left - leftEstimated;
    confirmed += leftConfirmed;
    estimated += leftEstimated;
  }
  return { recorded: round2(recorded), confirmed: round2(confirmed), estimated: round2(estimated) };
}

// ── an organization's own league ────────────────────────────────────────

export const LEAGUE_PERIOD_KEYS = ["month", "year", "all"] as const;
export type LeaguePeriodKey = (typeof LEAGUE_PERIOD_KEYS)[number];

/** The measures a team table can be ordered by. Each is a figure of one kind
 *  of work in one period; none combines two of them. */
export const LEAGUE_MEASURES = ["confirmed_hours", "recorded_hours", "people", "finished_projects"] as const;
export type LeagueMeasure = (typeof LEAGUE_MEASURES)[number];

export function parseLeaguePeriod(raw: string | string[] | undefined): LeaguePeriodKey {
  const v = Array.isArray(raw) ? raw[0] : raw;
  return (LEAGUE_PERIOD_KEYS as readonly string[]).includes(v ?? "") ? (v as LeaguePeriodKey) : "year";
}

export function parseLeagueMeasure(raw: string | string[] | undefined): LeagueMeasure {
  const v = Array.isArray(raw) ? raw[0] : raw;
  return (LEAGUE_MEASURES as readonly string[]).includes(v ?? "") ? (v as LeagueMeasure) : "confirmed_hours";
}

export type LeagueMemberInput = {
  readonly personKey: string;
  readonly name: string;
  /** The person's live entries in the reader's scope, each chain once. */
  readonly entries: readonly WorkIntelligenceEntry[];
};

export type LeagueTeamInput = {
  readonly teamId: string;
  readonly name: string;
  /** When each person was a member (ISO days, inclusive). A null start is an
   *  unstated start; a null end is a membership that has not ended. */
  readonly memberships: readonly {
    readonly personKey: string;
    readonly fromIso: string | null;
    readonly toIso: string | null;
  }[];
};

/** A person in one kind of work, as the organization's records state it. */
export type MemberStanding = {
  readonly personKey: string;
  readonly name: string;
  readonly recordedHours: number;
  readonly confirmedHours: number;
  readonly step: ConfirmedHoursStep | null;
  readonly nextStep: ConfirmedHoursStep | null;
  readonly hoursToNextStep: number | null;
};

export type ActivityPeriodResult = {
  /** People with recorded hours in this kind of work in the period. */
  readonly people: number;
  readonly recordedHours: number;
  readonly confirmedHours: number;
  /** Finished projects this work was recorded against in the period;
   *  null = the projects could not be read. */
  readonly finishedProjects: number | null;
};

export type TeamActivityResult = ActivityPeriodResult & {
  readonly teamId: string;
  readonly name: string;
  /** The team's step in THIS kind of work: hours its members recorded while
   *  members and another party confirmed, over all time. */
  readonly step: ConfirmedHoursStep | null;
  readonly allTimeConfirmedHours: number;
};

export type ActivityLeague = {
  readonly activityKey: string;
  /** People with recorded hours in it, over all time. */
  readonly people: number;
  /** Of them, people with hours another party confirmed. */
  readonly peopleConfirmed: number;
  /** Every step that holds somebody, highest first; inside a step by name. */
  readonly spread: readonly { readonly step: ConfirmedHoursStep; readonly members: readonly MemberStanding[] }[];
  /** Recorded work, no division (rule 3); by name. */
  readonly withoutDivision: readonly MemberStanding[];
  /** This kind of work in the chosen period, over everybody in scope. */
  readonly periodResult: ActivityPeriodResult;
  /** The finished projects `periodResult` counts, so the figure opens exactly
   *  them; empty when they could not be read. */
  readonly periodFinishedProjectIds: readonly string[];
  /** Teams with recorded hours in it, ordered by the league's measure. */
  readonly teams: readonly TeamActivityResult[];
};

export type OrganizationLeague = {
  readonly period: { readonly key: LeaguePeriodKey; readonly startIso: string | null; readonly endIso: string };
  /** The measure the team tables are in fact ordered by. It is the one asked
   *  for, except when that one could not be read. */
  readonly orderedBy: LeagueMeasure;
  /** Kinds of work with recorded hours: most people first, then by key. */
  readonly activities: readonly ActivityLeague[];
};

/** The days of `bounds` that fall inside a membership; null = none. */
export function membershipWindow(
  bounds: { readonly startIso: string | null; readonly endIso: string },
  span: { readonly fromIso: string | null; readonly toIso: string | null },
): WorkRange | null {
  // A bound that is stated but unreadable places the membership nowhere.
  if (span.fromIso !== null && !DAY_RX.test(span.fromIso)) return null;
  if (span.toIso !== null && !DAY_RX.test(span.toIso)) return null;
  const starts = [bounds.startIso, span.fromIso].filter((d): d is string => d !== null).sort();
  const startIso = starts.length > 0 ? starts[starts.length - 1]! : "1900-01-01";
  const endIso = span.toIso !== null && span.toIso < bounds.endIso ? span.toIso : bounds.endIso;
  return startIso > endIso ? null : { startIso, endIso };
}

/**
 * The days of `bounds` a person was a member of one team, overlapping
 * memberships joined: two membership rows that cover the same day (a repeated
 * or re-opened engagement) never count that day's work twice. Sorted, disjoint.
 */
export function memberWindows(
  bounds: { readonly startIso: string | null; readonly endIso: string },
  spans: readonly { readonly fromIso: string | null; readonly toIso: string | null }[],
): WorkRange[] {
  const windows = spans
    .map((span) => membershipWindow(bounds, span))
    .filter((w): w is WorkRange => w !== null)
    .sort((a, b) => a.startIso.localeCompare(b.startIso) || a.endIso.localeCompare(b.endIso));
  const out: WorkRange[] = [];
  for (const w of windows) {
    const last = out[out.length - 1];
    if (last && w.startIso <= last.endIso) {
      if (w.endIso > last.endIso) out[out.length - 1] = { startIso: last.startIso, endIso: w.endIso };
    } else out.push(w);
  }
  return out;
}

function measureOf(result: TeamActivityResult, measure: LeagueMeasure): number {
  if (measure === "confirmed_hours") return result.confirmedHours;
  if (measure === "recorded_hours") return result.recordedHours;
  if (measure === "people") return result.people;
  // An unread figure is not a zero: it orders after every read one.
  return result.finishedProjects ?? -1;
}

type Acc = { recorded: number; confirmed: number; people: Set<string>; projects: Set<string> };
const emptyAcc = (): Acc => ({ recorded: 0, confirmed: 0, people: new Set(), projects: new Set() });

function addTo(acc: Map<string, Acc>, personKey: string, figures: readonly ActivityFigures[]): void {
  for (const f of figures) {
    if (f.recordedHours <= 0) continue;
    const a = acc.get(f.activityKey) ?? emptyAcc();
    a.recorded += f.recordedHours;
    a.confirmed += f.confirmedHours;
    a.people.add(personKey);
    for (const id of f.projectIds) a.projects.add(id);
    acc.set(f.activityKey, a);
  }
}

function finishedOf(acc: Acc | undefined, finished: ReadonlySet<string>): string[] {
  return [...(acc?.projects ?? [])].filter((id) => finished.has(id));
}

function periodResultOf(acc: Acc | undefined, finished: ReadonlySet<string> | null): ActivityPeriodResult {
  const a = acc ?? emptyAcc();
  return {
    people: a.people.size,
    recordedHours: round2(a.recorded),
    confirmedHours: round2(a.confirmed),
    finishedProjects: finished === null ? null : finishedOf(a, finished).length,
  };
}

/**
 * The league of ONE organization: per kind of work, its people by division
 * and its teams' results in a period. Every hour is read by the one work
 * model from the entries given; the caller decides the scope by what it
 * passes (the organization's own engagements, under its own access rules).
 */
export function deriveOrganizationLeague(input: {
  readonly members: readonly LeagueMemberInput[];
  readonly teams: readonly LeagueTeamInput[];
  readonly todayIso: string;
  readonly horizonIso?: string;
  readonly period: LeaguePeriodKey;
  readonly orderBy: LeagueMeasure;
  /** Projects marked finished among those the entries name; null = unread. */
  readonly finishedProjectIds: ReadonlySet<string> | null;
}): OrganizationLeague {
  // A measure that could not be read orders nothing. The table then stands by
  // confirmed hours and names that measure, never the one it did not read.
  const orderBy: LeagueMeasure =
    input.orderBy === "finished_projects" && input.finishedProjectIds === null ? "confirmed_hours" : input.orderBy;
  const bounds = workPeriodBounds(input.period, input.todayIso, null, input.horizonIso);
  const allBounds = workPeriodBounds("all", input.todayIso, null, input.horizonIso);
  const entriesOf = new Map(input.members.map((m) => [m.personKey, m.entries] as const));

  // One reading per (person, window) — the model is asked once for each.
  const cache = new Map<string, ActivityFigures[]>();
  const figuresIn = (personKey: string, range: WorkRange | null, focus: LeaguePeriodKey): ActivityFigures[] => {
    const id = `${personKey}\u0000${range ? `${range.startIso}..${range.endIso}` : focus}`;
    let figures = cache.get(id);
    if (!figures) {
      figures = activityFiguresOf(
        deriveWorkIntelligence({
          entries: entriesOf.get(personKey) ?? [],
          skills: [],
          todayIso: input.todayIso,
          horizonIso: input.horizonIso,
          focus,
          focusRange: range,
        }),
      );
      cache.set(id, figures);
    }
    return figures;
  };

  // ── people: all time (divisions) and the period (results) ─────────────
  const standings = new Map<string, MemberStanding[]>();
  const periodAcc = new Map<string, Acc>();
  for (const m of input.members) {
    for (const f of figuresIn(m.personKey, null, "all")) {
      if (f.recordedHours <= 0) continue;
      const list = standings.get(f.activityKey) ?? [];
      list.push({
        personKey: m.personKey,
        name: m.name,
        recordedHours: f.recordedHours,
        confirmedHours: f.confirmedHours,
        ...confirmedHoursStanding(f.confirmedHours)!,
      });
      standings.set(f.activityKey, list);
    }
    addTo(periodAcc, m.personKey, figuresIn(m.personKey, null, input.period));
  }

  // ── teams: members' work while they were members ──────────────────────
  type TeamAcc = { readonly team: LeagueTeamInput; readonly period: Map<string, Acc>; readonly allTime: Map<string, Acc> };
  const teamAccs: TeamAcc[] = input.teams.map((team) => {
    const acc: TeamAcc = { team, period: new Map(), allTime: new Map() };
    const spansOf = new Map<string, LeagueTeamInput["memberships"][number][]>();
    for (const membership of team.memberships) {
      if (!entriesOf.has(membership.personKey)) continue;
      spansOf.set(membership.personKey, [...(spansOf.get(membership.personKey) ?? []), membership]);
    }
    for (const [personKey, spans] of spansOf) {
      for (const w of memberWindows(allBounds, spans)) addTo(acc.allTime, personKey, figuresIn(personKey, w, "all"));
      for (const w of memberWindows(bounds, spans)) addTo(acc.period, personKey, figuresIn(personKey, w, "all"));
    }
    return acc;
  });

  const byName = (a: { name: string; personKey: string }, b: { name: string; personKey: string }) =>
    a.name.localeCompare(b.name) || a.personKey.localeCompare(b.personKey);

  const activities: ActivityLeague[] = [...standings.entries()].map(([activityKey, members]) => {
    const spread = [...CONFIRMED_HOURS_STEPS]
      .reverse()
      .map((step) => ({ step, members: members.filter((m) => m.step === step).sort(byName) }))
      .filter((s) => s.members.length > 0);
    const teams: TeamActivityResult[] = teamAccs
      .filter((t) => (t.allTime.get(activityKey)?.recorded ?? 0) > 0)
      .map((t) => {
        const allTimeConfirmedHours = round2(t.allTime.get(activityKey)?.confirmed ?? 0);
        return {
          teamId: t.team.teamId,
          name: t.team.name,
          step: confirmedHoursStanding(allTimeConfirmedHours)!.step,
          allTimeConfirmedHours,
          ...periodResultOf(t.period.get(activityKey), input.finishedProjectIds),
        };
      })
      .sort(
        (a, b) =>
          measureOf(b, orderBy) - measureOf(a, orderBy) ||
          a.name.localeCompare(b.name) ||
          a.teamId.localeCompare(b.teamId),
      );
    return {
      activityKey,
      people: members.length,
      peopleConfirmed: members.filter((m) => m.confirmedHours > 0).length,
      spread,
      withoutDivision: members.filter((m) => m.step === null).sort(byName),
      periodResult: periodResultOf(periodAcc.get(activityKey), input.finishedProjectIds),
      periodFinishedProjectIds:
        input.finishedProjectIds === null ? [] : finishedOf(periodAcc.get(activityKey), input.finishedProjectIds),
      teams,
    };
  });
  activities.sort((a, b) => b.people - a.people || a.activityKey.localeCompare(b.activityKey));

  return {
    period: { key: input.period, startIso: bounds.startIso, endIso: bounds.endIso },
    orderedBy: orderBy,
    activities,
  };
}
