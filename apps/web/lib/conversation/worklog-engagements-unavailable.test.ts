import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * DECISION 0022 / SEP-7 — a work-relationship read that did not answer is not
 * "no worker profile" and not "no work relationship". It used to be both: the
 * worklog flow then sent a person with real employers to set one up, and the
 * MCP read `worker.engagements.list` answered ok with `no-context`.
 */
const state: { worker: { data: unknown; error: unknown }; contexts: { data: unknown; error: unknown } } = {
  worker: { data: { id: "w-1" }, error: null },
  contexts: { data: [], error: null },
};

vi.mock("next-intl/server", () => ({
  getTranslations: async () => Object.assign((k: string) => k, { has: () => false }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u-1" } } }) },
    from(table: string) {
      const answer = table === "workers" ? state.worker : state.contexts;
      const chain: Record<string, unknown> = {};
      for (const m of ["select", "eq", "in", "order", "is", "not", "limit"]) {
        chain[m] = (...a: unknown[]) => {
          if (m === "in" && a[0] === "status") statuses = a[1] as string[];
          return chain;
        };
      }
      chain.maybeSingle = async () => answer;
      let statuses: string[] = ["active"];
      chain.then = (resolve: (v: unknown) => unknown) =>
        resolve(
          Array.isArray(answer.data)
            ? { ...answer, data: answer.data.filter((r: { status?: string }) => statuses.includes(r.status ?? "active")) }
            : answer,
        );
      return chain;
    },
  }),
}));

import { listWorkLogEngagements } from "./worklog-engagements";

beforeEach(() => {
  state.worker = { data: { id: "w-1" }, error: null };
  state.contexts = { data: [], error: null };
});

describe("work relationships for the worklog: a failed read is not 'none'", () => {
  it("a failed worker read is unavailable, not 'no worker profile'", async () => {
    state.worker = { data: null, error: { code: "57014" } };
    expect(await listWorkLogEngagements()).toEqual({ kind: "unavailable" });
  });

  it("no worker row (read answered) is still 'no-worker'", async () => {
    state.worker = { data: null, error: null };
    expect(await listWorkLogEngagements()).toEqual({ kind: "no-worker" });
  });

  it("a failed relationship read is unavailable, not 'no work relationship'", async () => {
    state.contexts = { data: null, error: { code: "57014" } };
    expect(await listWorkLogEngagements()).toEqual({ kind: "unavailable" });
  });

  it("jobs that have all ended are named beside 'nothing to record into'; a paused one is not said as ended", async () => {
    const organization = (n: string) => ({ organization_id: n, organizations: { display_name: n, legal_name: null } });
    state.contexts = {
      data: [
        { status: "ended", ...organization("Alfa") },
        { status: "paused", ...organization("Beta") },
      ],
      error: null,
    };
    expect(await listWorkLogEngagements()).toEqual({ kind: "no-context", endedOrgNames: ["Alfa"] });
  });
});
