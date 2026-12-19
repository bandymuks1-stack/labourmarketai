import { describe, expect, it } from "vitest";

import { deriveProfessionalExperience, type ExperienceRelationship } from "@/lib/journal/professional-experience";
import {
  deriveWorkIntelligence,
  type WorkIntelligenceEntry,
  type WorkIntelligenceOrganizationPeriodRecord,
  type WorkIntelligenceOrganizationRecord,
  type WorkIntelligenceSkillRow,
} from "@/lib/journal/work-intelligence";
import {
  CONFIRMED_HOURS_MARKS,
  WORK_MILESTONE_KINDS,
  deriveWorkMilestones,
  milestonesInPeriod,
  workMilestonesOf,
  type FinishedProjectFact,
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
        ? [{ metric_slug: "quantity", value_numeric: hours, value_text: null, unit_slug: "hours", source: "worker_input", created_at: typed }]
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
    coverage: { truncated: input.truncated ?? false, linksTruncated: input.linksTruncated ?? false },
  });
}

function read(
  input: ModelInput = {},
  opts: { relationships?: readonly ExperienceRelationship[] | null; finishedProjects?: readonly FinishedProjectFact[] | null } = {},
): WorkMilestonesReading {
  const relationships = opts.relationships === undefined ? RELATIONSHIPS : opts.relationships;
  const reading = workMilestonesOf(modelOf(input), relationships, opts.finishedProjects);
  if (!reading) throw new Error("no reading");
  return reading;
}

const of = (reading: WorkMilestonesReading, key: string): WorkMilestone | undefined => reading.milestones.find((m) => m.key === key);
const kinds = (reading: WorkMilestonesReading) => reading.milestones.map((m) => m.kind);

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

  it("an entry with neither a duration nor a day still counts as recorded work, undated", () => {
    const reading = read({ entries: [entry("e1", { day: null, hours: null, typed: "2026-02-01" })] });
    expect(of(reading, "first_recorded_work")).toMatchObject({ date: null, state: "recorded" });
    expect(JSON.stringify(reading.milestones)).not.toContain("2026-02-01");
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
      datePrecision: "day",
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

  it("a span the source did not state day by day is dated to the month", () => {
    const reading = read({ periods: [period("p1", { provenance: "human_choice" })] });
    expect(of(reading, "first_recorded_work")).toMatchObject({ date: "2025-06-01", datePrecision: "month" });
  });

  it("an attested organization record is confirmed work", () => {
    const reading = read({ periods: [period("p1", { context: proof({ concepts: ["EMPLOYER_CONFIRMED"] }) })] });
    expect(of(reading, "first_recorded_work")).toMatchObject({ state: "confirmed", date: "2025-06-01" });
    expect(of(reading, "first_confirmed_work")).toMatchObject({ state: "confirmed", date: "2025-06-01" });
  });

  it("a self-attested record stays the organization's record", () => {
    const reading = read({ periods: [period("p1", { context: proof({ concepts: ["SELF_DECLARED"] }) })] });
    expect(of(reading, "first_recorded_work")).toMatchObject({ state: "organization_reported" });
    expect(kinds(reading)).not.toContain("first_confirmed_work");
  });

  it("a part-confirmed set of day records is confirmed work on a day it does not name", () => {
    const reading = read({
      days: [
        dayRecord("d1", "2025-09-01"),
        dayRecord("d2", "2025-09-02", { context: proof({ attestedByRole: "employer" }) }),
      ],
    });
    expect(of(reading, "first_recorded_work")).toMatchObject({ date: "2025-09-01", state: "organization_reported" });
    expect(of(reading, "first_confirmed_work")).toMatchObject({ date: null, state: "confirmed" });
  });
});

describe("what could not be read decides no first", () => {
  it("a journal read that stopped at its ceiling states no first", () => {
    const reading = read({ entries: [entry("e1", { approved: true })], truncated: true });
    expect(reading.unknown.olderEntries).toBe(true);
    expect(kinds(reading)).toEqual([]);
  });

  it("unreadable organization records state no first", () => {
    const reading = read({ entries: [entry("e1")], days: null });
    expect(reading.unknown.organizationRecords).toBe(true);
    expect(kinds(reading)).not.toContain("first_recorded_work");
    expect(kinds(reading)).not.toContain("organization_first_work");
  });

  it("unreadable relationships name no organization and state no hour figure", () => {
    const entries = Array.from({ length: 13 }, (_, i) => entry(`e${i}`, { day: `2026-03-${String(i + 1).padStart(2, "0")}`, approved: true }));
    const reading = read({ entries }, { relationships: null });
    expect(reading.unknown.organizations).toBe(true);
    expect(kinds(reading)).toContain("first_recorded_work");
    expect(kinds(reading)).not.toContain("organization_first_work");
    expect(kinds(reading)).not.toContain("confirmed_hours_reached");
  });
});

describe("finished projects", () => {
  const entries = [entry("e1", { projectId: "proj-1" }), entry("e2", { day: "2026-03-09", projectId: "proj-2", approved: true })];

  it("a finished project with the person's recorded work on it is a fact, dated by its stated end", () => {
    const reading = read(
      { entries },
      {
        finishedProjects: [
          { projectId: "proj-1", title: "Projektas Nr. 1", endDate: "2026-05-30" },
          { projectId: "proj-2", title: "Projektas Nr. 2", endDate: null },
          { projectId: "proj-other", title: "Projektas Nr. 3", endDate: "2026-04-01" },
        ],
      },
    );
    expect(of(reading, "project_finished:proj-1")).toMatchObject({
      date: "2026-05-30",
      state: "recorded",
      projectName: "Projektas Nr. 1",
      evidence: { kind: "project", projectId: "proj-1" },
    });
    // No stated end day: the fact stands undated. Confirmed hours on it show.
    expect(of(reading, "project_finished:proj-2")).toMatchObject({ date: null, state: "confirmed" });
    // A finished project the person recorded no work on is not their fact.
    expect(of(reading, "project_finished:proj-other")).toBeUndefined();
    expect(reading.unknown.projects).toBe(false);
  });

  it("an end day that has not come yet is not a date", () => {
    const reading = read({ entries }, { finishedProjects: [{ projectId: "proj-1", title: null, endDate: "2027-01-15" }] });
    expect(of(reading, "project_finished:proj-1")).toMatchObject({ date: null, datePrecision: null });
  });

  it("projects that were not read are unknown, and none is stated", () => {
    const reading = read({ entries }, { finishedProjects: null });
    expect(reading.unknown.projects).toBe(true);
    expect(kinds(reading)).not.toContain("project_finished");
  });

  it("an organization's record of a project counts as recorded work on it", () => {
    const reading = read(
      { periods: [period("p1", { context: proof({}, { id: "proj-9", name: "Projektas Nr. 9" }) })] },
      { finishedProjects: [{ projectId: "proj-9", title: null, endDate: "2025-07-31" }] },
    );
    expect(of(reading, "project_finished:proj-9")).toMatchObject({
      date: "2025-07-31",
      state: "organization_reported",
      projectName: "Projektas Nr. 9",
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

  it("a reading narrowed to a period, or with unread links, states no first for a competence", () => {
    const entries = [entry("e1", { skills: ["s1"] })];
    for (const input of [{ skills, entries, focus: "month" as const }, { skills, entries, linksTruncated: true }]) {
      const reading = read(input);
      expect(reading.unknown.skills).toBe(true);
      expect(kinds(reading)).not.toContain("skill_first_recorded");
    }
  });
});

describe("confirmed work time, as the ledger states it", () => {
  const approvedDays = (count: number, hours: number, from = 1) =>
    Array.from({ length: count }, (_, i) =>
      entry(`a${from + i}`, { day: `2026-03-${String(from + i).padStart(2, "0")}`, hours, approved: true }),
    );

  it("states the highest mark the confirmed hours reach, with the exact figure, undated", () => {
    const reading = read({ entries: approvedDays(13, 8) });
    expect(of(reading, "confirmed_hours_reached")).toMatchObject({
      hoursMark: 100,
      confirmedHours: 104,
      date: null,
      state: "confirmed",
      evidence: { kind: "hours_ledger" },
    });
  });

  it("hours nobody confirmed reach no mark, however many", () => {
    const entries = Array.from({ length: 20 }, (_, i) => entry(`u${i}`, { day: `2026-03-${String(i + 1).padStart(2, "0")}`, hours: 10 }));
    expect(kinds(read({ entries }))).not.toContain("confirmed_hours_reached");
  });

  it("work recorded twice is counted once: 60 confirmed hours held by both ledgers do not make 100", () => {
    const entries = approvedDays(6, 10);
    const days = entries.map((e, i) =>
      dayRecord(`d${i}`, `2026-03-${String(i + 1).padStart(2, "0")}`, {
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

  it("the figure is the ledger's own by-state figure", () => {
    const model = modelOf({ entries: approvedDays(13, 8), periods: [period("p1", { hours: 500 })] });
    const experience = deriveProfessionalExperience({ wi: model, relationships: RELATIONSHIPS });
    const reading = deriveWorkMilestones({ experience, wi: model, relationshipsKnown: true })!;
    expect(reading.milestones.find((m) => m.kind === "confirmed_hours_reached")?.confirmedHours).toBe(experience.ledger.byState.confirmed);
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

describe("nothing here ranks, scores or compares", () => {
  it("a milestone carries a fact, its state and its evidence — no score, level or share", () => {
    const reading = read({ entries: [entry("e1", { approved: true })] });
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
