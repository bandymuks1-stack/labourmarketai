import { describe, expect, it } from "vitest";

import { organizationAllTime } from "@/lib/journal/organization-all-time";
import { deriveProfessionalExperience } from "@/lib/journal/professional-experience";
import { orgLedger } from "@/lib/journal/work-in-numbers-view";
import {
  deriveWorkIntelligence,
  type WorkIntelligenceOrganizationPeriodRecord,
  type WorkIntelligenceOrganizationRecord,
} from "@/lib/journal/work-intelligence";
import {
  buildHistoryContext,
  type HistoryContextInput,
} from "@/lib/organization-evidence/professional-history-context";

import { buildCvOrganizationHistory } from "./organization-history";

const base: HistoryContextInput = {
  activityDate: "2025-03-04",
  periodStart: null,
  periodEnd: null,
  importedAt: "2026-09-16T09:17:33Z",
  contextLabel: null,
  activityKind: "work",
  workObjectId: null,
  workObjectName: null,
  projectId: "pr1",
  projectName: "Harbour Tower",
  parties: [{ role: "client", organizationId: null, label: "Nordic Build" }],
  organizationNames: new Map([["org1", "Acme Contractors"]]),
  relationshipKind: "employee",
  supplierRole: "employer",
  supplierOrganizationId: "org1",
  sourceKind: "xlsx",
  rowOrigin: "parsed_file",
  reportedState: "ORGANIZATION_REPORTED",
  attestation: null,
  independentlyVerified: false,
  contested: false,
};

const day = (
  id: string,
  workDate: string,
  hours: number,
  over: Partial<HistoryContextInput> = {},
): WorkIntelligenceOrganizationRecord => ({
  id,
  workDate,
  hours,
  source: "import",
  status: "recorded",
  organizationId: "org1",
  journalEntryId: null,
  context: buildHistoryContext({ ...base, activityDate: workDate, ...over }),
});

const period = (
  id: string,
  start: string,
  end: string,
  hours: number,
  over: Partial<HistoryContextInput> = {},
): WorkIntelligenceOrganizationPeriodRecord => ({
  id,
  periodStart: start,
  periodEnd: end,
  hours,
  source: "import",
  organizationId: "org1",
  provenance: "source",
  context: buildHistoryContext({ ...base, activityDate: null, periodStart: start, periodEnd: end, ...over }),
});

describe("buildCvOrganizationHistory", () => {
  it("carries project, client, capacity, source and supplier into one entry", () => {
    const [e] = buildCvOrganizationHistory([day("a", "2025-03-04", 8), day("b", "2025-03-05", 6.5)], []);
    expect(e.project).toBe("Harbour Tower");
    expect(e.organizationName).toBe("Acme Contractors");
    expect(e.clients).toEqual([{ role: "client", organizationId: null, label: "Nordic Build" }]);
    expect(e.relationshipKind).toBe("employee");
    expect(e.sourceKind).toBe("xlsx");
    expect(e.reconstructed).toBe(true);
    expect(e.from).toBe("2025-03-04");
    expect(e.to).toBe("2025-03-05");
  });

  it("states ONLY known hours: day sum and period figure stay separate, never summed, no day count", () => {
    const [e] = buildCvOrganizationHistory(
      [day("a", "2025-03-04", 8), day("b", "2025-03-05", 6.5)],
      [period("p", "2025-06-01", "2025-11-30", 800)],
    );
    expect(e.dayHours).toBe(14.5);
    expect(e.dayRecords).toBe(2);
    expect(e.periodHours).toBe(800);
    expect(e.periodRecords).toBe(1);
    expect(Object.keys(e)).not.toContain("days");
    expect(Object.keys(e)).not.toContain("totalHours");
    expect(e.to).toBe("2025-11-30");
  });

  it("planned work after the history's end is not history yet, so it adds no hours", () => {
    const [e, ...rest] = buildCvOrganizationHistory(
      [day("a", "2025-03-04", 8), day("b", "2027-03-05", 6)],
      [period("p", "2027-06-01", "2027-11-30", 800)],
      "2026-12-17",
    );
    expect([e.dayHours, e.periodHours, e.to, rest.length]).toEqual([8, null, "2025-03-04", 0]);
  });

  it.each([
    { asOf: "2026-12-17", daily: false, total: 0, to: null, cvPeriod: null },
    { asOf: "2026-12-17", daily: true, total: 8, to: "2026-12-17", cvPeriod: null },
    { asOf: "2026-12-31", daily: false, total: 160, to: "2026-12-31", cvPeriod: 160 },
    { asOf: "2026-12-31", daily: true, total: 14, to: "2026-12-18", cvPeriod: 160 },
  ])("keeps the original month intact at $asOf with daily records $daily", ({ asOf, daily, total, to, cvPeriod }) => {
    const month = period("month", "2026-12-01", "2026-12-31", 160);
    const days = daily ? [day("a", "2026-12-17", 8), day("b", "2026-12-18", 6)] : [];
    const wi = deriveWorkIntelligence({
      entries: [], skills: [], todayIso: asOf,
      organizationRecords: days, organizationPeriodRecords: [month],
    });
    expect(orgLedger(wi)).toMatchObject({ kind: "rows", periodRecords: [month] });
    expect(organizationAllTime(wi)).toMatchObject({ totalHours: total, to });
    const experience = deriveProfessionalExperience({ wi, relationships: [] });
    expect(experience.hours?.total).toBe(total);
    expect(experience.to).toBe(to);
    const cv = buildCvOrganizationHistory(days, [month], wi.historyEndIso);
    if (!daily && cvPeriod === null) {
      expect(cv).toEqual([]);
    } else {
      expect(cv).toHaveLength(1);
      expect(cv[0]).toMatchObject({
        dayHours: daily ? total : null, periodHours: cvPeriod, to: cvPeriod === null ? to : month.periodEnd,
      });
    }
  });

  it("no day records means dayHours is null (absent), not zero; likewise period", () => {
    const [onlyPeriod] = buildCvOrganizationHistory([], [period("p", "2025-06-01", "2025-11-30", 800)]);
    expect(onlyPeriod.dayHours).toBeNull();
    expect(onlyPeriod.dayRecords).toBe(0);
    const [onlyDay] = buildCvOrganizationHistory([day("a", "2025-03-04", 8)], []);
    expect(onlyDay.periodHours).toBeNull();
  });

  it("records without a context, and zero / invalid hours, add nothing", () => {
    const bare: WorkIntelligenceOrganizationRecord = {
      id: "x", workDate: "2025-01-01", hours: 8, source: "manual", status: "recorded",
      organizationId: "org1", journalEntryId: null,
    };
    expect(buildCvOrganizationHistory([bare, day("z", "2025-01-02", 0)], [])).toEqual([]);
  });

  it("is organization-provided, not self-attested: no SELF_DECLARED unless every record says so", () => {
    const [e] = buildCvOrganizationHistory([day("a", "2025-03-04", 8)], []);
    expect(e.proof).toEqual(["EVIDENCE_SUPPORTED"]);
    expect(e.proof).not.toContain("SELF_DECLARED");
    expect(e.proof).not.toContain("INDEPENDENTLY_VERIFIED");
  });

  it("a proof fact shows only when EVERY record in the entry holds it (intersection)", () => {
    const [e] = buildCvOrganizationHistory(
      [
        day("a", "2025-03-04", 8, { attestation: { role: "client", self: false } }),
        day("b", "2025-03-05", 8),
      ],
      [],
    );
    expect(e.proof).toEqual(["EVIDENCE_SUPPORTED"]);
    expect(e.proof).not.toContain("CLIENT_ACCEPTED");
    const [all] = buildCvOrganizationHistory(
      [
        day("a", "2025-03-04", 8, { attestation: { role: "client", self: false } }),
        day("b", "2025-03-05", 8, { attestation: { role: "client", self: false } }),
      ],
      [],
    );
    expect(all.proof).toContain("CLIENT_ACCEPTED");
    expect(all.attestedByRole).toBe("client");
  });

  it("a dispute on any record shows (union)", () => {
    const [e] = buildCvOrganizationHistory(
      [day("a", "2025-03-04", 8), day("b", "2025-03-05", 8, { contested: true })],
      [],
    );
    expect(e.contested).toBe(true);
  });

  it("different projects / clients / capacities are separate entries, never merged", () => {
    const entries = buildCvOrganizationHistory(
      [
        day("a", "2025-03-04", 8),
        day("b", "2025-03-05", 20, { projectId: "pr2", projectName: "Old Mill" }),
        day("c", "2025-03-06", 3, { relationshipKind: "subcontractor" }),
      ],
      [],
    );
    expect(entries).toHaveLength(3);
    // most stated hours first
    expect(entries[0].project).toBe("Old Mill");
  });

  it("an entry with no project, client or capacity still carries only what exists", () => {
    const [e] = buildCvOrganizationHistory(
      [
        day("a", "2025-03-04", 8, {
          projectId: null,
          projectName: null,
          parties: [],
          relationshipKind: null,
          sourceKind: null,
          rowOrigin: null,
        }),
      ],
      [],
    );
    expect(e.project).toBeNull();
    expect(e.clients).toEqual([]);
    expect(e.relationshipKind).toBeNull();
    expect(e.sourceKind).toBeNull();
    expect(e.reconstructed).toBe(false);
  });
});

describe("name history (decision 0025): the source label is carried as data and bands the group", () => {
  it("records under different dataset labels of the same supplier form separate entries, each carrying its label", async () => {
    const mod = await import("./organization-history");
    const { buildHistoryContext } = await import("@/lib/organization-evidence/professional-history-context");
    const base = {
      activityDate: "2024-03-05",
      periodStart: null,
      periodEnd: null,
      importedAt: null,
      contextLabel: null,
      activityKind: "work",
      workObjectId: null,
      workObjectName: null,
      projectId: null,
      projectName: null,
      parties: [],
      relationshipKind: "employee",
      supplierRole: "employer",
      supplierOrganizationId: "org1",
      sourceKind: "xlsx",
      rowOrigin: "parsed_file",
      reportedState: "ORGANIZATION_REPORTED",
      attestation: null,
      independentlyVerified: false,
      contested: false,
    };
    const rec = (id: string, sourceLabel: string | null, hours: number): WorkIntelligenceOrganizationRecord => ({
      id,
      workDate: "2024-03-05",
      hours,
      source: "import",
      status: "recorded",
      organizationId: "org1",
      journalEntryId: null,
      context: buildHistoryContext({ ...base, sourceLabel }),
    });
    const entries = mod.buildCvOrganizationHistory([rec("a", "Vivat Rex PL", 8), rec("b", "Vivat Rex PL", 4), rec("c", null, 6)], []);
    expect(entries.map((e) => [e.sourceLabel, e.dayHours, e.dayRecords])).toEqual([
      ["Vivat Rex PL", 12, 2],
      [null, 6, 1],
    ]);
  });
});
