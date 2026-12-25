/**
 * ENTITLEMENT PARITY (WEB / MCP / mobile) — the open-needs gate takes ONE
 * decision from (client, profile, organization) with NO cookie session. A
 * bearer caller (no cookie) must get the same plan/limit verdict as the web
 * caller for the same organization; billing off stays permissive.
 */
import { describe, expect, it, vi, beforeEach } from "vitest";

const state = vi.hoisted(() => ({
  cookieUser: null as { id: string } | null, // a bearer request has no cookie session
  config: { state: "stripe_live", reason: "ok", testMode: false, paymentsEnabled: true, mode: "live" } as Record<string, unknown>,
  subsByOrg: {} as Record<string, Array<Record<string, unknown>>>,
  activeNeeds: 0,
  needsReadFails: false,
  orgFiltersSeen: [] as unknown[],
  subsError: null as { code?: string } | null,
  orgCreatedAt: "2026-12-11T00:00:00+00:00" as string | null,
  orgReadFails: false,
  needFilters: [] as unknown[][],
}));

// Sales opened in these scenarios: the shipped constant is null until launch.
vi.mock("@/lib/billing/existing-organization", async (original) => {
  const real = await original<typeof import("@/lib/billing/existing-organization")>();
  return { ...real, readOrganizationAge: (id: string) => real.readOrganizationAge(id, "2026-12-11T00:00:00.000Z") };
});
function client(kind: "user" | "admin") {
  return {
    auth: { getUser: async () => ({ data: { user: state.cookieUser } }) },
    from(table: string) {
      const f: Record<string, unknown> = {};
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const b: any = {
        select() { return b; },
        eq(c: string, v: unknown) { f[c] = v; return b; },
        is(c: string, v: unknown) { if (table === "customer_requests") state.needFilters.push([c, v]); return b; },
        order() { return b; }, in() { return b; }, or() { return b; },
        // Only the service-role reader sees the organization row here.
        async maybeSingle() {
          if (table !== "organizations" || kind !== "admin") return { data: null, error: null };
          return state.orgReadFails
            ? { data: null, error: { code: "57014" } }
            : { data: state.orgCreatedAt === null ? null : { created_at: state.orgCreatedAt }, error: null };
        },
        then(ok: (v: unknown) => unknown, err?: (e: unknown) => unknown) {
          let out: unknown;
          if (table === "profile_roles") out = { data: [{ role: "company" }], error: null };
          else if (table === "billing_subscriptions") {
            state.orgFiltersSeen.push(f.organization_id);
            out = state.subsError
              ? { data: null, error: state.subsError }
              : { data: state.subsByOrg[String(f.organization_id)] ?? [], error: null };
          } else if (table === "customer_requests") {
            out = state.needsReadFails ? { count: null, error: { code: "x" } } : { count: state.activeNeeds, error: null };
          } else out = { data: [], error: null };
          void kind;
          return Promise.resolve(out).then(ok, err);
        },
      };
      return b;
    },
  };
}

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => client("user")) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => client("admin")) }));
vi.mock("@/lib/auth/superadmin", () => ({
  isSuperadmin: vi.fn(async () => false),
  isSuperadminFor: vi.fn(async () => false),
}));
vi.mock("@/lib/billing/config", () => ({
  getBillingConfig: () => state.config,
  getBillingConfigFor: () => state.config,
}));
vi.mock("@/lib/billing/billing-subject", () => ({
  // the cookie workspace resolver: a bearer request has none
  resolveBillingSubject: vi.fn(async () => ({ subject: null })),
}));

import { gateOpenNeeds } from "./open-needs-gate";
import { openNeedsUsageView } from "./open-needs-usage";

const PAID = { plan_key: "company_pilot", status: "active", provider_subscription_id: "sub_1", updated_at: "2026-10-01T00:00:00Z" };
const bearer = () => client("user") as never;

beforeEach(() => {
  state.cookieUser = null;
  state.config = { state: "stripe_live", reason: "ok", testMode: false, paymentsEnabled: true, mode: "live" };
  state.subsByOrg = {};
  state.activeNeeds = 0;
  state.needsReadFails = false;
  state.orgFiltersSeen = [];
  state.subsError = null;
  state.orgCreatedAt = "2026-12-11T00:00:00+00:00";
  state.orgReadFails = false;
  state.needFilters = [];
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("existing organizations are never refused by the FREE limit (owner decision 2026-12-09)", () => {
  it.each(["2026-12-10T23:59:59.999+00:00", "2026-09-01T00:00:00Z", "2026-12-11T01:30:00+02:00"])(
    "created %s (before the cutoff), many active needs → allowed, uncounted, no usage line",
    async (createdAt) => {
      state.orgCreatedAt = createdAt;
      state.activeNeeds = 12;
      const g = await gateOpenNeeds(bearer(), "org-1", "u-1");
      expect(g).toEqual({ allowed: true, enforced: true, limit: null, used: 0 });
      expect(openNeedsUsageView(g)).toEqual({ visible: false });
      expect(state.needFilters).toEqual([]);
    },
  );
  it("an unreadable count cannot refuse an existing organization", async () => {
    state.orgCreatedAt = "2026-09-01T00:00:00Z";
    state.needsReadFails = true;
    expect((await gateOpenNeeds(bearer(), "org-1", "u-1")).allowed).toBe(true);
  });
  it("the cutoff instant itself is a NEW organization: the limit applies", async () => {
    state.activeNeeds = 1;
    expect((await gateOpenNeeds(bearer(), "org-1", "u-1")).allowed).toBe(false);
  });
  it.each([
    ["read error", () => { state.orgReadFails = true; }],
    ["no row", () => { state.orgCreatedAt = null; }],
    ["unparseable date", () => { state.orgCreatedAt = "soon"; }],
  ])("creation date unreadable (%s) → not refused, and logged", async (_n, arrange) => {
    arrange();
    state.activeNeeds = 5;
    expect((await gateOpenNeeds(bearer(), "org-1", "u-1")).allowed).toBe(true);
    expect(console.error).toHaveBeenCalled();
  });
});

describe("the plan could not be read → never refused as FREE (owner rule: no plan lost to a read failure)", () => {
  it("a new organization whose subscription read fails is not refused, gets no paid plan, and the next read decides", async () => {
    state.activeNeeds = 3;
    state.subsError = { code: "57014" };
    const g = await gateOpenNeeds(bearer(), "org-1", "u-1");
    expect(g.allowed).toBe(true);
    expect(g.allowed && g.enforced).toBe(false);
    state.subsError = null;
    expect((await gateOpenNeeds(bearer(), "org-1", "u-1")).allowed).toBe(false);
  });
});

describe("what counts as a need", () => {
  it("requests to the platform (help desk, privacy) are left out of the count", async () => {
    await gateOpenNeeds(bearer(), "org-1", "u-1");
    expect(state.needFilters).toEqual([
      ["payload->>privacy_request_type", null],
      ["payload->>help_type", null],
    ]);
  });
});

describe("gateOpenNeeds without a cookie session (bearer / MCP / mobile)", () => {
  it("billing not enforced: unchanged, permissive", async () => {
    state.config = { state: "disabled", reason: "off", testMode: false, paymentsEnabled: false, mode: "off" };
    const g = await gateOpenNeeds(bearer(), "org-1", "u-1");
    expect(g.allowed).toBe(true);
    expect(g.allowed && g.enforced).toBe(false);
  });

  it("enforced + FREE organization at its cap: refused with the upgrade step (not a free_worker refusal)", async () => {
    state.activeNeeds = 1;
    const g = await gateOpenNeeds(bearer(), "org-1", "u-1");
    expect(g.allowed).toBe(false);
    if (!g.allowed) {
      expect(g.planKey).toBe("free_organization");
      expect(g.limit).toBe(1);
      expect(g.next).toBe("upgrade");
    }
  });

  it("enforced + FREE organization under its cap: allowed (the first need)", async () => {
    state.activeNeeds = 0;
    const g = await gateOpenNeeds(bearer(), "org-1", "u-1");
    expect(g.allowed).toBe(true);
  });

  it("enforced + PAID organization: no numeric ceiling — 10, 11 and 500 active needs are all allowed", async () => {
    state.subsByOrg["org-1"] = [PAID];
    for (const n of [9, 10, 11, 500]) {
      state.activeNeeds = n;
      const g = await gateOpenNeeds(bearer(), "org-1", "u-1");
      expect(g.allowed, String(n)).toBe(true);
      if (g.allowed) expect(g.limit).toBeNull();
    }
  });

  it("cross-org: another organization's paid plan never entitles this organization", async () => {
    state.subsByOrg["org-other"] = [PAID];
    state.activeNeeds = 1;
    const g = await gateOpenNeeds(bearer(), "org-1", "u-1");
    expect(g.allowed).toBe(false);
    expect(state.orgFiltersSeen).toEqual(["org-1"]);
  });

  it("an unreadable count fails closed once enforced for a metered plan; an unmetered plan is never counted", async () => {
    state.needsReadFails = true;
    expect((await gateOpenNeeds(bearer(), "org-1", "u-1")).allowed).toBe(false); // FREE, metered
    state.subsByOrg["org-1"] = [PAID];
    expect((await gateOpenNeeds(bearer(), "org-1", "u-1")).allowed).toBe(true); // unmetered
  });

  it("parity: a web caller (cookie user present) and a bearer caller get the SAME verdict for the same organization", async () => {
    state.subsByOrg["org-1"] = [PAID];
    state.activeNeeds = 25;
    const bearerVerdict = await gateOpenNeeds(bearer(), "org-1", "u-1");
    state.cookieUser = { id: "u-1" };
    const webVerdict = await gateOpenNeeds(client("user") as never, "org-1", "u-1");
    expect(webVerdict).toEqual(bearerVerdict);
  });
});

describe("authority: the organization id is never caller-asserted", () => {
  it("the MCP lifecycle/create paths derive the organization from the membership-proven employer gate before the billing gate", async () => {
    const { readFileSync } = await import("node:fs");
    const ops = readFileSync("lib/capabilities/employer-operations-capabilities.ts", "utf8");
    expect(ops).toContain("requireEmployerCompanyForCaller");
    expect(ops).toContain("organizationId: employer.organizationId");
    const demand = readFileSync("lib/demand/demand-request.ts", "utf8");
    expect(demand).toContain("gateOpenNeeds(supabase, employer.organizationId, caller.userId)");
  });
});
