import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * THE READS BEHIND "KOMANDOS DARBAS" AND "PALYGINTI PAGAL POREIKĮ" ARE BOUND
 * TO THE ORGANIZATION THE SERVER RESOLVED. A person who manages A and B and
 * stands in A gets A's engagements, A's plan and A's needs. Asked for B, every
 * loader answers null and not one row is requested.
 */
vi.mock("@/lib/company/employer-company-context", () => ({ resolveEmployerCompanyContext: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/journal/work-intelligence-read", () => ({ loadWorkIntelligence: vi.fn() }));
vi.mock("@/lib/planning/work-plan", () => ({ listWorkPlanEntries: vi.fn(async () => ({ applied: true, entries: [] })) }));
vi.mock("@/lib/planning/employer-availability", () => ({
  getEmployerWorkerAvailability: vi.fn(async () => ({ status: "ok", unavailability: [] })),
}));
vi.mock("@/lib/planning/employer-committed-work", () => ({
  getEmployerWorkerCommitments: vi.fn(async () => ({ status: "ok", commitments: [], undatedProjects: [] })),
}));
vi.mock("@/lib/demand/market-direction", async (original) => ({
  // The real kind expression (the query sends it); the row rule is a stand-in.
  DEMAND_KIND_OR_FILTER: (await original<typeof import("@/lib/demand/market-direction")>()).DEMAND_KIND_OR_FILTER,
  isLabourDemandRow: (row: { kind: string | null }) => row.kind !== "operator",
}));
vi.mock("@/lib/market/need-from-request", () => ({
  buildNeedFromRequestRow: (row: {
    payload: { skills?: string[]; source?: string; start?: string; end?: string; unmapped?: string[] } | null;
  }) => ({
    need: {
      skillIds: row.payload?.skills ?? [],
      escoSkillUris: row.payload?.unmapped ?? [],
      structuredV2: { time: { start_earliest: row.payload?.start, end_date: row.payload?.end } },
    },
    source: row.payload?.source ?? null,
  }),
}));

import { resolveEmployerCompanyContext } from "@/lib/company/employer-company-context";
import { DEMAND_KIND_OR_FILTER } from "@/lib/demand/market-direction";
import { deriveWorkIntelligence } from "@/lib/journal/work-intelligence";
import { loadWorkIntelligence } from "@/lib/journal/work-intelligence-read";
import { getEmployerWorkerAvailability } from "@/lib/planning/employer-availability";
import { getEmployerWorkerCommitments } from "@/lib/planning/employer-committed-work";
import { listWorkPlanEntries } from "@/lib/planning/work-plan";
import { createClient } from "@/lib/supabase/server";
import { OPEN_ENDED_DAY, type NeedForComparison } from "./team-need-comparison";
import {
  hasOpenNeedToCompare,
  listStatedNeeds,
  loadTeamNeedComparison,
  loadTeamPeriodWork,
  rosterScopePeople,
} from "./team-work-read";
import { TEAM_PERIOD_MAX, type TeamScopePerson, type TeamWorkScope } from "./team-work-summary";

const USER = "00000000-0000-4000-8000-0000000000aa";
const ORG_A = "00000000-0000-4000-8000-00000000000a";
const ORG_B = "00000000-0000-4000-8000-00000000000b";
const WINDOW = { startIso: "2026-02-01", endIso: "2026-02-28" };

type Call = { table: string; method: string; args: unknown[] };
let calls: Call[] = [];
let results: Record<string, { data: unknown; error: unknown }> = {};

function client() {
  const from = (table: string) => {
    const builder: Record<string, unknown> = {};
    for (const method of ["select", "eq", "in", "or", "order", "limit", "not", "is"]) {
      builder[method] = (...args: unknown[]) => {
        calls.push({ table, method, args });
        return builder;
      };
    }
    builder.then = (resolve: (v: unknown) => unknown) => resolve(results[table] ?? { data: [], error: null });
    return builder;
  };
  return { from, auth: { getUser: async () => ({ data: { user: { id: USER } } }) } };
}

const standIn = (organizationId: string | null) =>
  vi.mocked(resolveEmployerCompanyContext).mockResolvedValue(
    (organizationId ? { kind: "ok", organizationId } : { kind: "no-company" }) as never,
  );

const wi = (window: { startIso: string; endIso: string } | null = WINDOW) =>
  deriveWorkIntelligence({
    todayIso: "2026-03-15",
    ...(window ? { focusRange: window } : {}),
    entries: [],
    skills: [{ skillId: "s-tiling", slug: "tiling", verified: false, source: null }],
    coverage: { entriesRead: 0, truncated: false },
    organizationRecords: null,
  });

const people: TeamScopePerson[] = [
  { profileId: "p1", workerId: "w1", name: "Darbuotojas Nr. 1" },
  { profileId: "p2", workerId: "w2", name: "Darbuotojas Nr. 2" },
  { profileId: "p3", workerId: null, name: "Darbuotojas Nr. 3" },
];
const organizationScope: TeamWorkScope = { kind: "organization", teamId: null, teamName: null, people, outsideOrganization: 0 };
const teamScope = (teamId: string, members: readonly TeamScopePerson[]): TeamWorkScope => ({
  kind: "team",
  teamId,
  teamName: `Komanda ${teamId}`,
  people: members,
  outsideOrganization: 0,
});
const NEED: NeedForComparison = {
  id: "n1",
  title: "Poreikis",
  skillSlugs: ["tiling"],
  startIso: "2026-04-06",
  endIso: "2026-04-17",
  outsideCatalogue: 0,
};

/** A day before the need begins: its window is its own stated days. */
const BEFORE = "2026-03-15";
/** What the query sends so that only OPEN NEEDS come back, in this order. */
const OPEN_NEED_FILTERS = [
  { table: "customer_requests", method: "not", args: ["status", "in", "(closed,expired,cancelled,fulfilled,draft)"] },
  { table: "customer_requests", method: "or", args: [DEMAND_KIND_OR_FILTER] },
  { table: "customer_requests", method: "is", args: ["payload->>privacy_request_type", null] },
  { table: "customer_requests", method: "is", args: ["payload->>help_type", null] },
];

const EVERY_READ = [
  createClient,
  loadWorkIntelligence,
  listWorkPlanEntries,
  getEmployerWorkerAvailability,
  getEmployerWorkerCommitments,
];

beforeEach(() => {
  vi.clearAllMocks();
  calls = [];
  results = {};
  vi.mocked(createClient).mockResolvedValue(client() as never);
  vi.mocked(loadWorkIntelligence).mockImplementation(async (_caller, _workerId, options) =>
    wi((options as { focusRange?: typeof WINDOW } | undefined)?.focusRange ?? null),
  );
});

describe("another organization than the one the person stands in", () => {
  it.each([
    ["standing in A, asked for B", ORG_A],
    ["no organization workspace at all", null],
  ])("%s: null, and no row is requested", async (_label, active) => {
    standIn(active);
    expect(await loadTeamPeriodWork({ organizationId: ORG_B, scope: organizationScope, window: WINDOW, rosterCapped: false })).toBeNull();
    expect(await listStatedNeeds(ORG_B)).toBeNull();
    expect(await hasOpenNeedToCompare(ORG_B)).toBe(false);
    expect(
      await loadTeamNeedComparison({ organizationId: ORG_B, todayIso: BEFORE, need: NEED, teams: [teamScope("a", people), teamScope("b", people)] }),
    ).toBeNull();
    for (const read of EVERY_READ) expect(read).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });
});

describe("loadTeamPeriodWork — standing in A", () => {
  beforeEach(() => standIn(ORG_A));

  it("asks for A's engagements, A's plan, and one reading per person for the window", async () => {
    results.engagement_contexts = { data: [{ id: "ctx-a1" }], error: null };
    const work = await loadTeamPeriodWork({ organizationId: ORG_A, scope: organizationScope, window: WINDOW, rosterCapped: false });

    const contexts = calls.filter((c) => c.table === "engagement_contexts");
    expect(contexts).toContainEqual({ table: "engagement_contexts", method: "eq", args: ["organization_id", ORG_A] });
    expect(contexts).toContainEqual({ table: "engagement_contexts", method: "in", args: ["profile_id", ["p1", "p2", "p3"]] });
    expect(JSON.stringify(calls)).not.toContain(ORG_B);
    expect(listWorkPlanEntries).toHaveBeenCalledWith({ rangeStart: WINDOW.startIso, rangeEnd: WINDOW.endIso, organizationId: ORG_A });

    // THE one reader, as the manager, for the window; nobody without a worker row.
    expect(vi.mocked(loadWorkIntelligence).mock.calls.map((c) => [c[1], c[2]])).toEqual([
      ["w1", { focusRange: WINDOW }],
      ["w2", { focusRange: WINDOW }],
    ]);
    expect(work?.members.map((m) => m.work.state)).toEqual(["no_entries", "no_entries", "unknown"]);
    expect(work?.recorded).toBeNull();
    expect(work?.plan).toEqual({ state: "none" });
  });

  it("a reading that throws is that person's unknown, and nobody else's", async () => {
    vi.mocked(loadWorkIntelligence).mockImplementation(async (_caller, workerId) => {
      if (workerId === "w1") throw new Error("read failed");
      return wi();
    });
    const work = await loadTeamPeriodWork({ organizationId: ORG_A, scope: organizationScope, window: WINDOW, rosterCapped: false });
    expect(work?.members.map((m) => m.work.state)).toEqual(["unknown", "no_entries", "unknown"]);
  });

  it("when A's engagement list cannot be read, nobody is 'no entries'", async () => {
    results.engagement_contexts = { data: null, error: { message: "denied" } };
    const work = await loadTeamPeriodWork({ organizationId: ORG_A, scope: organizationScope, window: WINDOW, rosterCapped: true });
    expect(work?.members.every((m) => m.work.state === "unknown")).toBe(true);
    expect(work?.bound.totalAtLeast).toBe(true);
  });

  it("a plan read that throws leaves the plan unknown", async () => {
    vi.mocked(listWorkPlanEntries).mockRejectedValueOnce(new Error("plan"));
    const work = await loadTeamPeriodWork({ organizationId: ORG_A, scope: organizationScope, window: WINDOW, rosterCapped: false });
    expect(work?.plan).toEqual({ state: "unknown" });
  });
});

describe("listStatedNeeds — standing in A", () => {
  beforeEach(() => standIn(ORG_A));
  const row = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    title: `Poreikis ${id}`,
    status: "open",
    kind: "demand",
    payload: { skills: ["tiling", "painting"], source: "human_structured", start: "2026-04-06", end: "2026-04-17" },
    ...over,
  });
  const requests = () => calls.filter((c) => c.table === "customer_requests");

  it("reads A's workspace only and keeps open needs that state their requirements", async () => {
    results.customer_requests = {
      data: [
        row("n1"),
        row("n2", { payload: { skills: ["tiling"], source: "esco_mapped" } }),
        row("n3", { payload: { skills: ["tiling"], source: "recognized_from_text" } }), // not stated
        row("n4", { payload: { skills: [], source: "human_structured" } }), // no requirement
        row("n5", { status: "Closed" }), // a closed need in another letter case
        row("n6", { kind: "operator" }),
        row("n7", { status: "Draft" }), // never submitted: not an open need
      ],
      error: null,
    };
    expect(await listStatedNeeds(ORG_A)).toEqual({
      needs: [
        { id: "n1", title: "Poreikis n1", skillSlugs: ["tiling", "painting"], startIso: "2026-04-06", endIso: "2026-04-17", outsideCatalogue: 0 },
        { id: "n2", title: "Poreikis n2", skillSlugs: ["tiling"], startIso: null, endIso: null, outsideCatalogue: 0 },
      ],
      mayBeCut: false,
      limit: 20,
    });
    const scope = requests().find((c) => c.method === "or");
    expect(scope?.args[0]).toBe(`organization_id.eq.${ORG_A},and(organization_id.is.null,profile_id.eq.${USER})`);
    expect(JSON.stringify(calls)).not.toContain(ORG_B);
  });

  it("what is not an open need is left out BY THE QUERY, so the bound counts open needs only", async () => {
    results.customer_requests = { data: [row("n1")], error: null };
    await listStatedNeeds(ORG_A);
    // Closed and draft rows, other kinds and requests to the platform.
    for (const filter of OPEN_NEED_FILTERS) expect(requests()).toContainEqual(filter);
    // Every filter stands before the bound, and the bound reads one past itself.
    const methods = requests().map((c) => c.method);
    for (const method of ["not", "is"]) expect(methods.lastIndexOf(method)).toBeLessThan(methods.indexOf("limit"));
    expect(methods.lastIndexOf("or")).toBeLessThan(methods.indexOf("limit"));
    expect(requests().find((c) => c.method === "limit")?.args).toEqual([21]);
  });

  it("more open needs than the bound: the newest 20 are used and the cut is said", async () => {
    results.customer_requests = { data: Array.from({ length: 21 }, (_, i) => row(`n${i + 1}`)), error: null };
    const read = await listStatedNeeds(ORG_A);
    expect(read?.needs).toHaveLength(20);
    expect(read?.needs.some((n) => n.id === "n21")).toBe(false);
    expect(read).toMatchObject({ mayBeCut: true, limit: 20 });

    results.customer_requests = { data: Array.from({ length: 20 }, (_, i) => row(`n${i + 1}`)), error: null };
    expect(await listStatedNeeds(ORG_A)).toMatchObject({ mayBeCut: false });
  });

  it("picked requirements the catalogue does not hold are counted on the need, each once", async () => {
    results.customer_requests = {
      data: [
        row("n1", { payload: { skills: ["tiling"], source: "esco_mapped", unmapped: ["uri:1", "uri:2", "uri:1"] } }),
        // Only unmapped picks: nothing this screen could show a row for.
        row("n2", { payload: { skills: [], source: "esco_mapped", unmapped: ["uri:3"] } }),
      ],
      error: null,
    };
    expect((await listStatedNeeds(ORG_A))?.needs).toEqual([
      { id: "n1", title: "Poreikis n1", skillSlugs: ["tiling"], startIso: null, endIso: null, outsideCatalogue: 2 },
    ]);
  });

  it("a failed read is null (nothing is known to compare against), never an empty list", async () => {
    results.customer_requests = { data: null, error: { message: "denied" } };
    expect(await listStatedNeeds(ORG_A)).toBeNull();
  });
});

describe("hasOpenNeedToCompare — the cheap question the People screen asks", () => {
  beforeEach(() => standIn(ORG_A));

  it("asks for ONE id of A's open needs: no payload, no catalogue read", async () => {
    results.customer_requests = { data: [{ id: "n1" }], error: null };
    expect(await hasOpenNeedToCompare(ORG_A)).toBe(true);
    const requests = calls.filter((c) => c.table === "customer_requests");
    expect(requests.find((c) => c.method === "select")?.args).toEqual(["id"]);
    expect(requests.find((c) => c.method === "limit")?.args).toEqual([1]);
    expect(requests.find((c) => c.method === "or")?.args[0]).toContain(`organization_id.eq.${ORG_A}`);
    expect(calls.some((c) => c.table === "skills")).toBe(false);
  });

  it("asks about the SAME rows the list reads: a draft, another kind or a request to the platform offers nothing", async () => {
    results.customer_requests = { data: [{ id: "n1" }], error: null };
    await hasOpenNeedToCompare(ORG_A);
    const check = calls.filter((c) => c.table === "customer_requests");
    calls = [];
    await listStatedNeeds(ORG_A);
    const list = calls.filter((c) => c.table === "customer_requests");
    const filters = (of: Call[]) => of.filter((c) => ["or", "not", "is"].includes(c.method));
    expect(filters(check)).toEqual(filters(list));
    expect(filters(check).slice(1)).toEqual(OPEN_NEED_FILTERS);
  });

  it("no open need, or a failed read, offers nothing", async () => {
    results.customer_requests = { data: [], error: null };
    expect(await hasOpenNeedToCompare(ORG_A)).toBe(false);
    results.customer_requests = { data: null, error: { message: "denied" } };
    expect(await hasOpenNeedToCompare(ORG_A)).toBe(false);
  });
});

describe("loadTeamNeedComparison — standing in A", () => {
  beforeEach(() => standIn(ORG_A));
  // A test that sets what the two reads answer does not hand it to the next.
  afterEach(() => {
    vi.mocked(getEmployerWorkerAvailability).mockResolvedValue({ status: "ok", unavailability: [] } as never);
    vi.mocked(getEmployerWorkerCommitments).mockResolvedValue({ status: "ok", commitments: [], undatedProjects: [] } as never);
  });
  const [p1, p2, p3] = people as [TeamScopePerson, TeamScopePerson, TeamScopePerson];
  const absence = (workerId: string, startDate: string, endDate: string) => ({
    workerId,
    workerName: null,
    item: { id: `ab-${workerId}`, startDate, endDate },
  });

  it("reads each person once, even in both teams, and asks the one reservation rule for the need's dates", async () => {
    const c = await loadTeamNeedComparison({
      organizationId: ORG_A,
      todayIso: BEFORE,
      need: NEED,
      teams: [teamScope("b", [p2, p1]), teamScope("a", [p1, p3])],
    });
    expect(vi.mocked(loadWorkIntelligence).mock.calls.map((x) => x[1]).sort()).toEqual(["w1", "w2"]);
    // All-time reading: the skill evidence is the person's, not a window's.
    for (const call of vi.mocked(loadWorkIntelligence).mock.calls) expect(call[2]).toEqual({});
    // The shared composition: leave not over by the need's first day, and the
    // commitments of every person shown, each asked once.
    expect(getEmployerWorkerAvailability).toHaveBeenCalledTimes(1);
    expect(getEmployerWorkerAvailability).toHaveBeenCalledWith(undefined, {
      endingOnOrAfter: "2026-04-06",
      startingOnOrBefore: "2026-04-17",
      workerIds: ["w2", "w1"],
    });
    expect(getEmployerWorkerCommitments).toHaveBeenCalledTimes(1);
    expect(getEmployerWorkerCommitments).toHaveBeenCalledWith(["w2", "w1"], undefined);
    expect(c?.teams.map((t) => t.teamId)).toEqual(["b", "a"]);
    expect(c?.requirements[0]?.cells.map((cell) => [cell.holders.map((h) => h.name), cell.unread])).toEqual([
      [["Darbuotojas Nr. 2", "Darbuotojas Nr. 1"], 0],
      [["Darbuotojas Nr. 1"], 1],
    ]);
    expect(c?.teams[1]?.members.map((m) => m.availability?.state)).toEqual(["nothing_recorded", "unknown"]);
  });

  it("two teams past the bound: every person SHOWN is read and asked about, and each team says N of M", async () => {
    const big = (prefix: string, n: number): TeamScopePerson[] =>
      Array.from({ length: n }, (_, i) => ({ profileId: `${prefix}-p${i + 1}`, workerId: `${prefix}-w${i + 1}`, name: `Darbuotojas Nr. ${i + 1}` }));
    const last = `b-w${TEAM_PERIOD_MAX}`;
    vi.mocked(getEmployerWorkerCommitments).mockResolvedValueOnce({
      status: "ok",
      // The LAST person shown of the second team is committed on the need's dates.
      commitments: [{ workerId: last, kind: "project", sourceId: "pr-1", label: null, startDate: "2026-04-01", endDate: "2026-04-30" }],
      undatedProjects: [],
    } as never);
    const c = await loadTeamNeedComparison({
      organizationId: ORG_A,
      todayIso: BEFORE,
      need: NEED,
      teams: [teamScope("a", big("a", 64)), teamScope("b", big("b", 55))],
    });
    expect(c?.teams.map((t) => t.bound)).toEqual([
      { shown: TEAM_PERIOD_MAX, people: 64 },
      { shown: TEAM_PERIOD_MAX, people: 55 },
    ]);
    // One check over all 100 people shown; nobody past the bound is in it.
    const asked = vi.mocked(getEmployerWorkerCommitments).mock.calls[0]?.[0] ?? [];
    expect(asked).toHaveLength(2 * TEAM_PERIOD_MAX);
    expect(asked).toContain(last);
    expect(asked).not.toContain(`a-w${TEAM_PERIOD_MAX + 1}`);
    expect(loadWorkIntelligence).toHaveBeenCalledTimes(2 * TEAM_PERIOD_MAX);
    // Nobody on the screen is answered for without having been asked.
    expect(c?.teams[1]?.members.at(-1)?.availability).toEqual({ state: "committed", from: "2026-04-01", to: "2026-04-30" });
    expect(c?.teams.flatMap((t) => t.members).every((m) => m.availability?.state !== "unknown")).toBe(true);
    expect(c?.requirements[0]?.cells.map((cell) => cell.unread)).toEqual([0, 0]);
  });

  it("a need with a first day and no last day is asked as open-ended", async () => {
    vi.mocked(getEmployerWorkerAvailability).mockResolvedValueOnce({
      status: "ok",
      unavailability: [absence("w2", "2026-04-20", "2026-04-24")], // two weeks after the first day
      managedWorkerCount: 2,
    } as never);
    const c = await loadTeamNeedComparison({
      organizationId: ORG_A,
      todayIso: BEFORE,
      need: { ...NEED, endIso: null },
      teams: [teamScope("a", [p1]), teamScope("b", [p2])],
    });
    expect(c?.teams[1]?.members[0]?.availability).toEqual({ state: "away", from: "2026-04-20", to: "2026-04-24" });
    expect(c?.teams[0]?.members[0]?.availability).toEqual({ state: "nothing_recorded" });
  });

  it("a need that has begun is asked from today: leave and work that are over hold nobody", async () => {
    vi.mocked(getEmployerWorkerAvailability).mockResolvedValue({
      status: "ok",
      // w1 was away in the need's first days; w2 is away later this week.
      unavailability: [absence("w1", "2026-04-06", "2026-04-08"), absence("w2", "2026-04-14", "2026-04-15")],
      managedWorkerCount: 2,
    } as never);
    vi.mocked(getEmployerWorkerCommitments).mockResolvedValue({
      status: "ok",
      // A planned window of w1 that ended last week.
      commitments: [{ workerId: "w1", kind: "plan", sourceId: "pl-1", label: null, startDate: "2026-04-07", endDate: "2026-04-10" }],
      undatedProjects: [],
    } as never);
    const teams = [teamScope("a", [p1]), teamScope("b", [p2])];
    const states = async (need: NeedForComparison, todayIso: string | null) =>
      (await loadTeamNeedComparison({ organizationId: ORG_A, need, teams, todayIso }))?.teams.map(
        (t) => t.members[0]?.availability,
      );

    // Today is inside the need: what ended before today is not "away".
    expect(await states(NEED, "2026-04-13")).toEqual([
      { state: "nothing_recorded" },
      { state: "away", from: "2026-04-14", to: "2026-04-15" },
    ]);
    expect(getEmployerWorkerAvailability).toHaveBeenLastCalledWith(undefined, {
      endingOnOrAfter: "2026-04-13",
      startingOnOrBefore: "2026-04-17",
      workerIds: ["w1", "w2"],
    });

    // The same need seen before it begins is asked for all its days.
    expect(await states(NEED, BEFORE)).toEqual([
      { state: "away", from: "2026-04-06", to: "2026-04-08" },
      { state: "away", from: "2026-04-14", to: "2026-04-15" },
    ]);

    // An open-ended need that began long ago: from today, with no last day.
    expect(await states({ ...NEED, startIso: "2026-01-05", endIso: null }, "2026-04-13")).toEqual([
      { state: "nothing_recorded" },
      { state: "away", from: "2026-04-14", to: "2026-04-15" },
    ]);
    expect(getEmployerWorkerAvailability).toHaveBeenLastCalledWith(undefined, {
      endingOnOrAfter: "2026-04-13",
      startingOnOrBefore: OPEN_ENDED_DAY,
      workerIds: ["w1", "w2"],
    });

    // A need whose stated last day has passed keeps its own days, and so does
    // any need when today is not known.
    expect(await states(NEED, "2026-05-02")).toEqual(await states(NEED, BEFORE));
    expect(await states(NEED, null)).toEqual(await states(NEED, BEFORE));
    expect(getEmployerWorkerAvailability).toHaveBeenLastCalledWith(undefined, {
      endingOnOrAfter: "2026-04-06",
      startingOnOrBefore: "2026-04-17",
      workerIds: ["w1", "w2"],
    });
  });

  it("the manager's own approved leave is answered from the same read, not taken for 'nothing'", async () => {
    vi.mocked(getEmployerWorkerAvailability).mockResolvedValueOnce({
      status: "ok",
      unavailability: [],
      managedWorkerCount: 2,
      ownUnavailability: [absence("w1", "2026-04-08", "2026-04-10")],
    } as never);
    const c = await loadTeamNeedComparison({ organizationId: ORG_A, todayIso: BEFORE, need: NEED, teams: [teamScope("a", [p1]), teamScope("b", [p2])] });
    expect(c?.teams[0]?.members[0]?.availability).toEqual({ state: "away", from: "2026-04-08", to: "2026-04-10" });
  });

  it("a leave read that stopped at its ceiling: who it holds a row for is away, everybody else is unknown", async () => {
    vi.mocked(getEmployerWorkerAvailability).mockResolvedValueOnce({
      status: "ok",
      unavailability: [absence("w1", "2026-04-08", "2026-04-10")],
      managedWorkerCount: 2,
      mayBeCut: true,
    } as never);
    const c = await loadTeamNeedComparison({ organizationId: ORG_A, todayIso: BEFORE, need: NEED, teams: [teamScope("a", [p1]), teamScope("b", [p2])] });
    expect(c?.teams[0]?.members[0]?.availability).toEqual({ state: "away", from: "2026-04-08", to: "2026-04-10" });
    expect(c?.teams[1]?.members[0]?.availability).toEqual({ state: "unknown" });
  });

  it("a check that throws is nobody's 'nothing recorded'", async () => {
    vi.mocked(getEmployerWorkerCommitments).mockRejectedValueOnce(new Error("read failed"));
    const c = await loadTeamNeedComparison({ organizationId: ORG_A, todayIso: BEFORE, need: NEED, teams: [teamScope("a", [p1]), teamScope("b", [p2])] });
    expect(c?.teams.flatMap((t) => t.members.map((m) => m.availability))).toEqual([{ state: "unknown" }, { state: "unknown" }]);
  });

  it("a need without dates asks no availability reader", async () => {
    const c = await loadTeamNeedComparison({
      organizationId: ORG_A,
      todayIso: BEFORE,
      need: { ...NEED, startIso: null, endIso: null },
      teams: [teamScope("a", [p1]), teamScope("b", [p2])],
    });
    expect(getEmployerWorkerAvailability).not.toHaveBeenCalled();
    expect(getEmployerWorkerCommitments).not.toHaveBeenCalled();
    expect(c?.teams[0]?.members[0]?.availability).toBeNull();
  });

  it("the whole organization is not a team: nothing is compared", async () => {
    expect(
      await loadTeamNeedComparison({ organizationId: ORG_A, todayIso: BEFORE, need: NEED, teams: [teamScope("a", [p1]), organizationScope] }),
    ).toBeNull();
    expect(loadWorkIntelligence).not.toHaveBeenCalled();
  });
});

describe("rosterScopePeople", () => {
  it("keeps the roster's people and order, adds worker ids the caller may read, and leaves the rest unknown", async () => {
    results.workers = { data: [{ id: "w2", profile_id: "p2" }], error: null };
    const roster = {
      people: [
        { profileId: "p1", name: "Darbuotojas Nr. 1" },
        { profileId: "p2", name: "Darbuotojas Nr. 2" },
        { profileId: "p3", name: "Darbuotojas Nr. 3" },
      ],
      capped: false,
      incomplete: false,
    };
    expect(await rosterScopePeople(roster, [{ profileId: "p1", workerId: "w1" }])).toEqual(people);
    expect(calls).toContainEqual({ table: "workers", method: "in", args: ["profile_id", ["p2", "p3"]] });
  });

  it("worker ids are resolved for the people of the ASKED team, not for the first people of the roster", async () => {
    // 120 people who joined by invitation (no worker id known); the asked
    // team's members stand at the END of the roster.
    const roster = {
      people: Array.from({ length: 120 }, (_, i) => ({ profileId: `p${i + 1}`, name: `Darbuotojas Nr. ${i + 1}` })),
      capped: false,
      incomplete: false,
    };
    results.workers = { data: [{ id: "w118", profile_id: "p118" }, { id: "w120", profile_id: "p120" }], error: null };
    const scoped = await rosterScopePeople(roster, [], [["p120", "p118", "p-not-on-the-roster"]]);
    expect(calls.filter((c) => c.table === "workers" && c.method === "in")).toEqual([
      { table: "workers", method: "in", args: ["profile_id", ["p118", "p120"]] },
    ]);
    expect(calls).toContainEqual({ table: "workers", method: "limit", args: [2] });
    expect(scoped).toHaveLength(120);
    expect(scoped.filter((x) => x.workerId).map((x) => [x.profileId, x.workerId])).toEqual([
      ["p118", "w118"],
      ["p120", "w120"],
    ]);

    // Two teams: each team's own first TEAM_PERIOD_MAX people, a shared person once.
    calls = [];
    const first = Array.from({ length: 60 }, (_, i) => `p${i + 1}`);
    await rosterScopePeople(roster, [], [first, ["p50", "p119"]]);
    const asked = calls.find((c) => c.table === "workers" && c.method === "in")?.args[1] as string[];
    expect(asked).toEqual([...first.slice(0, TEAM_PERIOD_MAX), "p119"]);

    // No team asked: the whole organization's first people, the same bound.
    calls = [];
    await rosterScopePeople(roster, []);
    expect((calls.find((c) => c.table === "workers" && c.method === "in")?.args[1] as string[]).length).toBe(TEAM_PERIOD_MAX);
  });

  it("an unread roster is nobody, and nothing is read", async () => {
    expect(await rosterScopePeople(null, [])).toEqual([]);
    expect(createClient).not.toHaveBeenCalled();
  });
});
