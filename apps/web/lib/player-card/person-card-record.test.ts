import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import type { ExperienceHourLine, ProfessionalExperience } from "@/lib/journal/professional-experience";
import type { WorkIntelligence } from "@/lib/journal/work-intelligence";

import { derivePersonCardRecord, personCardAccess } from "./person-card-record";

const line = (over: Partial<ExperienceHourLine>): ExperienceHourLine => ({
  key: "x",
  source: "organization_day",
  evidence: "organization_reported",
  organizationId: "org-1",
  organizationName: "Įmonė Nr. 1",
  engagementContextId: null,
  projectId: null,
  projectName: null,
  place: null,
  label: null,
  periodLabel: null,
  from: null,
  to: null,
  hours: 0,
  confirmedHours: 0,
  records: 1,
  counted: true,
  notCountedReason: null,
  spanProvenance: null,
  ...over,
});

const experience = (lines: ExperienceHourLine[], total: number): ProfessionalExperience =>
  ({
    hours: {
      total,
      journal: 0,
      journalConfirmed: 0,
      organizationDays: 0,
      organizationPeriods: 0,
      notCounted: 0,
      capacityExcess: 0,
      organizationUnknown: false,
    },
    from: null,
    to: null,
    lines,
    organizations: [],
    projects: [],
    roles: [],
    ledger: {},
    durationPending: [],
  }) as unknown as ProfessionalExperience;

const wi = (over: Partial<WorkIntelligence> = {}): WorkIntelligence =>
  ({
    focus: "all",
    focusRange: null,
    coverage: { truncated: false },
    activities: [],
    unlabelledHours: 0,
    skills: [],
    journalAllTime: [],
    ...over,
  }) as unknown as WorkIntelligence;

describe("person card record — the facts behind the card", () => {
  it("an unreadable experience is UNKNOWN: no total, no years, never zero", () => {
    const r = derivePersonCardRecord({ experience: null, wi: null, skills: [] });
    expect(r.totals).toBeNull();
    expect(r.years).toEqual([]);
    expect(r.latestConfirmed).toBeNull();
  });

  it("splits journal work by its own days, keeps a multi-year record whole, and skips set-aside lines", () => {
    const journal = line({
      key: "journal:ctx-1||c",
      source: "journal",
      evidence: "manager_confirmed",
      engagementContextId: "ctx-1",
      from: "2024-12-30",
      to: "2025-01-02",
      hours: 16,
      confirmedHours: 8,
    });
    const period = line({
      key: "period:1",
      source: "organization_period",
      from: "2023-03-01",
      to: "2025-02-28",
      hours: 800,
      attestedHours: 800,
      label: "Statybos objektas Nr. 1",
    });
    const day2022 = line({ key: "day:1", from: "2022-05-01", to: "2022-05-31", hours: 40 });
    const undated = line({ key: "day:2", hours: 5 });
    const setAside = line({ key: "journal:ctx-2||p", source: "journal", counted: false, from: "2021-01-01", to: "2021-01-01", hours: 99 });
    const r = derivePersonCardRecord({
      experience: experience([journal, period, day2022, undated, setAside], 861),
      wi: wi({
        journalAllTime: [
          {
            engagementContextId: "ctx-1",
            projectId: null,
            hours: 16,
            confirmedHours: 8,
            entries: 2,
            hoursByDay: [
              { day: "2024-12-30", hours: 8, confirmedHours: 8 },
              { day: "2025-01-02", hours: 8, confirmedHours: 0 },
            ],
            firstWorkedDay: "2024-12-30",
            lastWorkedDay: "2025-01-02",
          },
        ],
      }),
      skills: [],
    });
    expect(r.totals).toEqual({ recordedHours: 861, confirmedHours: 808 });
    expect(r.years.map((y) => [y.key, y.hours, y.confirmedHours])).toEqual([
      ["2025", 8, 0],
      ["2023-2025", 800, 800],
      ["2024", 8, 8],
      ["2022", 40, 0],
      ["undated", 5, 0],
    ]);
    expect(r.years.some((y) => y.key === "2021")).toBe(false);
    // The latest confirmed work is the one that ENDS last.
    expect(r.latestConfirmed).toMatchObject({ label: "Statybos objektas Nr. 1", to: "2025-02-28", confirmedHours: 800 });
  });

  it("a journal line with a set-aside sibling is not split by days it does not own", () => {
    const counted = line({ key: "journal:ctx-1||c", source: "journal", engagementContextId: "ctx-1", from: "2024-01-01", to: "2025-06-01", hours: 10 });
    const sibling = line({ key: "journal:ctx-1||p", source: "journal", engagementContextId: "ctx-1", counted: false, hours: 4 });
    const r = derivePersonCardRecord({
      experience: experience([counted, sibling], 10),
      wi: wi({
        journalAllTime: [
          {
            engagementContextId: "ctx-1",
            projectId: null,
            hours: 14,
            confirmedHours: 0,
            entries: 3,
            hoursByDay: [{ day: "2024-01-01", hours: 14, confirmedHours: 0 }],
            firstWorkedDay: "2024-01-01",
            lastWorkedDay: "2024-01-01",
          },
        ],
      }),
      skills: [],
    });
    expect(r.years.map((y) => [y.key, y.hours])).toEqual([["2024-2025", 10]]);
    expect(r.totals?.confirmedHours).toBe(0);
    expect(r.latestConfirmed).toBeNull();
  });

  it("kinds of work only over an all-time reading; the unnamed part is said, not dropped", () => {
    const activities = [
      { key: "welder", hours: 12, share: 0.6, entries: 3, contexts: 1, lastWorkedDay: "2025-03-01", trend: "flat" },
      { key: "electrician", hours: 30, share: 0.3, entries: 5, contexts: 1, lastWorkedDay: "2025-04-01", trend: "up" },
      { key: "zero", hours: 0, share: 0, entries: 1, contexts: 1, lastWorkedDay: null, trend: "none" },
    ] as unknown as WorkIntelligence["activities"];
    const all = derivePersonCardRecord({ experience: null, wi: wi({ activities, unlabelledHours: 6 }), skills: [] });
    expect(all.professions?.map((p) => p.key)).toEqual(["electrician", "welder"]);
    expect(all.unnamedHours).toBe(6);
    const month = derivePersonCardRecord({ experience: null, wi: wi({ focus: "month" as WorkIntelligence["focus"], activities }), skills: [] });
    expect(month.professions).toBeNull();
  });

  it("top skills: evidenced only, manager-recorded first, at most five, hours from the work reading", () => {
    const r = derivePersonCardRecord({
      experience: null,
      wi: wi({ skills: [{ skillId: "s-work-big", attributedHours: 50 }] as unknown as WorkIntelligence["skills"] }),
      skills: [
        { id: "s-declared", label: "Nurodytas", state: "declared" },
        { id: "s-work-small", label: "Darbo B", state: "work" },
        { id: "s-work-big", label: "Darbo A", state: "work" },
        { id: "s-verified", label: "Patvirtintas", state: "verified" },
        { id: "s5", label: "E", state: "work" },
        { id: "s6", label: "F", state: "work" },
        { id: "s7", label: "G", state: "work" },
      ],
    });
    expect(r.topSkills.map((s) => s.id)).toEqual(["s-verified", "s-work-big", "s-work-small", "s5", "s6"]);
    expect(r.topSkills.find((s) => s.id === "s-work-big")?.hours).toBe(50);
    expect(r.topSkills.some((s) => s.state === "declared")).toBe(false);
  });
});

describe("person card access — what each viewer's card may say", () => {
  const ok = { coverage: { truncated: false } } as Pick<WorkIntelligence, "coverage">;
  const base = { viewerIsPerson: false, recordReadable: true, recordedWork: "rows" as const, wi: ok, relationshipsReadable: true };

  it("the person themselves: their own card (the page sends them to their profile)", () => {
    expect(personCardAccess({ ...base, viewerIsPerson: true })).toBe("self");
  });
  it("a company manager with a working relationship: the scoped record", () => {
    expect(personCardAccess(base)).toBe("record");
  });
  it("a stranger who found the person through the visibility consent: no record at all", () => {
    expect(personCardAccess({ ...base, recordReadable: false, recordedWork: "none", wi: null })).toBe("withheld");
    // Even if a work model were somehow present, an unreadable record is withheld.
    expect(personCardAccess({ ...base, recordReadable: false })).toBe("withheld");
  });
  it("an empty record is empty; a failed, truncated or half-read record is UNKNOWN, never partial", () => {
    expect(personCardAccess({ ...base, recordedWork: "none", wi: null })).toBe("empty");
    expect(personCardAccess({ ...base, recordedWork: "unavailable", wi: null })).toBe("unknown");
    expect(personCardAccess({ ...base, wi: { coverage: { truncated: true } } as Pick<WorkIntelligence, "coverage"> })).toBe("unknown");
    expect(personCardAccess({ ...base, relationshipsReadable: false })).toBe("unknown");
    expect(personCardAccess({ ...base, wi: null })).toBe("unknown");
  });
});

describe("the person page uses the one card, and turning it reads nothing", () => {
  const WEB = join(__dirname, "..", "..");
  const read = (p: string) => readFileSync(join(WEB, p), "utf8");
  const PAGE = read("app/[locale]/dashboard/people/[workerId]/page.tsx");
  const TURN = read("components/app/player-card/person-card-turn.tsx");
  const BACK = read("components/app/player-card/person-card-back.tsx");
  const MODEL = read("lib/player-card/person-card-record.ts");

  it("the identity stage is the card's front, the record its back", () => {
    expect(PAGE).toMatch(/<PersonCardTurn[\s\S]*front=\{[\s\S]*<IdentityStage[\s\S]*back=\{[\s\S]*<PersonCardBack/);
    // The back is built from the page's own scoped reads, behind the same guards.
    expect(PAGE).toMatch(/cardAccess === "record" && orgWorkIntelligence && visibleRelationships/);
    expect(PAGE).toMatch(/viewerIsPerson: false/);
  });

  it("the turn is a real button, the turned-away face is hidden, motion respects the reader", () => {
    expect(TURN).toContain('type="button"');
    expect(TURN).toContain("aria-expanded={turned}");
    expect(TURN).toContain("hidden={turned}");
    expect(TURN).toContain("hidden={!turned}");
    expect(TURN).toContain('"rise-in"');
    expect(TURN).toContain("min-h-11");
  });

  it("no data door in the card and no score words", () => {
    const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    for (const src of [TURN, BACK, MODEL].map(code)) {
      expect(src).not.toMatch(/supabase|fetch\(|\.from\(|createClient/);
      expect(src).not.toMatch(/\brank(ing)?\b|leaderboard|percent|\/100|\bscore/i);
    }
  });
});
