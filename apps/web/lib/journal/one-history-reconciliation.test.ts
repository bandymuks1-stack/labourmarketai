import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { countedOnce } from "@/lib/journal/counted-once";
import { deriveWindowWorkTime, type JournalWindowEntryRow } from "@/lib/journal/journal-window-report";
import {
  deriveProfessionalExperience,
  type ExperienceRelationship,
  type ProfessionalExperience,
} from "@/lib/journal/professional-experience";
import { deriveIndependentReviewResult } from "@/lib/journal/review-status";
import { deriveWorkIntelligence } from "@/lib/journal/work-intelligence";
import { organizationLedgerFrom } from "@/lib/journal/work-intelligence-read";
import { buildCompanyWorkHistory } from "@/lib/organization-evidence/company-work-history";
import { hoursCountedOnce } from "@/lib/organization-evidence/hours-counted-once";
import type { EvidenceRecordView } from "@/lib/organization-evidence/import-core";
import {
  summarizeOrganizationJournal,
  type OrganizationJournalRow,
} from "@/lib/organization-evidence/organization-journal";
import type { HistoryContext } from "@/lib/organization-evidence/professional-history-context";
import { projectHoursByPerson } from "@/lib/projects/project-hours";
import { sumHours } from "@/lib/work-hours/allocations-model";

/**
 * ONE HISTORY, THREE READERS — THE RECONCILIATION (decision 0025, P3 / P6 /
 * P8; work item FN-2.4).
 *
 * The same work is read by three pure cores, and until this file nothing
 * proved they agree:
 *   (a) the PERSON — `deriveProfessionalExperience` (one total, every hour once);
 *   (b) the COMPANY — `buildCompanyWorkHistory` + `hoursCountedOnce` over the
 *       organization's imported records, and `summarizeOrganizationJournal`
 *       over its people's journal (two ledgers, shown beside each other);
 *   (c) the PROJECT — `projectHoursByPerson` / `deriveWindowWorkTime` over the
 *       journal, and the timesheet lines' sum (two ledgers, side by side).
 *
 * ONE synthetic set of facts is projected into each reader's own input shape
 * (through the production mapper `organizationLedgerFrom` where one exists).
 * Where the readers hold the same hours, the test says so; where they differ
 * BY THEIR OWN STATED RULE, the difference is asserted to the hour, so no
 * reader can drift without this file failing.
 *
 * Synthetic only: one organization, one project, two people.
 */

const TODAY = "2026-04-01";
const ORG = "org-1";
const PROJECT = "project-1";
const OBJECT = "object-1";

const PEOPLE = [
  { name: "Darbuotojas Nr. 1", workerId: "worker-1", profileId: "profile-1", rosterId: "roster-1", contextId: "ctx-1" },
  { name: "Darbuotojas Nr. 2", workerId: "worker-2", profileId: "profile-2", rosterId: "roster-2", contextId: "ctx-2" },
] as const;
type PersonIndex = 0 | 1;

// ── the facts ────────────────────────────────────────────────────────────
/** Journal entries, each on the project. */
const JOURNAL: readonly { id: string; person: PersonIndex; day: string; hours: number; approved: boolean }[] = [
  { id: "j1", person: 0, day: "2026-03-02", hours: 8, approved: true },
  // A journal day INSIDE the organization's period record `p1` below.
  { id: "j2", person: 0, day: "2026-03-10", hours: 6, approved: false },
  { id: "j3", person: 1, day: "2026-03-04", hours: 5, approved: false },
];
/** The organization's timesheet lines (`work_hour_allocations`) on the project's object. */
const TIMESHEET: readonly { id: string; person: PersonIndex; day: string; hours: number; journalEntryId: string | null }[] = [
  // Tied to the journal entry it describes: the same work, never a second hour.
  { id: "t1", person: 1, day: "2026-03-04", hours: 5, journalEntryId: "j3" },
  { id: "t2", person: 1, day: "2026-03-06", hours: 4, journalEntryId: null },
];
/** The organization's imported history (`organization_evidence_records`). */
const EVIDENCE: readonly (
  | { id: string; person: PersonIndex; day: string; hours: number }
  | { id: string; person: PersonIndex; from: string; to: string; hours: number }
)[] = [
  { id: "d1", person: 0, day: "2026-03-03", hours: 7 },
  // Overlaps the journal day of `j2`; no organization day record inside it.
  { id: "p1", person: 0, from: "2026-03-09", to: "2026-03-13", hours: 40 },
  { id: "d2", person: 1, day: "2026-03-05", hours: 6 },
  // Its span holds the day record `d2`: it may be a summary of that day.
  { id: "p2", person: 1, from: "2026-03-01", to: "2026-03-07", hours: 30 },
];

// ── projections into each reader's input ─────────────────────────────────
const metric = (metric_slug: string, value_numeric: number | null, value_text: string | null, unit_slug: string | null, at: string) => ({
  metric_slug,
  value_numeric,
  value_text,
  unit_slug,
  source: "worker_input",
  created_at: at,
});

/** One journal row as every journal reader selects it. */
const journalRows = JOURNAL.map((j) => {
  const at = `${j.day}T16:00:00Z`;
  const p = PEOPLE[j.person];
  return {
    id: j.id,
    worker_id: p.workerId,
    created_at: at,
    correction_of: null,
    engagement_context_id: p.contextId,
    project_id: PROJECT,
    workers: null,
    subject: { profile_id: p.profileId },
    journal_entry_confirmations: j.approved
      ? [
          {
            confirmation_scope: { action: "confirm", decision: "approved" },
            created_at: `${j.day}T18:00:00Z`,
            confirmer_role: "manager",
            confirmer_id: "profile-manager",
          },
        ]
      : [],
    journal_entry_metrics: [metric("quantity", j.hours, null, "hours", at), metric("work_date", null, j.day, null, at)],
  };
});

const context: HistoryContext = {
  project: { id: PROJECT, name: "Projektas Nr. 1" },
  place: null,
  clients: [],
  otherParties: [],
  relationshipKind: "employee",
  activityKind: "work",
  effective: null,
  recordedAt: null,
  source: { kind: "xlsx", supplierRole: "employer", supplierOrganizationId: ORG, supplierName: null, reconstructed: false, label: null },
  proof: { concepts: [], attestedByRole: null, contested: false },
  hasDetail: false,
} as unknown as HistoryContext;

const relationshipOf = (person: PersonIndex): ExperienceRelationship => ({
  engagementContextId: PEOPLE[person].contextId,
  organizationId: ORG,
  organizationName: "Organizacija Nr. 1",
  relationship: "employee",
  title: null,
  startedAt: "2026-03-01",
  endedAt: null,
  current: true,
  source: "engagement",
  businessPeriods: [],
});

/** (a) the person's one history, built as the product builds it. */
function personExperience(person: PersonIndex, options: { organizationLedgerRead?: boolean } = {}): ProfessionalExperience {
  const p = PEOPLE[person];
  const ledger = organizationLedgerFrom(
    {
      kind: "ok",
      rows: TIMESHEET.filter((t) => t.person === person).map((t) => ({
        id: t.id,
        workDate: t.day,
        hours: t.hours,
        source: "manual",
        status: "recorded",
        organizationId: ORG,
        journalEntryId: t.journalEntryId,
      })),
    },
    {
      kind: "ok",
      rows: EVIDENCE.filter((e) => e.person === person).flatMap((e) =>
        "day" in e ? [{ id: e.id, organizationId: ORG, workDate: e.day, hours: e.hours, context }] : [],
      ),
      periodRows: EVIDENCE.filter((e) => e.person === person).flatMap((e) =>
        "from" in e
          ? [
              {
                id: e.id,
                organizationId: ORG,
                periodStart: e.from,
                periodEnd: e.to,
                hours: e.hours,
                provenance: "source" as const,
                hoursBasis: null,
                context,
              },
            ]
          : [],
      ),
    },
  );
  const read = options.organizationLedgerRead ?? true;
  const wi = deriveWorkIntelligence({
    entries: journalRows
      .filter((r) => r.worker_id === p.workerId)
      .map((r) => ({
        entryId: r.id,
        createdAt: r.created_at,
        metrics: r.journal_entry_metrics,
        engagementContextId: r.engagement_context_id,
        projectId: r.project_id,
        reviewResult: deriveIndependentReviewResult(r.journal_entry_confirmations, p.profileId),
        linkedSkillIds: [],
      })),
    skills: [],
    todayIso: TODAY,
    focus: "all",
    organizationRecords: read ? ledger.records : null,
    organizationPeriodRecords: read ? ledger.periodRecords : null,
  });
  return deriveProfessionalExperience({ wi, relationships: [relationshipOf(person)] });
}

/** (b) the organization's imported records as its history page lists them. */
const evidenceRecords = EVIDENCE.map(
  (e) =>
    ({
      id: e.id,
      organizationId: ORG,
      parties: [],
      personId: PEOPLE[e.person].rosterId,
      personName: PEOPLE[e.person].name,
      activityKind: "work",
      activityDate: "day" in e ? e.day : null,
      periodStart: "from" in e ? e.from : null,
      periodEnd: "from" in e ? e.to : null,
      hours: e.hours,
      text: "",
      language: "lt",
      contextLabel: null,
      workObjectId: OBJECT,
      projectId: PROJECT,
      withdrawn: false,
      superseded: false,
    }) as unknown as EvidenceRecordView,
);

const hoursOfLines = (experience: ProfessionalExperience, reason: string): number =>
  sumHours(experience.lines.filter((l) => l.notCountedReason === reason).map((l) => l.hours));

describe("one history, three readers: the same work reconciles to the hour", () => {
  const first = personExperience(0);
  const second = personExperience(1);

  // (b)
  const companyHistory = buildCompanyWorkHistory(evidenceRecords, [
    { id: OBJECT, name: "Objektas Nr. 1", addressLine: null, city: null, projectId: PROJECT, archived: false },
  ]);
  const companyImported = hoursCountedOnce(evidenceRecords);
  const companyJournal = summarizeOrganizationJournal(journalRows as unknown as OrganizationJournalRow[], TODAY);

  // (c)
  const projectRows = countedOnce(journalRows as unknown as JournalWindowEntryRow[]);
  const projectJournaled = deriveWindowWorkTime(projectRows, TODAY, TODAY);
  const projectPeople = projectHoursByPerson(projectRows, TODAY, TODAY);
  const projectAllocated = sumHours(TIMESHEET.map((t) => t.hours));

  it("(a) each person: one total, every hour once, nothing hidden", () => {
    // Darbuotojas Nr. 1: journal 8 + organization day 7 + period 40 = 55;
    // the 6 journal hours inside the organization's period are listed, not added.
    expect(first.hours).toMatchObject({
      total: 55,
      journal: 8,
      journalConfirmed: 8,
      organizationDays: 7,
      organizationPeriods: 40,
      notCounted: 6,
      capacityExcess: 0,
      organizationUnknown: false,
    });
    expect(hoursOfLines(first, "journal_within_organization_period")).toBe(6);

    // Darbuotojas Nr. 2: journal 5 + organization days 6 + 4 = 15; the
    // timesheet line that describes the journal entry (5) and the period
    // that spans a day record (30) are listed, not added.
    expect(second.hours).toMatchObject({
      total: 15,
      journal: 5,
      journalConfirmed: 0,
      organizationDays: 10,
      organizationPeriods: 0,
      notCounted: 35,
      capacityExcess: 0,
      organizationUnknown: false,
    });
    expect(hoursOfLines(second, "describes_journal_entry")).toBe(5);
    expect(hoursOfLines(second, "period_spans_day_records")).toBe(30);

    // The ledger's total is the same total (one ledger, never a second one).
    expect(first.ledger.total).toBe(55);
    expect(second.ledger.total).toBe(15);
  });

  it("(b) the company: its imported history counted once, its journal beside it", () => {
    expect(companyHistory).toMatchObject({ totalRecords: 4, peopleCount: 2, dayHours: 13, periodHours: 70 });
    // 7 + 40 + 6: the 30 h period that spans a day record is not added.
    expect(companyImported).toEqual({ hours: 53, overlapping: { records: 1, hours: 30 } });
    expect(companyJournal).toMatchObject({ entries: 3, people: 2, hours: 19, confirmedHours: 8 });
  });

  it("(c) the project: journaled and allocated hours, side by side", () => {
    expect(projectJournaled.hours).toBe(19);
    expect(projectJournaled.confirmedHours).toBe(8);
    expect([...projectPeople].sort((x, y) => x.workerId.localeCompare(y.workerId))).toEqual([
      { workerId: "worker-1", hours: 14, confirmedHours: 8, entries: 2, entriesWithoutDuration: 0, dayUnits: 0 },
      { workerId: "worker-2", hours: 5, confirmedHours: 0, entries: 1, entriesWithoutDuration: 0, dayUnits: 0 },
    ]);
    expect(projectAllocated).toBe(9);
  });

  it("the person rule and the organization rule agree on every imported record", () => {
    // Per person, the imported hours the person's total holds are exactly the
    // hours `hoursCountedOnce` holds for that person's records.
    const perPerson: number[] = [];
    for (const [index, experience] of [first, second].entries()) {
      const own = evidenceRecords.filter((r) => r.personId === PEOPLE[index as PersonIndex].rosterId);
      perPerson.push(hoursCountedOnce(own).hours);
      const timesheetCounted = sumHours(
        TIMESHEET.filter((t) => t.person === index && t.journalEntryId === null).map((t) => t.hours),
      );
      const importedInTotal = sumHours([
        experience.hours!.organizationDays,
        experience.hours!.organizationPeriods,
        -timesheetCounted,
      ]);
      expect(importedInTotal).toBe(hoursCountedOnce(own).hours);
      expect(hoursOfLines(experience, "period_spans_day_records")).toBe(hoursCountedOnce(own).overlapping.hours);
    }
    // 47 + 6 = 53: the company's counted-once figure is the sum of its people's.
    expect(perPerson).toEqual([47, 6]);
    expect(sumHours(perPerson)).toBe(companyImported.hours);
  });

  it("the journal is the same journal for the person, the company and the project", () => {
    // Every journal hour a person wrote: counted in their total, or listed
    // inside the organization's period. 8 + 6 and 5.
    const journalOf = (experience: ProfessionalExperience) =>
      sumHours(experience.lines.filter((l) => l.source === "journal").map((l) => l.hours));
    expect(journalOf(first)).toBe(14);
    expect(journalOf(second)).toBe(5);
    expect(sumHours([journalOf(first), journalOf(second)])).toBe(companyJournal.hours);
    expect(companyJournal.hours).toBe(projectJournaled.hours);
    expect(companyJournal.confirmedHours).toBe(projectJournaled.confirmedHours);
    expect(sumHours([first.hours!.journalConfirmed, second.hours!.journalConfirmed])).toBe(companyJournal.confirmedHours);

    // Per person on the project: the project's line is the person's own
    // journal on it — the hours in their total plus the hours listed apart.
    for (const [index, experience] of [first, second].entries()) {
      const onProject = experience.projects.find((p) => p.projectId === PROJECT)!;
      const line = projectPeople.find((p) => p.workerId === PEOPLE[index as PersonIndex].workerId)!;
      expect(sumHours([onProject.journalHours, onProject.listedApartHours])).toBe(line.hours);
    }
  });

  it("every hour once: the people's totals against the company's two ledgers, to the hour", () => {
    const everyHourOnce = sumHours([first.hours!.total, second.hours!.total]);
    expect(everyHourOnce).toBe(70);

    // The company shows two ledgers beside each other (53 imported, 19
    // journaled) and never adds them. Added by hand they give 72, not 70,
    // and the two differences are each a stated rule:
    //   − 6 h  journal hours inside a counted organization period: the
    //          person's total holds the organization's figure for that span,
    //          the company's journal ledger still lists the entry;
    //   + 4 h  a timesheet line with no journal entry: in the person's total,
    //          in NEITHER ledger of the company work history (it reads the
    //          imported records and the journal, not the timesheet lines).
    const journalWithinPeriod = sumHours([
      hoursOfLines(first, "journal_within_organization_period"),
      hoursOfLines(second, "journal_within_organization_period"),
    ]);
    const timesheetWithoutJournal = sumHours(TIMESHEET.filter((t) => t.journalEntryId === null).map((t) => t.hours));
    expect(journalWithinPeriod).toBe(6);
    expect(timesheetWithoutJournal).toBe(4);
    expect(sumHours([companyImported.hours, companyJournal.hours])).toBe(72);
    expect(sumHours([companyImported.hours, companyJournal.hours, -journalWithinPeriod, timesheetWithoutJournal])).toBe(
      everyHourOnce,
    );
  });

  it("the project's allocated side is the people's timesheet lines, a mirror listed and not added", () => {
    // 9 allocated = 5 (the line that describes a journal entry: the person's
    // total holds the journal entry instead) + 4 (counted as organization day).
    const mirrored = hoursOfLines(second, "describes_journal_entry");
    const timesheetCounted = sumHours(TIMESHEET.filter((t) => t.journalEntryId === null).map((t) => t.hours));
    expect(sumHours([mirrored, timesheetCounted])).toBe(projectAllocated);

    // KNOWN DIFFERENCE (FN-2.4 finding, not fixed here): a timesheet line
    // reaches the person's history WITHOUT its project (the allocation read
    // carries no project context), so the person's hours on the project are
    // 55 + 11 = 66 while their totals are 70 — the 4 timesheet hours are in
    // the total and in the organization's row, on no project.
    const onProject = (experience: ProfessionalExperience) =>
      experience.projects.find((p) => p.projectId === PROJECT)!.totalHours;
    expect(onProject(first)).toBe(55);
    expect(onProject(second)).toBe(11);
    expect(sumHours([first.hours!.total, second.hours!.total, -onProject(first), -onProject(second)])).toBe(
      timesheetCounted,
    );
  });

  it("an unread organization ledger is unknown, never zero: the total says it holds the journal only", () => {
    const journalOnly = personExperience(0, { organizationLedgerRead: false });
    expect(journalOnly.hours).toMatchObject({
      total: 14,
      journal: 14,
      organizationDays: 0,
      organizationPeriods: 0,
      organizationUnknown: true,
    });
  });
});
