import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * PERF 2026-12-15 — how many times the scouting page WAITS for the database.
 *
 * `/dashboard/company/scouting` asked its reads one after another inside the
 * scouting core: share, need, skill bridge, location, raised hands, then three
 * retrieval tiers in turn, the pool, its facts and the shortlist. Each wait is
 * one round trip plus the queue of the shared pool, and the page paid the sum.
 *
 * This suite runs the REAL readers against a fake client that answers every
 * outstanding read together, once nothing else can run. One such answer is one
 * WAVE: reads asked together share a wave, a read that waits for another's
 * answer starts the next one. The waves are the sequential round trips.
 */

type Answer = { data: unknown; error: { code?: string; message?: string } | null };
type Call = { kind: "from" | "rpc"; name: string; ops: string[]; args: unknown[][]; wave: number };

const calls: Call[] = [];
let waves = 0;
let waiting: (() => void)[] = [];
let answer: (c: Call) => Answer = () => ({ data: [], error: null });

function nextWave(): Promise<void> {
  return new Promise((done) => {
    waiting.push(done);
    if (waiting.length > 1) return;
    setImmediate(() => {
      const batch = waiting;
      waiting = [];
      waves += 1;
      for (const release of batch) release();
    });
  });
}

function query(kind: Call["kind"], name: string, firstArgs: unknown[] = []) {
  const call: Call = { kind, name, ops: [], args: [firstArgs], wave: 0 };
  const run = async (): Promise<Answer> => {
    call.wave = waves + 1;
    calls.push(call);
    const a = answer(call);
    await nextWave();
    if (a.error?.code === "THROW") throw new Error("transport");
    if (call.ops.includes("maybeSingle") && Array.isArray(a.data)) {
      return { data: a.data[0] ?? null, error: a.error };
    }
    return a;
  };
  const chain: Record<string, unknown> = {};
  for (const op of ["select", "eq", "in", "is", "not", "or", "ilike", "overlaps", "order", "limit", "range", "maybeSingle"]) {
    chain[op] = (...args: unknown[]) => {
      call.ops.push(op);
      call.args.push(args);
      return chain;
    };
  }
  chain.then = (ok: (v: Answer) => unknown, fail: (e: unknown) => unknown) => run().then(ok, fail);
  return chain;
}

const USER = "00000000-0000-4000-8000-000000000001";
const ORG = "00000000-0000-4000-8000-0000000000a1";
const REQ = "00000000-0000-4000-8000-0000000000d1";
const W_RELATED = "00000000-0000-4000-8000-0000000000e1";
const W_FOUND = "00000000-0000-4000-8000-0000000000e2";

const client = {
  auth: { getUser: async () => ({ data: { user: { id: USER } } }) },
  from: (t: string) => query("from", t),
  rpc: (n: string, a: unknown) => query("rpc", n, [a]),
};

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => client }));
vi.mock("@/lib/company/employer-company-context", () => ({
  requireEmployerCompany: async () => ({ ok: false, reason: "personal-workspace" }),
  resolveEmployerCompanyContext: async () => ({ kind: "unavailable" }),
}));
vi.mock("@/lib/telemetry/server-funnel", () => ({ emitServerFunnelEvent: () => {} }));

import { loadDemandHistory } from "@/lib/demand/demand-history-facts";
import { readConfirmedWorkBySkill } from "@/lib/evidence/confirmed-work-read";
import { buildSupplyCandidates } from "@/lib/market/match-subject";
import { readSignalsForWorkers } from "@/lib/organization-evidence/history-signals-read";
import { loadDemandPipelineFacts } from "@/lib/pipeline/candidate-pipeline-facts";
import { runScoutingCore, type ScoutingEmployer } from "@/lib/scouting/scouting";

const EMPLOYER: ScoutingEmployer = {
  companyId: "00000000-0000-4000-8000-0000000000c1",
  organizationId: ORG,
  organizationName: "Real Builders UAB",
  role: "owner",
};

const NEED_ROW = {
  id: REQ,
  title: "Sandėlio darbuotojas",
  status: "submitted",
  need_summary: "warehouse worker order picking",
  role_or_work_type: null,
  notes: null,
  country: "LT",
  location: null,
  language_requirement: null,
  payload: null,
  created_at: "2026-12-01T08:00:00.000Z",
  profile_id: USER,
};

const PROFILE = {
  availability_status: "available",
  available_from: null,
  current_location_country: "LT",
  preferred_countries: ["LT"],
  salary_min_eur: null,
  preferred_contract_type: null,
  experience_years: 3,
};

const ROWS: Record<string, unknown[]> = {
  customer_requests: [NEED_ROW],
  skills: [{ id: "sk-1", slug: "order-picking", esco_uri: null }],
  professions: [{ id: "pr-1", slug: "welder" }],
  worker_skills: [
    { worker_id: W_RELATED, skill_id: "sk-1", source: "self_declared", verified: false, skills: { slug: "order-picking", esco_uri: null } },
  ],
  worker_professions: [{ worker_id: W_RELATED, is_primary: true, professions: { slug: "welder" } }],
  workers: [
    { id: W_RELATED, profile_id: "p-1", display_name: "Ona", headline: null, created_at: "2026-11-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z", ...PROFILE },
  ],
  list_discoverable_worker_ids_v1: [{ id: W_FOUND }],
  list_discoverable_worker_profiles_v1: [
    { id: W_FOUND, last_active_week: "2026-12-07", is_synthetic_fixture: false, has_available_from: false, detail_unlocked: true, ...PROFILE },
  ],
};

const standard = (c: Call): Answer => ({ data: ROWS[c.name] ?? [], error: null });
const scout = (requestId = REQ) => runScoutingCore({ supabase: client as never, userId: USER }, EMPLOYER, requestId);
const of = (name: string) => calls.filter((c) => c.name === name);

beforeEach(() => {
  calls.length = 0;
  waves = 0;
  waiting = [];
  answer = standard;
});

describe("the scouting core waits for the slowest read of a stage, not for the sum", () => {
  it("a structured need: at most 7 waves from the need to its ranked candidates", async () => {
    const r = await scout();
    expect(r).toMatchObject({ kind: "ok", inEmployerWorkspace: true });
    if (r.kind !== "ok") return;
    // The answer is whole: the related person AND the one found by consent.
    expect(r.candidates.map((c) => c.workerId).sort()).toEqual([W_RELATED, W_FOUND]);
    expect(r.statesUnreadable).toBeUndefined();
    // need (1) · tier lookup (2) · tier ids (3) · backfill (4) · rows (5) ·
    // projection (6) · facts (7). It was 16 before.
    expect(waves).toBeLessThanOrEqual(7);
  });

  it("every read keyed by the need alone is asked in the first wave, once", async () => {
    await scout();
    for (const t of [
      "agency_client_request_shares",
      "customer_requests",
      "company_demand_locations",
      // The need's side reads raised hands through this function, never the table.
      "demand_interest_counterparty_states_v1",
      "demand_shortlist",
    ]) {
      expect(of(t).map((c) => c.wave), t).toEqual([1]);
    }
    expect(of("demand_interest_signals")).toEqual([]);
  });

  it("the skill, profession and country tiers run side by side", async () => {
    const pool = await buildSupplyCandidates(client as never, {
      need: { skillIds: ["order-picking"], escoSkillUris: [], professionSlug: "welder", country: "LT" },
    });
    expect(pool.candidates).toHaveLength(2);
    // skills, professions and the country ids all start together.
    expect(of("skills")[0]?.wave).toBe(1);
    expect(of("professions")[0]?.wave).toBe(1);
    expect(of("list_discoverable_worker_ids_v1")[0]?.wave).toBe(1);
    expect(waves).toBeLessThanOrEqual(6);
  });
});

describe("asking together changes no answer", () => {
  it("a need that is neither this workspace's nor shared stays not found", async () => {
    answer = (c) => (c.name === "customer_requests" ? { data: [], error: null } : standard(c));
    expect(await scout()).toEqual({ kind: "not-found" });
    // No unfiltered re-read without a live share, and no candidate was read.
    expect(of("customer_requests")).toHaveLength(1);
    expect(of("customer_requests")[0]?.ops).toContain("or");
    expect(of("workers")).toEqual([]);
  });

  it("a need a client shared with this agency is still admitted by the share", async () => {
    answer = (c) => {
      if (c.name === "agency_client_request_shares") return { data: [{ id: "share-1" }], error: null };
      if (c.name === "customer_requests") return { data: c.ops.includes("or") ? [] : [NEED_ROW], error: null };
      return standard(c);
    };
    const r = await scout();
    expect(r).toMatchObject({ kind: "ok", inEmployerWorkspace: false });
    expect(of("customer_requests")).toHaveLength(2);
    expect(waves).toBeLessThanOrEqual(8);
  });

  it.each([
    { status: "submitted", inWorkspace: true },
    { status: "closed", inWorkspace: true },
    { status: "submitted", inWorkspace: false },
    { status: "closed", inWorkspace: false },
  ])("an unstructured $status need records exact workspace access ($inWorkspace)", async ({ status, inWorkspace }) => {
    const row = { ...NEED_ROW, status, title: "Ieškome žmonių", need_summary: null, profile_id: "another-author" };
    answer = (c) => {
      if (c.name === "agency_client_request_shares") return { data: [{ id: "share-1" }], error: null };
      if (c.name === "customer_requests") {
        return { data: c.ops.includes("or") && !inWorkspace ? [] : [row], error: null };
      }
      return standard(c);
    };
    expect(await scout(REQ.toUpperCase())).toMatchObject({
      kind: "not-structured",
      demand: { id: REQ, status, ownedByCaller: false },
      inEmployerWorkspace: inWorkspace,
      handRaisers: [],
    });
    expect(of("customer_requests")).toHaveLength(inWorkspace ? 1 : 2);
  });

  it.each([
    { kind: "agency_offer" }, { kind: "unclassified" },
    { payload: { help_type: "support" } },
    { payload: { privacy_request_type: "data_export" } },
    { payload: { source: "privacy_self_service" } },
  ])("an exact scouting link still requires a genuine labour demand", async (fields) => {
    answer = (c) => c.name === "customer_requests" ? { data: [{ ...NEED_ROW, ...fields }], error: null } : standard(c);
    expect(await scout()).toEqual({ kind: "not-found" });
    expect(of("workers")).toEqual([]);
  });

  it("a failed share read with no own need is 'could not be read', never 'not found'", async () => {
    answer = (c) => {
      if (c.name === "agency_client_request_shares") return { data: null, error: { code: "57014" } };
      if (c.name === "customer_requests") return { data: [], error: null };
      return standard(c);
    };
    expect(await scout()).toEqual({ kind: "error", message: "share_read_failed" });
  });

  it.each(["57014", "THROW"])("a failed state read (%s) is named, never shown as empty", async (code) => {
    answer = (c) =>
      ["demand_interest_counterparty_states_v1", "demand_shortlist", "company_demand_locations"].includes(c.name)
        ? { data: null, error: { code } }
        : standard(c);
    const r = await scout();
    expect(r.kind).toBe("ok");
    if (r.kind !== "ok") return;
    expect([...(r.statesUnreadable ?? [])].sort()).toEqual(["interest", "shortlist"]);
    expect(r.retrieval.unreadableFacts).toContain("location");
    // Anyone may have withdrawn: contact is withheld from everyone.
    expect(r.candidates.length).toBeGreaterThan(0);
    expect(r.candidates.every((c) => c.canContact === false)).toBe(true);
  });
});

describe("the readers beside the pool", () => {
  const ids = Array.from({ length: 450 }, (_, i) => `w-${i}`);

  it("the roster links of a 450-worker pool are one wave, and one failed chunk fails the read", async () => {
    answer = () => ({ data: [], error: null });
    expect(await readSignalsForWorkers(client as never, ids)).toEqual({ kind: "ok", byWorker: new Map() });
    expect(of("organization_people")).toHaveLength(5);
    expect(waves).toBe(1);

    answer = () => ({ data: null, error: calls.length === 8 ? { code: "57014" } : null });
    expect(await readSignalsForWorkers(client as never, ids)).toEqual({ kind: "unavailable", reason: "read_failed" });
  });

  it("confirmed work reads its entries and their corrections together; a failure is unknown", async () => {
    answer = () => ({ data: [], error: null });
    expect(await readConfirmedWorkBySkill(client, [{ id: "w-1", profileId: null }])).toEqual(new Map());
    expect(waves).toBe(1);
    answer = (c) => ({ data: [], error: String(c.args[1]?.[0]) === "id, correction_of" ? { code: "57014" } : null });
    expect(await readConfirmedWorkBySkill(client, [{ id: "w-1", profileId: null }])).toBeNull();
  });

  it("bookings and conversations are one wave", async () => {
    const facts = await loadDemandPipelineFacts(REQ, [W_RELATED]);
    expect(facts.unreadable).toBe(false);
    expect(waves).toBe(1);
  });

  it("the need's history is two waves: the need beside its proposals, then their events", async () => {
    answer = (c) =>
      c.name === "booking_register_v1" ? { data: [{ id: "b-1", worker_id: W_RELATED }], error: null } : standard(c);
    expect(await loadDemandHistory(REQ)).not.toBeNull();
    expect(waves).toBe(2);
  });
});

describe("the page", () => {
  const page = readFileSync(
    resolve(__dirname, "../../app/[locale]/dashboard/company/scouting/page.tsx"),
    "utf8",
  );

  it("a link that names its need starts the search without waiting for the picker or the supply list", () => {
    expect(page).toContain("const unasked = request === undefined ? await pickerRead : null;");
    const search = page.indexOf("runScouting(selected, requestedFilters)");
    expect(page.indexOf("const pickerRead = Promise.all([")).toBeLessThan(search);
    expect(page.indexOf("const availableSupplyRead = ")).toBeLessThan(search);
    expect(page.indexOf("const [{ demands, teamOffersWaiting }, pendingInterest] = await pickerRead")).toBeGreaterThan(search);
  });
});
