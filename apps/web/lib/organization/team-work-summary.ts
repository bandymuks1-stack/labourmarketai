/**
 * TEAM RECORDED-WORK SUMMARY — the organization's compact roll-up over its
 * roster, shaped from N results of THE one work-intelligence reader. Pure:
 * no IO, no persistence, no AI, no arithmetic over journal lines of its own.
 *
 * ── WHY THIS IS NOT A SECOND LEDGER (owner requirements 15–17, #1724) ─────
 * The organization side reuses the same reader the person's own "work in
 * numbers", the Living CV, the chat and the person page compose:
 * `loadWorkIntelligence(caller, workerId, { focus })`, called AS THE MANAGER,
 * once per roster row. RLS — not this module — decides what each call
 * returns: a manager reads exactly the entries logged against their own
 * organization's engagements (`journal_entries_select`: own worker OR admin
 * OR manager of the entry's engagement organization) and the organization's
 * own hour records (`work_hour_allocations_select`: own worker OR manages
 * the organization). No aggregate query, no team table, no admin client.
 *
 * ── WHAT THIS MODULE DOES ─────────────────────────────────────────────────
 * It only RESHAPES one model per member into the few figures a roster row
 * can carry, and counts the members by state. Every figure is copied from a
 * `WorkPeriodTotals` / `SkillWorkTime` / `OrganizationRecordTotals` row the
 * model already derived; nothing here re-derives an hour.
 *
 * ── THE STATES IT KEEPS APART (SEP-7 / SEP-8) ─────────────────────────────
 *   UNKNOWN              the reader returned `null` — a read failed. The
 *                        member shows "could not be read", never 0 h, and is
 *                        excluded from (and counted beside) every total.
 *   NO_READABLE_RECORDS  the reader answered, but the database let this
 *                        caller see NO journal entries for the member
 *                        (`coverage.entriesRead === 0`). For the
 *                        organization this is not "did no work": the
 *                        member's personal or other-employer entries never
 *                        enter a manager's model (DATA EXISTS ≠ VISIBLE). It
 *                        is said as "no readable records", never as 0 h.
 *   MEASURED             at least one readable entry; the period figures are
 *                        the model's own.
 * The organization's own ledger (`organizationRecords`) has the same three
 * states of its own — `null` = unknown, no rows = none, rows = measured —
 * and is carried BESIDE the journal figures. The two are never added: the
 * team totals below are one per ledger, each naming the members it rests on.
 */

import type {
  OrganizationRecordTotals,
  WorkIntelligence,
  WorkPeriodKey,
  WorkPeriodTotals,
  WorkRange,
} from "@/lib/journal/work-intelligence";
import type { ShiftPattern } from "@/lib/planning/shift-pattern";
import { planFactsOf } from "@/lib/projects/team-view-model";

/** How many skills a roster row names (by share of the member's own
 *  attributed hours — a fraction of THEIR hours, never a rank of people). */
export const TEAM_TOP_SKILLS = 3;

/** How many roster rows the roll-up reads — the bound the page states. The
 *  roster read itself is capped at 50; this keeps the hub to at most
 *  TEAM_ROLLUP_MAX × the reader's own bounded reads per page load. */
export const TEAM_ROLLUP_MAX = 12;

export type TeamMemberInput = {
  readonly workerId: string;
  /** What the roster already shows for the person (display name or email). */
  readonly name: string;
  /** THE reader's answer for this member, called as the manager. `null` =
   *  a read failed (UNKNOWN). */
  readonly wi: WorkIntelligence | null;
};

export type TeamMemberJournal =
  | { readonly state: "unknown" }
  | { readonly state: "no_readable_records" }
  | {
      readonly state: "measured";
      readonly hours: number;
      readonly dayUnits: number;
      readonly entries: number;
      readonly daysWorked: number;
      readonly confirmedHours: number;
      /** `confirmedHours / hours`, 0..1 — `null` when there are no hours
       *  to take a share of (a share of nothing is not 0 %). */
      readonly confirmedShare: number | null;
      /** Top skills by share of the member's own attributed hours in the
       *  period; only skills that actually claim hours. */
      readonly topSkills: readonly {
        readonly slug: string;
        readonly attributedHours: number;
        readonly share: number;
      }[];
      /** The read stopped at a ceiling — figures rest on the last N entries. */
      readonly coverageTruncated: boolean;
      readonly entriesRead: number;
    };

export type TeamMemberOrganizationLedger =
  | { readonly state: "unknown" }
  | { readonly state: "none" }
  | {
      readonly state: "measured";
      readonly hours: number;
      readonly rows: number;
      readonly daysWorked: number;
      readonly importedHours: number;
      readonly approvedHours: number;
      readonly linkedHours: number;
      readonly rejectedHours: number;
    };

export type TeamMemberWorkSummary = {
  readonly workerId: string;
  readonly name: string;
  /** The period the figures describe (the model's own `focus`). */
  readonly period: WorkPeriodKey;
  readonly journal: TeamMemberJournal;
  /** The organization's own hour ledger for the same period — beside the
   *  journal, never inside it. */
  readonly organization: TeamMemberOrganizationLedger;
};

export type TeamWorkSummary = {
  readonly period: WorkPeriodKey;
  readonly members: readonly TeamMemberWorkSummary[];
  /** Members by journal state — the counts a roll-up line names. */
  readonly measured: number;
  readonly noReadableRecords: number;
  readonly unknown: number;
  /** Journal hours in the period, summed over MEASURED members only, with
   *  the base it rests on. `null` when no member was measured (nothing to
   *  total is not 0 h). Never includes the organization ledger. */
  readonly journalHours: { readonly hours: number; readonly members: number } | null;
  /** The organization ledger's hours in the period over the members whose
   *  ledger was read (`measured` or `none`), with its own base. `null` when
   *  no member's ledger was read. Never includes journal hours. */
  readonly organizationHours: { readonly hours: number; readonly members: number } | null;
  /** How many roster rows were read against how many the roster holds. */
  readonly bound: { readonly shown: number; readonly total: number };
};

const round2 = (n: number): number => Math.round(n * 100) / 100;

function periodRow(wi: WorkIntelligence): WorkPeriodTotals | null {
  return wi.periods.find((p) => p.key === wi.scope) ?? null;
}

function organizationRow(wi: WorkIntelligence): OrganizationRecordTotals | null {
  if (wi.organizationRecords === null) return null;
  return wi.organizationRecords.find((p) => p.key === wi.scope) ?? null;
}

/** One member's row — every figure copied from the model, none derived. */
export function summarizeTeamMemberWork(input: TeamMemberInput): TeamMemberWorkSummary {
  const { workerId, name, wi } = input;
  if (wi === null) {
    return {
      workerId,
      name,
      period: "all",
      journal: { state: "unknown" },
      organization: { state: "unknown" },
    };
  }
  const period = wi.focus;
  const row = periodRow(wi);

  let journal: TeamMemberJournal;
  if (wi.coverage.entriesRead === 0 || row === null) {
    journal = { state: "no_readable_records" };
  } else {
    const topSkills = wi.skills
      .filter((s) => s.attributedHours > 0 && s.share > 0)
      .slice()
      .sort((a, b) => b.share - a.share || b.attributedHours - a.attributedHours)
      .slice(0, TEAM_TOP_SKILLS)
      .map((s) => ({ slug: s.slug, attributedHours: s.attributedHours, share: s.share }));
    journal = {
      state: "measured",
      hours: row.hours,
      dayUnits: row.dayUnits,
      entries: row.entries,
      daysWorked: row.daysWorked,
      confirmedHours: row.confirmedHours,
      confirmedShare: row.hours > 0 ? round2(row.confirmedHours / row.hours) : null,
      topSkills,
      coverageTruncated: wi.coverage.truncated,
      entriesRead: wi.coverage.entriesRead,
    };
  }

  let organization: TeamMemberOrganizationLedger;
  const org = organizationRow(wi);
  if (wi.organizationRecords === null || org === null) {
    organization = { state: "unknown" };
  } else if (org.rows === 0 && org.rejectedHours === 0) {
    organization = { state: "none" };
  } else {
    organization = {
      state: "measured",
      hours: org.hours,
      rows: org.rows,
      daysWorked: org.daysWorked,
      importedHours: org.importedHours,
      approvedHours: org.approvedHours,
      linkedHours: org.linkedHours,
      rejectedHours: org.rejectedHours,
    };
  }

  return { workerId, name, period, journal, organization };
}

/**
 * The roster roll-up: the first `TEAM_ROLLUP_MAX` rows of `members` (the
 * page states the bound), each through `summarizeTeamMemberWork`. Totals are
 * one per ledger, over the members whose ledger was actually read, and an
 * UNKNOWN member is counted as unknown — it never becomes a 0 in a total.
 */
export function summarizeTeamWork(
  members: readonly TeamMemberInput[],
  opts: { readonly period: WorkPeriodKey; readonly rosterTotal?: number } ,
): TeamWorkSummary {
  const shown = members.slice(0, TEAM_ROLLUP_MAX);
  const rows = shown.map(summarizeTeamMemberWork);

  let measured = 0;
  let noReadableRecords = 0;
  let unknown = 0;
  let journalHours = 0;
  let journalMembers = 0;
  let orgHours = 0;
  let orgMembers = 0;
  for (const m of rows) {
    if (m.journal.state === "measured") {
      measured += 1;
      journalMembers += 1;
      journalHours += m.journal.hours;
    } else if (m.journal.state === "no_readable_records") {
      noReadableRecords += 1;
    } else {
      unknown += 1;
    }
    if (m.organization.state === "measured") {
      orgMembers += 1;
      orgHours += m.organization.hours;
    } else if (m.organization.state === "none") {
      orgMembers += 1;
    }
  }

  return {
    period: opts.period,
    members: rows,
    measured,
    noReadableRecords,
    unknown,
    journalHours:
      journalMembers > 0 ? { hours: round2(journalHours), members: journalMembers } : null,
    organizationHours:
      orgMembers > 0 ? { hours: round2(orgHours), members: orgMembers } : null,
    bound: { shown: rows.length, total: opts.rosterTotal ?? members.length },
  };
}

/* ══════════════════════════════════════════════════════════════════════════
 * THE WORK OF A WHOLE TEAM OVER A CHOSEN PERIOD (owner vision IX, X, XVIII)
 *
 * The same reader, the same rule, a wider question: a team of the
 * organization (or the whole organization) over a window the manager picked.
 * Still pure and still a reshaping — every hour below is a `ContextWorkTime`
 * row the one work-intelligence reading already derived for that window.
 *
 * ── THIS ORGANIZATION'S WORK ONLY ─────────────────────────────────────────
 * A person's reading holds whatever entries the database lets the caller
 * see: for a manager of two organizations, both; for the manager's own row,
 * their personal entries too. A team figure of organization A must rest on
 * A's work alone, so a member's hours here are the reading's own
 * per-engagement rows (`contexts`) whose engagement belongs to the ACTIVE
 * organization (`organizationContextIds`, read server-side for the resolved
 * workspace). Nothing is re-derived: rows are selected, then summed once.
 *
 * ── STATES KEPT APART (decision 0025, SEP-7) ──────────────────────────────
 *   recorded     entries of this organization in the window; hours and,
 *                BESIDE them, the part someone else confirmed (a part of the
 *                recorded hours, never a second sum, never merged with them)
 *   no_entries   the reading answered and holds no entry of this
 *                organization in the window: "no entries", never "0 h"
 *   unknown      the read failed, or it stopped at its ceiling with nothing
 *                in the window (older entries may exist: cannot be said)
 * A reading that was cut and DOES hold entries in the window is "at least".
 *
 * ── PLAN BESIDE FACT, ONLY WHERE A PLAN EXISTS ────────────────────────────
 * The rule of `lib/projects/team-view-model.ts`: a plan has an hour total
 * only where its shift pattern names the working days and the entry states
 * a daily window. A window without a pattern is planned DAYS, never hours.
 * Planned and recorded are two figures side by side: no difference, no
 * percentage.
 *
 * Nothing here scores, orders or compares people.
 * ══════════════════════════════════════════════════════════════════════════ */

/** How many people one period reading covers: the roster read's own bound
 *  (`COMPANY_ROSTER_READ_LIMIT`). Past it the screen says "N of M". */
export const TEAM_PERIOD_MAX = 50;

/** A person of the active organization's roster. `workerId` null = the
 *  database showed this caller no worker row for them. */
export type TeamScopePerson = {
  readonly profileId: string;
  readonly workerId: string | null;
  readonly name: string;
};

type ScopeTeam = {
  readonly id: string;
  readonly name: string;
  readonly members: readonly { readonly profileId: string }[];
};

export type TeamScopeOption = {
  readonly teamId: string;
  readonly name: string;
  /** Members of the team who are on this organization's roster. */
  readonly people: number;
};

export type TeamWorkScope = {
  readonly kind: "organization" | "team";
  readonly teamId: string | null;
  readonly teamName: string | null;
  readonly people: readonly TeamScopePerson[];
  /** Members of the chosen team who are NOT on this organization's roster:
   *  not read and not named here, only counted. */
  readonly outsideOrganization: number;
};

/**
 * The teams this organization's screen may offer: a team is a row the person
 * owns with no company link (`lib/company/team-structure-scope.ts`), so the
 * only tie to an organization is its members. A team with no member on THIS
 * organization's roster is not offered here; it belongs to another of the
 * person's organizations, or to none.
 */
export function teamScopeOptions(
  roster: readonly { readonly profileId: string }[],
  teams: readonly ScopeTeam[],
): TeamScopeOption[] {
  const onRoster = new Set(roster.map((p) => p.profileId));
  const out: TeamScopeOption[] = [];
  for (const t of teams) {
    const people = new Set(t.members.map((m) => m.profileId).filter((id) => onRoster.has(id))).size;
    if (people > 0) out.push({ teamId: t.id, name: t.name, people });
  }
  return out;
}

/** The people one reading covers. A team id that names no team of this
 *  organization answers the whole organization, and names nothing else. */
export function resolveTeamWorkScope(
  roster: readonly TeamScopePerson[],
  teams: readonly ScopeTeam[],
  teamId: string | null,
): TeamWorkScope {
  const offered = new Set(teamScopeOptions(roster, teams).map((o) => o.teamId));
  const team = teamId && offered.has(teamId) ? (teams.find((t) => t.id === teamId) ?? null) : null;
  if (!team) return { kind: "organization", teamId: null, teamName: null, people: roster, outsideOrganization: 0 };
  const memberIds = new Set(team.members.map((m) => m.profileId));
  const people = roster.filter((p) => memberIds.has(p.profileId));
  return {
    kind: "team",
    teamId: team.id,
    teamName: team.name,
    people,
    outsideOrganization: memberIds.size - new Set(people.map((p) => p.profileId)).size,
  };
}

export type TeamPeriodMemberInput = TeamScopePerson & {
  /** THE reader's answer for this person with `focusRange` = the window,
   *  called as the manager. `null` = the read failed, or was not made. */
  readonly wi: WorkIntelligence | null;
};

export type TeamPeriodMemberWork =
  | { readonly state: "unknown"; readonly reason: "read_failed" | "read_cut" }
  | { readonly state: "no_entries" }
  | {
      readonly state: "recorded";
      /** `null` = the entries state no duration (work recorded in days, or
       *  without a length): there is no hour figure, and never "0 h". */
      readonly hours: number | null;
      /** Of `hours`, the part on entries someone else approved. */
      readonly confirmedHours: number;
      readonly entries: number;
      /** The read stopped at a ceiling: more may exist. */
      readonly atLeast: boolean;
    };

/** What the organization planned for one person inside the window. */
export type TeamPeriodMemberPlan = {
  /** Hours of the days a shift pattern names and that state a daily window;
   *  `null` = the plan names no such day (planned days only). */
  readonly hours: number | null;
  /** Every planned day in the window. */
  readonly days: number;
  /** Of `days`, those that carry no hour total. */
  readonly daysWithoutHours: number;
};

export type TeamPeriodMember = {
  readonly profileId: string;
  readonly workerId: string | null;
  readonly name: string;
  readonly work: TeamPeriodMemberWork;
  /** `null` = nothing planned for the person in the window, or the plan was
   *  not read (see `TeamPeriodWork.plan`). */
  readonly planned: TeamPeriodMemberPlan | null;
};

export type TeamPeriodPlan =
  /** The plan could not be read (or is not provisioned): nothing is said. */
  | { readonly state: "unknown" }
  /** The plan was read whole and holds nothing for these people here. */
  | { readonly state: "none" }
  | {
      readonly state: "planned";
      /** People with at least one planned day in the window. */
      readonly people: number;
      readonly hours: number | null;
      /** People whose plan carries an hour total. */
      readonly hoursPeople: number;
      readonly days: number;
      readonly daysWithoutHours: number;
      /** The recorded hours of the SAME people whose plan carries an hour
       *  total, beside the plan; `null` = none of them has entries. */
      readonly recorded: { readonly hours: number | null; readonly people: number; readonly atLeast: boolean } | null;
      /** The plan read hit its row cap: more plans may exist. */
      readonly atLeast: boolean;
    };

export type TeamPeriodWork = {
  readonly window: WorkRange;
  readonly members: readonly TeamPeriodMember[];
  /** Recorded hours over the members with entries, with the base it rests
   *  on. `null` = no member has entries in the window (not "0 h"). */
  readonly recorded: {
    /** `null` = entries exist and none states a duration (never "0 h"). */
    readonly hours: number | null;
    readonly confirmedHours: number;
    readonly entries: number;
    readonly people: number;
    /** Of `people`, those whose entries state no duration: they are in
     *  `entries` and add nothing to `hours`. */
    readonly untimedPeople: number;
    readonly atLeast: boolean;
  } | null;
  readonly noEntries: number;
  readonly unknown: number;
  /** Skills the window's recorded work of this organization is linked to,
   *  with the number of people behind each. */
  readonly skills: readonly { readonly slug: string; readonly people: number }[];
  readonly skillsAtLeast: boolean;
  readonly plan: TeamPeriodPlan;
  /** People read against people in scope. */
  readonly bound: { readonly shown: number; readonly total: number; readonly totalAtLeast: boolean };
  readonly outsideOrganization: number;
};

type PlanEntryLike = {
  readonly organizationId: string;
  readonly workerId: string;
  readonly startDate: string;
  readonly endDate: string;
  readonly startTime: string | null;
  readonly endTime: string | null;
  readonly status: string;
  readonly recurrence?: ShiftPattern | null;
};

type PlanReadLike =
  | { readonly applied: false }
  | {
      readonly applied: true;
      readonly entries: readonly PlanEntryLike[];
      readonly readFailed?: boolean;
      readonly mayBeCut?: boolean;
    };

/** PURE: what ONE person's plan entries state inside the window. The days
 *  and the daily window are read by the plan's own rule (`planFactsOf`, the
 *  project team view's), clipped to the window; nothing is re-derived here. */
export function plannedInWindow(entries: readonly PlanEntryLike[], window: WorkRange): TeamPeriodMemberPlan | null {
  const clip = { startDate: window.startIso, endDate: window.endIso };
  let hours = 0;
  let summed = false;
  let days = 0;
  let daysWithoutHours = 0;
  for (const e of entries) {
    const f = planFactsOf(e, clip);
    if (f.days <= 0) continue;
    days += f.days;
    // No pattern = which of the window's days are worked is not stated; no
    // times = how long a day is, is not stated. Either way: days, no hours.
    if (!f.worked || f.perDay === null) daysWithoutHours += f.days;
    else {
      summed = true;
      hours += f.days * f.perDay;
    }
  }
  return days > 0 ? { hours: summed ? round2(hours) : null, days, daysWithoutHours } : null;
}

/** A sum of stated durations, or null when none was stated. */
const timedOrNull = (hours: number): number | null => (hours > 0 ? round2(hours) : null);

function memberWork(
  m: TeamPeriodMemberInput,
  window: WorkRange,
  organizationContextIds: ReadonlySet<string> | null,
  contextsCut: boolean,
): TeamPeriodMemberWork {
  const wi = m.wi;
  if (wi === null || m.workerId === null || organizationContextIds === null) {
    return { state: "unknown", reason: "read_failed" };
  }
  // A reading of another window is never shown as this one.
  if (wi.focusRange?.startIso !== window.startIso || wi.focusRange?.endIso !== window.endIso) {
    return { state: "unknown", reason: "read_failed" };
  }
  let hours = 0;
  let confirmedHours = 0;
  let entries = 0;
  for (const c of wi.contexts) {
    if (c.engagementContextId === null || !organizationContextIds.has(c.engagementContextId)) continue;
    hours += c.hours;
    confirmedHours += c.confirmedHours;
    entries += c.entries;
  }
  const cut = wi.coverage.truncated || contextsCut;
  if (entries === 0) return cut ? { state: "unknown", reason: "read_cut" } : { state: "no_entries" };
  // Entries with no stated duration (recorded in days, or without a length)
  // carry no hours: that is "no timed hours", never a measured zero.
  return {
    state: "recorded",
    hours: hours > 0 ? round2(hours) : null,
    confirmedHours: round2(confirmedHours),
    entries,
    atLeast: cut,
  };
}

export function buildTeamPeriodWork(input: {
  readonly window: WorkRange;
  /** The people actually read: at most `TEAM_PERIOD_MAX` of the scope. */
  readonly members: readonly TeamPeriodMemberInput[];
  /** People in the scope before that bound. */
  readonly scopeTotal: number;
  /** The roster read itself returned as many rows as it may: more may exist. */
  readonly rosterCapped: boolean;
  readonly outsideOrganization: number;
  /** Engagement ids of the ACTIVE organization; `null` = not readable. */
  readonly organizationContextIds: ReadonlySet<string> | null;
  /** That read stopped at its ceiling. */
  readonly contextsCut: boolean;
  /** The organization's plan over the window; `null` = not read. */
  readonly plan: PlanReadLike | null;
  readonly organizationId: string;
}): TeamPeriodWork {
  const { window, organizationContextIds, contextsCut } = input;
  const read = input.members.slice(0, TEAM_PERIOD_MAX);

  const planRead =
    input.plan !== null && input.plan.applied && input.plan.readFailed !== true ? input.plan : null;
  const planByWorker = new Map<string, PlanEntryLike[]>();
  for (const e of planRead?.entries ?? []) {
    // The active organization's own plans only, and only live ones.
    if (e.organizationId !== input.organizationId || e.status !== "planned") continue;
    const list = planByWorker.get(e.workerId) ?? [];
    list.push(e);
    planByWorker.set(e.workerId, list);
  }

  const members: TeamPeriodMember[] = read.map((m) => ({
    profileId: m.profileId,
    workerId: m.workerId,
    name: m.name,
    work: memberWork(m, window, organizationContextIds, contextsCut),
    planned:
      planRead && m.workerId !== null ? plannedInWindow(planByWorker.get(m.workerId) ?? [], window) : null,
  }));

  let hours = 0;
  let confirmedHours = 0;
  let entries = 0;
  let people = 0;
  let untimedPeople = 0;
  let atLeast = false;
  let noEntries = 0;
  let unknown = 0;
  for (const m of members) {
    if (m.work.state === "recorded") {
      people += 1;
      if (m.work.hours === null) untimedPeople += 1;
      hours += m.work.hours ?? 0;
      confirmedHours += m.work.confirmedHours;
      entries += m.work.entries;
      atLeast = atLeast || m.work.atLeast;
    } else if (m.work.state === "no_entries") noEntries += 1;
    else unknown += 1;
  }

  // Skill coverage: people whose recorded work of THIS organization in the
  // window is linked to the skill. A count of people, never of hours.
  const bySlug = new Map<string, number>();
  let skillsAtLeast = false;
  read.forEach((m, i) => {
    if (members[i]?.work.state !== "recorded" || m.wi === null || organizationContextIds === null) return;
    skillsAtLeast = skillsAtLeast || m.wi.coverage.truncated || m.wi.coverage.linksTruncated || contextsCut;
    for (const s of m.wi.skills) {
      if (s.entries <= 0 || !s.contextIds.some((id) => organizationContextIds.has(id))) continue;
      bySlug.set(s.slug, (bySlug.get(s.slug) ?? 0) + 1);
    }
  });
  const skills = [...bySlug.entries()]
    .map(([slug, n]) => ({ slug, people: n }))
    .sort((a, b) => b.people - a.people || a.slug.localeCompare(b.slug));

  let plan: TeamPeriodPlan;
  if (!planRead) plan = { state: "unknown" };
  else {
    const planned = members.filter((m) => m.planned !== null);
    const withHours = planned.filter((m) => m.planned!.hours !== null);
    if (planned.length === 0) plan = planRead.mayBeCut ? { state: "unknown" } : { state: "none" };
    else {
      const recordedOfPlanned = withHours.filter((m) => m.work.state === "recorded");
      plan = {
        state: "planned",
        people: planned.length,
        hours: withHours.length > 0 ? round2(withHours.reduce((n, m) => n + (m.planned!.hours ?? 0), 0)) : null,
        hoursPeople: withHours.length,
        days: planned.reduce((n, m) => n + m.planned!.days, 0),
        daysWithoutHours: planned.reduce((n, m) => n + m.planned!.daysWithoutHours, 0),
        recorded:
          recordedOfPlanned.length > 0
            ? {
                hours: timedOrNull(
                  recordedOfPlanned.reduce((n, m) => n + (m.work.state === "recorded" ? (m.work.hours ?? 0) : 0), 0),
                ),
                people: recordedOfPlanned.length,
                atLeast: recordedOfPlanned.some((m) => m.work.state === "recorded" && m.work.atLeast),
              }
            : null,
        atLeast: planRead.mayBeCut === true,
      };
    }
  }

  return {
    window,
    members,
    recorded:
      people > 0
        ? { hours: timedOrNull(hours), confirmedHours: round2(confirmedHours), entries, people, untimedPeople, atLeast }
        : null,
    noEntries,
    unknown,
    skills,
    skillsAtLeast,
    plan,
    bound: { shown: members.length, total: Math.max(input.scopeTotal, members.length), totalAtLeast: input.rosterCapped },
    outsideOrganization: input.outsideOrganization,
  };
}
