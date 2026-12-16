/**
 * "Your opportunities" in NAMES — RENDER proof (owner priority 2026-12-14).
 * The real async server view, rendered to static markup with the REAL message
 * catalogs of every active locale and the loaders mocked, fed by the pure
 * models' own outputs. No database.
 *
 * Pinned here:
 *   - the region names the concrete opportunities, the person's matching
 *     skills and the one step that opens more — in every active locale, with
 *     no raw key and no missing message;
 *   - an external ad is never named without its source attribution;
 *   - the step opens the EXISTING doors (the assistant's work-log flow with
 *     its confirm, the profile's skills, the Living CV);
 *   - no gold: the home keeps its ONE primary action;
 *   - the band-count reading and its test ids are unchanged, and an empty
 *     answer is still left out ("Tuščia = tvarkinga").
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { activeLocales } from "@/lib/i18n/config";
import type { OpportunitiesResultView } from "@/lib/marketplace/worker-opportunities-contract";
import { deriveTodayOpportunity } from "@/lib/today/today-model";

import { deriveOutside } from "./home-state";
import { deriveOpportunityFocus } from "./opportunity-focus";
import { deriveSkillLearning, type SkillLearning } from "./skill-learning";

const state = vi.hoisted(() => ({ locale: "en" }));

const WEB = join(__dirname, "..", "..");
const json = (rel: string) => JSON.parse(readFileSync(join(WEB, "messages", rel), "utf8")) as Record<string, unknown>;
const optional = (rel: string) => (existsSync(join(WEB, "messages", rel)) ? json(rel) : {});
const catalogs: Record<string, Record<string, unknown>> = {};
const catalog = (loc: string) =>
  (catalogs[loc] ??= {
    ...json(`${loc}.json`),
    skillNames: optional(`${loc}/skill-names.json`),
    labourMarket: optional(`${loc}/labour-market.json`),
    professions: optional(`${loc}/professions.json`),
  });

const lookup = (loc: string, path: string): unknown =>
  path.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], catalog(loc));

/** A `getTranslations`-shaped translator over the REAL catalog subtree; a
 *  missing key renders a VISIBLE marker. ICU plural → its first branch. */
function scoped(loc: string, ns: string) {
  const t = (key: string, values: Record<string, unknown> = {}) => {
    const v = lookup(loc, `${ns}.${key}`);
    if (typeof v !== "string") return `MISSING:${ns}.${key}`;
    return v
      .replace(/\{(\w+), plural,[^{]*\{([^}]*)\}[\s\S]*?\}\s*\}/g, (_, name: string, branch: string) =>
        branch.replace(/#/g, String(values[name] ?? "")),
      )
      .replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? ""));
  };
  t.has = (key: string) => typeof lookup(loc, `${ns}.${key}`) === "string";
  return t;
}

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/components/app/verify-email-prompt", () => ({ VerifyEmailPrompt: () => null }));
// The canonical interest control renders for real; only its server actions
// (the write itself, guard-pinned elsewhere) are stood in for.
vi.mock("@/lib/opportunities/interest-actions", () => ({
  expressInterestAction: vi.fn(),
  withdrawInterestAction: vi.fn(),
}));
vi.mock("@/lib/opportunities/contact-employer", () => ({ contactEmployerAction: vi.fn() }));
vi.mock("next-intl/server", () => ({
  getTranslations: vi.fn(async (ns: string) => scoped(state.locale, ns)),
}));
vi.mock("@/lib/i18n/navigation", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: unknown }) =>
    createElement("a", { href, ...rest }, children as never),
}));
vi.mock("@/lib/home/home-server", () => ({
  loadHomeWaiting: vi.fn(),
  loadHomeRunning: vi.fn(),
  loadHomeRecord: vi.fn(),
  loadHomeBecause: vi.fn(),
  loadHomeOutside: vi.fn(),
}));

import { HomeOutsideView } from "@/components/app/home/home-regions";

const html = (el: ReactElement | null) => (el ? renderToStaticMarkup(el) : "");

type ReadyView = Extract<OpportunitiesResultView, { kind: "ready" }>;

const VIEW = {
  kind: "ready",
  matches: [
    {
      requestId: "11111111-1111-4111-8111-111111111111",
      roleSlug: null,
      country: "LT",
      locationLabel: "Vilnius",
      startPeriod: null,
      basis: { matchedTotal: 2, needTotal: 3, matchedConfirmed: 1 },
      salary: "unknown",
      matchedSkillSlugs: ["focus-skill-a", "focus-skill-b"],
      missingSkillSlugs: ["focus-skill-missing"],
      needSkillsUnconfirmed: false,
      isNew: true,
      companyName: "Example Build",
      fitStatus: "possible",
      interestStatus: null,
    },
    {
      requestId: "22222222-2222-4222-8222-222222222222",
      roleSlug: null,
      country: null,
      locationLabel: null,
      startPeriod: null,
      basis: { matchedTotal: 1, needTotal: 2, matchedConfirmed: 0 },
      salary: "unknown",
      matchedSkillSlugs: ["focus-skill-a"],
      missingSkillSlugs: ["focus-skill-missing"],
      needSkillsUnconfirmed: true,
      isNew: false,
      companyName: null,
      fitStatus: "weak",
      interestStatus: null,
    },
  ],
  totalRecommendable: 2,
  newCount: 1,
  seenDegraded: false,
  interestLabels: null,
  external: [
    {
      key: "src:ad-1",
      title: "Public ad title",
      employerName: "Ad Employer",
      city: "Kaunas",
      country: "LT",
      publishedAt: "2026-12-01",
      originalUrl: "https://example.invalid/ad-1",
      attributionText: "ATTRIBUTION-LINE",
      fitStatus: "insufficient_data",
      band: "not_assessed",
      gapCodes: [],
      missingDataCodes: [],
    },
  ],
  totalExternal: 1,
} as unknown as ReadyView;

const region = () => deriveOutside(deriveTodayOpportunity(VIEW), deriveOpportunityFocus(VIEW));

beforeEach(() => {
  state.locale = "en";
});

describe("the opportunity region names what is open for the person now", () => {
  for (const locale of activeLocales) {
    it(`${locale}: rows, strengths and the unlock step, with no missing message`, async () => {
      state.locale = locale;
      const out = html(await HomeOutsideView({ outside: region(), locale }));
      expect(out, locale).not.toContain("MISSING:");
      for (const id of [
        "today-opportunity",
        "today-opportunity-line",
        "today-opportunity-open",
        "home-opportunity-focus",
        "home-opportunity-named",
        "home-opportunity-row-match",
        "home-opportunity-row-external",
        "home-opportunity-attribution",
        "home-opportunity-strengths",
        "home-opportunity-cv",
        "home-opportunity-unlock",
        "home-opportunity-unlock-log",
        "home-opportunity-unlock-profile",
      ]) {
        expect(out, `${locale} ${id}`).toContain(`data-testid="${id}"`);
      }
      // Who is hiring and the place are named; the ad carries its source.
      expect(out).toContain("Example Build");
      expect(out).toContain("Public ad title");
      expect(out).toContain("ATTRIBUTION-LINE");
      // The step names the skill and the real count (2 of the shown matches).
      expect(out).toContain('data-skill="focus-skill-missing"');
      expect(out).toMatch(/focus-skill-missing[^<]*2|2[^<]*focus-skill-missing/);
      // The doors are the existing ones.
      expect(out).toContain('href="/dashboard?intent=log-work"');
      expect(out).toContain('href="/dashboard/profile?tab=skills#capabilities"');
      expect(out).toContain('href="/cv"');
      expect(out).toContain('href="/dashboard/opportunities?view=all#opp-11111111-1111-4111-8111-111111111111"');
      // No gold: the home's one primary action is the work card's.
      expect(out).not.toContain("bg-gradient-cta");
    });
  }

  it("the band reading stays, and an empty answer is still left out", async () => {
    const out = html(await HomeOutsideView({ outside: region(), locale: "en" }));
    expect(out).toContain('data-testid="home-opportunity-bar"');
    expect(await HomeOutsideView({ outside: deriveOutside({ kind: "none" }, deriveOpportunityFocus(VIEW)) })).toBeNull();
  });

  it("without names the region renders exactly the band reading (no focus block)", async () => {
    const out = html(await HomeOutsideView({ outside: deriveOutside(deriveTodayOpportunity(VIEW)) }));
    expect(out).toContain('data-testid="today-opportunity-line"');
    expect(out).not.toContain('data-testid="home-opportunity-focus"');
  });

  it("every new message exists in all twelve catalogs with the English arguments", () => {
    const keys = [
      "namedTitle",
      "newMark",
      "matchBasis",
      "strengthsTitle",
      "cvLink",
      "unlockTitle",
      "unlock",
      "unlockAssistNote",
      "unlockLogWork",
      "unlockProfile",
    ];
    for (const loc of ["lt", "en", "ru", "uk", "pl", "de", "nl", "sv", "da", "no", "et", "lv"]) {
      for (const key of keys) {
        const v = lookup(loc, `homeRegions.outside.${key}`);
        expect(typeof v, `${loc} ${key}`).toBe("string");
        if (loc !== "en") expect(v, `${loc} ${key} must be translated`).not.toBe(lookup("en", `homeRegions.outside.${key}`));
      }
    }
  });
});

/**
 * "LEARNING GROUPS FOR THE NEXT SKILL" (growth → learning → earning, #4040): the next
 * missing skill is joined to the learning groups an institution opened, and
 * each group opens the EXISTING join request on the profile. No group → said
 * plainly; a failed read → named, never "no groups".
 */
describe("the next missing skill says where the person can learn it", () => {
  const withLearn = (learn: SkillLearning | null) => {
    const r = region();
    if (r.kind !== "known" || !r.focus?.unlock) throw new Error("fixture must carry an unlock step");
    return { ...r, focus: { ...r.focus, unlock: { ...r.focus.unlock, learn } } };
  };
  const GROUPS = deriveSkillLearning(
    "tig-welding",
    {
      status: "ok",
      cohorts: [1, 2, 3].map((n) => ({
        cohortId: `c${n}`,
        cohortName: `Spring group ${n}`,
        programName: `Welding programme ${n}`,
        institutionName: "Example School",
        targetProfessionSlug: "welder",
        startsOn: "2027-02-01",
        endsOn: null,
        open: n !== 2,
        myStatus: n === 2 ? ("requested" as const) : ("none" as const),
      })),
    },
  );

  for (const locale of activeLocales) {
    it(`${locale}: open groups with a link to the existing join request, with no missing message`, async () => {
      state.locale = locale;
      const out = html(await HomeOutsideView({ outside: withLearn(GROUPS), locale }));
      expect(out, locale).not.toContain("MISSING:");
      expect(out).toContain('data-testid="home-skill-learning"');
      expect(out).toContain('data-state="groups"');
      expect(out).toContain("Welding programme 1");
      expect(out).toContain("Example School");
      expect(out).toContain('href="/dashboard/profile?joinCohort=c1#learner-cohort-c1"');
      // Two named, the third one link away on the profile.
      expect(out).not.toContain("Welding programme 3");
      expect(out).toContain('href="/dashboard/profile#learner-cohort-join"');
      // No gold: the home's one primary action stays the work card's.
      expect(out).not.toContain("bg-gradient-cta");
    });

    it(`${locale}: no group and an unreadable list are both said plainly`, async () => {
      state.locale = locale;
      const none = html(await HomeOutsideView({ outside: withLearn({ kind: "none" }), locale }));
      expect(none, locale).not.toContain("MISSING:");
      expect(none).toContain('data-testid="home-skill-learning-none"');
      // The journal route stays offered beside it.
      expect(none).toContain('href="/dashboard?intent=log-work"');
      const unknown = html(await HomeOutsideView({ outside: withLearn({ kind: "unknown" }), locale }));
      expect(unknown, locale).not.toContain("MISSING:");
      expect(unknown).toContain('data-testid="home-skill-learning-unknown"');
    });
  }

  it("without a learning read the unlock step is unchanged", async () => {
    const out = html(await HomeOutsideView({ outside: region(), locale: "en" }));
    expect(out).toContain('data-testid="home-opportunity-unlock"');
    expect(out).not.toContain('data-testid="home-skill-learning"');
  });

  it("every learning message exists in all twelve catalogs and is translated", () => {
    const keys = ["learnTitle", "learnBasis", "learnPrepares", "learnStarts", "learnAsk", "learnRequested", "learnAll", "learnNone", "learnUnknown"];
    for (const loc of ["lt", "en", "ru", "uk", "pl", "de", "nl", "sv", "da", "no", "et", "lv"]) {
      for (const key of keys) {
        const v = lookup(loc, `homeRegions.outside.${key}`);
        expect(typeof v, `${loc} ${key}`).toBe("string");
        if (loc !== "en") expect(v, `${loc} ${key} must be translated`).not.toBe(lookup("en", `homeRegions.outside.${key}`));
      }
    }
  });
});

/**
 * ONE TAP FROM THE HOME (person lane, 2026-12-14): a named platform match
 * carries the SAME canonical `WorkerInterestButton` the board renders, with
 * the copy the reader resolved (`opportunities.interest.*`) and the person's
 * real status. External ads never get it; without the interest store the row
 * stays a plain link.
 */
describe("a named match can be answered in one tap from the home", () => {
  const bag = (loc: string) => {
    const t = scoped(loc, "opportunities.interest");
    return {
      express: t("express"),
      sent: t("sent"),
      reviewed: t("reviewed"),
      contacted: t("contacted"),
      withdraw: t("withdraw"),
      internalNote: t("internalNote"),
      identityConsent: t("identityConsent"),
      error: t("error"),
      contactedLink: t("contactedLink"),
      contactEmployer: t("contactEmployer"),
      contactError: t("contactError"),
    };
  };
  const withInterest = (loc: string, statuses: (string | null)[]) => {
    const view = {
      ...VIEW,
      interestLabels: bag(loc),
      matches: VIEW.matches.map((m, i) => ({ ...m, interestStatus: statuses[i] ?? null })),
    } as unknown as ReadyView;
    return deriveOutside(deriveTodayOpportunity(view), deriveOpportunityFocus(view));
  };

  for (const locale of activeLocales) {
    it(`${locale}: each named match offers the canonical interest control, with no missing message`, async () => {
      state.locale = locale;
      const out = html(await HomeOutsideView({ outside: withInterest(locale, [null, "interested"]), locale }));
      expect(out, locale).not.toContain("MISSING:");
      // Two named matches → two controls; the external ad gets none.
      expect(out.match(/data-testid="home-opportunity-interest"/g)).toHaveLength(2);
      expect(out).toContain('data-testid="interest-11111111-1111-4111-8111-111111111111"');
      expect(out).toContain('data-testid="interest-22222222-2222-4222-8222-222222222222"');
      // The first is not answered yet: one tap to express interest.
      expect(out).toContain('data-testid="interest-express"');
      // The second was already sent: shown as sent, with withdraw and the thread door.
      expect(out).toContain('data-testid="interest-sent"');
      expect(out).toContain('data-testid="interest-withdraw"');
      // The honest scope lines travel with the control.
      expect(out).toContain('data-testid="interest-identity-consent"');
      const note = bag(locale).internalNote;
      expect(note.trim()).not.toBe("");
      const renderedNote = renderToStaticMarkup(createElement("p", { "data-testid": "interest-internal-note" }, note));
      expect(out).toContain(renderedNote.slice("<p ".length));
      // No gold: the home's one primary action stays the work card's.
      expect(out).not.toContain("bg-gradient-cta");
    });
  }

  it("without the interest store the named rows stay links and no control is drawn", async () => {
    const out = html(await HomeOutsideView({ outside: region(), locale: "en" }));
    expect(out).toContain('data-testid="home-opportunity-row-match"');
    expect(out).not.toContain('data-testid="home-opportunity-interest"');
  });

  it("without a locale no control is drawn (its action needs the person's language)", async () => {
    const out = html(await HomeOutsideView({ outside: withInterest("en", [null, null]) }));
    expect(out).not.toContain('data-testid="home-opportunity-interest"');
  });
});
