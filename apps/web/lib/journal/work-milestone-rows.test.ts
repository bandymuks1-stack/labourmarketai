import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTranslator, type AbstractIntlMessages } from "next-intl";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { WorkMilestones } from "@/components/app/work-milestones";
import {
  WORK_MILESTONE_ROWS_SHOWN,
  buildWorkMilestonesView,
  milestoneDayFormatter,
  ownWorkMilestoneHref,
  workMilestonesHaveContent,
  workMilestonesHaveFacts,
  type MilestoneTranslator,
  type WorkMilestoneView,
} from "@/lib/journal/work-milestone-rows";
import type { WorkMilestone, WorkMilestonesReading } from "@/lib/journal/work-milestones";

vi.mock("@/lib/i18n/navigation", () => ({
  Link: (props: Record<string, unknown>) => createElement("a", props as never),
}));

/**
 * WORK MILESTONES AS PRINTED (FN-2.8): one wording on the profile, the Living
 * CV and an organization's view of a member, in every locale the achievements
 * block is written in. Synthetic history only.
 */

const LOCALES = ["lt", "en", "pl", "de", "ru", "uk", "nl", "sv", "da"] as const;
const NAMESPACE = "cvSections.workMilestones";

const blank = {
  organizationId: null,
  organizationName: null,
  projectId: null,
  projectName: null,
  skillSlug: null,
  hoursMark: null,
  confirmedHours: null,
} as const;

/** In the order the derivation lists them: dated newest first, then undated. */
const MILESTONES: WorkMilestone[] = [
  {
    ...blank,
    key: "first_confirmed_work",
    kind: "first_confirmed_work",
    date: "2026-03-05",
    datePrecision: "day",
    state: "confirmed",
    organizationId: "org-a",
    organizationName: "Org A",
    evidence: { kind: "journal", day: "2026-03-05" },
  },
  {
    ...blank,
    key: "organization_first_work:org-a",
    kind: "organization_first_work",
    date: "2026-03-02",
    datePrecision: "day",
    state: "recorded",
    organizationId: "org-a",
    organizationName: "Org A",
    evidence: { kind: "journal", day: "2026-03-02" },
  },
  {
    ...blank,
    key: "skill_first_recorded:tiling",
    kind: "skill_first_recorded",
    date: "2026-03-02",
    datePrecision: "day",
    state: "recorded",
    skillSlug: "tiling",
    evidence: { kind: "journal", day: "2026-03-02" },
  },
  {
    ...blank,
    key: "confirmed_hours_reached:1000",
    kind: "confirmed_hours_reached",
    date: "2026-02-10",
    datePrecision: "day",
    state: "confirmed",
    hoursMark: 1000,
    confirmedHours: 1204.5,
    evidence: { kind: "hours_ledger" },
  },
  {
    ...blank,
    key: "confirmed_hours_reached:500",
    kind: "confirmed_hours_reached",
    date: "2025-11-20",
    datePrecision: "day",
    state: "confirmed",
    hoursMark: 500,
    evidence: { kind: "hours_ledger" },
  },
  {
    ...blank,
    key: "first_recorded_work",
    kind: "first_recorded_work",
    date: "2025-06-01",
    datePrecision: "month",
    state: "organization_reported",
    organizationId: "org-b",
    organizationName: "Org B",
    evidence: { kind: "organization_history", organizationId: "org-b" },
  },
  {
    ...blank,
    key: "organization_first_work:org-b",
    kind: "organization_first_work",
    date: "2025-06-01",
    datePrecision: "month",
    state: "organization_reported",
    organizationId: "org-b",
    organizationName: null,
    evidence: { kind: "organization_history", organizationId: "org-b" },
  },
  {
    ...blank,
    key: "project_finished:proj-1",
    kind: "project_finished",
    date: null,
    datePrecision: null,
    state: "organization_reported",
    organizationId: "org-b",
    organizationName: "Org B",
    projectId: "proj-1",
    projectName: "Projektas Nr. 1",
    evidence: { kind: "project", projectId: "proj-1" },
  },
  {
    ...blank,
    key: "project_finished:proj-2",
    kind: "project_finished",
    date: null,
    datePrecision: null,
    state: "organization_reported",
    projectId: "proj-2",
    evidence: { kind: "project", projectId: "proj-2" },
  },
  {
    ...blank,
    key: "skill_first_recorded:welding",
    kind: "skill_first_recorded",
    date: null,
    datePrecision: null,
    state: "recorded",
    skillSlug: "welding",
    evidence: { kind: "journal", day: null },
  },
  {
    ...blank,
    key: "skill_confirmed:painting",
    kind: "skill_confirmed",
    date: null,
    datePrecision: null,
    state: "confirmed",
    skillSlug: "painting",
    evidence: { kind: "skill", slug: "painting" },
  },
  {
    ...blank,
    key: "skill_confirmed:welding",
    kind: "skill_confirmed",
    date: null,
    datePrecision: null,
    state: "confirmed",
    skillSlug: "welding",
    evidence: { kind: "skill", slug: "welding" },
  },
];
/** Facts that are not about a competence. */
const MAIN = MILESTONES.filter((m) => m.skillSlug === null);

const NOTHING_UNKNOWN = { olderEntries: false, organizationRecords: false, organizations: false, projects: false, skills: false };

const reading = (patch: Partial<WorkMilestonesReading> = {}): WorkMilestonesReading => ({
  asOfIso: "2026-10-24",
  yearStartIso: "2026-01-01",
  last365DaysStartIso: "2025-10-25",
  milestones: MILESTONES,
  unknown: NOTHING_UNKNOWN,
  ...patch,
});

const messagesOf = (locale: string) =>
  JSON.parse(readFileSync(join(process.cwd(), "messages", `${locale}.json`), "utf8")) as AbstractIntlMessages;

function translator(locale: string): MilestoneTranslator {
  const t = createTranslator({
    locale,
    messages: messagesOf(locale),
    namespace: NAMESPACE as never,
    onError: (error) => {
      throw error;
    },
  });
  return (key, values) => (t as never as MilestoneTranslator)(key, values);
}

const build = (
  locale: string,
  view: WorkMilestoneView = "own",
  r: WorkMilestonesReading = reading(),
  organizations?: boolean,
) =>
  buildWorkMilestonesView(r, {
    view,
    t: translator(locale),
    skillName: (slug) => `skill:${slug}`,
    formatDay: milestoneDayFormatter(locale),
    formatHours: (h) => String(h),
    hrefFor: (m) => (m.evidence.kind === "hours_ledger" ? null : `/open/${m.key}`),
    organizations,
  });

describe.each(LOCALES)("the rows in %s", (locale) => {
  const view = build(locale);

  it("every fact, state and label resolves to words of that locale", () => {
    expect(view.rows).toHaveLength(MAIN.length);
    expect(view.competences).toHaveLength(3);
    const texts = [
      ...view.rows.flatMap((r) => [r.title, r.stateLabel, ...(r.dateLabel ? [r.dateLabel] : []), ...(r.detail ? [r.detail] : [])]),
      ...view.competences.flatMap((c) => [
        c.title,
        ...c.facts.flatMap((f) => [f.label, ...(f.stateLabel ? [f.stateLabel] : []), ...(f.dateLabel ? [f.dateLabel] : [])]),
      ]),
      view.labels.title,
      view.labels.periodLabel,
      ...Object.values(view.labels.periods),
      ...Object.values(view.labels.more),
      ...Object.values(view.labels.competences),
      translator(locale)("unreadable"),
    ];
    for (const text of texts) {
      expect(text.trim().length).toBeGreaterThan(0);
      expect(text).not.toContain(NAMESPACE);
      expect(text).not.toMatch(/[{}]/);
      expect(text).not.toContain("%");
    }
  });

  it("names what each fact is about", () => {
    const row = (key: string) => view.rows.find((r) => r.key === key)!;
    expect(row("organization_first_work:org-a").title).toContain("Org A");
    expect(row("project_finished:proj-1").title).toContain("Projektas Nr. 1");
    // A fact with no name to print still has a title of its own.
    expect(row("organization_first_work:org-b").title).not.toBe(row("organization_first_work:org-a").title);
    expect(row("project_finished:proj-2").title.length).toBeGreaterThan(0);
  });

  it("a step of confirmed work states the step only: the exact figure is the hours ledger's, shown where the hours are", () => {
    const row = (key: string) => view.rows.find((r) => r.key === key)!;
    const highest = row("confirmed_hours_reached:1000");
    expect(highest.title).toContain("1000");
    expect(highest.detail).toBeNull();
    expect(row("confirmed_hours_reached:500").title).toContain("500");
    expect(row("confirmed_hours_reached:500").detail).toBeNull();
    expect(JSON.stringify(view)).not.toContain("1204.5");
  });

  it("the three states read as three different things", () => {
    const labels = new Map(view.rows.map((r) => [r.state, r.stateLabel] as const));
    expect(labels.size).toBe(3);
    expect(new Set(labels.values()).size).toBe(3);
  });

  it("every notice of an unread part has its own sentence", () => {
    const all = build(
      locale,
      "own",
      reading({ unknown: { olderEntries: true, organizationRecords: true, organizations: true, projects: true, skills: true } }),
    );
    // Unread older entries already say why competences are not whole.
    expect(all.labels.unknown).toHaveLength(4);
    expect(new Set(all.labels.unknown).size).toBe(4);

    const links = build(locale, "own", reading({ unknown: { ...NOTHING_UNKNOWN, skills: true } }));
    expect(links.labels.unknown).toHaveLength(1);
    expect(all.labels.unknown).not.toContain(links.labels.unknown[0]);
  });
});

describe("competences", () => {
  const view = build("lt");
  const competence = (key: string) => view.competences.find((c) => c.key === key)!;

  it("are one row each, however many facts a competence has", () => {
    expect(view.competences.map((c) => c.key)).toEqual(["tiling", "painting", "welding"]);
    expect(view.rows.some((r) => r.kind === "skill_first_recorded" || r.kind === "skill_confirmed")).toBe(false);
  });

  it("a row holds when the competence was first recorded in work and whether another party confirmed it, each in its own state", () => {
    expect(competence("tiling")).toMatchObject({ title: "skill:tiling", date: "2026-03-02" });
    expect(competence("tiling").facts).toEqual([
      expect.objectContaining({ state: "recorded", label: "Pirmą kartą darbe", date: "2026-03-02", dateTime: "2026-03-02" }),
    ]);
    expect(competence("welding").facts).toEqual([
      expect.objectContaining({ state: "recorded", label: "Pirmą kartą darbe", date: null, dateLabel: "Data nenurodyta" }),
      expect.objectContaining({ state: "confirmed", label: "Patvirtinta", date: null, dateLabel: null, stateLabel: null }),
    ]);
    expect(competence("painting").facts).toEqual([expect.objectContaining({ state: "confirmed", label: "Patvirtinta" })]);
  });

  it("are listed under one heading that says how many", () => {
    expect(view.competencesByPeriod.all).toEqual(["tiling", "painting", "welding"]);
    expect(view.competencesByPeriod.this_year).toEqual(["tiling"]);
    expect(view.labels.competences).toEqual({ 1: "Kompetencijos (1)", 3: "Kompetencijos (3)" });
  });

  it("open the record behind them", () => {
    expect(competence("welding").href).toBe("/open/skill_confirmed:welding");
    expect(competence("tiling").href).toBe("/open/skill_first_recorded:tiling");
  });
});

describe("each organization's first work", () => {
  it("is listed unless the surface already shows every organization with its dates", () => {
    expect(build("lt").rows.filter((r) => r.kind === "organization_first_work")).toHaveLength(2);
    expect(build("lt", "own", reading(), true).rows.filter((r) => r.kind === "organization_first_work")).toHaveLength(2);
    const without = build("lt", "own", reading(), false);
    expect(without.rows.some((r) => r.kind === "organization_first_work")).toBe(false);
    expect(without.byPeriod.all).toHaveLength(MAIN.length - 2);
  });

  it("an organization with no name to print is unnamed, not new", () => {
    const row = build("en").rows.find((r) => r.key === "organization_first_work:org-b")!;
    expect(row.title).toBe("First work at an organisation (name not stated)");
    for (const locale of LOCALES) {
      const title = build(locale).rows.find((r) => r.key === "organization_first_work:org-b")!.title;
      expect(title, locale).not.toMatch(/\bnew\b|nauj|now(ej|a)\b|neuen|нов|nieuwe|\bny\b|\bnya\b/i);
    }
  });
});

describe("dates", () => {
  const view = build("lt");
  const row = (key: string) => view.rows.find((r) => r.key === key)!;

  it("a day is printed as a day, a month-precision span as its month", () => {
    expect(row("first_confirmed_work")).toMatchObject({ date: "2026-03-05", dateTime: "2026-03-05" });
    expect(row("first_confirmed_work").dateLabel).toContain("2026");
    expect(row("first_recorded_work").dateTime).toBe("2025-06");
    expect(row("first_recorded_work").dateLabel).not.toMatch(/\b1\b/);
  });

  it("a finished project carries no date, and no words saying so on every row", () => {
    expect(row("project_finished:proj-1")).toMatchObject({
      date: null,
      dateTime: null,
      dateLabel: null,
      state: "organization_reported",
    });
  });

  it("a fact that could carry a day and does not still says so", () => {
    const undated = view.rows.filter((r) => r.date === null && r.kind !== "project_finished");
    for (const r of undated) expect(r.dateLabel).toBe("Data nenurodyta");
  });

});

describe("periods", () => {
  const view = build("en");

  it("all time lists every row; a period lists what is dated inside it", () => {
    expect(view.byPeriod.all).toEqual(MAIN.map((m) => m.key));
    expect(view.byPeriod.this_year).toEqual(["first_confirmed_work", "organization_first_work:org-a", "confirmed_hours_reached:1000"]);
    expect(view.byPeriod.last_365_days).toEqual([...view.byPeriod.this_year, "confirmed_hours_reached:500"]);
  });

  it("offers every period that lists something different", () => {
    expect(view.periodsOffered).toEqual(["this_year", "last_365_days", "all"]);
  });

  it("never offers a period that is empty or lists the same as a longer one", () => {
    // Everything dated this year: the 365 days list the same, all time adds the undated.
    const thisYearOnly = build(
      "en",
      "own",
      reading({ milestones: MILESTONES.filter((m) => m.date === null || m.date >= "2026-01-01") }),
    );
    expect(thisYearOnly.periodsOffered).toEqual(["this_year", "all"]);
    // Nothing dated inside either period: only all time, and so no switch.
    const old = build("en", "own", reading({ milestones: MILESTONES.filter((m) => m.date === null || m.date < "2025-10-25") }));
    expect(old.periodsOffered).toEqual(["all"]);
    // Every fact dated this year and none undated: one list, one period.
    const same = build("en", "own", reading({ milestones: MILESTONES.filter((m) => m.date !== null && m.date >= "2026-01-01") }));
    expect(same.periodsOffered).toEqual(["all"]);
    expect(build("en", "own", reading({ milestones: [] })).periodsOffered).toEqual(["all"]);
  });

  it("the folded remainder is labelled by its size", () => {
    const rest = MAIN.length - WORK_MILESTONE_ROWS_SHOWN;
    expect(rest).toBeGreaterThan(0);
    expect(view.labels.more[rest]).toBe(`${rest} more`);
  });
});

describe("an organization's view of a member", () => {
  const view = build("lt", "organization");

  it("states only what is true of that organization's own records, and words it so", () => {
    expect(view.rows.map((r) => r.kind)).toEqual([
      "first_confirmed_work",
      "confirmed_hours_reached",
      "confirmed_hours_reached",
      "first_recorded_work",
    ]);
    for (const r of view.rows) expect(r.title).toMatch(/jūsų organizacijoje/i);
    expect(view.competences).toEqual([]);
  });

  it("names no organization, project or competence", () => {
    const printed = JSON.stringify(view);
    expect(printed).not.toContain("Org A");
    expect(printed).not.toContain("Org B");
    expect(printed).not.toContain("Projektas");
    expect(printed).not.toContain("skill:");
    expect(view.rows.filter((r) => r.kind !== "confirmed_hours_reached").every((r) => r.detail === null)).toBe(true);
  });

  it("does not report on projects or competences it never read", () => {
    const withUnknown = build("lt", "organization", reading({ unknown: { ...NOTHING_UNKNOWN, projects: true, skills: true } }));
    expect(withUnknown.labels.unknown).toEqual([]);
  });
});

describe("where the person opens the record behind a fact", () => {
  const hrefOf = (key: string) => ownWorkMilestoneHref(MILESTONES.find((m) => m.key === key)!);

  it("is one address book for the profile and the Living CV", () => {
    expect(hrefOf("first_confirmed_work")).toBe("/dashboard/journal?date=2026-03-05");
    expect(hrefOf("skill_first_recorded:welding")).toBe("/dashboard/journal");
    expect(hrefOf("first_recorded_work")).toBe("/cv?tab=experience");
    expect(hrefOf("project_finished:proj-1")).toBe("/cv?tab=projects#cv-projects");
    expect(hrefOf("skill_confirmed:welding")).toBe("/dashboard/profile?tab=skills");
    expect(hrefOf("confirmed_hours_reached:1000")).toBe("/dashboard/work-in-numbers");
  });
});

describe("the block", () => {
  const render = (props: Parameters<typeof WorkMilestones>[0]) => renderToStaticMarkup(createElement(WorkMilestones, props));
  const count = (html: string, needle: string) => html.split(needle).length - 1;

  it("prints each fact with its date, its state and the record behind it", () => {
    const html = render({ view: build("lt") });
    expect(html).toContain('data-testid="work-milestones"');
    expect(html).toContain("Iš užfiksuoto darbo");
    expect(html).toContain("Pirmas patvirtintas darbas");
    expect(html).toMatch(/<time datetime="2026-03-05">/i);
    expect(html).toContain('data-state="confirmed"');
    expect(html).toContain('data-state="recorded"');
    expect(html).toContain('data-state="organization_reported"');
    expect(html).toContain("Patvirtinta");
    // The row itself opens the record behind it: no repeated button per row.
    expect(html).toMatch(/<a href="\/open\/first_confirmed_work"[^>]*data-testid="work-milestones-evidence"><span[^>]*>Pirmas patvirtintas darbas<\/span>/);
    expect(html).not.toContain("aria-label=\"Atverti");
    // Who the work was for stands beside the date.
    expect(html).toContain("Org A");
    expect(html).toContain("1000 val. patvirtinto darbo");
  });

  it("offers the three periods as pressed-state buttons, all time first shown", () => {
    const html = render({ view: build("lt") });
    expect(html).toContain('role="group"');
    expect(count(html, 'aria-pressed="true"')).toBe(1);
    expect(count(html, 'aria-pressed="false"')).toBe(2);
    expect(html).toMatch(/aria-pressed="true"[^>]*data-testid="work-milestones-period-all"/);
    for (const label of ["Šie metai", "365 dienos", "Visas laikas"]) expect(html).toContain(label);
  });

  it("folds the rows past the first six under one disclosure", () => {
    const html = render({ view: build("lt") });
    expect(html).toContain('data-testid="work-milestones-rest"');
    expect(html).toContain(`Dar ${MAIN.length - WORK_MILESTONE_ROWS_SHOWN}`);
    expect(count(html, 'data-testid="work-milestones-row"')).toBe(MAIN.length);
  });

  it("folds every competence under one disclosure with its count, after the other facts", () => {
    const html = render({ view: build("lt") });
    const fold = html.indexOf('data-testid="work-milestones-competences"');
    expect(fold).toBeGreaterThan(html.lastIndexOf('data-testid="work-milestones-row"'));
    expect(html.slice(fold)).toContain("Kompetencijos (3)");
    expect(count(html, 'data-testid="work-milestones-competence"')).toBe(3);
    expect(count(html, "skill:welding")).toBe(1);
    expect(html).toContain("Patvirtinta");
  });

  it("a row with nowhere to open has no link", () => {
    const html = render({ view: build("lt", "organization") });
    const ledgerRow = html.slice(html.indexOf('data-kind="confirmed_hours_reached"'));
    expect(ledgerRow.slice(0, ledgerRow.indexOf("</li>"))).not.toContain("<a ");
  });

  it("a period switch only where a period lists something different", () => {
    const html = render({
      view: build("lt", "own", reading({ milestones: MILESTONES.filter((m) => m.date === null || m.date >= "2026-01-01") })),
    });
    expect(count(html, "aria-pressed=")).toBe(2);
    expect(html).not.toContain("365 dienos");
    expect(html).not.toContain('data-testid="work-milestones-none"');
  });

  it("only undated facts: no period switch", () => {
    const html = render({ view: build("lt", "own", reading({ milestones: MILESTONES.filter((m) => m.date === null) })) });
    expect(html).not.toContain('role="group"');
    expect(html).toContain("Data nenurodyta");
  });

  it("an unread history says so instead of looking empty", () => {
    const html = render({ view: null, unreadable: { title: "Iš užfiksuoto darbo", text: "Darbo istorijos perskaityti nepavyko." } });
    expect(html).toContain('data-reading="unknown"');
    expect(html).toContain('role="status"');
    expect(html).toContain("Darbo istorijos perskaityti nepavyko.");
    expect(render({ view: null })).toBe("");
  });

  it("nothing recorded prints nothing; an unread part alone prints its notice", () => {
    const empty = build("lt", "own", reading({ milestones: [] }));
    expect(workMilestonesHaveContent(empty)).toBe(false);
    expect(workMilestonesHaveFacts(empty)).toBe(false);
    expect(render({ view: empty })).toBe("");

    const partial = build("lt", "own", reading({ milestones: [], unknown: { ...NOTHING_UNKNOWN, olderEntries: true } }));
    expect(workMilestonesHaveContent(partial)).toBe(true);
    // A note is not a fact: it opens no section of its own.
    expect(workMilestonesHaveFacts(partial)).toBe(false);
    expect(workMilestonesHaveFacts(build("lt"))).toBe(true);
    expect(render({ view: partial })).toContain("Perskaityta ne visa istorija");
    expect(workMilestonesHaveContent(null)).toBe(true);
    expect(workMilestonesHaveFacts(null)).toBe(false);
  });

  it("carries no number that grades a person", () => {
    const html = render({ view: build("en") });
    expect(html).not.toContain("%");
    expect(html).not.toMatch(/\b(level|badge|points?|streak|rank|score|league|trophy|medal|leaderboard)\b/i);
    expect(html).not.toMatch(/<progress|role="progressbar"|aria-valuenow/);
  });
});

describe("the block on paper (the Living CV is the print-to-PDF document)", () => {
  const render = (props: Parameters<typeof WorkMilestones>[0]) => renderToStaticMarkup(createElement(WorkMilestones, props));
  const count = (html: string, needle: string) => html.split(needle).length - 1;
  const withNotes = build("lt", "own", reading({ unknown: { ...NOTHING_UNKNOWN, olderEntries: true, projects: true } }));
  const html = render({ view: withNotes, printAll: true, testId: "cv-work-milestones" });
  const print = html.slice(html.indexOf('data-testid="cv-work-milestones-print"'));

  it("carries the whole all-time list unfolded, whatever period the screen shows", () => {
    expect(html).toMatch(/class="hidden print:flex[^"]*" data-testid="cv-work-milestones-print"/);
    expect(count(print, 'data-testid="cv-work-milestones-print-row"')).toBe(MAIN.length);
    expect(count(print, 'data-testid="cv-work-milestones-print-competence"')).toBe(3);
    expect(print).toContain("Kompetencijos (3)");
    expect(print).not.toContain("<details");
    expect(print).not.toContain("<button");
  });

  it("the screen list, the period switch, the folds and the notes stay off paper", () => {
    const screen = html.slice(0, html.indexOf('data-testid="cv-work-milestones-print"'));
    expect(screen).toMatch(/<div role="group"[^>]*class="[^"]*print:hidden/);
    expect(screen).toMatch(/<ul class="[^"]*print:hidden[^"]*" data-testid="cv-work-milestones-list"/);
    for (const part of screen.split("<details").slice(1)) expect(part.slice(0, part.indexOf(">"))).toContain("print:hidden");
    const notes = screen.split("<p ").slice(1).filter((p) => p.slice(0, p.indexOf(">")).includes('role="status"'));
    expect(notes).toHaveLength(2);
    for (const note of notes) expect(note.slice(0, note.indexOf(">"))).toContain("print:hidden");
    expect(print).not.toContain('role="status"');
  });

  it("a block that holds only a note prints nothing", () => {
    const noteOnly = render({
      view: build("lt", "own", reading({ milestones: [], unknown: { ...NOTHING_UNKNOWN, olderEntries: true } })),
      printAll: true,
    });
    expect(noteOnly).toMatch(/^<div class="[^"]*print:hidden/);
    expect(noteOnly).not.toContain("work-milestones-print");
  });

  it("without the print mode the block renders one list only", () => {
    expect(render({ view: build("lt") })).not.toContain("work-milestones-print");
  });
});
