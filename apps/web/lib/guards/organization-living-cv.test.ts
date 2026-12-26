import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createTranslator } from "next-intl";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/i18n/navigation", () => ({ Link: "a" }));
vi.mock("next-intl/server", () => ({
  getTranslations: async (namespace: string) => (key: string, values?: Record<string, string | number>) =>
    namespace === "companyWorkHistory" && key === "truncated"
      ? `Coverage limited to ${values?.count}`
      : `${namespace}.${key}`,
}));

import {
  CompanyTeamProfile,
  OrganizationLivingEntry,
  organizationMonogram,
  type CompanyTeamTranslate,
} from "@/components/app/company-team-profile";
import { OrganizationLivingActivity } from "@/components/app/organization/organization-living-activity";
import { BusinessHistoryOverview } from "@/components/app/organization/business-history-overview";
import {
  buildCompanyTeamProfile,
  buildOrganizationLivingCv,
  buildOrganizationLivingRecord,
  ORGANIZATION_GALLERY_LIMIT,
  ORGANIZATION_LIVING_TABS,
  organizationLivingTab,
  type OrganizationLivingInput,
  type OrganizationLivingTab,
} from "@/lib/company/team-profile-model";
import { summarizeOrganizationProjects } from "@/lib/organization-evidence/organization-projects";
import { buildBusinessHistory } from "@/lib/organization-evidence/business-history";
import { activeLocales } from "@/lib/i18n/config";

/**
 * THE ORGANIZATION'S LIVING CV (owner P0 2026-11-24). One guard per owner point:
 *
 *   1 a professional presentation, inside the signed-in page (section + h2);
 *   2 specialization: declared capabilities, the roster's skills, the team;
 *   3 projects, ongoing and completed;
 *   4 hours from the ONE organization history read, every hour once: day
 *     records, period totals and the journal are never added together, and
 *     client work never reaches this view;
 *   5 a gallery of work photos only, never a photo stated against a person;
 *   6 confirmed and recorded hours as two figures, never one;
 *
 * plus: no helper noise (decision 0032), every active locale, phone widths, and
 * the public page never shows any of it.
 */

const WEB = join(__dirname, "..", "..");
const read = (rel: string) => readFileSync(join(WEB, rel), "utf8");
const catalog = (locale: string): Record<string, unknown> => JSON.parse(read(`messages/${locale}.json`));
// The runtime merges the skill catalogue in as `skillNames` (lib/i18n/request.ts).
const translator = (locale: string) =>
  createTranslator({
    locale,
    messages: { ...catalog(locale), skillNames: JSON.parse(read(`messages/${locale}/skill-names.json`)) } as never,
  }) as unknown as CompanyTeamTranslate;

const FULL: OrganizationLivingInput = {
  capabilities: ["client", "employer", "workforce_provider"],
  teamSkills: [
    { slug: "tiling", confirmed: false },
    { slug: "tiling", confirmed: true },
    { slug: "plastering", confirmed: false },
  ],
  rosterSize: 41,
  history: {
    hours: 18250.5,
    peopleCount: 37,
    placesCount: 22,
    firstDate: "2019-03-04",
    lastDate: "2025-10-30",
  },
  journal: { entries: 17, confirmedEntries: 13, hours: 120, confirmedHours: 96, people: 4, firstMonth: "2025-06", lastMonth: "2026-11" },
  projects: {
    running: 1,
    completed: 2,
    items: [
      { id: "p1", title: "Gyvenamasis namas", city: "Vilnius", completed: false },
      { id: "p2", title: "Biurų pastatas", city: "Kaunas", completed: true },
      { id: "p3", title: null, city: null, completed: true },
    ],
  },
  gallery: [
    { id: "m1", url: "https://example.test/1.jpg", caption: "Fasadas", personLinked: false },
    { id: "m2", url: "https://example.test/2.jpg", caption: "Portretas", personLinked: true },
    { id: "m3", url: "", caption: null, personLinked: false },
  ],
  clients: ["UAB Nonstop Group", null, "UAB Nonstop Group"],
};

const IDENTITY = { name: "UAB Alfa", tagline: "Fasadai ir stogai", description: null, country: "LT" };
const tabHref = Object.fromEntries(ORGANIZATION_LIVING_TABS.map((k) => [k, `/x?cv=${k}`])) as Record<
  OrganizationLivingTab,
  string
>;
const render = (locale: string, tab: OrganizationLivingTab = "overview", input: OrganizationLivingInput = FULL) =>
  renderToStaticMarkup(
    createElement(CompanyTeamProfile, {
      view: buildOrganizationLivingCv(IDENTITY, input, locale),
      t: translator(locale),
      member: { organizationId: "org-1", locale, tab, tabHref },
    }),
  );

describe("organization Living CV — activity coverage", () => {
  const historyDetail = (business: ReturnType<typeof buildBusinessHistory>, truncated: boolean) => ({
    business,
    identity: { legalName: "Current Co", displayName: "Current Co", ownStatementIds: [] },
    organizationId: "org-1",
    organizationName: "Current Co",
    clients: [],
    performedAsSubcontractor: false,
    recordsRead: 2,
    truncated,
    workDescriptions: [],
    workContexts: [],
    workEdges: [],
    workDescriptionCount: 0,
    workContextCount: 0, workContextKinds: [],
    attributedCount: 0,
    partnerWorkUnreadable: false,
  });

  it("discloses truncated history in the overview and full Experience and makes no gap claim", async () => {
    const business = buildBusinessHistory(
      [2019, 2022].map((year) => ({
        id: `record-${year}`, personId: "worker-1", workObjectId: null, projectId: null,
        activityDate: `${year}-06-01`, periodStart: null, periodEnd: null, hours: 8, sourceLabel: null,
      })),
      [],
    );
    const detail = historyDetail(business, true);
    const overviewHtml = renderToStaticMarkup(createElement(OrganizationLivingActivity, {
      historyDetail: detail, locale: "en", t: translator("en"),
    }));
    expect(overviewHtml).toContain('data-testid="org-living-activity-truncated"');
    expect(overviewHtml).toContain("The 2 read are shown; totals cover only these.");
    expect(overviewHtml).not.toContain('data-testid="org-living-activity-gap"');

    const canonical = await BusinessHistoryOverview({
      ...detail,
      locale: "en",
      compact: true,
    });
    const experienceHtml = renderToStaticMarkup(canonical);
    expect(experienceHtml).toContain('data-testid="business-history-truncated"');
    expect(experienceHtml).toContain("Coverage limited to 2");
  });

  it("renders only the safe canonical work/context projection, each row opening its records", () => {
    const business = buildBusinessHistory([], []);
    const detail = {
      ...historyDetail(business, false),
      workDescriptions: [{
        id: "work-0", label: "Tiling", records: 2, contexts: [{ kind: "project" as const, label: "North site" }],
        details: [{
          id: "work-0-detail-0", description: "Tiling", when: "2024", contexts: [{ kind: "project" as const, label: "North site" }],
          fallbackPlace: null, hours: 800, period: true, attributed: false,
        }],
      }],
      workContexts: [{ id: "context-0", kind: "project" as const, label: "North site", records: 2, details: [] }],
      workEdges: [{ from: "work-0", to: "context-0" }],
      workDescriptionCount: 1,
      workContextCount: 1, workContextKinds: ["project" as const],
    };
    const html = renderToStaticMarkup(createElement(OrganizationLivingActivity, {
      historyDetail: detail, locale: "en", t: translator("en"),
    }));

    expect(html.match(/data-testid="org-living-work-done-row"/g)).toHaveLength(1);
    expect(html.match(/data-testid="org-living-contexts-row"/g)).toHaveLength(1);
    expect(html.indexOf('data-testid="org-living-work-detail"')).toBeGreaterThan(html.indexOf("</summary>"));
    expect(html).toContain("Tiling");
    expect(html).toContain("North site");
    expect(html).not.toContain("worker-1");
    expect(html).not.toContain("personId");
  });

  it("the years are the business history's own hours, newest first; a year without hours never reads 0", () => {
    const business = buildBusinessHistory(
      [[2019, 40], [2022, 80], [2023, null]].map(([year, hours]) => ({
        id: `record-${year}`, personId: "worker-1", workObjectId: null, projectId: null,
        activityDate: `${year}-06-01`, periodStart: null, periodEnd: null, hours: hours ?? null, sourceLabel: null,
      })),
      [],
    );
    const html = renderToStaticMarkup(createElement(OrganizationLivingActivity, {
      historyDetail: historyDetail(business, false), locale: "en", t: translator("en"),
    }));
    const rows = html.match(/data-testid="org-living-years-row".*?<\/li>/g) ?? [];
    expect(rows).toHaveLength(3);
    expect(rows[0]).toContain("2023");
    expect(rows[0]).not.toMatch(/\b0 h|width/);
    expect(rows[1]).toContain("80 h");
    expect(rows[1]).toContain("width:100%");
    expect(rows[2]).toContain("width:50%");
    expect(html).not.toMatch(/2020|2021/);
  });
});
describe("organization Living CV — a figure opens the records it is made of", () => {
  const doors = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]!.replaceAll("&amp;", "&"));
  const door = (html: string, testId: string) =>
    new RegExp(`<a[^>]*data-testid="${testId}"[^>]*>`).exec(html)?.[0].replaceAll("&amp;", "&") ?? "";

  it("each hours ledger opens its own entries", () => {
    const html = render("en", "experience");
    expect(html).toContain("Hours not confirmed");
    expect(html).not.toContain("waiting for approval");
    expect(door(html, "org-living-journal-entries")).toContain('href="/dashboard/reports?view=journal&journalWindow=all&org=org-1#journal"');
    expect(door(html, "org-living-confirmed")).toContain('href="/dashboard/reports?view=journal&journalWindow=all&entries=confirmed&org=org-1#journal"');
    expect(door(html, "org-living-recorded")).toContain('href="/dashboard/company/history?org=org-1#company-work-history-places"');
  });

  it("shows untimed journal work without a place, including entries without independent approval", () => {
    const journal = { entries: 1, confirmedEntries: 0, hours: 0, confirmedHours: 0, people: 1, firstMonth: "2026-12", lastMonth: "2026-12" };
    const unconfirmed = render("en", "experience", { ...FULL, history: null, projects: null, clients: [], journal });
    expect(door(unconfirmed, "org-living-journal-entries")).toContain('href="/dashboard/reports?view=journal&journalWindow=all&org=org-1#journal"');
    expect(unconfirmed).toContain(">1 entry<");
    expect(unconfirmed).not.toContain('data-testid="org-living-confirmed"');
    expect(unconfirmed).not.toContain(">0 h<");

    const mixed = render("en", "experience", {
      ...FULL, history: null, projects: null, clients: [], journal: { ...journal, entries: 2, confirmedEntries: 1 },
    });
    expect(door(mixed, "org-living-journal-entries")).toContain('href="/dashboard/reports?view=journal&journalWindow=all&org=org-1#journal"');
    expect(door(mixed, "org-living-confirmed")).toContain('href="/dashboard/reports?view=journal&journalWindow=all&entries=confirmed&org=org-1#journal"');
    expect(mixed).toContain(">2 entries<");
    expect(mixed).toContain(">1 entry<");
    expect(mixed).not.toContain(">0 h<");
    const notApproved = render("lt", "experience", {
      ...FULL, history: null, projects: null, clients: [],
      journal: { ...journal, hours: 2, confirmedHours: 0 },
    });
    expect(notApproved).toContain("Nepatvirtintos valandos");
    expect(notApproved).not.toContain("laukia patvirtinimo");
    expect(notApproved).not.toContain("peržiūrėta");
    expect(notApproved).not.toContain('data-testid="org-living-confirmed"');
  });

  it("the strip's hours, projects and people open theirs", () => {
    const overview = doors(render("en"));
    expect(overview).toContain("/en/dashboard/company/history?org=org-1#company-work-history-places");
    expect(overview.filter((h) => h === tabHref.projects).length).toBeGreaterThan(1);
    expect(doors(render("en", "team"))).toContain("/en/dashboard/company/people?org=org-1");
  });
});
describe("organization Living CV — work map notices", () => {
  it("keeps the legal history notice without implying gaps between known periods", () => {
    const business = buildBusinessHistory(
      [
        {
          id: "record-2019",
          personId: "worker-1",
          workObjectId: null,
          projectId: null,
          activityDate: "2019-05-01",
          periodStart: null,
          periodEnd: null,
          hours: 10,
          sourceLabel: "former-entity",
        },
        {
          id: "record-2022",
          personId: "worker-1",
          workObjectId: null,
          projectId: null,
          activityDate: "2022-08-01",
          periodStart: null,
          periodEnd: null,
          hours: 25,
          sourceLabel: null,
        },
        {
          id: "record-undated",
          personId: "worker-1",
          workObjectId: null,
          projectId: null,
          activityDate: null,
          periodStart: null,
          periodEnd: null,
          hours: 7,
          sourceLabel: null,
        },
      ],
      [
        {
          id: "period-former",
          periodLabel: "Former entity",
          legalEntityLabel: "Former entity",
          sourceLabels: ["former-entity"],
          periodStart: null,
          periodEnd: null,
          continuity: "continuous_business_history",
          legalEntityRelation: "successor",
          basis: "owner_statement",
          basisReference: null,
          statement: null,
          createdAt: "2026-11-25T00:00:00Z",
        },
      ],
    );
    const html = renderToStaticMarkup(
      createElement(OrganizationLivingActivity, {
        historyDetail: {
          business,
          identity: { legalName: "Current Co", displayName: "Current Co", ownStatementIds: [] },
          organizationId: "org-1",
          organizationName: "Current Co",
          clients: [],
          performedAsSubcontractor: false,
          recordsRead: 3,
          truncated: false,
          workDescriptions: [],
          workContexts: [],
          workEdges: [],
          workDescriptionCount: 0,
          workContextCount: 0, workContextKinds: [],
          attributedCount: 0,
          partnerWorkUnreadable: false,
        },
        locale: "en",
        t: translator("en"),
      }),
    );

    expect(html).toContain('data-testid="org-living-activity"');
    expect(html).toContain('data-testid="org-living-activity-held"');
    expect(html).toContain("All records Current Co holds, across every period, each counted once");
    expect(html).not.toContain("No records are placed in this period yet.");
    expect(html).not.toContain('data-testid="org-living-activity-gap"');
  });
});

describe("organization Living CV — model", () => {
  it("keeps the dated business history when the current team is empty", () => {
    const business = buildBusinessHistory([2019, 2025].map((year) => ({
      id: `record-${year}`, personId: `person-${year}`, workObjectId: "site-1", projectId: null,
      activityDate: `${year}-06-01`, periodStart: null, periodEnd: null, hours: 8, sourceLabel: null,
    })), []);
    const historyDetail = {
      business, identity: { legalName: "Alfa", displayName: "Alfa", ownStatementIds: [] },
      organizationId: "org-1", organizationName: "Alfa", clients: [], performedAsSubcontractor: false, recordsRead: 2, truncated: false,
      workDescriptions: [], workContexts: [], workEdges: [], attributedCount: 0, partnerWorkUnreadable: false,
      workDescriptionCount: 0, workContextCount: 0, workContextKinds: [],
    };
    const record = buildOrganizationLivingRecord({ ...FULL, rosterSize: 0, teamSkills: [], historyDetail });
    expect(record.rosterSize).toBeNull();
    expect(record.skills).toEqual([]);
    expect(record.historyDetail).toBe(historyDetail);
    expect(record.historyDetail?.business?.years.map((year) => year.year)).toEqual([2019, 2025]);
    expect(record.historyDetail?.business?.totals.hours).toBe(16);
    expect(record.peopleWorked).toBe(37);
    expect(record.experience?.recordedHours).toBe(FULL.history!.hours);
  });

  it("4: every hour once — the own-records figure is the one business total; the journal stays apart", () => {
    const r = buildOrganizationLivingRecord(FULL);
    expect(r.figures.find((f) => f.key === "hours")?.value).toBe(18251);
    expect(r.experience).toEqual({
      journalEntries: 17,
      confirmedEntries: 13,
      confirmedHours: 96,
      pendingHours: 24,
      recordedHours: 18250.5,
    });
    expect(r.span).toEqual({ from: 2019, to: 2026 });
    expect(r.figures.map((f) => f.key)).toEqual(["years", "hours", "projects", "team"]);
    expect(r.peopleWorked).toBe(37);
    expect(r.places).toBe(22);
  });

  it("an unread source stays unknown: no 0 h figure, no row, no ring for it", () => {
    const noJournal = buildOrganizationLivingRecord({ ...FULL, journal: null });
    expect(noJournal.experience).toEqual({ journalEntries: null, confirmedEntries: null, confirmedHours: null, pendingHours: null, recordedHours: 18250.5 });
    const noHistory = buildOrganizationLivingRecord({ ...FULL, history: null });
    expect(noHistory.experience?.recordedHours).toBeNull();
    const exp = renderToStaticMarkup(
      createElement(CompanyTeamProfile, {
        view: buildOrganizationLivingCv(IDENTITY, { ...FULL, journal: null }, "en"),
        t: translator("en"),
        member: { organizationId: "org-1", locale: "en", tab: "experience", tabHref },
      }),
    );
    expect(exp).not.toContain('data-testid="org-living-confirmed"');
    expect(exp).not.toMatch(/>0 h</);
    const overview = renderToStaticMarkup(
      createElement(CompanyTeamProfile, {
        view: buildOrganizationLivingCv(IDENTITY, { ...FULL, journal: null }, "en"),
        t: translator("en"),
        member: { organizationId: "org-1", locale: "en", tab: "overview", tabHref },
      }),
    );
    expect(overview).not.toContain('data-testid="org-living-ring"');
    expect(overview).not.toContain('data-row="confirmed"');
  });

  it("no source, no figure: an empty organization shows no number at all", () => {
    const r = buildOrganizationLivingRecord({
      capabilities: [],
      teamSkills: null,
      rosterSize: 0,
      history: { hours: 0, peopleCount: 0, placesCount: 0, firstDate: null, lastDate: null },
      journal: null,
      projects: null,
      gallery: [],
      clients: [],
    });
    expect(r.figures).toEqual([]);
    expect(r.experience).toBeNull();
    expect(r.projects).toBeNull();
    expect(r.span).toBeNull();
    expect(r.rosterSize).toBeNull();
  });

  it("2: capabilities in catalogue order; a skill confirmed in any team stays confirmed", () => {
    const r = buildOrganizationLivingRecord(FULL);
    expect(r.capabilities).toEqual(["employer", "workforce_provider", "client"]);
    expect(r.skills).toEqual([
      { slug: "tiling", confirmed: true },
      { slug: "plastering", confirmed: false },
    ]);
  });

  it("3: projects split ongoing / completed; a project with no title is not invented one", () => {
    const r = buildOrganizationLivingRecord(FULL);
    expect(r.projects?.running.map((p) => p.id)).toEqual(["p1"]);
    expect(r.projects?.completed.map((p) => p.id)).toEqual(["p2"]);
  });

  it("5: the gallery never shows a photo stated against a person, nor an unsigned one, and is capped", () => {
    expect(buildOrganizationLivingRecord(FULL).gallery.map((g) => g.id)).toEqual(["m1"]);
    const many = Array.from({ length: 30 }, (_, i) => ({
      id: `g${i}`,
      url: `https://example.test/${i}.jpg`,
      caption: null,
      personLinked: false,
    }));
    expect(buildOrganizationLivingRecord({ ...FULL, gallery: many }).gallery).toHaveLength(
      ORGANIZATION_GALLERY_LIMIT,
    );
  });

  it("the structure is one plain line: named clients only, once each; a cut list says how many more", () => {
    expect(buildOrganizationLivingRecord(FULL).clients).toEqual(["UAB Nonstop Group"]);
    expect(buildOrganizationLivingRecord(FULL).clientsMore).toBe(0);
    const many = buildOrganizationLivingRecord({ ...FULL, clients: ["A", "B", "C", "D", "E"] });
    expect(many.clients).toEqual(["A", "B", "C"]);
    expect(many.clientsMore).toBe(2);
    const html = renderToStaticMarkup(
      createElement(CompanyTeamProfile, {
        view: buildOrganizationLivingCv(IDENTITY, { ...FULL, clients: ["A", "B", "C", "D", "E"] }, "en"),
        t: translator("en"),
        member: { organizationId: "org-1", locale: "en", tab: "experience", tabHref },
      }),
    );
    expect(html).toContain("Work done for: A, B, C and 2 more");
  });
});

describe("organization Living CV — rendered", () => {
  it("renders the canonical history slot without repeating its recorded-hours total", () => {
    const html = renderToStaticMarkup(createElement(CompanyTeamProfile, {
      view: buildOrganizationLivingCv(IDENTITY, FULL, "en"), t: translator("en"),
      member: { organizationId: "org-1", locale: "en", tab: "experience", tabHref, history: createElement("section", { "data-testid": "canonical-history" }, "2019–2025") },
    }));
    expect(html).toContain('data-testid="canonical-history"');
    expect(html).toContain('data-testid="org-living-confirmed"');
    expect(html).not.toContain('data-testid="org-living-recorded"');
    expect(html).not.toContain('data-testid="org-living-places"');
  });

  it("1: the identity card, the header and the fact strip — a section with its own h2, no public ways in", () => {
    const html = render("lt");
    expect(html).toMatch(/^<section[^>]*data-testid="org-living-cv"/);
    expect(html).toContain('data-testid="org-living-card"');
    expect(html).toContain('data-testid="org-living-figures"');
    expect(html).toContain("<h2");
    expect(html).not.toContain("<h1");
    expect(html).not.toContain("<main");
    expect(html).not.toContain('data-testid="company-team-contact"');
    expect(html).not.toContain("mailto:");
    expect(html).not.toContain("2019–2026");
    expect(organizationMonogram("UAB Nonstop Group")).toBe("NG");
    expect(organizationMonogram("Labour market ai Sp. z o.o.")).toBe("LM");
  });

  it("0034: one block at a time, each tab its own address; a block without data has no tab", () => {
    for (const tab of ORGANIZATION_LIVING_TABS) {
      const html = render("en", tab);
      expect(html, tab).toContain(`data-testid="org-living-tab-${tab}"`);
      for (const other of ORGANIZATION_LIVING_TABS.filter((o) => o !== tab)) {
        expect(html, `${tab} hides ${other}`).not.toContain(`data-testid="org-living-tab-${other}"`);
      }
      expect(html).toMatch(new RegExp(`aria-current="page"[^>]*data-tab="${tab}"|data-tab="${tab}"[^>]*aria-current="page"`));
    }
    const bare = render("en", "gallery", { ...FULL, gallery: [], projects: null });
    expect(bare).toContain('data-testid="org-living-tab-overview"');
    expect(bare).not.toContain('data-tab="gallery"');
    expect(bare).not.toContain('data-tab="projects"');
    expect(organizationLivingTab("gallery")).toBe("gallery");
    expect(organizationLivingTab("x")).toBeNull();
    expect(organizationLivingTab(["gallery"])).toBeNull();
  });

  it("0034: the Overview separates current team, declared capabilities and history", () => {
    const overview = render("en", "overview");
    for (const part of ["org-living-card", "org-living-figures", "org-living-work", "org-living-capabilities-panel"]) {
      expect(overview, part).toContain(`data-testid="${part}"`);
    }
    // Owner's final standard 2026-11-26: total hours, projects and photo
    // evidence stand on the Overview; each opens its own block.
    for (const part of ["org-living-projects-preview", "org-living-gallery-preview"]) {
      expect(overview, part).toContain(`data-testid="${part}"`);
    }
    expect(overview).toContain('data-figure="hours"');
    expect(overview).toContain("18,251");
    expect(overview).toContain('href="/en/dashboard/projects/p1?org=org-1"');
    for (const figure of ["years", "team"]) {
      expect(overview).not.toContain(`data-figure="${figure}"`);
    }
    for (const block of ["org-living-gallery", "org-living-experience-pair", "org-living-summary", "org-living-team-figures", "org-living-clients"]) {
      expect(overview, block).not.toContain(`data-testid="${block}"`);
    }
    expect(overview).not.toContain("18,250.5 h");
    expect(overview).not.toContain("2019–2026");
    for (const tab of ORGANIZATION_LIVING_TABS.filter((k) => k !== "overview")) {
      const html = render("en", tab);
      expect(html, tab).not.toContain('data-testid="org-living-card"');
      expect(html, tab).not.toContain('data-testid="org-living-figures"');
    }
  });

  it("6: confirmed and recorded hours are two figures with their own evidence marks; the ring reads the journal only", () => {
    const html = render("en", "experience");
    expect(html).toMatch(/org-living-confirmed[\s\S]*data-level="confirmed"/);
    expect(html).toMatch(/org-living-recorded[\s\S]*data-level="recorded"/);
    expect(html).toContain("96 h");
    expect(html).toContain("18,250.5 h");
    expect(html).toContain("Hours not confirmed: 24 h");
    expect(html).not.toContain("24 h waiting for approval");
    expect(render("en", "overview")).not.toContain("org-living-ring");
  });

  it("2: capabilities, skills with their confirmation and the team size; the Team block", () => {
    const html = render("lt");
    expect(html).toContain('data-testid="org-living-capabilities"');
    expect(html).toContain('data-confirmed="true"');
    expect(html).toContain("Komandoje 41 žmogus");
    const team = render("lt", "team");
    expect(team).toContain('data-testid="org-living-team-figures"');
    expect(team).toContain("37");
    expect(team).not.toMatch(/Jonas|Petras|@/);
  });

  it("keeps the complete active directory reachable beyond the 200-card window", () => {
    const rows = Array.from({ length: 201 }, (_, index) => ({
      id: `run-${index}`, title: `Site ${index}`, city: null, status: "live", createdAt: "2026-01-01",
    }));
    const projects = summarizeOrganizationProjects(rows, 200);
    expect(projects.total).toBe(201);
    expect(projects.items).toHaveLength(200);
    const html = render("en", "projects", { ...FULL, projects });
    expect(html).toContain('href="/en/dashboard/projects?org=org-1"');
    expect(html).not.toContain("Show all (200)");
    expect(html).not.toContain("archived=1");
    const complete = summarizeOrganizationProjects(rows.slice(0, 200), 200);
    const bounded = render("en", "projects", { ...FULL, projects: complete });
    expect(bounded).not.toContain('href="/en/dashboard/projects?org=org-1"');
    expect(bounded).toContain("Show all (200)");
  });

  it("keeps older completed work reachable when active projects fill the CV preview", () => {
    const rows = Array.from({ length: 200 }, (_, index) => ({
      id: `running-${index}`, title: `Site ${index}`, city: null, status: "live", createdAt: "2026-01-01",
    }));
    const projects = summarizeOrganizationProjects([
      ...rows,
      { id: "older-finished", title: "Former site", city: null, status: "completed", createdAt: "2025-01-01" },
    ], 200);
    expect(projects.total).toBe(201);
    expect(projects.items.some((p) => p.completed)).toBe(false);
    const html = render("en", "projects", { ...FULL, projects });
    expect(html).toContain('href="/en/dashboard/projects?archived=1&amp;org=org-1"');
    expect(html).toContain("Finished project pages");
    expect(html).not.toContain('href="/en/dashboard/projects?org=org-1"');
    expect(html).not.toContain("Show all (200)");
    const complete = summarizeOrganizationProjects(rows.slice(0, 1));
    expect(render("en", "projects", { ...FULL, projects: complete })).not.toContain("archived=1");
  });

  it("keeps an untitled completed project reachable without inventing a CV card", () => {
    const projects = summarizeOrganizationProjects([
      { id: "untitled", title: null, city: null, status: "completed", createdAt: "2025-01-01" },
    ]);
    const html = render("en", "projects", { ...FULL, projects });
    expect(html).toContain('data-testid="org-living-tab-projects"');
    expect(html).toContain('href="/en/dashboard/projects?archived=1&amp;org=org-1"');
    expect(html).not.toContain("/dashboard/projects/untitled");
  });

  it("keeps the archive and visible cards when the complete project and journal totals are unknown", () => {
    const input = {
      ...FULL, journal: null,
      projects: {
        running: 20_000, completed: 0, truncated: true,
        items: [{ id: "known", title: "Visible project", city: null, completed: false }],
      },
    };
    const overview = render("en", "overview", input);
    expect(overview).toContain("The total number of projects is unknown.");
    expect(overview).not.toContain('data-figure="projects"');
    const projects = render("en", "projects", input);
    expect(projects).toContain("Visible project");
    expect(projects).toContain('href="/en/dashboard/projects?org=org-1"');
    expect(projects).toContain("The total number of projects is unknown.");
    expect(projects).toContain('href="/en/dashboard/projects?archived=1&amp;org=org-1"');
    const experience = render("en", "experience", input);
    expect(experience).toContain("The journal work recorded under this organization could not be read just now.");
    expect(experience).not.toContain(translator("en")("businessProfile.team.living.confirmedLabel"));
  });

  it("opens each visible project in the source organization's workspace", () => {
    const projects = render("lt", "projects");
    for (const id of ["p1", "p2"]) {
      expect(projects).toContain(`href="/lt/dashboard/projects/${id}?org=org-1"`);
    }
    expect(projects).not.toContain("/dashboard/projects/p3");
    expect(render("lt", "projects", { ...FULL, projects: null })).not.toContain("/dashboard/projects/");
    const publicView = buildCompanyTeamProfile({
      profile: { id: "org-1", displayName: "A", tagline: null, description: null, country: null,
        website: null, contactEmail: null, contactPhone: null }, listings: [], services: null,
    }, "lt");
    expect(renderToStaticMarkup(createElement(CompanyTeamProfile, { view: publicView, t: translator("lt") })))
      .not.toContain("/dashboard/projects/");
  });

  it("3 + 5: projects ongoing and completed; a work-only gallery", () => {
    const projects = render("lt", "projects");
    expect(projects).toContain("Gyvenamasis namas");
    expect(projects).toContain("Biurų pastatas");
    const photos = render("lt", "gallery");
    expect(photos).toContain("https://example.test/1.jpg");
    expect(photos).not.toContain("https://example.test/2.jpg");
  });

  it("0032: no helper noise — no public provenance line, footer, rating or score", () => {
    const lt = catalog("lt") as { businessProfile: { poweredBy: string; team: Record<string, string> } };
    for (const tab of ORGANIZATION_LIVING_TABS) {
      const html = render("lt", tab);
      for (const noise of [lt.businessProfile.poweredBy, lt.businessProfile.team.provenance, lt.businessProfile.team.contactNote]) {
        expect(html).not.toContain(noise);
      }
      expect(html.toLowerCase()).not.toContain("demo");
      expect(html).not.toMatch(/★|rating|score/i);
    }
  });

  it("every active locale renders every block from its own catalogue, never English fallbacks", () => {
    const enLiving = (catalog("en") as { businessProfile: { team: { living: Record<string, unknown> } } })
      .businessProfile.team.living;
    const keys = (o: Record<string, unknown>, p = ""): string[] =>
      Object.entries(o).flatMap(([k, v]) =>
        v && typeof v === "object" ? keys(v as Record<string, unknown>, `${p}${k}.`) : [`${p}${k}`],
      );
    for (const locale of activeLocales) {
      const living = (catalog(locale) as { businessProfile: { team: { living?: Record<string, unknown> } } })
        .businessProfile.team.living;
      expect(living, `${locale} has the living catalogue`).toBeDefined();
      expect(keys(living!).sort(), locale).toEqual(keys(enLiving).sort());
      for (const tab of ORGANIZATION_LIVING_TABS) {
        const html = render(locale, tab);
        expect(html, `${locale} ${tab}`).not.toContain("businessProfile.");
        if (locale !== "en") expect(html, `${locale} ${tab}`).not.toContain("hours worked");
      }
      const entry = renderToStaticMarkup(
        createElement(OrganizationLivingEntry, { name: "UAB Alfa", href: "/x?cv=overview", t: translator(locale) }),
      );
      expect(entry, locale).not.toContain("businessProfile.");
    }
  });

  it("phone widths: every grid starts at one or two columns and its items may shrink", () => {
    const src = read("components/app/company-team-profile.tsx");
    const member = src.slice(src.indexOf("const LIVING ="), src.indexOf("export function CompanyTeamProfile"));
    for (const grid of member.match(/className="grid [^"]*"/g) ?? []) {
      // One or two columns; three only for the compact tab control.
      expect(grid, grid).toMatch(/grid-cols-(1|2)( |")|^className="grid grid-cols-3 gap-1 rounded-card/);
    }
    expect(member).not.toMatch(/\bw-\[\d+px\]|min-w-\[\d+px\]/);
    expect((member.match(/min-w-0/g) ?? []).length).toBeGreaterThanOrEqual(14);
    // The tabs are a segmented control that fits 375 px: no sideways strip
    // anywhere in the member form (decision 0034, the one-rail rule).
    expect(member).not.toMatch(/overflow-x-(auto|scroll)|min-w-max|snap-x/);
    expect(member).toContain('className="grid grid-cols-3 gap-1 rounded-card');
  });
});

describe("organization Living CV — wiring", () => {
  it("the public page never builds the member form", () => {
    const view = buildCompanyTeamProfile(
      {
        profile: {
          id: "o",
          displayName: "A",
          tagline: null,
          description: null,
          country: null,
          website: null,
          contactEmail: null,
          contactPhone: null,
        },
        listings: [],
        services: null,
      },
      "lt",
    );
    expect(view.living).toBeUndefined();
    expect(read("app/[locale]/business/[slug]/page.tsx")).not.toMatch(/organization-living-cv|buildOrganizationLivingCv/);
  });

  it("the member form reads the ONE organization history read and stores nothing", () => {
    const loader = read("lib/company/organization-living-cv.ts");
    expect(loader).toContain('from "@/lib/organization-evidence/company-work-history-read"');
    expect(loader).not.toMatch(/listEvidenceRecords|listAllEvidenceRecords|\.insert\(|\.update\(|\.upsert\(|\.delete\(/);
    expect(loader).not.toMatch(/service[_-]?role|createAdminClient/i);
    // 0025: the own-records figure is the business history's ONE total; day and
    // period sums are never added here (overlapping periods would count twice).
    expect(loader).toContain("load.business.totals.hours");
    expect(loader).toContain("recordsRead: load.history.totalRecords");
    expect(loader).toContain("truncated: load.truncated");
    // A skill reads confirmed only when its confirmation STANDS (never the
    // sticky stored flag, never a self-confirmation).
    expect(loader).toContain("readCrossPartyStandingStates(");
    expect(loader).toContain("withCrossPartyStandingConfirmation(");
    // Team size counts CURRENT relationships, never every historical roster row.
    expect(loader).not.toContain("ownPeople");
    expect(loader).toMatch(/CURRENT_TEAM_KINDS = \[[^\]]*"employee"[^\]]*\]/);
    expect(loader).not.toMatch(/CURRENT_TEAM_KINDS = \[[^\]]*"(former_employee|student|graduate|candidate|programme_participant)"/);
    // The Projects block asks the one reader for every project, not its 12-item preview.
    expect(loader).toMatch(/loadCompanyWorkHistory\(locale, organizationId, \{ projectLimit: PROJECTS_READ \}\)/);
    expect(loader).not.toMatch(/dayHours|periodHours/);
  });

  it("the organization's own settings page carries the way in and the Living CV at its own address", () => {
    const page = read("app/[locale]/dashboard/company/settings/page.tsx");
    expect(page).toContain("loadOrganizationLivingCv(");
    expect(page).toContain("<CompanyTeamProfile");
    expect(page).toContain("<OrganizationLivingEntry");
    expect(page).toContain("organizationLivingTab(sp.cv)");
    // The history is read only when the Living CV is opened, never on every Settings visit.
    expect(page).toMatch(/cvTab && capabilityOrgId\s*\?\s*await loadOrganizationLivingCv/);
  });
});
