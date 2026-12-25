import { describe, expect, it } from "vitest";

import type { OpportunitiesResultView } from "@/lib/marketplace/worker-opportunities-contract";

import {
  HOME_OPPORTUNITIES_NAMED,
  HOME_STRENGTHS_NAMED,
  LOG_WORK_HREF,
  OPPORTUNITY_BOARD_HREF,
  PROFILE_SKILLS_HREF,
  deriveOpportunityFocus,
  opportunityBoardHref,
} from "./opportunity-focus";
import { deriveOutside } from "./home-state";
import { deriveTodayOpportunity } from "@/lib/today/today-model";

/**
 * The opportunity region in NAMES — behaviour over the reader's own rows.
 * Pinned: nothing is invented (no rows → no focus), the reader's order is
 * kept, an incompatible match is never offered as a step, the unlock skill is
 * the requirement most often missing in the SHOWN matches with the count it
 * really has, and the step goes through the existing prepare/confirm doors.
 */

type ReadyView = Extract<OpportunitiesResultView, { kind: "ready" }>;
type MatchRow = ReadyView["matches"][number];
type ExternalRow = ReadyView["external"][number];

const match = (requestId: string, over: Partial<MatchRow> = {}): MatchRow =>
  ({
    requestId,
    roleSlug: "plasterer",
    country: "LT",
    locationLabel: "Vilnius",
    startPeriod: null,
    basis: { matchedTotal: 2, needTotal: 3, matchedConfirmed: 1 },
    salary: "unknown",
    matchedSkillSlugs: [],
    missingSkillSlugs: [],
    needSkillsUnconfirmed: false,
    isNew: false,
    companyName: null,
    fitStatus: "possible",
    interestStatus: null,
    ...over,
  }) as MatchRow;

const external = (key: string, over: Partial<ExternalRow> = {}): ExternalRow =>
  ({
    key,
    title: `Ad ${key}`,
    employerName: null,
    city: null,
    country: "LT",
    publishedAt: "2026-12-01",
    originalUrl: null,
    attributionText: "Source: public register",
    fitStatus: "insufficient_data",
    band: "not_assessed",
    gapCodes: [],
    missingDataCodes: [],
    ...over,
  }) as ExternalRow;

const ready = (input: Partial<ReadyView>): OpportunitiesResultView =>
  ({
    kind: "ready",
    matches: [],
    totalRecommendable: 0,
    newCount: 0,
    seenDegraded: false,
    interestLabels: null,
    external: [],
    totalExternal: 0,
    ...input,
  }) as OpportunitiesResultView;

describe("no rows, no names — nothing is invented", () => {
  it("a failed, absent, unavailable or empty read has no focus", () => {
    expect(deriveOpportunityFocus(null)).toBeNull();
    expect(deriveOpportunityFocus({ kind: "no-worker" })).toBeNull();
    expect(deriveOpportunityFocus({ kind: "unavailable" })).toBeNull();
    expect(deriveOpportunityFocus(ready({}))).toBeNull();
  });

  it("only incompatible rows: nothing to act on, so no focus", () => {
    expect(deriveOpportunityFocus(ready({ external: [external("x1", { band: "conflict" })] }))).toBeNull();
  });
});

describe("named rows keep the reader's own order and cap", () => {
  it("platform matches first (ranked by the engine), then external ads with their attribution", () => {
    const focus = deriveOpportunityFocus(
      ready({
        matches: [match("r1", { fitStatus: "strong", isNew: true }), match("r2")],
        external: [external("x1"), external("x2")],
      }),
    );
    expect(focus?.rows).toHaveLength(HOME_OPPORTUNITIES_NAMED);
    expect(focus?.rows.map((r) => r.key)).toEqual(["m:r1", "m:r2", "x:x1"]);
    const [first, , third] = focus!.rows;
    expect(first).toMatchObject({ kind: "match", band: "strong", matched: 2, need: 3, isNew: true, href: opportunityBoardHref("r1") });
    expect(third).toMatchObject({ kind: "external", attributionText: "Source: public register", href: OPPORTUNITY_BOARD_HREF });
  });

  it("a match row opens the board AT that row", () => {
    expect(opportunityBoardHref("abc")).toBe("/dashboard/opportunities?view=all#opp-abc");
  });
});

describe("strengths — the person's own skills the matches ask for", () => {
  it("most-asked first, ties in the reader's order, capped", () => {
    const focus = deriveOpportunityFocus(
      ready({
        matches: [
          match("r1", { matchedSkillSlugs: ["tiling", "plastering"] }),
          match("r2", { matchedSkillSlugs: ["plastering", "painting", "plastering"] }),
          match("r3", { matchedSkillSlugs: ["drywall", "painting"] }),
          match("r4", { matchedSkillSlugs: ["screed"] }),
        ],
      }),
    );
    expect(focus?.strengths).toEqual(["plastering", "painting", "tiling"]);
    expect(focus?.strengths.length).toBeLessThanOrEqual(HOME_STRENGTHS_NAMED);
  });
});

describe("the unlock step — the requirement most often missing", () => {
  it("names the skill with the count it really has over the shown matches", () => {
    const focus = deriveOpportunityFocus(
      ready({
        matches: [
          match("r1", { missingSkillSlugs: ["welding"] }),
          match("r2", { missingSkillSlugs: ["forklift", "welding"] }),
          match("r3", { missingSkillSlugs: ["forklift"] }),
          match("r4", { missingSkillSlugs: ["welding"] }),
        ],
      }),
    );
    expect(focus?.unlock).toEqual({
      skillSlug: "welding",
      opens: 3,
      of: 4,
      logWorkHref: LOG_WORK_HREF,
      profileHref: PROFILE_SKILLS_HREF,
    });
  });

  it("a tie goes to the skill the best-ranked match lists first", () => {
    const focus = deriveOpportunityFocus(
      ready({
        matches: [match("r1", { missingSkillSlugs: ["forklift"] }), match("r2", { missingSkillSlugs: ["welding"] })],
      }),
    );
    expect(focus?.unlock?.skillSlug).toBe("forklift");
    expect(focus?.unlock?.opens).toBe(1);
  });

  it("an incompatible ad is not named, and only platform matches (with a skill basis) propose a step", () => {
    const focus = deriveOpportunityFocus(
      ready({
        matches: [match("r1", { missingSkillSlugs: ["forklift"] })],
        external: [external("x1", { band: "conflict" }), external("x2", { band: "possible" })],
      }),
    );
    expect(focus?.rows.map((r) => r.key)).toEqual(["m:r1", "x:x2"]);
    expect(focus?.unlock).toMatchObject({ skillSlug: "forklift", opens: 1, of: 1 });
  });

  it("nothing missing → no step (never a made-up suggestion)", () => {
    const focus = deriveOpportunityFocus(ready({ matches: [match("r1", { matchedSkillSlugs: ["tiling"] })] }));
    expect(focus?.unlock).toBeNull();
  });

  it("the step goes through EXISTING doors: the assistant's work-log flow and the profile's skills", () => {
    expect(LOG_WORK_HREF).toBe("/dashboard?intent=log-work");
    expect(PROFILE_SKILLS_HREF).toBe("/dashboard/profile?tab=skills#capabilities");
  });
});

describe("the region carries the names only beside its band reading", () => {
  it("bands + focus → focus kept; any other answer drops it", () => {
    const view = ready({ matches: [match("r1", { missingSkillSlugs: ["welding"] })] });
    const focus = deriveOpportunityFocus(view);
    const region = deriveOutside(deriveTodayOpportunity(view), focus);
    expect(region.kind === "known" && region.focus).toEqual(focus);
    const unavailable = deriveOutside({ kind: "unavailable" }, focus);
    expect(unavailable.kind === "known" && unavailable.focus).toBeFalsy();
    expect(deriveOutside({ kind: "unknown" }, focus)).toEqual({ kind: "unknown" });
  });
});

describe("one tap from the home — the canonical interest control's inputs", () => {
  const LABELS = {
    express: "I'm interested",
    sent: "Interest sent",
    reviewed: "Reviewed",
    contacted: "Contacted",
    withdraw: "Withdraw",
    internalNote: "Internal signal only",
    identityConsent: "The employer sees your name",
    error: "Could not save",
    contactedLink: "Open messages",
    contactEmployer: "Write to the employer",
    contactError: "Could not open",
  };

  it("a named match carries the person's OWN interest status from the reader, never guessed", () => {
    const focus = deriveOpportunityFocus(
      ready({
        interestLabels: LABELS,
        matches: [match("r1", { interestStatus: "interested" }), match("r2")],
      }),
    );
    const rows = focus?.rows ?? [];
    expect(rows.map((r) => (r.kind === "match" ? r.interestStatus : "x"))).toEqual(["interested", null]);
    expect(focus?.interest).toBe(LABELS);
  });

  it("no interest store (labels null) → no button input; the row stays a link", () => {
    const focus = deriveOpportunityFocus(ready({ matches: [match("r1")] }));
    expect(focus?.interest).toBeNull();
  });

  it("only external ads named → no button input (an ad's route is the board and its publisher)", () => {
    const focus = deriveOpportunityFocus(ready({ interestLabels: LABELS, external: [external("x1")] }));
    expect(focus?.rows.every((r) => r.kind === "external")).toBe(true);
    expect(focus?.interest).toBeNull();
  });
});
