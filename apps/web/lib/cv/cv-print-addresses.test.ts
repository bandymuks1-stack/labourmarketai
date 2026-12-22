import { createElement, type ComponentProps, type ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import { NextIntlClientProvider, createTranslator, type AbstractIntlMessages } from "next-intl";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";

import type { VerifiedCvData } from "@/lib/cv-export/verified-cv";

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

const state = vi.hoisted(() => ({ cv: null as unknown }));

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
    ledger: { byState: { actual: 0, reported: 0, estimated: 0, confirmed: 16 } },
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

async function html(search: Record<string, string>): Promise<string> {
  state.cv = FULL;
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

  for (const search of [{ tab: "experience" }, { tab: "reviews" }, { tab: "documents" }, { template: "compact" }, { template: "profile" }] as Record<string, string>[]) {
    it(`${JSON.stringify(search)}: no link of the page reaches paper, and every word does`, async () => {
      const seen = onPaper(await html(search));
      expect(seen.paperLinks).toEqual([]);
      expect(seen.screenLinks.length).toBeGreaterThan(5);
      for (const words of ["Worker One", "Roof Company", "Roofer"]) expect(seen.paper).toContain(words);
      if (search.template === "profile") return;
      for (const words of ["Ten years of roofs.", "Trade School", "Lietuvių", "Work at height", "Best crew", "Harbour roof"])
        expect(seen.paper, words).toContain(words);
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
