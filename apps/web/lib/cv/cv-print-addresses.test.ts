import { createElement, type ComponentProps, type ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import { NextIntlClientProvider, createTranslator, type AbstractIntlMessages } from "next-intl";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { CV_BLOCKS } from "@/components/app/cv/cv-block-tabs";
import { CV_PROFILE_TEMPLATE, CV_TEMPLATES } from "@/lib/cv-export/templates";
import type { VerifiedCvData } from "@/lib/cv-export/verified-cv";
import { buildAthleteProfile, type AthleteCvInput } from "@/lib/cv/athlete-profile";
import { deriveProfessionalExperience } from "@/lib/journal/professional-experience";
import { deriveIndependentReviewResult } from "@/lib/journal/review-status";
import { deriveWorkIntelligence, type WorkIntelligenceOrganizationPeriodRecord } from "@/lib/journal/work-intelligence";

/**
 * THE PRINTED CV CARRIES NO ADDRESS OF THE PERSON'S OWN SPACE.
 *
 * "Download CV" prints this page, and a browser writes every visible link into
 * the PDF as a pressable address. The page itself is rendered here, with every
 * section filled, and each link on it must be off paper.
 */

const messages = JSON.parse(readFileSync(join(__dirname, "../../messages/en.json"), "utf8")) as AbstractIntlMessages;
const SAVED_DAY = "2031-05-17";
const PROJECT = "40000000-0000-4000-8000-000000000001";
const JOB = "50000000-0000-4000-8000-000000000001";

const state = vi.hoisted(() => ({ cv: null as unknown, work: null as unknown }));

vi.mock("next-intl/server", () => ({
  setRequestLocale: () => undefined,
  getLocale: async () => "en",
  getMessages: async () => messages,
  getTranslations: async (namespace?: string) =>
    createTranslator({ locale: "en", messages, namespace: namespace as never, onError: () => undefined }),
}));
vi.mock("next/navigation", () => ({
  redirect: () => undefined,
  notFound: () => undefined,
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/en/cv",
  useRouter: () => ({ push: () => undefined, replace: () => undefined, refresh: () => undefined }),
}));
vi.mock("@/lib/i18n/navigation", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode }) =>
    createElement("a", { href: `/en${href}`, ...rest }, children),
  useRouter: () => ({ push: () => undefined, replace: () => undefined, refresh: () => undefined }),
  usePathname: () => "/cv",
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "person" } } }) } }),
}));
vi.mock("@/lib/cv-export/verified-cv", () => ({ buildVerifiedCv: async () => ({ ok: true, cv: state.cv }) }));
vi.mock("@/lib/cv/athlete-profile-read", () => ({
  readAthleteProfileFacts: async () => ({ portraitUrl: null, countryCode: null, workerId: null }),
  readSeasonPhotos: async () => new Map(),
}));
vi.mock("@/lib/projects/worker-project-access", () => ({ listWorkerProjects: async () => [{ projectId: PROJECT }] }));
vi.mock("@/lib/journal/work-intelligence-read", () => ({ loadOwnWorkIntelligence: async () => state.work }));
vi.mock("@/lib/time/viewer-day", () => ({
  viewerWorkToday: async () => ({ todayIso: "2031-06-01", horizonIso: "2031-06-02" }),
}));
// Blocks with reads of their own; their links are checked where they are written.
const nothing = () => null;
vi.mock("@/components/app/home/home-trace", () => ({ HomeTrace: nothing }));
vi.mock("@/components/app/cv/cv-market-reach", () => ({ CvMarketReach: nothing }));
vi.mock("@/components/app/recognised-by-block", () => ({ RecognisedByBlock: nothing }));
vi.mock("@/components/app/organization/organizations-leadership", () => ({ OrganizationsLeadership: nothing }));

const confirmation = (entryDate: string | null): VerifiedCvData["proof"][number] => ({
  confirmedAt: "2031-05-20T10:00:00Z",
  entryDate,
  ...(entryDate === null ? { entrySavedDay: SAVED_DAY } : {}),
  projectTitle: "Harbour roof",
  projectId: PROJECT,
  confirmerRole: "manager",
  automatic: false,
  selfConfirmed: false,
  engagementId: JOB,
});

const FULL = {
  personName: "Worker One",
  professionalSummary: "Ten years of roofs.",
  professionSlugs: [{ slug: null, label: "Roofer", isPrimary: true }],
  tiers: { confirmed: [], evidence: ["roofing"], declared: ["welding"] },
  skillFacts: [{ slug: "roofing", verified: false }],
  declaredClaims: [],
  skillPractice: {
    roofing: { attributedHours: 8, confirmedHours: 0, sharedHours: 0, share: 1, entries: 1, days: 1, contexts: 1, lastWorkedDay: "2031-05-01" },
  },
  growthAdjacent: [],
  journalCoverage: { entriesRead: 2, truncated: false },
  professionalFacts: null,
  workHistory: [
    {
      orgName: "Roof Company", organizationType: "company", relationship: "employee", kind: "employment", title: "Roofer",
      startedAt: "2029-01-01", endedAt: null, current: true, id: JOB, description: null, operationsRole: null,
      projectName: null, recorded: { hours: 16, confirmedHours: 16, entries: 2 },
    },
  ],
  languages: [{ lang: "lt", level: "C2" }],
  certificateDocs: [{ typeSlug: "professional_certificate", country: "LT", validUntil: null, reviewerVerified: false }],
  drivingLicenceCategories: ["B"],
  declaredCertificates: [{ slug: "declared_certificate", title: "Work at height", description: null, achievedAt: null, confirmedByManager: false }],
  education: [{ institutionName: "Trade School", programOrField: null, educationTypeSlug: "vocational", startYear: 2020, endYear: 2022, isCurrent: false }],
  achievements: [{ slug: "award", title: "Best crew", description: null, achievedAt: null, confirmedByManager: false }],
  projects: [],
  recordedHoursBySkill: { roofing: 8 },
  confirmedHoursBySkill: { roofing: 0 },
  confirmedWorkTotals: { entries: 5, days: 4 },
  clientAcceptedEntries: 0,
  recordedHoursTotal: 16,
  recordedHoursConfirmed: 16,
  organizationRecordedHours: null,
  organizationHistory: [],
  professionalExperience: {
    hours: { total: 16, journal: 16, journalConfirmed: 16, organizationDays: 0, organizationPeriods: 0, notCounted: 0, capacityExcess: 0, organizationUnknown: false },
    from: "2031-05-01", to: "2031-05-02", lines: [], organizations: [], roles: [], durationPending: [],
    projects: [{ projectId: PROJECT, projectName: "Harbour roof", hours: 16, listedApartHours: 0, capacityExcessHours: 0, organizationName: "Roof Company", from: null, to: null }],
    ledger: { byState: { actual: 0, reported: 0, estimated: 0, confirmed: 16 }, lines: [] },
  },
  workMilestones: {
    asOfIso: "2031-06-01", yearStartIso: "2031-01-01", last365DaysStartIso: "2030-06-01",
    milestones: [
      { key: "m1", kind: "first_recorded_work", date: "2031-05-01", datePrecision: "day", state: "recorded", organizationId: null, organizationName: null, projectId: null, projectName: null, skillSlug: null, hoursMark: null, confirmedHours: null, evidence: { kind: "journal", day: "2031-05-01" } },
    ],
    unknown: { olderEntries: false, organizationRecords: false, organizations: false, projects: false, skills: false },
  },
  privateDetails: { salaryMinEur: null, salaryMaxEur: null, availabilityStatus: null, availableFrom: null, willingToRelocate: null, hasTransport: null },
  signals: { verifiedSkills: 1, managerConfirmations: 5, journalEntries: 2 },
  proof: [confirmation("2031-05-01"), confirmation(null), confirmation(null), confirmation(null), confirmation(null)],
} as unknown as VerifiedCvData;

async function html(search: Record<string, string>, cv: VerifiedCvData = FULL): Promise<string> {
  state.cv = cv;
  const { default: Page } = await import("@/app/[locale]/cv/page");
  const page = await Page({ params: Promise.resolve({ locale: "en" }), searchParams: Promise.resolve(search) });
  const stream = await renderToReadableStream(
    createElement(NextIntlClientProvider, { locale: "en", messages, onError: () => undefined } as unknown as ComponentProps<typeof NextIntlClientProvider>, page),
  );
  await stream.allReady;
  const out = await new Response(stream).text();
  // For a look at the printed sheet in a real browser.
  if (process.env.CV_PRINT_HTML) writeFileSync(`${process.env.CV_PRINT_HTML}-${Object.values(search).join("-")}.html`, out);
  return out;
}

const VOID = new Set(["area", "base", "br", "col", "hr", "img", "input", "link", "meta", "source", "wbr"]);
type Seen = { paperLinks: string[]; screenLinks: string[]; paper: string };

/** What paper gets: the links and the words no `print:hidden` ancestor removes. */
function onPaper(markup: string): Seen {
  const seen: Seen = { paperLinks: [], screenLinks: [], paper: "" };
  const open: { tag: string; hidden: boolean }[] = [];
  for (const m of markup.matchAll(/<(\/?)([a-zA-Z][\w-]*)((?:"[^"]*"|[^">])*)>|([^<]+)/g)) {
    const hidden = open.at(-1)?.hidden ?? false;
    if (m[4] !== undefined) {
      if (!hidden) seen.paper += m[4];
      continue;
    }
    const tag = m[2]!.toLowerCase();
    if (m[1]) {
      while (open.length > 0 && open.pop()!.tag !== tag);
      continue;
    }
    const classes = (/\sclass="([^"]*)"/.exec(m[3]!)?.[1] ?? "").split(/\s+/);
    const printed = classes.some((c) => /^print:(inline|block|flex|inline-flex|grid|contents)$/.test(c));
    const off = hidden || classes.includes("print:hidden") || (classes.includes("hidden") && !printed);
    const href = /\shref="([^"]*)"/.exec(m[3]!)?.[1];
    if (tag === "a" && href) (off ? seen.screenLinks : seen.paperLinks).push(href);
    if (!VOID.has(tag) && !m[3]!.endsWith("/")) open.push({ tag, hidden: off });
  }
  return seen;
}

describe("the printed CV", () => {
  // The page brings most of the CV with it; loading it is not what is timed.
  beforeAll(async () => {
    await import("@/app/[locale]/cv/page");
  }, 60_000);

  // Every tab of the page, and every template it prints in.
  const views: Record<string, string>[] = [
    ...CV_BLOCKS.map((tab) => ({ tab })),
    ...[...CV_TEMPLATES.map((t) => t.id), CV_PROFILE_TEMPLATE].map((template) => ({ template })),
  ];
  for (const search of views) {
    it(`${JSON.stringify(search)}: no link of the page reaches paper, and every word does`, async () => {
      state.work = workOf({ journalHours: 8, periods: [] });
      const seen = onPaper(await html(search));
      expect(seen.paperLinks).toEqual([]);
      // The Europass sheet links only its controls.
      expect(seen.screenLinks.length).toBeGreaterThan(search.template === "eu" ? 0 : 5);
      if (search.tab === "divisions") expect(seen.screenLinks.join()).toMatch(/dashboard\/journal\?entry=/);
      for (const words of ["Worker One", "Roof Company", "Roofer"]) expect(seen.paper).toContain(words);
      if (search.template === "profile") return;
      for (const words of ["Ten years of roofs.", "Trade School", "Lithuanian", "Work at height", "Best crew"])
        expect(seen.paper, words).toContain(words);
      // Europass has no list of projects.
      if (search.template !== "eu") expect(seen.paper).toContain("Harbour roof");
    });
  }

  it("an undated confirmation opens by its filing day on screen, and that day stays off paper", async () => {
    const seen = onPaper(await html({ tab: "reviews" }));
    const filed = seen.screenLinks.filter((h) => h.includes(`date=${SAVED_DAY}`));
    // Two of the first three under the job, and all four in the register.
    expect(filed).toHaveLength(6);
    expect(seen.paper).not.toContain(SAVED_DAY);
    expect(seen.paper).not.toContain("17 May 2031");
  });
});

type Worked = { readonly journalHours: number; readonly periods: readonly { hours: number; attested: boolean; from: string; to: string }[] };

/** One person's work: an own entry another party confirmed, and periods an
 *  organization recorded about them. */
function workOf(input: Worked) {
  const day = "2031-05-01";
  const metric = (slug: string, n: number | null, text: string | null, unit: string | null) => ({
    metric_slug: slug, value_numeric: n, value_text: text, unit_slug: unit, source: "worker_input", created_at: `${day}T18:00:00Z`,
  });
  return deriveWorkIntelligence({
    entries: input.journalHours > 0
      ? [{
          entryId: "e1", createdAt: `${day}T18:00:00Z`, engagementContextId: JOB, projectId: PROJECT, linkedSkillIds: [],
          metrics: [metric("quantity", input.journalHours, null, "hours"), metric("work_date", null, day, null), metric("parsed_fragment", null, "1|Roof", null), metric("fragment_time", input.journalHours, "1", "hours"), metric("fragment_activity", null, "1|roofer", null)],
          reviewResult: deriveIndependentReviewResult(
            [{ confirmation_scope: { action: "confirm", decision: "approved" }, created_at: "2031-05-20T10:00:00Z", confirmer_role: "manager", confirmer_id: "someone-else" }],
            "person",
          ),
        }]
      : [],
    skills: [],
    todayIso: "2031-06-01",
    focus: "all",
    organizationRecords: [],
    organizationPeriodRecords: input.periods.map((p, i) => ({
      id: `r${i}`, periodStart: p.from, periodEnd: p.to, hours: p.hours, source: "import", organizationId: "org-1", provenance: "source",
      context: {
        project: null, place: { name: `Site ${i}` }, clients: [], otherParties: [], relationshipKind: "employee", activityKind: "work", effective: null, recordedAt: null,
        source: { kind: "csv", supplierRole: "employer", supplierOrganizationId: "org-1", supplierName: "Timber Company", reconstructed: false, label: null },
        proof: { concepts: [], attestedByRole: p.attested ? "employer" : null, contested: false },
        hasDetail: false,
      },
    })) as unknown as WorkIntelligenceOrganizationPeriodRecord[],
  });
}

const historyOf = (input: Worked) => deriveProfessionalExperience({ wi: workOf(input), relationships: [] });

describe("the confirmed hours open the records they are made of", () => {
  const ATTESTED = { hours: 90, attested: true, from: "2030-02-01", to: "2030-03-31" };
  const CASES = [
    { name: "journal only", journalHours: 8, periods: [], figure: 8, sources: ["journal"] },
    { name: "an organization only", journalHours: 0, periods: [ATTESTED], figure: 90, sources: ["organization_period"] },
    {
      name: "journal and organizations, with a record nobody attested",
      journalHours: 8,
      periods: [ATTESTED, { hours: 40, attested: false, from: "2030-05-01", to: "2030-05-31" }],
      figure: 98,
      sources: ["journal", "organization_period"],
    },
  ];
  for (const c of CASES) {
    it(`${c.name}: the rows add up to the figure`, async () => {
      const cv = {
        ...FULL,
        proof: c.journalHours > 0 ? [confirmation("2031-05-01")] : [],
        professionalExperience: historyOf(c),
        organizationHistory: c.periods.map((p, i) => ({
          key: `o${i}`, organizationName: "Timber Company", project: null, place: `Site ${i}`, clients: [], relationshipKind: "employee",
          sourceKind: null, sourceLabel: null, reconstructed: false, dayHours: null, dayRecords: 0, periodHours: p.hours, periodRecords: 1,
          from: p.from, to: p.to, proof: [], attestedByRole: p.attested ? "employer" : null, contested: false,
        })),
      } as unknown as VerifiedCvData;
      const profile = buildAthleteProfile({
        cv: cv as unknown as AthleteCvInput,
        names: { skill: String, profession: String, relationship: String, documentType: String, language: String },
        place: null, portraitUrl: null, todayIso: "2031-06-01", readerIsThePerson: true,
      });
      expect(profile.stats.find((s) => s.key === "confirmed")).toMatchObject({ state: "value", value: c.figure });

      const page = await html({ tab: "reviews" }, cv);
      const register = page.slice(page.indexOf('data-testid="cv-proof"'));
      const rows = [...register.matchAll(/data-testid="cv-confirmed-hours-row" data-source="([^"]+)" data-hours="([^"]+)"/g)];
      expect(rows.map((r) => r[1]).sort()).toEqual(c.sources);
      expect(rows.reduce((sum, r) => sum + Number(r[2]), 0)).toBe(c.figure);
      expect(register).not.toContain("No linked records yet");
      // Each row says whose record it is; the unattested one is not here.
      const list = register.slice(0, register.indexOf("</ul>"));
      expect(list.includes("in organisation records")).toBe(c.sources.includes("organization_period"));
      expect(list.includes("recorded in your work journal")).toBe(c.sources.includes("journal"));
      expect(list).not.toContain("Site 1");
      // The journal row is named by the job and project the CV already knows.
      if (c.journalHours > 0) expect(list).toMatch(/Roof Company[\s\S]*Harbour roof/);
      // An organization's row opens that organization history on this CV.
      expect(list.includes('href="/en/cv?tab=experience#cv-organization-history"')).toBe(c.periods.length > 0);
      if (c.periods.length > 0) expect(page).toContain('id="cv-organization-history"');
      expect(onPaper(page).paperLinks).toEqual([]);
    });
  }

  it("records without a stated time open one by one, on screen only", async () => {
    const experience = historyOf({ journalHours: 8, periods: [] });
    const cv = {
      ...FULL,
      professionalExperience: {
        ...experience,
        durationPending: [{
          key: "p", organizationId: "org-1", organizationName: "Timber Company", periodLabel: null, records: 2, days: 1, from: "2030-01-05", to: "2030-01-05", undated: 1,
          items: [{ id: "a", from: "2030-01-05", to: "2030-01-05", project: "Old quay", place: null }, { id: "b", from: null, to: null, project: null, place: "Site 9" }],
        }],
      },
    } as unknown as VerifiedCvData;
    const page = await html({ tab: "experience" }, cv);
    expect([...page.matchAll(/data-testid="cv-duration-pending-record">([^<]*)</g)].map((m) => m[1])).toEqual(["05/01/2030 · Old quay", "dates not recorded · Site 9"]);
    const seen = onPaper(page);
    expect(seen.paper).toContain("Timber Company recorded 2 work records");
    expect(seen.paper).not.toContain("Old quay");
  });

  it("a long list of records without hours is opened twenty at a time, every record reachable", async () => {
    const items = Array.from({ length: 45 }, (_, i) => ({ id: `r${i}`, from: null, to: null, project: `Quay ${i}`, place: null }));
    const cv = {
      ...FULL,
      professionalExperience: {
        ...historyOf({ journalHours: 8, periods: [] }),
        durationPending: [{ key: "p", organizationId: "org-1", organizationName: "Timber Company", periodLabel: null, records: 45, days: 0, from: null, to: null, undated: 45, items }],
      },
    } as unknown as VerifiedCvData;
    const seen: string[] = [];
    let search: Record<string, string> = { tab: "experience" };
    const rests: (string | undefined)[] = [];
    for (let i = 0; i < 3; i += 1) {
      const page = await html(search, cv);
      const rows = [...page.matchAll(/data-testid="cv-duration-pending-record">([^<]*)</g)].map((m) => m[1].replace(/^.* · /, ""));
      expect(rows.length).toBeLessThanOrEqual(20);
      seen.push(...rows);
      const more = /<a href="([^"]*)"[^>]*data-testid="cv-duration-pending-more"[^>]*>([^<]*)</.exec(page);
      rests.push(more?.[2]);
      if (more) search = Object.fromEntries(new URL(more[1].replaceAll("&amp;", "&"), "https://x.test/en/cv").searchParams);
      expect(onPaper(page).paper).not.toContain("Quay");
    }
    expect(rests).toEqual(["25 more", "5 more", undefined]);
    expect(seen).toEqual(items.map((r) => r.project));
  });

  it("shows a journal-only total without attributing work to an organization", async () => {
    const page = await html({ tab: "experience" });
    const total = page.split('data-testid="cv-professional-experience-total"')[1]?.split("</p>")[0];
    expect(total).toContain('data-total-hours="16"');
    expect(total).toContain('data-journal-hours="16"');
    expect(total).toContain('data-organization-hours="0"');
    expect(total).not.toContain(" 0 h");
  });

  it("opens the whole journal for submitted work without a place, approval or duration", async () => {
    const cv = {
      ...FULL, professionalExperience: null, workHistory: [], recordedHoursTotal: 0,
      recordedHoursConfirmed: 0, journalCoverage: { entriesRead: 1, truncated: false },
      confirmedWorkTotals: null, proof: [], organizationHistory: [],
    } as unknown as VerifiedCvData;
    const page = await html({ tab: "experience" }, cv);
    const door = page.match(/<a [^>]*data-testid="cv-journal-without-hours"[^>]*>[^<]*/)?.[0];
    expect(door).toContain("review=recorded");
    expect(door).toContain("Journal entries: 1");
    expect(page).not.toContain('data-testid="cv-professional-experience-total"');
    expect(page).not.toContain('data-testid="cv-confirmed-work"');
  });

  it("a job whose entries state no hours says its entries, never 0 h", async () => {
    const job = { ...FULL.workHistory[0], recorded: { hours: 0, confirmedHours: 0, entries: 3, from: null, to: null } };
    const cv = {
      ...FULL,
      workHistory: [job, ...FULL.workHistory.slice(1)],
      professionalFacts: { hours: 0, confirmedHours: 0, entries: 3, contexts: 1, firstMonth: "2031-05", lastMonth: "2031-05", topSkills: [], outputs: [] },
    } as unknown as VerifiedCvData;
    const page = (await html({ tab: "experience" }, cv)) + (await html({ tab: "overview" }, cv));
    expect(page).toContain("Journal entries: 3");
    expect(page).toContain("Journal entries: 3 (2031-05).");
    expect([...page.matchAll(/>([^<]+)</g)].map((m) => m[1]).join("")).not.toMatch(/(^|[^\d.,])0 h\b/);
  });

  it("each part of the hours breakdown opens the records it is made of", async () => {
    const input = { journalHours: 8, periods: [ATTESTED, { hours: 40, attested: false, from: "2030-05-01", to: "2030-05-31" }] };
    const cv = {
      ...FULL, professionalExperience: historyOf(input),
      organizationHistory: [{
        key: "o", organizationName: "Timber Company", project: null, place: null, clients: [], relationshipKind: null, sourceKind: null, sourceLabel: null,
        reconstructed: false, dayHours: null, dayRecords: 0, periodHours: 130, periodRecords: 2, from: null, to: null, proof: [], attestedByRole: null, contested: false,
      }],
    } as unknown as VerifiedCvData;
    const page = await html({ tab: "overview" }, cv);
    const states = page.slice(page.indexOf('data-testid="cv-evidence-legend"')).split("data-evidence-state=").slice(1);
    const recordsOf = (state: string) =>
      (states.find((s) => s.startsWith(`"${state}"`)) ?? "").split('data-testid="cv-evidence-record"').slice(1)
        .map((r) => ({ href: /href="([^"]*)"/.exec(r)?.[1]?.replaceAll("&amp;", "&"), hours: Number(/>([\d.]+) h</.exec(r)?.[1]) }));
    const organization = "/en/cv?tab=experience#cv-organization-history";
    expect(recordsOf("reported")).toEqual([{ href: organization, hours: 40 }]);
    expect(recordsOf("confirmed")).toEqual([
      // The person's own entries: this job, this project, confirmed, up to the last day the figure counts.
      { href: `/en/dashboard/journal?review=confirmed&to=2031-06-02&job=${JOB}&project=${PROJECT}#journal-focused-records`, hours: 8 },
      { href: organization, hours: 90 },
    ]);
    expect(onPaper(page).paperLinks).toEqual([]);
  });

  it("with nothing confirmed the register says so", async () => {
    const cv = { ...FULL, proof: [], professionalExperience: historyOf({ journalHours: 0, periods: [{ ...ATTESTED, attested: false }] }) } as VerifiedCvData;
    const page = await html({ tab: "reviews" }, cv);
    expect(page).toContain("No linked records yet");
    expect(page).not.toContain('data-testid="cv-confirmed-hours"');
  });
});
