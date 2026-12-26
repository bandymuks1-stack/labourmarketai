import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * CV-15 / G-7 — THE CARD READS THE ONE HISTORY (decision 0025).
 *
 * `getOwnWorkHistory` used to run its own `engagement_contexts` query: 20
 * rows, `manager` left out. A director, or a person with more than 20
 * engagements, then had one history on the profile card and another in Work
 * in Numbers. These tests run the REAL decision-0025 reader against a fake
 * client that honours the query's own relationship filter and limit, so the
 * old query would fail them, and compare the card to what Work in Numbers
 * reads (`readOwnExperienceRelationships`).
 */

const USER = "00000000-0000-4000-8000-000000000001";
const LED_ORG = "00000000-0000-4000-8000-0000000000aa";

type Row = Record<string, unknown>;
let engagementRows: Row[] = [];
let failEngagementRead = false;
let leadershipRows: Row[] = [];
let leadershipFails = false;
let failAfterPage = false;
let repeatFirstPage = false;
let apiLimit = 1000;
const periodBatches: number[] = [];
let rosterRows: Row[] = [];

function query(table: string) {
  const state: { inList?: string[]; limit?: number; from?: number } = {};
  const builder = {
    select: () => builder,
    eq: () => builder,
    order: () => builder,
    in: (col: string, list: string[]) => {
      if (col === "relationship_slug") state.inList = list;
      return builder;
    },
    range: (from: number, to: number) => {
      state.from = from;
      state.limit = to - from + 1;
      return builder;
    },
    limit: (n: number) => {
      state.limit = n;
      return builder;
    },
    then: (resolve: (v: { data: Row[] | null; error: { code: string } | null }) => unknown) => {
      if (table === "organization_people") return resolve({ data: rosterRows, error: null });
      if (table !== "engagement_contexts") return resolve({ data: [], error: null });
      if (failEngagementRead) return resolve({ data: null, error: { code: "XX000" } });
      let rows = engagementRows;
      if (state.inList) rows = rows.filter((r) => state.inList!.includes(r.relationship_slug as string));
      if (state.from) rows = rows.slice(state.from);
      if (state.limit !== undefined) rows = rows.slice(0, state.limit);
      return resolve({ data: rows, error: null });
    },
  };
  return builder;
}

const fakeClient = {
  auth: { getUser: async () => ({ data: { user: { id: USER } } }) },
  from: (table: string) => query(table),
  rpc(fn: string, args: { p_org_ids?: string[] }) {
    if (fn !== "my_leadership_history_v1") {
      if (args.p_org_ids) {
        periodBatches.push(args.p_org_ids.length);
        return {
          order() { return this; },
          range() { return Promise.resolve({ data: [], count: 0, error: null }); },
        };
      }
      return Promise.resolve({ data: [], error: null });
    }
    let size = 0;
    function page(cursor = "") {
      if (leadershipFails || (failAfterPage && cursor)) {
        return { data: null, error: { code: "PGRST202" } };
      }
      const all = leadershipRows
        .map((r, i) => ({ ...r, episode_id: i.toString(16).padStart(64, "0") }))
        .filter((r) => repeatFirstPage || r.episode_id > cursor);
      return { data: all.slice(0, Math.min(size, apiLimit)), count: all.length, error: null };
    }
    return {
      order(key: string, options: { ascending: boolean }) {
        if (key !== "episode_id" || !options.ascending) throw new Error("unstable cursor");
        return this;
      },
      limit(n: number) {
        size = n;
        return this;
      },
      gt(key: string, cursor: string) {
        if (key !== "episode_id") throw new Error("wrong cursor");
        return Promise.resolve(page(cursor));
      },
      then(resolve: (result: ReturnType<typeof page>) => unknown) {
        return resolve(page());
      },
    };
  },
};

vi.mock("react", async (orig) => ({
  ...(await orig<typeof import("react")>()),
  cache: <T,>(fn: T) => fn,
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeClient }));
vi.mock("@/lib/organization-evidence/my-organizations-read", () => ({
  readMyLedOrganizations: async () => ({
    kind: "ok",
    // A leader with no engagement row of that relationship: a role of its own.
    organizations: [{ organizationId: LED_ORG, relationship: "owner", name: "Led Org", periods: [] }],
  }),
}));

function engagement(i: number, slug: string): Row {
  const month = String((i % 12) + 1).padStart(2, "0");
  return {
    id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    relationship_slug: slug,
    title: `Role ${i}`,
    organization_id: `10000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    status: "ended",
    started_at: `${2000 + i}-${month}-01`,
    ended_at: `${2000 + i}-12-31`,
    country_code: "LT",
    organizations: { display_name: `Org ${i}`, legal_name: null },
  };
}

async function load() {
  const { getOwnWorkHistory } = await import("./work-history");
  const { readOwnExperienceRelationships } = await import("@/lib/journal/professional-experience-read");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const relationships = await readOwnExperienceRelationships(fakeClient as any, USER);
  const card = await getOwnWorkHistory();
  return { relationships, card };
}

beforeEach(() => {
  failEngagementRead = false;
  engagementRows = [];
  leadershipRows = [];
  leadershipFails = false;
  failAfterPage = false;
  repeatFirstPage = false;
  apiLimit = 1000;
  periodBatches.length = 0;
  rosterRows = [];
});

describe("leadership stays in the history when the access ends (OI-155)", () => {
  const OLD_ORG = "30000000-0000-4000-8000-000000000003";
  const row = (organization_id: string, relationship: string, started_on: string | null, ended_on: string | null, display_name = "Old Org") => ({
    organization_id,
    display_name,
    legal_name: null,
    relationship,
    started_on,
    ended_on,
  });

  it("an ended role is listed with its period, not as current; the same role held twice is two entries", async () => {
    leadershipRows = [
      row(OLD_ORG, "manager", "2025-03-01", "2025-09-30"),
      row(OLD_ORG, "manager", null, "2024-01-31"),
    ];
    const { relationships, card } = await load();
    const ended = (relationships ?? []).filter((r) => r.organizationId === OLD_ORG);
    expect(ended).toHaveLength(2);
    expect(ended[0]).toMatchObject({
      organizationName: "Old Org",
      relationship: "manager",
      startedAt: "2025-03-01",
      endedAt: "2025-09-30",
      current: false,
      source: "membership",
    });
    // an unknown start stays unknown
    expect(ended[1]).toMatchObject({ startedAt: null, endedAt: "2024-01-31" });
    if (card.status !== "ok") throw new Error("card read failed");
    expect(new Set(card.entries.map((e) => e.id)).size).toBe(card.entries.length);
  });

  it("a changed role: the earlier one ended, the present one says since when", async () => {
    leadershipRows = [
      row(LED_ORG, "owner", "2026-02-01", null, "Led Org"),
      row(LED_ORG, "manager", "2025-05-01", "2026-02-01", "Led Org"),
    ];
    const { relationships } = await load();
    const led = (relationships ?? []).filter((r) => r.organizationId === LED_ORG);
    expect(led.map((r) => [r.relationship, r.startedAt, r.endedAt, r.current])).toEqual([
      ["owner", "2026-02-01", null, true],
      ["manager", "2025-05-01", "2026-02-01", false],
    ]);
  });

  it("access beside a recorded engagement is not a role, ended or not; a recorded manager is not said twice", async () => {
    engagementRows = [
      { ...engagement(1, "consultant"), started_at: "2024-01-01", ended_at: null, status: "active" },
      { ...engagement(2, "manager"), started_at: null, ended_at: null },
    ];
    leadershipRows = [
      row(engagementRows[0]!.organization_id as string, "manager", "2025-01-01", "2025-06-01"),
      row(engagementRows[1]!.organization_id as string, "manager", "2025-01-01", "2025-06-01"),
      row(engagementRows[0]!.organization_id as string, "owner", null, "2025-07-01"),
    ];
    const { relationships } = await load();
    const added = (relationships ?? []).filter((r) => r.source === "membership" && r.organizationId !== LED_ORG);
    expect(added.map((r) => r.relationship)).toEqual(["owner"]);
  });

  it("an engagement of another time does not take an earlier leadership out", async () => {
    engagementRows = [
      { ...engagement(1, "manager"), organization_id: OLD_ORG, started_at: "2025-01-01", ended_at: null, status: "active" },
      { ...engagement(2, "consultant"), organization_id: OLD_ORG, started_at: "2025-01-01", ended_at: null, status: "active" },
    ];
    leadershipRows = [row(OLD_ORG, "manager", "2022-02-01", "2023-06-30"), row(OLD_ORG, "manager", "2024-12-01", "2025-03-01")];
    const { relationships } = await load();
    const added = (relationships ?? []).filter((r) => r.source === "membership" && r.organizationId === OLD_ORG);
    expect(added.map((r) => [r.startedAt, r.endedAt])).toEqual([["2022-02-01", "2023-06-30"]]);
  });

  it("the working relationship the person confirmed stays beside the leadership that ended", async () => {
    rosterRows = [{ organization_id: OLD_ORG, relationship_kind: "employee" }];
    leadershipRows = [row(OLD_ORG, "manager", "2025-03-01", "2025-09-30")];
    const { relationships } = await load();
    const there = (relationships ?? []).filter((r) => r.organizationId === OLD_ORG);
    expect(there.map((r) => r.relationship).sort()).toEqual(["employee", "manager"]);
  });

  it("retains two distinct ended roles on one day without creating work or a current membership", async () => {
    leadershipRows = Array.from({ length: 2 }, () => row(OLD_ORG, "manager", "2026-03-01", "2026-03-01"));
    const { card, relationships } = await load();
    const ended = relationships?.filter((r) => r.organizationId === OLD_ORG);
    expect(ended).toHaveLength(2);
    expect(ended?.every((r) => !r.current && !r.engagementContextId && r.startedAt === r.endedAt)).toBe(true);
    if (card.status !== "ok") throw new Error("card read failed");
    expect(new Set(card.entries.map((e) => e.id)).size).toBe(3);
  });

  it("reads beyond 200, even with a smaller API page, and requests every authorized organization's periods", async () => {
    apiLimit = 79;
    leadershipRows = Array.from({ length: 401 }, (_, i) => row(String(i), "owner", null, "2024-06-01"));
    const { card, relationships } = await load();
    expect(relationships).toHaveLength(402);
    if (card.status !== "ok") throw new Error("card read failed");
    expect(new Set(card.entries.map((e) => e.id)).size).toBe(402);
    expect(periodBatches.slice(0, 5)).toEqual([100, 100, 100, 100, 1]);
  });

  it.each(["error", "repeated page"])("never reports a partial history after a second-page %s", async (failure) => {
    apiLimit = 1;
    failAfterPage = failure === "error";
    repeatFirstPage = !failAfterPage;
    leadershipRows = Array.from({ length: 2 }, () => row(OLD_ORG, "owner", null, "2026-01-01"));
    const { card, relationships } = await load();
    expect(relationships).toBeNull();
    expect(card.status).toBe("unavailable");
  });

  it("an older real relationship beyond the first page still distinguishes access from leadership", async () => {
    engagementRows = Array.from({ length: 1000 }, (_, i) => ({ ...engagement(i % 12, "employee"), id: String(i) }));
    engagementRows.push({ ...engagement(1, "consultant"), organization_id: OLD_ORG, ended_at: null });
    leadershipRows = [row(OLD_ORG, "manager", null, null)];
    const { relationships } = await load();
    expect(relationships?.filter((r) => r.organizationId === OLD_ORG)).toMatchObject([
      { relationship: "consultant", source: "engagement" },
    ]);
  });

  it("an archived workspace can leave an accepted role with no closing date and no engagement", async () => {
    leadershipRows = [
      row(OLD_ORG, "owner", null, null),
      row(LED_ORG, "owner", null, null, "Led Org"),
    ];
    const { relationships, card } = await load();
    expect(relationships?.filter((r) => r.organizationId === LED_ORG)).toHaveLength(1);
    expect(relationships?.filter((r) => r.organizationId === OLD_ORG)).toMatchObject([{
      relationship: "owner", current: false, startedAt: null, endedAt: null,
      organizationName: "Old Org", engagementContextId: null, source: "membership",
    }]);
    if (card.status !== "ok") throw new Error("card read failed");
    const { deriveProfessionalExperience } = await import("@/lib/journal/professional-experience");
    const { deriveWorkIntelligence } = await import("@/lib/journal/work-intelligence");
    const { experienceStopsOf } = await import("@/lib/cv-export/experience-stops");
    const wi = deriveWorkIntelligence({
      entries: [], skills: [], todayIso: "2026-12-25", focus: "all",
      organizationRecords: [], organizationPeriodRecords: [],
    });
    const stops = experienceStopsOf(deriveProfessionalExperience({ wi, relationships }));
    expect(stops.filter((s) => s.name === "Old Org")).toMatchObject([{
      current: false, from: null, to: null, hours: null,
      roles: [{ source: "membership", relationship: "owner", current: false, engagementContextId: null }],
    }]);
    expect(card.entries.filter((e) => e.organizationName === "Old Org")).toMatchObject([{
      current: false, startedAt: null, endedAt: null, relationshipSlug: "owner",
    }]);
  });

  it("an archived organization keeps the recorded engagement without adding a role or manager access", async () => {
    engagementRows = [
      { ...engagement(1, "owner"), organization_id: OLD_ORG, started_at: null, ended_at: null, status: "active" },
      { ...engagement(2, "consultant"), started_at: null, ended_at: null, status: "active" },
    ];
    leadershipRows = [
      row(OLD_ORG, "owner", null, null),
      row(engagementRows[1]!.organization_id as string, "manager", null, null),
    ];
    const { relationships } = await load();
    expect(relationships?.filter((r) => r.organizationId !== LED_ORG).map((r) => r.source))
      .toEqual(["engagement", "engagement"]);
  });

  it("a former engagement does not hide a later appointment to the same role", async () => {
    engagementRows = [{ ...engagement(1, "owner"), organization_id: LED_ORG, ended_at: "2025-03-01" }];
    leadershipRows = [row(LED_ORG, "owner", "2026-02-01", null, "Led Org")];
    const { relationships } = await load();
    expect(relationships?.filter((r) => r.organizationId === LED_ORG)).toMatchObject([
      { endedAt: "2025-03-01", current: false, source: "engagement" },
      { startedAt: "2026-02-01", current: true, source: "membership" },
    ]);
  });

  it("without the function the present leadership reads as before", async () => {
    leadershipFails = true;
    const { relationships } = await load();
    expect(relationships).toEqual([
      expect.objectContaining({ organizationId: LED_ORG, relationship: "owner", startedAt: null, current: true }),
    ]);
  });
});

describe("the profile card's history = the decision-0025 reading", () => {
  it("a person with more than 20 engagements gets every one on the card, as in Work in Numbers", async () => {
    engagementRows = Array.from({ length: 27 }, (_, i) => engagement(i + 1, "employee"));
    const { relationships, card } = await load();
    expect(relationships).not.toBeNull();
    expect(card.status).toBe("ok");
    if (card.status !== "ok") return;
    const engagementIds = (relationships ?? []).filter((r) => r.engagementContextId).map((r) => r.engagementContextId);
    expect(engagementIds).toHaveLength(27);
    expect(card.entries.filter((e) => engagementIds.includes(e.id))).toHaveLength(27);
    // Same set, nothing added, nothing dropped.
    expect(card.entries).toHaveLength((relationships ?? []).length);
  });

  it("a director's manager relationship and a led organization are on the card, as in Work in Numbers", async () => {
    engagementRows = [engagement(1, "employee"), engagement(2, "manager")];
    const { relationships, card } = await load();
    if (card.status !== "ok") throw new Error("card read failed");
    const wiSet = (relationships ?? []).map((r) => `${r.organizationId}|${r.relationship}`).sort();
    const cardOrgs = new Map(
      (relationships ?? []).map((r) => [r.engagementContextId ?? `${r.source}:${r.organizationId}:${r.relationship}`, r.organizationId]),
    );
    const cardSet = card.entries.map((e) => `${cardOrgs.get(e.id)}|${e.relationshipSlug}`).sort();
    expect(cardSet).toEqual(wiSet);
    expect(card.entries.map((e) => e.relationshipSlug)).toEqual(expect.arrayContaining(["manager", "owner", "employee"]));
    const led = card.entries.find((e) => e.relationshipSlug === "owner");
    // Nothing invented for a membership-only role: no dates, no title.
    expect(led).toMatchObject({ organizationName: "Led Org", startedAt: null, endedAt: null, title: null, current: true });
  });

  it("current membership stays in history without claiming current work", async () => {
    engagementRows = [{ ...engagement(1, "employee"), status: "active", ended_at: null }];
    const { card } = await load();
    if (card.status !== "ok") throw new Error("card read failed");
    const { isCurrentWork, countCurrentEngagements } = await import("./work-history-model");
    const membership = card.entries.find(e => e.source === "membership");
    expect(membership).toMatchObject({ current: true, relationshipSlug: "owner" });
    expect(isCurrentWork(membership!)).toBe(false);
    expect(card.entries.filter(isCurrentWork).map(e => e.organizationName)).toEqual(["Org 1"]);
    expect(countCurrentEngagements(card.entries)).toBe(1);
  });

  it("keeps the engagement's own fields and orders newest first", async () => {
    engagementRows = [engagement(3, "employee"), engagement(9, "freelancer")];
    const { card } = await load();
    if (card.status !== "ok") throw new Error("card read failed");
    expect(card.entries[0]).toMatchObject({ title: "Role 9", organizationName: "Org 9", countryCode: "LT", current: false });
    expect(card.entries[1]?.title).toBe("Role 3");
  });

  it("a failed read is unavailable, never an empty history", async () => {
    failEngagementRead = true;
    const { card } = await load();
    expect(card).toEqual({ status: "unavailable" });
  });
});

describe("the card's display bound is a render-time bound", () => {
  it("shownWorkHistory shows the newest WORK_HISTORY_LIMIT rows; the model keeps all", async () => {
    const { shownWorkHistory, WORK_HISTORY_LIMIT, workHistoryFromExperience } = await import("./work-history-model");
    const all = workHistoryFromExperience(
      Array.from({ length: 30 }, (_, i) => ({
        engagementContextId: `e${i}`,
        organizationId: `o${i}`,
        organizationName: `Org ${i}`,
        relationship: "employee",
        title: null,
        startedAt: `${2000 + i}-01-01`,
        endedAt: null,
        current: true,
        source: "engagement" as const,
        businessPeriods: [],
      })),
    );
    expect(all).toHaveLength(30);
    const shown = shownWorkHistory(all);
    expect(shown).toHaveLength(WORK_HISTORY_LIMIT);
    expect(shown[0]?.startedAt).toBe("2029-01-01");
  });
});
