import { readFileSync } from "node:fs";
import { join } from "node:path";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTranslator } from "next-intl";
import { describe, expect, it, vi } from "vitest";

// The card back links to the work through the locale-aware Link; outside Next
// it renders as a plain anchor, as in person-card-back-links.test.ts.
vi.mock("@/lib/i18n/navigation", () => ({
  Link: ({ href, children, ...rest }: Record<string, unknown>) => {
    delete rest.prefetch;
    return createElement("a", { href: href as string, ...rest }, children as never);
  },
}));

import { PersonCardBack, type PersonCardBackLabels } from "@/components/app/player-card/person-card-back";
import { activeLocales } from "@/lib/i18n/config";
import {
  deriveProfessionalExperience,
  type ExperienceRelationship,
  type ProfessionalExperience,
} from "@/lib/journal/professional-experience";
import {
  deriveWorkIntelligence,
  type WorkIntelligence,
  type WorkIntelligenceEntry,
  type WorkIntelligenceOrganizationPeriodRecord,
  type WorkIntelligenceOrganizationRecord,
} from "@/lib/journal/work-intelligence";
import type { HistoryContext } from "@/lib/organization-evidence/professional-history-context";

import { derivePersonCardRecord, personCardAccess, type PersonCardRecord } from "./person-card-record";

/**
 * The record face is checked on the REAL readings: the work model
 * (`deriveWorkIntelligence`) and the one professional history
 * (`deriveProfessionalExperience`) are built from rows here, never
 * hand-assembled, so the card is pinned to what those readings mean today.
 * Synthetic rows only.
 */
const TODAY = "2026-06-30";
const ORG = "org-1";
const CTX = "ctx-1";

const employee: ExperienceRelationship = {
  engagementContextId: CTX,
  organizationId: ORG,
  organizationName: "Įmonė Nr. 1",
  relationship: "employee",
  title: null,
  startedAt: null,
  endedAt: null,
  current: true,
  source: "engagement",
  businessPeriods: [],
};

const hoursMetric = (hours: number, at: string) => ({
  metric_slug: "quantity",
  value_numeric: hours,
  value_text: null,
  unit_slug: "hours",
  source: "worker_input",
  created_at: at,
});

/** An entry whose work day the person STATED. */
const stated = (id: string, workDate: string, hours: number, approved = false): WorkIntelligenceEntry => ({
  entryId: id,
  createdAt: `${workDate}T10:00:00Z`,
  metrics: [
    hoursMetric(hours, `${workDate}T10:00:00Z`),
    { metric_slug: "work_date", value_numeric: null, value_text: workDate, unit_slug: null, source: "worker_input", created_at: `${workDate}T10:00:00Z` },
  ],
  engagementContextId: CTX,
  reviewResult: approved ? "approved" : "submitted",
  linkedSkillIds: [],
});

/** An entry with hours and NO stated work day: only the day it was typed in is known. */
const typedIn = (id: string, createdDay: string, hours: number): WorkIntelligenceEntry => ({
  entryId: id,
  createdAt: `${createdDay}T10:00:00Z`,
  metrics: [hoursMetric(hours, `${createdDay}T10:00:00Z`)],
  engagementContextId: CTX,
  reviewResult: "submitted",
  linkedSkillIds: [],
});

const workDate = (day: string) => ({
  metric_slug: "work_date",
  value_numeric: null,
  value_text: day,
  unit_slug: null,
  source: "worker_input",
  created_at: `${day}T10:00:00Z`,
});

/** An entry with a stated work day and NO duration at all. */
const untimed = (id: string, day: string, approved = false): WorkIntelligenceEntry => ({
  entryId: id,
  createdAt: `${day}T10:00:00Z`,
  metrics: [workDate(day)],
  engagementContextId: CTX,
  reviewResult: approved ? "approved" : "submitted",
  linkedSkillIds: [],
});

/** An entry whose duration the person stated in DAYS. */
const inDays = (id: string, day: string, days: number): WorkIntelligenceEntry => ({
  entryId: id,
  createdAt: `${day}T10:00:00Z`,
  metrics: [{ ...hoursMetric(days, `${day}T10:00:00Z`), unit_slug: "days" }, workDate(day)],
  engagementContextId: CTX,
  reviewResult: "submitted",
  linkedSkillIds: [],
});

/** A record's context as the evidence read builds it; `attested` = the employer confirmed it. */
const context = (attested: boolean, projectName: string | null = null): HistoryContext =>
  ({
    project: projectName ? { id: "project-1", name: projectName } : null,
    place: null,
    clients: [],
    otherParties: [],
    relationshipKind: "employee",
    activityKind: "work",
    effective: null,
    recordedAt: null,
    source: { kind: "csv", supplierRole: "employer", supplierOrganizationId: ORG, supplierName: null, reconstructed: true, label: null },
    proof: { concepts: attested ? ["EMPLOYER_CONFIRMED"] : [], attestedByRole: attested ? "employer" : null, contested: false },
    hasDetail: false,
  }) as HistoryContext;

const period = (
  id: string,
  from: string,
  to: string,
  hours: number,
  ctx?: HistoryContext,
): WorkIntelligenceOrganizationPeriodRecord => ({
  id,
  periodStart: from,
  periodEnd: to,
  hours,
  source: "import",
  organizationId: ORG,
  provenance: "source",
  ...(ctx ? { context: ctx } : {}),
});

function readings(input: {
  entries?: WorkIntelligenceEntry[];
  dayRecords?: WorkIntelligenceOrganizationRecord[];
  periodRecords?: WorkIntelligenceOrganizationPeriodRecord[];
}): { wi: WorkIntelligence; experience: ProfessionalExperience } {
  const wi = deriveWorkIntelligence({
    entries: input.entries ?? [],
    skills: [],
    todayIso: TODAY,
    focus: "all",
    organizationRecords: input.dayRecords ?? [],
    organizationPeriodRecords: input.periodRecords ?? [],
  });
  return { wi, experience: deriveProfessionalExperience({ wi, relationships: [employee] }) };
}

const yearRows = (r: PersonCardRecord) => r.years.map((y) => [y.key, y.hours, y.confirmedHours]);
const sum = (r: PersonCardRecord, pick: (y: PersonCardRecord["years"][number]) => number) =>
  Math.round(r.years.reduce((n, y) => n + pick(y), 0) * 100) / 100;

/** A work model stub for the parts that read no experience (kinds of work, skills). */
const wi = (over: Partial<WorkIntelligence> = {}): WorkIntelligence =>
  ({
    focus: "all",
    focusRange: null,
    coverage: { truncated: false },
    periods: [],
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

  it("every figure comes from the one ledger: overlapping periods never show more hours than the total", () => {
    // Two employer-confirmed records of 300 h over the same January: the
    // calendar holds 31 × 16 = 496 h, so the ledger counts 248 h of each.
    const { wi: model, experience } = readings({
      periodRecords: [
        period("a", "2024-01-01", "2024-01-31", 300, context(true)),
        period("b", "2024-01-01", "2024-01-31", 300, context(true)),
      ],
    });
    expect(experience.hours).toMatchObject({ total: 496, capacityExcess: 104 });
    const r = derivePersonCardRecord({ experience, wi: model, skills: [] });
    expect(r.totals).toEqual({ recordedHours: 496, recordedMinHours: null, confirmedHours: 496 });
    expect(yearRows(r)).toEqual([["2024", 496, 496]]);
    expect(r.latestConfirmed).toMatchObject({ to: "2024-01-31", confirmedHours: 248 });
  });

  it("journal hours without a stated work day stay undated, never under the year they were typed in", () => {
    const { wi: model, experience } = readings({
      entries: [stated("e-2024", "2024-03-04", 8, true), stated("e-2025", "2025-01-10", 6), typedIn("e-typed", "2025-02-01", 4)],
    });
    // The work model keeps the typed-in day as an accounting day only.
    expect(model.journalAllTime[0]?.hoursByDay.map((d) => d.day)).toContain("2025-02-01");
    expect(model.journalAllTime[0]?.entryDays.find((d) => d.day === "2025-02-01")?.hasStatedWorkDay).toBe(false);
    const r = derivePersonCardRecord({ experience, wi: model, skills: [] });
    expect(r.totals).toEqual({ recordedHours: 18, recordedMinHours: null, confirmedHours: 8 });
    expect(yearRows(r)).toEqual([
      ["2025", 6, 0],
      ["2024", 8, 8],
      ["undated", 4, 0],
    ]);
    expect(r.latestConfirmed).toMatchObject({ confirmedHours: 8 });
  });

  it("a journal line beside an organization's period keeps only its own days; set-aside hours appear nowhere", () => {
    const { wi: model, experience } = readings({
      entries: [stated("e-in", "2025-07-01", 6), stated("e-out", "2026-01-10", 5), typedIn("e-typed", "2026-02-02", 3)],
      periodRecords: [period("p", "2025-06-01", "2025-11-30", 800)],
    });
    expect(experience.hours).toMatchObject({ total: 808, notCounted: 6 });
    const r = derivePersonCardRecord({ experience, wi: model, skills: [] });
    expect(yearRows(r)).toEqual([
      ["2026", 5, 0],
      ["2025", 800, 0],
      ["undated", 3, 0],
    ]);
    expect(sum(r, (y) => y.hours)).toBe(r.totals?.recordedHours);
    expect(r.totals?.confirmedHours).toBe(0);
    expect(r.latestConfirmed).toBeNull();
  });

  it("a record that spans years stays one row; the latest confirmed work is the one that ends last", () => {
    const { wi: model, experience } = readings({
      dayRecords: [{ id: "d-1", workDate: "2022-05-10", hours: 8, source: "manual", status: "recorded", organizationId: ORG, journalEntryId: null }],
      periodRecords: [period("p", "2023-03-01", "2025-02-28", 800, context(true, "Statybos objektas Nr. 1"))],
    });
    const r = derivePersonCardRecord({ experience, wi: model, skills: [] });
    expect(r.totals).toEqual({ recordedHours: 808, recordedMinHours: null, confirmedHours: 800 });
    expect(yearRows(r)).toEqual([
      ["2023-2025", 800, 800],
      ["2022", 8, 0],
    ]);
    expect(sum(r, (y) => y.hours)).toBe(r.totals?.recordedHours);
    expect(sum(r, (y) => y.confirmedHours)).toBe(r.totals?.confirmedHours);
    expect(r.latestConfirmed).toMatchObject({ label: "Statybos objektas Nr. 1", to: "2025-02-28", confirmedHours: 800 });
  });

  it("the latest confirmed work names its project by id, and none where the record names no project", () => {
    const withProject = readings({
      periodRecords: [period("p", "2023-03-01", "2025-02-28", 800, context(true, "Statybos objektas Nr. 1"))],
    });
    expect(derivePersonCardRecord({ experience: withProject.experience, wi: withProject.wi, skills: [] }).latestConfirmed).toMatchObject({
      projectId: "project-1",
      label: "Statybos objektas Nr. 1",
    });
    const without = readings({ periodRecords: [period("p", "2024-01-01", "2024-01-31", 248, context(true))] });
    const latest = derivePersonCardRecord({ experience: without.experience, wi: without.wi, skills: [] }).latestConfirmed;
    expect(latest).not.toBeNull();
    expect(latest?.projectId).toBeNull();
  });

  it("a journal line whose days cannot be told here is undated, never guessed into a year", () => {
    const { experience } = readings({ entries: [stated("e-2024", "2024-03-04", 8)] });
    // No work model beside the experience: the line's own days are not known.
    const r = derivePersonCardRecord({ experience, wi: null, skills: [] });
    expect(yearRows(r)).toEqual([["undated", 8, 0]]);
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

  it("top skills: evidenced only, manager-recorded first, at most five, hours from the all-time work reading", () => {
    const skills = [
      { id: "s-declared", label: "Nurodytas", state: "declared" },
      { id: "s-work-small", label: "Darbo B", state: "work" },
      { id: "s-work-big", label: "Darbo A", state: "work" },
      { id: "s-verified", label: "Patvirtintas", state: "verified" },
      { id: "s5", label: "E", state: "work" },
      { id: "s6", label: "F", state: "work" },
      { id: "s7", label: "G", state: "work" },
    ] as const;
    const workSkills = [{ skillId: "s-work-big", attributedHours: 50 }] as unknown as WorkIntelligence["skills"];
    const r = derivePersonCardRecord({ experience: null, wi: wi({ skills: workSkills }), skills });
    expect(r.topSkills.map((s) => s.id)).toEqual(["s-verified", "s-work-big", "s-work-small", "s5", "s6"]);
    expect(r.topSkills.find((s) => s.id === "s-work-big")?.hours).toBe(50);
    expect(r.topSkills.some((s) => s.state === "declared")).toBe(false);
  });

  it("the card never mixes periods: a week's skill hours are not shown beside all-time totals", () => {
    const workSkills = [{ skillId: "s-work", attributedHours: 12 }] as unknown as WorkIntelligence["skills"];
    const skills = [{ id: "s-work", label: "Darbo A", state: "work" }] as const;
    for (const narrowed of [
      wi({ focus: "week" as WorkIntelligence["focus"], skills: workSkills }),
      wi({ focusRange: { startIso: "2026-06-01", endIso: "2026-06-07" } as unknown as WorkIntelligence["focusRange"], skills: workSkills }),
    ]) {
      const r = derivePersonCardRecord({ experience: null, wi: narrowed, skills });
      // The skill and its evidence stay; the period's hours and kinds of work do not.
      expect(r.topSkills).toEqual([{ id: "s-work", label: "Darbo A", state: "work", hours: null }]);
      expect(r.professions).toBeNull();
      expect(r.unnamedHours).toBe(0);
    }
  });
});

describe("work that states no duration is never zero hours", () => {
  it("entries without a duration: no hours are invented, and the entries are counted", () => {
    const { wi: model, experience } = readings({
      entries: [untimed("u1", "2026-03-02"), untimed("u2", "2026-03-03", true), untimed("u3", "2026-03-04")],
    });
    const r = derivePersonCardRecord({ experience, wi: model, skills: [] });
    expect(r.totals).toEqual({ recordedHours: 0, recordedMinHours: null, confirmedHours: 0 });
    expect(r.journal).toEqual({ entries: 3, entriesWithoutDuration: 3, dayUnits: 0 });
    expect(r.years).toEqual([]);
    expect(r.latestConfirmed).toBeNull();
  });

  it("mixed: hours stay hours, days stay days, the entries without a duration are counted apart", () => {
    const { wi: model, experience } = readings({
      entries: [stated("h1", "2026-03-02", 8, true), stated("h2", "2026-03-03", 6), untimed("u1", "2026-03-04"), inDays("d1", "2026-03-05", 2)],
    });
    const r = derivePersonCardRecord({ experience, wi: model, skills: [] });
    // Two days of work are not sixteen hours: the total holds stated hours only.
    expect(r.totals).toEqual({ recordedHours: 14, recordedMinHours: null, confirmedHours: 8 });
    expect(r.journal).toEqual({ entries: 4, entriesWithoutDuration: 1, dayUnits: 2 });
  });

  it("none: a read record with no entries is a true zero; no work reading says nothing about entries", () => {
    const { wi: model, experience } = readings({});
    expect(derivePersonCardRecord({ experience, wi: model, skills: [] })).toMatchObject({
      totals: { recordedHours: 0, recordedMinHours: null, confirmedHours: 0 },
      journal: { entries: 0, entriesWithoutDuration: 0, dayUnits: 0 },
    });
    expect(derivePersonCardRecord({ experience, wi: null, skills: [] }).journal).toBeNull();
  });

  it("the entries are the all-time ones, whatever period the work reading is focused on", () => {
    const week = deriveWorkIntelligence({
      entries: [untimed("old", "2025-01-10"), untimed("new", TODAY)],
      skills: [],
      todayIso: TODAY,
      focus: "week",
      organizationRecords: [],
      organizationPeriodRecords: [],
    });
    const r = derivePersonCardRecord({ experience: null, wi: week, skills: [] });
    expect(r.journal).toEqual({ entries: 2, entriesWithoutDuration: 2, dayUnits: 0 });
  });
});

describe("the record face says entries without a duration in words, never as 0 h", () => {
  const WEB = join(__dirname, "..", "..");
  const json = (p: string) => JSON.parse(readFileSync(join(WEB, p), "utf8"));
  /** The page's own wiring of the three wordings, from the real catalogues. */
  const labelsFor = (locale: string): PersonCardBackLabels => {
    const messages = { ...json(`messages/${locale}.json`), journal: json(`messages/${locale}/journal.json`) };
    const tr = (namespace: string) =>
      createTranslator({ locale, messages, namespace: namespace as never, onError: (e) => { throw e; } }) as unknown as (
        key: string,
        values?: Record<string, string | number>,
      ) => string;
    const tCard = tr("people.card");
    const tIntel = tr("journal.intelligence");
    const tTeamView = tr("projectTeamView");
    return {
      title: tCard("title"),
      recorded: (hours) => tCard("recorded", { hours }),
      confirmed: (hours) => tCard("confirmed", { hours }),
      noConfirmed: tCard("noConfirmed"),
      noDuration: (count) => tIntel("org.emptyNoHours", { count }),
      untimed: (n) => tTeamView("untimed", { n }),
      dayUnits: (days) => tIntel("plusDayUnits", { days }),
      daysOnly: (n) => tTeamView("daysNoTimes", { n }),
      byYear: "",
      byKind: "",
      undated: "",
      unnamedKind: "",
      topSkills: "",
      latestConfirmed: "",
      lastWorked: () => "",
      openRecords: "",
      unknown: "",
      withheld: "",
      empty: "",
      skillVerified: "",
      skillWorkBacked: "",
      hours: (n) => String(n),
      day: (iso) => iso,
      kindName: (key) => key,
    };
  };
  const base: PersonCardRecord = {
    totals: { recordedHours: 0, recordedMinHours: null, confirmedHours: 0 },
    journal: { entries: 0, entriesWithoutDuration: 0, dayUnits: 0 },
    years: [],
    professions: null,
    unnamedHours: 0,
    latestConfirmed: null,
    topSkills: [],
  };
  const render = (locale: string, record: PersonCardRecord) =>
    renderToStaticMarkup(
      createElement(PersonCardBack, {
        heading: null,
        access: "record",
        record,
        labels: labelsFor(locale),
        links: { record: null, skills: null, work: null },
      }),
    );
  const textOf = (html: string, testid: string) =>
    new RegExp(`data-testid="${testid}"[^>]*>([^<]*)<`).exec(html)?.[1]?.replace(/&#x27;/g, "'") ?? null;

  describe.each([...activeLocales])("in %s", (locale) => {
    const labels = labelsFor(locale);

    it("45 entries, none with a duration: the entries are said, the zero is not", () => {
      const html = render(locale, { ...base, journal: { entries: 45, entriesWithoutDuration: 45, dayUnits: 0 } });
      expect(html).not.toContain('data-testid="person-card-recorded"');
      expect(html).not.toContain(labels.recorded("0"));
      expect(textOf(html, "person-card-untimed")).toBe(labels.noDuration(45));
      expect(textOf(html, "person-card-untimed")).toContain("45");
      // Recorded and confirmed stay apart: the confirmed side is unchanged.
      expect(textOf(html, "person-card-confirmed")).toBe(labels.noConfirmed);
    });

    it("mixed: the hours, the days recorded in days and the entries without a duration, each in its own words", () => {
      const html = render(locale, {
        ...base,
        totals: { recordedHours: 14, recordedMinHours: null, confirmedHours: 8 },
        journal: { entries: 4, entriesWithoutDuration: 1, dayUnits: 2 },
      });
      expect(textOf(html, "person-card-recorded")).toBe(labels.recorded("14"));
      expect(textOf(html, "person-card-day-units")).toBe(labels.dayUnits("2"));
      expect(textOf(html, "person-card-untimed")).toBe(labels.untimed(1));
      expect(textOf(html, "person-card-confirmed")).toBe(labels.confirmed("8"));
    });

    it("work recorded only in days is said as days, never as 0 h and never turned into hours", () => {
      const html = render(locale, { ...base, journal: { entries: 2, entriesWithoutDuration: 0, dayUnits: 3 } });
      expect(html).not.toContain('data-testid="person-card-recorded"');
      expect(textOf(html, "person-card-day-units")).toBe(labels.daysOnly(3));
      expect(textOf(html, "person-card-day-units")).toContain("3");
      expect(html).not.toContain('data-testid="person-card-untimed"');
    });

    it("no entries at all: the true zero keeps its wording", () => {
      for (const journal of [base.journal, null]) {
        const html = render(locale, { ...base, journal });
        expect(textOf(html, "person-card-recorded")).toBe(labels.recorded("0"));
        expect(html).not.toContain('data-testid="person-card-untimed"');
        expect(html).not.toContain('data-testid="person-card-day-units"');
      }
    });
  });

  it("the page gives the card the wording the sections it summarises already use", () => {
    const PAGE = readFileSync(join(WEB, "app/[locale]/dashboard/people/[workerId]/page.tsx"), "utf8");
    expect(PAGE).toContain('noDuration: (count) => tIntel("org.emptyNoHours", { count })');
    expect(PAGE).toContain('untimed: (n) => tTeamView("untimed", { n })');
    expect(PAGE).toContain('dayUnits: (days) => tIntel("plusDayUnits", { days })');
    const SECTION = readFileSync(join(WEB, "components/app/journal-work-intelligence.tsx"), "utf8");
    expect(SECTION).toContain('tk("emptyNoHours", { count: wi.totalEntries })');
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
    // The label already names the face the button shows next: no state attribute.
    expect(TURN).not.toMatch(/aria-(expanded|pressed)=/);
    expect(TURN).toContain("hidden={turned}");
    expect(TURN).toContain("hidden={!turned}");
    expect(TURN).toContain('"rise-in"');
    expect(TURN).toContain("min-h-11");
  });

  it("whichever face is up carries the page's one level-one heading, with its blocks under it", () => {
    expect(PAGE).toMatch(/front=\{[\s\S]*heading=\{\s*<h1[\s\S]*back=\{/);
    expect(PAGE).toMatch(/<PersonCardBack[\s\S]{0,400}heading=\{\s*<h1/);
    expect(PAGE.match(/<h1/g)).toHaveLength(2);
    expect(BACK).not.toMatch(/<h[13]\b/);
  });

  it("a kind of work is named by the one resolver the work-in-numbers section uses", () => {
    const SECTION = read("components/app/journal-work-intelligence.tsx");
    expect(SECTION).toContain("const activityName = activityNameResolver(labels);");
    expect(PAGE).toMatch(/const kindName = activityNameResolver\(\{\s*professionName: catalogueName\(tProfessions\),\s*skillName: catalogueName\(tSkillNames\),/);
    expect(PAGE).toMatch(/professions=\{[^}]*kindName\(p\.key\)/);
    expect(PAGE).toMatch(/^\s*kindName,\r?$/m);
    // No second, profession-only naming of a kind of work on the page.
    expect(PAGE).not.toMatch(/tProfessions\.has\((p\.)?key\)/);
  });

  it("no data door in the card and no score words", () => {
    const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    for (const src of [TURN, BACK, MODEL].map(code)) {
      expect(src).not.toMatch(/supabase|fetch\(|\.from\(|createClient/);
      expect(src).not.toMatch(/\brank(ing)?\b|leaderboard|percent|\/100|\bscore/i);
    }
  });
});
