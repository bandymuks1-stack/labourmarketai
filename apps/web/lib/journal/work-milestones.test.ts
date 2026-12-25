import { describe, expect, it } from "vitest";

import { deriveProfessionalExperience, type ExperienceRelationship } from "@/lib/journal/professional-experience";
import {
  deriveWorkIntelligence,
  type WorkIntelligenceEntry,
  type WorkIntelligenceOrganizationPendingRecord,
  type WorkIntelligenceOrganizationPeriodRecord,
  type WorkIntelligenceOrganizationRecord,
  type WorkIntelligenceSkillRow,
} from "@/lib/journal/work-intelligence";
import {
  CONFIRMED_HOURS_MARKS,
  WORK_MILESTONE_KINDS,
  deriveWorkMilestones,
  finishedProjectsOf,
  milestonesInPeriod,
  scopeWorkModelToOrganization,
  workMilestonesOf,
  type FinishedProjectFact,
  type FinishedProjectsRead,
  type WorkMilestone,
  type WorkMilestonesReading,
} from "@/lib/journal/work-milestones";
import type { HistoryContext } from "@/lib/organization-evidence/professional-history-context";

/**
 * WORK MILESTONES (FN-2.8) — dated facts read from the one professional
 * history (decision 0025), over synthetic ledgers. Roles only, no real names
 * or ids: "Darbuotojas Nr. 1" works for "Org A" (own journal) and has history
 * supplied by "Org B".
 */

const TODAY = "2026-10-24";
const ORG_A = "org-a";
const ORG_B = "org-b";
const CTX_A = "ctx-a";
const CTX_B = "ctx-b";

const relationship = (ctx: string, org: string, name: string): ExperienceRelationship => ({
  engagementContextId: ctx,
  organizationId: org,
  organizationName: name,
  relationship: "employee",
  title: null,
  startedAt: null,
  endedAt: null,
  current: true,
  source: "engagement",
  businessPeriods: [],
});
const RELATIONSHIPS: ExperienceRelationship[] = [relationship(CTX_A, ORG_A, "Org A"), relationship(CTX_B, ORG_B, "Org B")];

type EntryPatch = {
  readonly hours?: number | null;
  /** The unit the quantity was recorded in (hours unless said). */
  readonly unit?: "hours" | "days";
  /** null = the person stated no work day (the entry carries only the day it was typed). */
  readonly day?: string | null;
  readonly typed?: string;
  readonly approved?: boolean;
  readonly ctx?: string | null;
  readonly projectId?: string | null;
  readonly skills?: readonly string[];
};

function entry(id: string, patch: EntryPatch = {}): WorkIntelligenceEntry {
  const day = patch.day === undefined ? "2026-03-02" : patch.day;
  const typed = `${patch.typed ?? day ?? "2026-03-02"}T08:00:00Z`;
  const hours = patch.hours === undefined ? 8 : patch.hours;
  return {
    entryId: id,
    createdAt: typed,
    metrics: [
      ...(hours !== null
        ? [{ metric_slug: "quantity", value_numeric: hours, value_text: null, unit_slug: patch.unit ?? "hours", source: "worker_input", created_at: typed }]
        : []),
      ...(day !== null
        ? [{ metric_slug: "work_date", value_numeric: null, value_text: day, unit_slug: null, source: "worker_input", created_at: typed }]
        : []),
    ],
    engagementContextId: patch.ctx === undefined ? CTX_A : patch.ctx,
    projectId: patch.projectId ?? null,
    reviewResult: patch.approved ? "approved" : "submitted",
    linkedSkillIds: patch.skills ?? [],
  };
}

/** An organization record's proof as the evidence read builds it. */
const proof = (over: Partial<HistoryContext["proof"]> = {}, project: { id: string; name: string } | null = null): HistoryContext =>
  ({
    project,
    place: null,
    clients: [],
    otherParties: [],
    relationshipKind: "employee",
    activityKind: "work",
    effective: null,
    recordedAt: null,
    source: { kind: "csv", supplierRole: "employer", supplierOrganizationId: ORG_B, supplierName: null, reconstructed: true, label: null },
    proof: { concepts: [], attestedByRole: null, contested: false, ...over },
    hasDetail: false,
  }) as HistoryContext;

const period = (id: string, patch: Partial<WorkIntelligenceOrganizationPeriodRecord> = {}): WorkIntelligenceOrganizationPeriodRecord => ({
  id,
  periodStart: "2025-06-01",
  periodEnd: "2025-06-30",
  hours: 120,
  source: "import",
  organizationId: ORG_B,
  provenance: "source",
  context: proof(),
  ...patch,
});

const dayRecord = (id: string, workDate: string, patch: Partial<WorkIntelligenceOrganizationRecord> = {}): WorkIntelligenceOrganizationRecord => ({
  id,
  workDate,
  hours: 8,
  source: "import",
  status: "recorded",
  organizationId: ORG_B,
  journalEntryId: null,
  context: proof(),
  ...patch,
});

type ModelInput = {
  readonly entries?: readonly WorkIntelligenceEntry[];
  readonly skills?: readonly WorkIntelligenceSkillRow[];
  readonly periods?: readonly WorkIntelligenceOrganizationPeriodRecord[];
  /** null = the organizations' ledger could not be read. */
  readonly days?: readonly WorkIntelligenceOrganizationRecord[] | null;
  /** Organization records whose duration is not stated. */
  readonly pending?: readonly WorkIntelligenceOrganizationPendingRecord[];
  readonly truncated?: boolean;
  readonly linksTruncated?: boolean;
  readonly focus?: "all" | "month";
};

function modelOf(input: ModelInput = {}) {
  return deriveWorkIntelligence({
    entries: [...(input.entries ?? [])],
    skills: [...(input.skills ?? [])],
    todayIso: TODAY,
    focus: input.focus ?? "all",
    organizationRecords: input.days === null ? null : [...(input.days ?? [])],
    organizationPeriodRecords: [...(input.periods ?? [])],
    organizationPendingRecords: [...(input.pending ?? [])],
    coverage: { truncated: input.truncated ?? false, linksTruncated: input.linksTruncated ?? false },
  });
}

const pendingRecord = (
  id: string,
  patch: Partial<WorkIntelligenceOrganizationPendingRecord> = {},
): WorkIntelligenceOrganizationPendingRecord => ({
  id,
  organizationId: ORG_B,
  workDate: null,
  periodStart: null,
  periodEnd: null,
  source: "import",
  ...patch,
});

const finished = (...projects: FinishedProjectFact[]): FinishedProjectsRead => ({ finished: projects, unread: 0 });

function read(
  input: ModelInput = {},
  opts: { relationships?: readonly ExperienceRelationship[] | null; finishedProjects?: FinishedProjectsRead | null } = {},
): WorkMilestonesReading {
  const relationships = opts.relationships === undefined ? RELATIONSHIPS : opts.relationships;
  const reading = workMilestonesOf(modelOf(input), relationships, opts.finishedProjects);
  if (!reading) throw new Error("no reading");
  return reading;
}

const of = (reading: WorkMilestonesReading, key: string): WorkMilestone | undefined => reading.milestones.find((m) => m.key === key);
const kinds = (reading: WorkMilestonesReading) => reading.milestones.map((m) => m.kind);

/** `count` consecutive days from `fromIso`, one approved entry of `hours` each. */
function approvedDays(count: number, hours: number, patch: EntryPatch = {}, fromIso = "2026-01-01"): WorkIntelligenceEntry[] {
  const start = new Date(`${fromIso}T00:00:00Z`).getTime();
  return Array.from({ length: count }, (_, i) =>
    entry(`a-${fromIso}-${i}`, { day: new Date(start + i * 86_400_000).toISOString().slice(0, 10), hours, approved: true, ...patch }),
  );
}

describe("the vocabulary of the reading", () => {
  it("is seven kinds of fact and nothing that ranks a person", () => {
    expect(WORK_MILESTONE_KINDS).toEqual([
      "first_recorded_work",
      "first_confirmed_work",
      "organization_first_work",
      "project_finished",
      "skill_first_recorded",
      "skill_confirmed",
      "confirmed_hours_reached",
    ]);
    expect([...CONFIRMED_HOURS_MARKS]).toEqual([100, 500, 1000, 2000, 5000, 10000]);
  });

  it("no work model, no reading — unknown, never an empty list", () => {
    expect(workMilestonesOf(null, RELATIONSHIPS)).toBeNull();
    expect(deriveWorkMilestones({ experience: null, wi: null, relationshipsKnown: true })).toBeNull();
  });

  it("a person with no recorded work has no milestones", () => {
    const reading = read();
    expect(reading.milestones).toEqual([]);
    expect(reading.unknown).toMatchObject({ olderEntries: false, organizationRecords: false, organizations: false });
  });
});

describe("the work model keeps each entry's own facts", () => {
  it("a day's entries are counted by what each one states and whether each was approved", () => {
    const model = modelOf({
      entries: [
        entry("e1", { day: "2026-03-05" }),
        entry("e2", { day: null, typed: "2026-03-05", approved: true }),
        entry("e3", { day: "2026-03-05", hours: null, approved: true }),
        entry("e4", { day: null, typed: "2026-03-06", hours: null, approved: true }),
      ],
    });
    const line = model.journalAllTime[0]!;
    expect(line.entries).toBe(4);
    expect(line.entryDays).toEqual([
      { day: "2026-03-05", entries: 3, hasStatedWorkDay: true, statedEntries: 2, approvedEntries: 2, approvedStatedEntries: 1 },
    ]);
    expect(line.unplacedEntries).toBe(1);
    expect(line.unplacedApprovedEntries).toBe(1);
    // Confirmed hours of the entry that states the day, apart from the one that does not.
    expect(line.hoursByDay).toEqual([{ day: "2026-03-05", hours: 16, confirmedHours: 8, statedConfirmedHours: 0 }]);
  });

  it("a competence keeps the first day a linked entry itself states", () => {
    const model = modelOf({
      skills: [{ skillId: "s1", slug: "tiling", verified: false, source: "work_journal" }],
      entries: [
        entry("e1", { day: null, typed: "2026-02-01", skills: ["s1"] }),
        entry("e2", { day: "2026-03-09", skills: ["s1"] }),
      ],
    });
    expect(model.skills[0]).toMatchObject({ firstWorkedDay: "2026-02-01", firstStatedWorkedDay: "2026-03-09", unstatedEntries: 1, entries: 2 });
  });
});

describe("first recorded work · first confirmed work · an organization worked with", () => {
  it("reads the earliest stated work day, and the earliest day another party confirmed", () => {
    const reading = read({
      entries: [
        entry("e1", { day: "2026-03-02" }),
        entry("e2", { day: "2026-03-05", approved: true }),
        entry("e3", { day: "2026-04-01", approved: true }),
      ],
    });
    expect(of(reading, "first_recorded_work")).toMatchObject({
      date: "2026-03-02",
      datePrecision: "day",
      state: "recorded",
      organizationId: ORG_A,
      organizationName: "Org A",
      evidence: { kind: "journal", day: "2026-03-02" },
    });
    expect(of(reading, "first_confirmed_work")).toMatchObject({
      date: "2026-03-05",
      state: "confirmed",
      organizationName: "Org A",
      evidence: { kind: "journal", day: "2026-03-05" },
    });
    expect(of(reading, `organization_first_work:${ORG_A}`)).toMatchObject({ date: "2026-03-02", state: "recorded", organizationName: "Org A" });
    // Nobody recorded work with Org B: a relationship alone is not work.
    expect(of(reading, `organization_first_work:${ORG_B}`)).toBeUndefined();
  });

  it("work nobody confirmed has no confirmed milestone", () => {
    const reading = read({ entries: [entry("e1"), entry("e2", { day: "2026-03-09" })] });
    expect(kinds(reading)).not.toContain("first_confirmed_work");
    expect(reading.milestones.every((m) => m.state === "recorded")).toBe(true);
  });

  it("a fact without a stated day is undated — never the day it was typed in", () => {
    // Typed on 1 February with no work day stated; the next entry states 2 March.
    const reading = read({
      entries: [entry("e1", { day: null, typed: "2026-02-01" }), entry("e2", { day: "2026-03-02" })],
    });
    const first = of(reading, "first_recorded_work")!;
    expect(first.date).toBeNull();
    expect(first.datePrecision).toBeNull();
    expect(first.evidence).toEqual({ kind: "journal", day: null });
    expect(JSON.stringify(reading.milestones)).not.toContain("2026-02-01");
  });

  it("an untimed, undated entry typed before the first stated day leaves the first undated, not dated later", () => {
    const reading = read({
      entries: [entry("e1", { day: null, hours: null, typed: "2026-02-01" }), entry("e2", { day: "2026-03-02" })],
    });
    expect(of(reading, "first_recorded_work")).toMatchObject({ date: null, datePrecision: null, state: "recorded", organizationName: "Org A" });
    expect(of(reading, `organization_first_work:${ORG_A}`)).toMatchObject({ date: null });
    // No "first" is dated by the later record, and none by the typed day.
    expect(reading.milestones.filter((m) => m.date !== null)).toEqual([]);
  });

  it("an entry that states no day leaves the first undated wherever it was typed", () => {
    const reading = read({
      entries: [entry("e1", { day: "2026-03-02" }), entry("e2", { day: null, typed: "2026-04-01" })],
    });
    expect(of(reading, "first_recorded_work")).toMatchObject({ date: null });
  });

  it("an entry with neither a duration nor a day still counts as recorded work, undated", () => {
    const reading = read({ entries: [entry("e1", { day: null, hours: null, typed: "2026-02-01" })] });
    expect(of(reading, "first_recorded_work")).toMatchObject({ date: null, state: "recorded" });
    expect(JSON.stringify(reading.milestones)).not.toContain("2026-02-01");
  });

  it("an approved entry recorded in days, or with no duration at all, is confirmed work", () => {
    const inDays = read({ entries: [entry("e1", { day: "2026-03-05", hours: 1, unit: "days", approved: true })] });
    expect(of(inDays, "first_confirmed_work")).toMatchObject({ date: "2026-03-05", state: "confirmed" });
    expect(of(inDays, "first_recorded_work")).toMatchObject({ date: "2026-03-05", state: "confirmed" });

    const untimed = read({
      entries: [entry("e1", { day: "2026-03-04", hours: null, approved: true }), entry("e2", { day: "2026-03-09", approved: true })],
    });
    expect(of(untimed, "first_confirmed_work")).toMatchObject({ date: "2026-03-04", state: "confirmed" });
  });

  it("an approved entry with no stated day does not borrow a neighbour's stated day", () => {
    // Same accounting day: one entry states it and is not approved; the
    // approved one only happens to have been typed on it.
    const reading = read({
      entries: [entry("e1", { day: "2026-03-05" }), entry("e2", { day: null, typed: "2026-03-05", approved: true })],
    });
    expect(of(reading, "first_confirmed_work")).toMatchObject({ date: null, state: "confirmed" });
    // And the stated, unapproved entry does not become confirmed by its neighbour.
    const stated = read({ entries: [entry("e1", { day: "2026-03-05" })] });
    expect(kinds(stated)).not.toContain("first_confirmed_work");
  });

  it("personal work names no organization", () => {
    const reading = read({ entries: [entry("e1", { ctx: null })] });
    expect(of(reading, "first_recorded_work")).toMatchObject({ organizationId: null, organizationName: null });
    expect(kinds(reading)).not.toContain("organization_first_work");
  });
});

describe("history an organization supplied is part of the one history", () => {
  it("an imported period earlier than the journal is the first recorded work, in the organization's state", () => {
    const reading = read({ entries: [entry("e1", { day: "2026-03-02" })], periods: [period("p1")] });
    expect(of(reading, "first_recorded_work")).toMatchObject({
      date: "2025-06-01",
      state: "organization_reported",
      organizationId: ORG_B,
      organizationName: "Org B",
      evidence: { kind: "organization_history", organizationId: ORG_B },
    });
    expect(of(reading, `organization_first_work:${ORG_B}`)).toMatchObject({ date: "2025-06-01", state: "organization_reported" });
    expect(of(reading, `organization_first_work:${ORG_A}`)).toMatchObject({ date: "2026-03-02", state: "recorded" });
    // An organization's own record is not a confirmation by another party.
    expect(kinds(reading)).not.toContain("first_confirmed_work");
  });

  it("the start of a period record is shown to the month, never as a work day — whoever stated the span", () => {
    for (const provenance of ["source", "human_choice", "derived"] as const) {
      const reading = read({ periods: [period("p1", { provenance })] });
      expect(of(reading, "first_recorded_work"), provenance).toMatchObject({ date: "2025-06-01", datePrecision: "month" });
      expect(of(reading, `organization_first_work:${ORG_B}`), provenance).toMatchObject({ datePrecision: "month" });
    }
  });

  it("an organization's day record states a work day", () => {
    const reading = read({ days: [dayRecord("d1", "2025-09-01")] });
    expect(of(reading, "first_recorded_work")).toMatchObject({ date: "2025-09-01", datePrecision: "day", state: "organization_reported" });
  });

  it("an attested organization record is confirmed work", () => {
    const reading = read({ periods: [period("p1", { context: proof({ concepts: ["EMPLOYER_CONFIRMED"] }) })] });
    expect(of(reading, "first_recorded_work")).toMatchObject({ state: "confirmed", date: "2025-06-01" });
    expect(of(reading, "first_confirmed_work")).toMatchObject({ state: "confirmed", date: "2025-06-01", datePrecision: "month" });
  });

  it("a self-attested record stays the organization's record", () => {
    const reading = read({ periods: [period("p1", { context: proof({ concepts: ["SELF_DECLARED"] }) })] });
    expect(of(reading, "first_recorded_work")).toMatchObject({ state: "organization_reported" });
    expect(kinds(reading)).not.toContain("first_confirmed_work");
  });

  const partConfirmed = [
    dayRecord("d1", "2025-09-01"),
    dayRecord("d2", "2025-09-02", { context: proof({ attestedByRole: "employer" }) }),
  ];

  it("a part-confirmed set of day records is confirmed work on a day it does not name", () => {
    const reading = read({ days: partConfirmed });
    expect(of(reading, "first_recorded_work")).toMatchObject({ date: "2025-09-01", state: "organization_reported" });
    expect(of(reading, "first_confirmed_work")).toMatchObject({ date: null, state: "confirmed", organizationName: "Org B" });
  });

  it("a part-confirmed set never displaces an earlier confirmation whose day is stated", () => {
    // The journal confirmation is before the first day the set covers.
    const reading = read({ days: partConfirmed, entries: [entry("e1", { day: "2025-03-05", approved: true })] });
    expect(of(reading, "first_confirmed_work")).toMatchObject({
      date: "2025-03-05",
      state: "confirmed",
      organizationName: "Org A",
      evidence: { kind: "journal", day: "2025-03-05" },
    });
  });

  it("a part-confirmed set that begins before a stated confirmation leaves the first undated, not dated by the later one", () => {
    const reading = read({ days: partConfirmed, entries: [entry("e1", { day: "2026-03-05", approved: true })] });
    const first = of(reading, "first_confirmed_work")!;
    expect(first).toMatchObject({ date: null, datePrecision: null, state: "confirmed" });
    // Which organization confirmed first is not known either.
    expect(first.organizationId).toBeNull();
    expect(JSON.stringify(first)).not.toContain("2026-03-05");
  });
});

describe("recorded work whose duration is not stated", () => {
  it("a pending organization record older than the journal is the first recorded work", () => {
    const reading = read({
      entries: [entry("e1", { day: "2026-03-02" })],
      pending: [pendingRecord("r1", { workDate: "2025-01-10" })],
    });
    expect(of(reading, "first_recorded_work")).toMatchObject({
      date: "2025-01-10",
      datePrecision: "day",
      state: "organization_reported",
      organizationName: "Org B",
      evidence: { kind: "organization_history", organizationId: ORG_B },
    });
    expect(of(reading, `organization_first_work:${ORG_B}`)).toMatchObject({ date: "2025-01-10", state: "organization_reported" });
    // It carries no hours and confirms nothing.
    expect(kinds(reading)).not.toContain("first_confirmed_work");
    expect(kinds(reading)).not.toContain("confirmed_hours_reached");
  });

  it("a pending span is shown to the month", () => {
    const reading = read({ pending: [pendingRecord("r1", { periodStart: "2025-01-01", periodEnd: "2025-03-31" })] });
    expect(of(reading, "first_recorded_work")).toMatchObject({ date: "2025-01-01", datePrecision: "month" });
  });

  it("a pending record with no date at all leaves the firsts undated", () => {
    const reading = read({
      entries: [entry("e1", { day: "2026-03-02" })],
      pending: [pendingRecord("r1")],
    });
    expect(of(reading, "first_recorded_work")).toMatchObject({ date: null });
    expect(of(reading, `organization_first_work:${ORG_B}`)).toMatchObject({ date: null, state: "organization_reported" });
    // The other organization's own first is not touched by it.
    expect(of(reading, `organization_first_work:${ORG_A}`)).toMatchObject({ date: "2026-03-02" });
  });
});

describe("what could not be read decides no first and no total", () => {
  it("a journal read that stopped at its ceiling states no first", () => {
    const reading = read({ entries: [entry("e1", { approved: true })], truncated: true });
    expect(reading.unknown.olderEntries).toBe(true);
    expect(kinds(reading)).toEqual([]);
  });

  it("a truncated read with confirmed hours states no step of confirmed work", () => {
    const entries = approvedDays(13, 8);
    expect(kinds(read({ entries }))).toContain("confirmed_hours_reached");
    expect(kinds(read({ entries, truncated: true }))).not.toContain("confirmed_hours_reached");
  });

  it("unreadable organization records state no first and no step", () => {
    const reading = read({ entries: approvedDays(13, 8), days: null });
    expect(reading.unknown.organizationRecords).toBe(true);
    expect(kinds(reading)).not.toContain("first_recorded_work");
    expect(kinds(reading)).not.toContain("organization_first_work");
    expect(kinds(reading)).not.toContain("confirmed_hours_reached");
  });

  it("unreadable relationships name no organization and state no hour figure", () => {
    const reading = read({ entries: approvedDays(13, 8) }, { relationships: null });
    expect(reading.unknown.organizations).toBe(true);
    expect(kinds(reading)).toContain("first_recorded_work");
    expect(kinds(reading)).not.toContain("organization_first_work");
    expect(kinds(reading)).not.toContain("confirmed_hours_reached");
  });
});

describe("finished projects", () => {
  const entries = [entry("e1", { projectId: "proj-1" }), entry("e2", { day: "2026-03-09", projectId: "proj-2", approved: true })];

  it("a finished project with the person's recorded work on it is the organization's fact, with no date", () => {
    const reading = read(
      { entries },
      {
        finishedProjects: finished(
          { projectId: "proj-1", title: "Projektas Nr. 1" },
          { projectId: "proj-2", title: "Projektas Nr. 2" },
          { projectId: "proj-other", title: "Projektas Nr. 3" },
        ),
      },
    );
    expect(of(reading, "project_finished:proj-1")).toMatchObject({
      date: null,
      datePrecision: null,
      state: "organization_reported",
      projectName: "Projektas Nr. 1",
      evidence: { kind: "project", projectId: "proj-1" },
    });
    // Hours confirmed on the project do not confirm that it is finished.
    expect(of(reading, "project_finished:proj-2")).toMatchObject({ date: null, state: "organization_reported" });
    // A finished project the person recorded no work on is not their fact.
    expect(of(reading, "project_finished:proj-other")).toBeUndefined();
    expect(reading.unknown.projects).toBe(false);
  });

  it("a project's planned end day, past or future, is not read and dates nothing", () => {
    const rows = [
      { id: "proj-1", title: "Projektas Nr. 1", status: "completed", end_date: "2026-05-30" },
      { id: "proj-2", title: "Projektas Nr. 2", status: "live", end_date: "2026-01-31" },
    ];
    const projects = finishedProjectsOf(["proj-1", "proj-2"], rows);
    expect(projects).toEqual({ finished: [{ projectId: "proj-1", title: "Projektas Nr. 1" }], unread: 0 });
    const reading = read({ entries }, { finishedProjects: projects });
    expect(of(reading, "project_finished:proj-1")).toMatchObject({ date: null });
    // A project past its planned end that is still running is not finished.
    expect(of(reading, "project_finished:proj-2")).toBeUndefined();
    expect(JSON.stringify(reading.milestones)).not.toContain("2026-05-30");
  });

  it("a project this reader is not shown is unknown — never read as not finished", () => {
    // The worker's access to proj-2 ended with the project: the read returns proj-1 only.
    const projects = finishedProjectsOf(["proj-1", "proj-2"], [{ id: "proj-1", title: "Projektas Nr. 1", status: "live" }]);
    expect(projects).toEqual({ finished: [], unread: 1 });
    const reading = read({ entries }, { finishedProjects: projects });
    expect(reading.unknown.projects).toBe(true);
    expect(kinds(reading)).not.toContain("project_finished");
  });

  it("projects that were not read are unknown, and none is stated", () => {
    const reading = read({ entries }, { finishedProjects: null });
    expect(reading.unknown.projects).toBe(true);
    expect(kinds(reading)).not.toContain("project_finished");
  });

  it("an organization's record of a project counts as recorded work on it", () => {
    const reading = read(
      { periods: [period("p1", { context: proof({}, { id: "proj-9", name: "Projektas Nr. 9" }) })] },
      { finishedProjects: finished({ projectId: "proj-9", title: null }) },
    );
    expect(of(reading, "project_finished:proj-9")).toMatchObject({
      date: null,
      state: "organization_reported",
      projectName: "Projektas Nr. 9",
      organizationId: ORG_B,
    });
  });
});

describe("competences", () => {
  const skills: WorkIntelligenceSkillRow[] = [
    { skillId: "s1", slug: "tiling", verified: false, source: "work_journal" },
    { skillId: "s2", slug: "welding", verified: true, source: "manager_confirmed" },
    { skillId: "s3", slug: "painting", verified: false, source: "self_declared" },
  ];

  it("a competence is first recorded on the stated day of the first work it appears in", () => {
    const reading = read({
      skills,
      entries: [entry("e1", { day: "2026-03-09", skills: ["s1"] }), entry("e2", { day: "2026-03-02", skills: ["s1"] })],
    });
    expect(of(reading, "skill_first_recorded:tiling")).toMatchObject({
      date: "2026-03-02",
      state: "recorded",
      skillSlug: "tiling",
      evidence: { kind: "journal", day: "2026-03-02" },
    });
  });

  it("a competence confirmed by another party is a confirmed fact with no invented day", () => {
    const reading = read({ skills, entries: [entry("e1", { skills: ["s1"] })] });
    expect(of(reading, "skill_confirmed:welding")).toMatchObject({ date: null, state: "confirmed", evidence: { kind: "skill", slug: "welding" } });
    // Confirmed, but never seen in recorded work: no "first recorded" fact.
    expect(of(reading, "skill_first_recorded:welding")).toBeUndefined();
  });

  it("a declared-only competence yields nothing", () => {
    const reading = read({ skills, entries: [entry("e1", { skills: ["s1"] })] });
    expect(reading.milestones.some((m) => m.skillSlug === "painting")).toBe(false);
  });

  it("work whose day was not stated dates no competence", () => {
    const reading = read({ skills, entries: [entry("e1", { day: null, typed: "2026-02-01", skills: ["s1"] })] });
    expect(of(reading, "skill_first_recorded:tiling")).toMatchObject({ date: null });
  });

  it("a competence does not borrow a day another entry states, in its own line or another", () => {
    const reading = read({
      skills,
      entries: [
        // The linked entry was only typed on 2 March; other entries state that day.
        entry("e1", { day: null, typed: "2026-03-02", skills: ["s1"] }),
        entry("e2", { day: "2026-03-02" }),
        entry("e3", { day: "2026-03-02", ctx: CTX_B }),
      ],
    });
    expect(of(reading, "skill_first_recorded:tiling")).toMatchObject({ date: null, evidence: { kind: "journal", day: null } });
  });

  it("a reading narrowed to a period, or with unread links, states no first for a competence", () => {
    const entries = [entry("e1", { skills: ["s1"] })];
    for (const input of [{ skills, entries, focus: "month" as const }, { skills, entries, linksTruncated: true }]) {
      const reading = read(input);
      expect(reading.unknown.skills).toBe(true);
      expect(kinds(reading)).not.toContain("skill_first_recorded");
    }
  });
});

describe("steps of confirmed work, as the ledger states them", () => {
  const steps = (reading: WorkMilestonesReading) => reading.milestones.filter((m) => m.kind === "confirmed_hours_reached");

  it("a step is dated by the day the confirmed hours reached it, when every confirmed hour states its day", () => {
    const reading = read({ entries: approvedDays(13, 8) });
    // 12 days make 96 h; the 13th day makes 104 h.
    expect(steps(reading)).toEqual([
      expect.objectContaining({
        key: "confirmed_hours_reached:100",
        hoursMark: 100,
        confirmedHours: 104,
        date: "2026-01-13",
        datePrecision: "day",
        state: "confirmed",
        evidence: { kind: "hours_ledger" },
      }),
    ]);
  });

  it("every step reached is a fact of its own day; the exact figure stands on the highest only", () => {
    const reading = read({ entries: approvedDays(63, 8) });
    expect(steps(reading).map((m) => [m.hoursMark, m.date, m.confirmedHours])).toEqual([
      [500, "2026-03-04", 504],
      [100, "2026-01-13", null],
    ]);
  });

  it("confirmed hours on a day nobody stated leave the step undated", () => {
    const entries = [...approvedDays(12, 8), entry("late", { day: null, typed: "2026-02-01", approved: true })];
    expect(steps(read({ entries }))).toEqual([
      expect.objectContaining({ hoursMark: 100, confirmedHours: 104, date: null, datePrecision: null }),
    ]);
  });

  it("confirmed hours an organization's record holds leave the step undated, and only the highest is listed", () => {
    const model = modelOf({
      entries: approvedDays(63, 8),
      periods: [period("p1", { context: proof({ concepts: ["EMPLOYER_CONFIRMED"] }) })],
    });
    const experience = deriveProfessionalExperience({ wi: model, relationships: RELATIONSHIPS });
    const reading = deriveWorkMilestones({ experience, wi: model, relationshipsKnown: true })!;
    expect(steps(reading)).toEqual([
      expect.objectContaining({ hoursMark: 500, confirmedHours: experience.ledger.byState.confirmed, date: null }),
    ]);
  });

  it("hours nobody confirmed reach no step, however many", () => {
    const entries = approvedDays(20, 10).map((e) => ({ ...e, reviewResult: "submitted" as const }));
    expect(kinds(read({ entries }))).not.toContain("confirmed_hours_reached");
  });

  it("work recorded twice is counted once: 60 confirmed hours held by both ledgers do not make 100", () => {
    const entries = approvedDays(6, 10);
    const days = entries.map((e, i) =>
      dayRecord(`d${i}`, `2026-01-${String(i + 1).padStart(2, "0")}`, {
        hours: 10,
        journalEntryId: e.entryId,
        context: proof({ concepts: ["EMPLOYER_CONFIRMED"] }),
      }),
    );
    const model = modelOf({ entries, days });
    const experience = deriveProfessionalExperience({ wi: model, relationships: RELATIONSHIPS });
    expect(experience.ledger.byState.confirmed).toBe(60);
    const reading = deriveWorkMilestones({ experience, wi: model, relationshipsKnown: true });
    expect(reading!.milestones.map((m) => m.kind)).not.toContain("confirmed_hours_reached");
  });
});

describe("one organization's view of a member", () => {
  // The viewer manages Org A and Org B and stands in Org A.
  const model = modelOf({
    entries: [
      ...approvedDays(13, 8, { ctx: CTX_A }, "2026-01-01"),
      ...approvedDays(13, 8, { ctx: CTX_B }, "2025-03-01"),
      entry("own", { day: "2024-12-01", ctx: null }),
    ],
    days: [dayRecord("d1", "2025-02-01")],
    pending: [pendingRecord("r1", { workDate: "2024-06-01" })],
  });

  it("the unscoped reading holds both organizations' work", () => {
    const whole = workMilestonesOf(model, RELATIONSHIPS)!;
    expect(of(whole, "first_recorded_work")).toMatchObject({ date: "2024-06-01" });
    expect(whole.milestones.find((m) => m.kind === "confirmed_hours_reached" && m.confirmedHours !== null)?.confirmedHours).toBe(208);
  });

  it("narrowed to the active organization, every fact is that organization's alone", () => {
    const scoped = scopeWorkModelToOrganization(model, RELATIONSHIPS, ORG_A);
    expect(scoped.relationships.map((r) => r.organizationId)).toEqual([ORG_A]);
    const reading = workMilestonesOf(scoped.wi, scoped.relationships)!;
    expect(of(reading, "first_recorded_work")).toMatchObject({ date: "2026-01-01", organizationId: ORG_A });
    expect(of(reading, "first_confirmed_work")).toMatchObject({ date: "2026-01-01" });
    expect(reading.milestones.filter((m) => m.kind === "confirmed_hours_reached").map((m) => [m.hoursMark, m.confirmedHours, m.date])).toEqual([
      [100, 104, "2026-01-13"],
    ]);
    // Nothing of Org B, and nothing whose organization is not known.
    const printed = JSON.stringify(reading.milestones);
    expect(printed).not.toContain(ORG_B);
    expect(printed).not.toContain("2025-");
    expect(printed).not.toContain("2024-");
  });

  it("the other organization's view holds its own journal lines and its own records", () => {
    const scoped = scopeWorkModelToOrganization(model, RELATIONSHIPS, ORG_B);
    const reading = workMilestonesOf(scoped.wi, scoped.relationships)!;
    expect(of(reading, "first_recorded_work")).toMatchObject({ date: "2024-06-01", state: "organization_reported", organizationId: ORG_B });
    expect(JSON.stringify(reading.milestones)).not.toContain(ORG_A);
  });

  it("an organization with no work of the person on record states nothing", () => {
    const scoped = scopeWorkModelToOrganization(model, RELATIONSHIPS, "org-elsewhere");
    expect(workMilestonesOf(scoped.wi, scoped.relationships)!.milestones).toEqual([]);
  });
});

describe("what was newly reached in a period", () => {
  const reading = read({
    skills: [{ skillId: "s2", slug: "welding", verified: true, source: "manager_confirmed" }],
    entries: [entry("e1", { day: "2026-09-01" }), entry("e2", { day: "2026-09-10", approved: true })],
    periods: [period("p1", { periodStart: "2024-02-01", periodEnd: "2024-02-29" })],
  });

  it("lists dated facts newest first and undated facts after them", () => {
    const dates = reading.milestones.map((m) => m.date);
    const dated = dates.filter((d): d is string => d !== null);
    expect(dated).toEqual([...dated].sort().reverse());
    expect(dates.indexOf(null)).toBe(dated.length);
  });

  it("this year and the last 365 days hold only what is dated inside them", () => {
    expect(reading.yearStartIso).toBe("2026-01-01");
    expect(reading.asOfIso).toBe(TODAY);
    for (const p of ["this_year", "last_365_days"] as const) {
      const inPeriod = milestonesInPeriod(reading, p);
      expect(inPeriod.dated.map((m) => m.key)).toEqual(["first_confirmed_work", `organization_first_work:${ORG_A}`]);
      expect(inPeriod.undated).toEqual([]);
      // The undated fact is counted apart, never read as "nothing".
      expect(inPeriod.undatedCount).toBe(1);
    }
  });

  it("all time holds every fact", () => {
    const all = milestonesInPeriod(reading, "all");
    expect(all.dated.length + all.undated.length).toBe(reading.milestones.length);
    expect(all.undated.map((m) => m.key)).toEqual(["skill_confirmed:welding"]);
  });
});

describe("nothing here is a verdict on the person", () => {
  it("a milestone carries a fact, its state and its evidence — no score, level name or share", () => {
    const reading = read({ entries: approvedDays(13, 8) });
    for (const m of reading.milestones) {
      expect(Object.keys(m).sort()).toEqual(
        [
          "confirmedHours",
          "date",
          "datePrecision",
          "evidence",
          "hoursMark",
          "key",
          "kind",
          "organizationId",
          "organizationName",
          "projectId",
          "projectName",
          "skillSlug",
          "state",
        ].sort(),
      );
    }
  });

  it("is deterministic for the same history", () => {
    const input: ModelInput = {
      entries: [entry("e1"), entry("e2", { day: "2026-03-02", ctx: CTX_B, approved: true })],
      periods: [period("p1")],
    };
    expect(read(input)).toEqual(read(input));
  });
});
