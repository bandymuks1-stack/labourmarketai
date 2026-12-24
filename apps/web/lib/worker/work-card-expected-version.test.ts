import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { readProfileSnapshot } from "@/lib/invitations/my-referral-context";
import { saveWorkerCardCore } from "@/lib/worker/work-card-core";
import type { DomainCaller } from "@/lib/domain/caller";

/**
 * #3904 review P2: `workers.updated_at` is microsecond-precise. The version a
 * checked save sends back must be the RAW string PostgREST returned — never
 * round-tripped through a JS Date / toISOString(), which keeps milliseconds
 * only and would make every checked save fail with PT409.
 */
const MICROS = "2026-12-02T10:11:12.123456+00:00";

describe("the work card's expected version reaches the RPC byte for byte", () => {
  it("the profile read keeps PostgREST's string as it is", async () => {
    const sb = {
      from(table: string) {
        const q = {
          select: () => q,
          eq: () => q,
          maybeSingle: async () =>
            table === "workers"
              ? { data: { id: "w-1", current_location_country: null, preferred_countries: null, updated_at: MICROS }, error: null }
              : { data: null, error: null },
          then: (res: (v: unknown) => unknown) => res({ data: [], error: null }),
        };
        return q;
      },
    };
    const snap = await readProfileSnapshot(sb, "p-1");
    expect(snap?.workerUpdatedAt).toBe(MICROS);
  });

  it("the core sends it unchanged as p_expected_updated_at, with p_stamp_confirmed false", async () => {
    const calls: Record<string, unknown>[] = [];
    const supabase = {
      rpc: async (name: string, args: Record<string, unknown>) => {
        if (name === "save_worker_card") calls.push(args);
        return { data: null, error: null };
      },
    };
    const r = await saveWorkerCardCore({ supabase, userId: "p-1" } as unknown as DomainCaller, {
      preferredCountriesVerbatim: ["LT", "Atlantis", "DE"],
      stampConfirmed: false,
      expectedUpdatedAt: MICROS,
    });
    expect(r).toEqual({ ok: true });
    expect(calls).toHaveLength(1);
    expect(calls[0].p_expected_updated_at).toBe(MICROS);
    expect(calls[0].p_stamp_confirmed).toBe(false);
    expect(calls[0].p_preferred_countries).toEqual(["LT", "Atlantis", "DE"]);
  });

  it("refuses an unversioned partial save before the RPC, while full saves keep the old defaults", async () => {
    const rpc = vi.fn(async () => ({ data: null, error: null }));
    const caller = { supabase: { rpc }, userId: "p-1" } as unknown as DomainCaller;
    for (const version of [undefined, null, "", "   "]) {
      const result = await saveWorkerCardCore(caller, {
        stampConfirmed: false,
        locationCountry: "TR",
        ...(version === undefined ? {} : { expectedUpdatedAt: version }),
      });
      expect(result).toEqual({ ok: false, code: "stale" });
    }
    expect(rpc).not.toHaveBeenCalled();
    expect(await saveWorkerCardCore(caller, { locationCountry: "TR" })).toEqual({ ok: true });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("save_worker_card", expect.not.objectContaining({ p_stamp_confirmed: expect.anything() }));
    expect(rpc).toHaveBeenCalledWith("save_worker_card", expect.not.objectContaining({ p_expected_updated_at: expect.anything() }));
  });

  it("a changed row (PT409) is reported as stale, never as an error", async () => {
    const supabase = { rpc: async () => ({ data: null, error: { code: "PT409", message: "Work card changed" } }) };
    const r = await saveWorkerCardCore({ supabase, userId: "p-1" } as unknown as DomainCaller, {
      locationCountry: "TR",
      stampConfirmed: false,
      expectedUpdatedAt: MICROS,
    });
    expect(r).toEqual({ ok: false, code: "stale" });
  });

  it("a partial or checked save never goes to the function that cannot take it (v2, pay by the hour)", async () => {
    const rpc = vi.fn(async () => ({ data: null, error: null }));
    const caller = { supabase: { rpc }, userId: "p-1" } as unknown as DomainCaller;
    for (const pay of [{ payUnit: "hour" as const, salaryMin: 20 }, { payBasis: "net" as const }]) {
      expect(await saveWorkerCardCore(caller, { ...pay, stampConfirmed: false, expectedUpdatedAt: MICROS })).toEqual({
        ok: false,
        code: "invalid",
        message: "partial_pay",
      });
      expect(await saveWorkerCardCore(caller, pay)).toEqual({ ok: true });
    }
    expect(rpc.mock.calls.map((c) => (c as unknown[])[0])).toEqual(["save_worker_card_v2", "save_worker_card_v2"]);
  });

  it("no step on the path converts it through a Date", () => {
    const APP = join(__dirname, "..", "..");
    const read = (f: string) => readFileSync(join(APP, f), "utf8");
    expect(read("lib/invitations/my-referral-context.ts")).toMatch(
      /workerUpdatedAt: typeof w\?\.updated_at === "string" \? w\.updated_at : null,/,
    );
    expect(read("lib/invitations/referral-profile-apply.ts")).toMatch(/expectedUpdatedAt: snap\.workerUpdatedAt/);
    expect(read("lib/invitations/actions.ts")).toMatch(/expectedUpdatedAt: card\.expectedUpdatedAt,/);
    expect(read("lib/worker/work-card-core.ts")).toMatch(/const expected = input\.expectedUpdatedAt \?\? null;/);
    for (const f of ["lib/invitations/my-referral-context.ts", "lib/worker/work-card-core.ts"]) {
      expect(read(f), f).not.toMatch(/updated_?[aA]t[^\n]*(new Date|toISOString|Date\.parse)/);
    }
  });
});
