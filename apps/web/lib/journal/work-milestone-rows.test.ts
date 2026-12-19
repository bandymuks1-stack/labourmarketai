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
  workMilestonesHaveContent,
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
    key: "project_finished:proj-1",
    kind: "project_finished",
    date: "2025-07-31",
    datePrecision: "day",
    state: "organization_reported",
    organizationId: "org-b",
    organizationName: "Org B",
    projectId: "proj-1",
    projectName: "Projektas Nr. 1",
    evidence: { kind: "project", projectId: "proj-1" },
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
    key: "project_finished:proj-2",
    kind: "project_finished",
    date: null,
    datePrecision: null,
    state: "recorded",
    projectId: "proj-2",
    evidence: { kind: "project", projectId: "proj-2" },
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
  {
    ...blank,
    key: "confirmed_hours_reached",
    kind: "confirmed_hours_reached",
    date: null,
    datePrecision: null,
    state: "confirmed",
    hoursMark: 1000,
    confirmedHours: 1204.5,
    evidence: { kind: "hours_ledger" },
  },
];

const reading = (patch: Partial<WorkMilestonesReading> = {}): WorkMilestonesReading => ({
  asOfIso: "2026-10-24",
  yearStartIso: "2026-01-01",
  last365DaysStartIso: "2025-10-25",
  milestones: MILESTONES,
  unknown: { olderEntries: false, organizationRecords: false, organizations: false, projects: false, skills: false },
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

const build = (locale: string, view: WorkMilestoneView = "own", r: WorkMilestonesReading = reading()) =>
  buildWorkMilestonesView(r, {
    view,
    t: translator(locale),
    skillName: (slug) => `skill:${slug}`,
    formatDay: milestoneDayFormatter(locale),
    formatHours: (h) => String(h),
    hrefFor: (m) => (m.evidence.kind === "hours_ledger" ? null : `/open/${m.key}`),
  });

describe.each(LOCALES)("the rows in %s", (locale) => {
  const view = build(locale);

  it("every fact, state and label resolves to words of that locale", () => {
    expect(view.rows).toHaveLength(MILESTONES.length);
    const texts = [
      ...view.rows.flatMap((r) => [r.title, r.stateLabel, r.dateLabel]),
      view.labels.title,
      view.labels.periodLabel,
      ...Object.values(view.labels.periods),
      view.labels.nonePeriod,
      view.labels.undatedCount,
      view.labels.open,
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
    expect(row("skill_first_recorded:tiling").title).toContain("skill:tiling");
    expect(row("skill_confirmed:welding").title).toContain("skill:welding");
    expect(row("confirmed_hours_reached").title).toContain("1000");
    expect(row("confirmed_hours_reached").detail).toContain("1204.5");
    // A fact with no name to print still has a title of its own.
    expect(row("organization_first_work:org-b").title).not.toBe(row("organization_first_work:org-a").title);
    expect(row("project_finished:proj-2").title.length).toBeGreaterThan(0);
  });

  it("the three states read as three different things", () => {
    const labels = new Map(view.rows.map((r) => [r.state, r.stateLabel] as const));
    expect(labels.size).toBe(3);
    expect(new Set(labels.values()).size).toBe(3);
  });

  it("every notice of an unread part has its own sentence", () => {
    const withUnknown = build(
      locale,
      "own",
      reading({ unknown: { olderEntries: true, organizationRecords: true, organizations: true, projects: true, skills: true } }),
    );
    expect(withUnknown.labels.unknown).toHaveLength(4);
    expect(new Set(withUnknown.labels.unknown).size).toBe(4);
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

  it("an undated fact says so and carries no date", () => {
    expect(row("skill_confirmed:welding")).toMatchObject({ date: null, dateTime: null, dateLabel: "Data nenurodyta" });
  });

  it("counts undated facts in the grammar of the language", () => {
    const t = translator("lt");
    expect(t("undatedCount", { count: 1 })).toBe("1 faktas be datos");
    expect(t("undatedCount", { count: 2 })).toBe("2 faktai be datos");
    expect(t("undatedCount", { count: 10 })).toBe("10 faktų be datos");
    expect(view.labels.undatedCount).toBe("3 faktai be datos");
    expect(translator("pl")("undatedCount", { count: 5 })).toBe("5 faktów bez daty");
  });
});

describe("periods", () => {
  const view = build("en");

  it("all time lists every row; a period lists what is dated inside it", () => {
    expect(view.byPeriod.all).toHaveLength(MILESTONES.length);
    expect(view.byPeriod.this_year).toEqual(["first_confirmed_work", "organization_first_work:org-a", "skill_first_recorded:tiling"]);
    expect(view.byPeriod.last_365_days).toEqual(view.byPeriod.this_year);
  });

  it("the folded remainder is labelled by its size", () => {
    const rest = MILESTONES.length - WORK_MILESTONE_ROWS_SHOWN;
    expect(view.labels.more[rest]).toBe(`${rest} more`);
  });
});

describe("an organization's view of a member", () => {
  const view = build("lt", "organization");

  it("states only what is true of that organization's own records, and words it so", () => {
    expect(view.rows.map((r) => r.kind)).toEqual(["first_confirmed_work", "first_recorded_work", "confirmed_hours_reached"]);
    for (const r of view.rows) expect(r.title).toMatch(/jūsų organizacijoje/i);
  });

  it("names no organization and no project", () => {
    const printed = JSON.stringify(view.rows);
    expect(printed).not.toContain("Org A");
    expect(printed).not.toContain("Org B");
    expect(printed).not.toContain("Projektas");
    expect(view.rows.filter((r) => r.kind !== "confirmed_hours_reached").every((r) => r.detail === null)).toBe(true);
  });

  it("does not report on projects it never read", () => {
    const withUnknown = build(
      "lt",
      "organization",
      reading({ unknown: { olderEntries: false, organizationRecords: false, organizations: false, projects: true, skills: true } }),
    );
    expect(withUnknown.labels.unknown).toEqual([]);
  });
});

describe("the block", () => {
  const render = (props: Parameters<typeof WorkMilestones>[0]) => renderToStaticMarkup(createElement(WorkMilestones, props));

  it("prints each fact with its date, its state and the record behind it", () => {
    const html = render({ view: build("lt") });
    expect(html).toContain('data-testid="work-milestones"');
    expect(html).toContain("Iš užfiksuoto darbo");
    expect(html).toContain("Pirmas patvirtintas darbas");
    expect(html).toMatch(/<time datetime="2026-03-05">/i);
    expect(html).toContain('data-state="confirmed"');
    expect(html).toContain('data-state="recorded"');
    expect(html).toContain('data-state="organization_reported"');
    expect(html).toContain("Patvirtinta kitos šalies");
    expect(html).toContain('href="/open/first_confirmed_work"');
    expect(html).toContain('aria-label="Atverti įrašą: Pirmas patvirtintas darbas"');
    // Who the work was for stands beside the date.
    expect(html).toContain("Org A");
  });

  it("offers the three periods as pressed-state buttons, all time first shown", () => {
    const html = render({ view: build("lt") });
    expect(html).toContain('role="group"');
    expect((html.match(/aria-pressed="true"/g) ?? []).length).toBe(1);
    expect((html.match(/aria-pressed="false"/g) ?? []).length).toBe(2);
    expect(html).toMatch(/aria-pressed="true"[^>]*data-testid="work-milestones-period-all"/);
    for (const label of ["Šie metai", "365 dienos", "Visas laikas"]) expect(html).toContain(label);
  });

  it("folds the rows past the first six under one disclosure", () => {
    const html = render({ view: build("lt") });
    expect(html).toContain("<details");
    expect(html).toContain(`Dar ${MILESTONES.length - WORK_MILESTONE_ROWS_SHOWN}`);
    expect((html.match(/data-testid="work-milestones-row"/g) ?? []).length).toBe(MILESTONES.length);
  });

  it("a row with nowhere to open has no link", () => {
    const html = render({ view: build("lt", "organization") });
    const ledgerRow = html.slice(html.indexOf('data-kind="confirmed_hours_reached"'));
    expect(ledgerRow).not.toContain("<a ");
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
    expect(render({ view: empty })).toBe("");

    const partial = build(
      "lt",
      "own",
      reading({ milestones: [], unknown: { olderEntries: true, organizationRecords: false, organizations: false, projects: false, skills: false } }),
    );
    expect(workMilestonesHaveContent(partial)).toBe(true);
    expect(render({ view: partial })).toContain("Perskaityta ne visa istorija");
    expect(workMilestonesHaveContent(null)).toBe(true);
  });

  it("carries no number that grades a person", () => {
    const html = render({ view: build("en") });
    expect(html).not.toContain("%");
    expect(html).not.toMatch(/\b(level|badge|points?|streak|rank|score|league|trophy|medal|leaderboard)\b/i);
  });
});
