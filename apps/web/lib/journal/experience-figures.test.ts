import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { cvProjectsFilled, experienceFiguresOf, experienceProjectsOf } from "@/lib/journal/experience-figures";
import { deriveWorkIntelligence, type WorkIntelligenceOrganizationPeriodRecord } from "@/lib/journal/work-intelligence";
import type { HistoryContext } from "@/lib/organization-evidence/professional-history-context";
import { buildIdentityFacts } from "@/lib/player-card/identity-facts";

describe("experienceFiguresOf", () => {
  it("no reading → both unknown, never 0", () => {
    expect(experienceFiguresOf(null, null)).toEqual({ organizationHistoryHours: null, professionalExperienceHours: null, professionalExperienceMinHours: null });
    expect(experienceFiguresOf(undefined, [])).toEqual({ organizationHistoryHours: null, professionalExperienceHours: null, professionalExperienceMinHours: null });
  });

  it("unreadable relationships → the total is unknown, never an unattributed (double-counting) sum", () => {
    const src = readFileSync(join(__dirname, "experience-figures.ts"), "utf8");
    expect(src).toMatch(/relationships == null\s*\?\s*null/);
  });
});

describe("a truncated journal read withholds the experience total (not a reliable lower bound)", () => {
  const t = (k: string) => k;
  const allTime = { hours: 25, confirmedHours: 0, daysWorked: 3 } as never;
  it("no total when the read was truncated", () => {
    const facts = buildIdentityFacts({
      allTime,
      truncated: true,
      locale: "en",
      t,
      organizationHistoryHours: 800,
      professionalExperienceHours: 825,
    });
    expect(facts.find((f) => f.testid === "player-card-fact-experience-total")).toBeUndefined();
  });
  it("an exact total when the read was complete", () => {
    const facts = buildIdentityFacts({
      allTime,
      truncated: false,
      locale: "en",
      t,
      organizationHistoryHours: 800,
      professionalExperienceHours: 825,
    });
    expect(facts.find((f) => f.testid === "player-card-fact-experience-total")?.value).toBe("825");
  });
});

/**
 * FN-2.4: "does this person have project work?" is asked of the ONE history
 * (decision 0025) — a project an organization's records name is the person's
 * project work too, with no journal entry at all.
 */
describe("the projects of the one history", () => {
  const TODAY = "2026-04-01";
  const period = (project: { id: string; name: string } | null): WorkIntelligenceOrganizationPeriodRecord => ({
    id: "period-1",
    periodStart: "2026-03-09",
    periodEnd: "2026-03-13",
    hours: 40,
    source: "import",
    organizationId: "org-1",
    provenance: "source",
    context: {
      project,
      place: null,
      clients: [],
      otherParties: [],
      relationshipKind: "employee",
      activityKind: "work",
      effective: null,
      recordedAt: null,
      source: { kind: "xlsx", supplierRole: "employer", supplierOrganizationId: "org-1", supplierName: null, reconstructed: false, label: null },
      proof: { concepts: [], attestedByRole: null, contested: false },
      hasDetail: false,
    } as unknown as HistoryContext,
  });
  const reading = (input: { periods: WorkIntelligenceOrganizationPeriodRecord[] | null; truncated?: boolean }) =>
    deriveWorkIntelligence({
      entries: [],
      skills: [],
      todayIso: TODAY,
      focus: "all",
      coverage: { truncated: input.truncated ?? false },
      organizationRecords: input.periods === null ? null : [],
      organizationPeriodRecords: input.periods,
    });

  it("an organization-supplied record on a project is project work, with an empty journal", () => {
    const projects = experienceProjectsOf(reading({ periods: [period({ id: "project-1", name: "Projektas Nr. 1" })] }), []);
    expect(projects).toEqual({ count: 1, journalComplete: true, organizationKnown: true });
    // The journal-only count said "no project entries": the section is filled all the same.
    expect(cvProjectsFilled(projects, 0)).toBe(true);
    // Unreadable relationships do not unname a project.
    expect(experienceProjectsOf(reading({ periods: [period({ id: "project-1", name: "Projektas Nr. 1" })] }), null)?.count).toBe(1);
  });

  it("no project anywhere is 'empty' only when every source was read", () => {
    const none = experienceProjectsOf(reading({ periods: [period(null)] }), []);
    expect(none).toEqual({ count: 0, journalComplete: true, organizationKnown: true });
    expect(cvProjectsFilled(none, 0)).toBe(false);
    // The journal count failed, the model read the whole journal: still a known "none".
    expect(cvProjectsFilled(none, null)).toBe(false);
    // The journal's own count finds a project entry past the model's read ceiling.
    expect(cvProjectsFilled(none, 3)).toBe(true);
  });

  it("unknown is never 'empty' (SEP-7)", () => {
    // No reading at all.
    expect(experienceProjectsOf(null, [])).toBeNull();
    expect(cvProjectsFilled(null, 0)).toBeNull();
    expect(cvProjectsFilled(null, null)).toBeNull();
    // The organization ledger could not be read: its projects are unknown.
    const orgUnknown = experienceProjectsOf(reading({ periods: null }), []);
    expect(orgUnknown).toEqual({ count: 0, journalComplete: true, organizationKnown: false });
    expect(cvProjectsFilled(orgUnknown, 0)).toBeNull();
    // The journal read was cut and its count failed: its projects are unknown.
    const cut = experienceProjectsOf(reading({ periods: [], truncated: true }), []);
    expect(cvProjectsFilled(cut, null)).toBeNull();
    expect(cvProjectsFilled(cut, 0)).toBe(false);
  });

  it("the profile's projects section and its freshness line read the one history", () => {
    const page = readFileSync(join(__dirname, "..", "..", "app/[locale]/dashboard/profile/page.tsx"), "utf8");
    expect(page).toMatch(/experienceProjects = experienceProjectsOf\(workIntelligence, experienceRelationships\)/);
    expect(page).toMatch(/filled: cvProjectsFilled\(experienceProjects, projectLinkedEntryCount\)/);
    // "No entries yet" is not said beside organization-recorded history.
    const hub = readFileSync(join(__dirname, "..", "..", "components/app/profile-hub-overview.tsx"), "utf8");
    expect(hub).toMatch(/historyWithoutJournal = !latestUnread && !latest && \(organizationHistoryHours \?\? 0\) > 0/);
    expect(hub).toMatch(/historyWithoutJournal\s*\?\s*null\s*:\s*tState\("freshness\.none"\)/);
  });
});
