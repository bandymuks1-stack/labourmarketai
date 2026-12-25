import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/i18n/navigation", () => ({
  Link: ({ href, children, ...rest }: Record<string, unknown>) => {
    delete rest.prefetch;
    return createElement("a", { href: href as string, ...rest }, children as never);
  },
}));

import { PersonCardBack, type PersonCardBackLabels } from "@/components/app/player-card/person-card-back";
import type { PersonCardRecord } from "@/lib/player-card/person-card-record";

/**
 * FN-11.3 — from the record face to the work itself. The latest confirmed
 * work opens its project ONLY when the page hands a link, and the page hands
 * one only where the database says this viewer manages that project.
 * Synthetic rows only.
 */
const labels: PersonCardBackLabels = {
  title: "Darbo įrašai",
  recorded: (h) => `Įrašyta ${h}`,
  confirmed: (h) => `Patvirtinta ${h}`,
  noConfirmed: "Patvirtintų nėra",
  noDuration: (n) => `${n} be trukmės`,
  untimed: (n) => `${n} įrašai be trukmės`,
  dayUnits: (d) => `${d} d.`,
  daysOnly: (d) => `${d} d.`,
  byYear: "Pagal metus",
  byKind: "Pagal darbo rūšį",
  undated: "Be datos",
  unnamedKind: "Nenurodyta",
  topSkills: "Įgūdžiai",
  latestConfirmed: "Paskutinis patvirtintas darbas",
  lastWorked: (d) => d,
  openRecords: "Atidaryti",
  unknown: "Nežinoma",
  withheld: "Nerodoma",
  empty: "Tuščia",
  skillVerified: "Patvirtinta",
  skillWorkBacked: "Darbu",
  hours: (n) => `${n} val.`,
  day: (iso) => iso,
  kindName: (k) => k,
};

const record: PersonCardRecord = {
  totals: { recordedHours: 808, recordedMinHours: null, confirmedHours: 800 },
  journal: { entries: 101, entriesWithoutDuration: 0, dayUnits: 0 },
  years: [{ key: "2025", fromYear: 2025, toYear: 2025, hours: 808, confirmedHours: 800 }],
  professions: [],
  unnamedHours: 0,
  latestConfirmed: {
    projectId: "11111111-1111-4111-8111-111111111111",
    label: "Statybos objektas Nr. 1",
    organizationName: "Įmonė Nr. 1",
    from: "2025-01-01",
    to: "2025-02-28",
    confirmedHours: 800,
  },
  topSkills: [],
};

const BASE_LINKS = { record: "#work-intelligence", skills: null, work: "#person-work" };
const render = (links: Parameters<typeof PersonCardBack>[0]["links"]) =>
  renderToStaticMarkup(
    createElement(PersonCardBack, {
      heading: createElement("h1", null, "Darbuotojas Nr. 1"),
      access: "record",
      record,
      labels,
      links,
    }),
  );

describe("the record face leads to the project of the latest confirmed work", () => {
  it("the project's name is the link when the page hands one", () => {
    const html = render({ ...BASE_LINKS, latestProject: "/dashboard/projects/11111111-1111-4111-8111-111111111111" });
    expect(html).toMatch(
      /<a[^>]*href="\/dashboard\/projects\/11111111-1111-4111-8111-111111111111"[^>]*data-testid="person-card-latest-project"[^>]*>Statybos objektas Nr\. 1<\/a>/,
    );
    // one door to the project; the block keeps its own door to the records below
    expect(html.match(/person-card-latest-project/g)?.length).toBe(1);
    expect(html).toContain('href="#person-work"');
  });

  it("no link when the viewer may not open the project: the same words, plain", () => {
    for (const links of [{ ...BASE_LINKS, latestProject: null }, BASE_LINKS]) {
      const html = render(links);
      expect(html).not.toContain("person-card-latest-project");
      expect(html).not.toContain("/dashboard/projects/");
      expect(html).toContain("Statybos objektas Nr. 1");
    }
  });

  it("the link is a 44 px target", () => {
    const BACK = readFileSync(join(__dirname, "..", "..", "components/app/player-card/person-card-back.tsx"), "utf8");
    const door = BACK.slice(BACK.indexOf("{links.latestProject ? ("), BACK.indexOf('data-testid="person-card-latest-project"'));
    expect(door).toContain("min-h-11");
    expect(door).toContain("focus-visible:outline");
  });

  it("the page asks the database's own project gate, and nothing else decides the link", () => {
    const PAGE = readFileSync(join(__dirname, "..", "..", "app/[locale]/dashboard/people/[workerId]/page.tsx"), "utf8");
    expect(PAGE).toContain('import { callerManagesProject } from "@/lib/projects/project-manage-authority";');
    expect(PAGE).toContain("const latestProjectId = cardRecord.latestConfirmed?.projectId ?? null;");
    // an unreadable answer is not a yes
    expect(PAGE).toMatch(
      /const managesLatestProject = latestProjectId\s*\? callerManagesProject\(latestProjectId\)\.catch\(\(\) => false\)\s*: Promise\.resolve\(false\);/,
    );
    expect(PAGE).toMatch(
      /latestProjectId && \(await managesLatestProject\) \? `\/dashboard\/projects\/\$\{latestProjectId\}` : null;/,
    );
    // asked before the name read and awaited after it: the two run side by side
    const asked = PAGE.indexOf("const managesLatestProject =");
    const nameRead = PAGE.indexOf("const nameVisible = await viewerHasWorkerRelation(");
    expect(asked).toBeGreaterThan(-1);
    expect(nameRead).toBeGreaterThan(asked);
    expect(PAGE.indexOf("(await managesLatestProject)")).toBeGreaterThan(nameRead);
    expect(PAGE).toContain("latestProject: latestProjectHref,");
    // the only project address on the page is that one
    expect(PAGE.match(/\/dashboard\/projects\//g)?.length).toBe(1);
  });
});
