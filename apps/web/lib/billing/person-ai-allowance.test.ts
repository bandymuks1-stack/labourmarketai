import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ personState: "disabled" as string, addOnReads: 0 }));

vi.mock("@/lib/billing/config", () => ({
  getPersonBillingConfig: () => ({ state: state.personState, testMode: true }),
}));
vi.mock("@/lib/billing/person-addons", () => ({
  readPersonAddOns: vi.fn(async () => {
    state.addOnReads += 1;
    return { addOns: new Set(), grants: new Set(), reason: "none_held" };
  }),
}));
vi.mock("@/lib/usage/usage-cost-store", () => ({ usageLedgerReadClient: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => ({})) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => ({})) }));

import { AI_PLUS_GRANT } from "./person-ai-allowance-core";
import {
  personAiAllowanceForRun,
  readPersonAiAllowance,
  readPersonMonthMeteredCents,
  type PersonSpendDb,
} from "./person-ai-allowance";
import { usageLedgerReadClient } from "@/lib/usage/usage-cost-store";

type Call = [string, ...unknown[]];

function fakeDb(rows: unknown[], calls: Call[] = []): PersonSpendDb {
  const chain: Record<string, (...a: unknown[]) => unknown> = {};
  for (const m of ["select", "eq", "is", "in", "neq", "gte", "lt", "order"]) {
    chain[m] = (...a: unknown[]) => {
      calls.push([m, ...a]);
      return chain;
    };
  }
  chain.range = () => Promise.resolve({ data: rows, error: null });
  return {
    from: (t: string) => {
      calls.push(["from", t]);
      return chain;
    },
  } as unknown as PersonSpendDb;
}

const FIGURES = { baseMonthlyCents: 50, plusExtraMonthlyCents: 450 };

describe("per-person AI allowance — server read (OI-197)", () => {
  beforeEach(() => {
    state.personState = "disabled";
    state.addOnReads = 0;
    vi.mocked(usageLedgerReadClient).mockReset();
  });

  it("reads the existing ledger keyed to the person only: own profile, no organization, metered tasks, not rejected", async () => {
    const calls: Call[] = [];
    const cents = await readPersonMonthMeteredCents(
      "p-1",
      fakeDb([{ cost: { actualCents: 7 }, status: "success", feature_code: "explain_match", organization_id: null }], calls),
      new Date("2026-12-09T10:00:00Z"),
    );
    expect(cents).toBe(7);
    expect(calls).toContainEqual(["from", "usage_cost_events"]);
    expect(calls).toContainEqual(["eq", "profile_id", "p-1"]);
    expect(calls).toContainEqual(["eq", "event_type", "usage"]);
    expect(calls).toContainEqual(["is", "organization_id", null]);
    expect(calls).toContainEqual(["neq", "status", "rejected"]);
    expect(calls).toContainEqual(["gte", "occurred_at", "2026-12-01T00:00:00.000Z"]);
    expect(calls).toContainEqual(["lt", "occurred_at", "2027-01-01T00:00:00.000Z"]);
    const inCall = calls.find((c) => c[0] === "in");
    expect(inCall?.[1]).toBe("feature_code");
  });

  it("an unreadable ledger is null, never 0", async () => {
    const db = {
      from: () => {
        throw new Error("down");
      },
    } as unknown as PersonSpendDb;
    expect(await readPersonMonthMeteredCents("p-1", db)).toBeNull();
  });

  it("DARK: switch off → no ledger read, no add-on read, allowed", async () => {
    const a = await readPersonAiAllowance("p-1", { figures: FIGURES });
    expect(a).toMatchObject({ enforced: false, allowed: true, reason: "person_billing_disabled" });
    expect(state.addOnReads).toBe(0);
    expect(usageLedgerReadClient).not.toHaveBeenCalled();
  });

  it("DARK: switch on but a figure set back to open → no read, allowed", async () => {
    state.personState = "stripe_test";
    const a = await readPersonAiAllowance("p-1", { figures: null });
    expect(a).toMatchObject({ enforced: false, allowed: true, reason: "unconfigured" });
    expect(state.addOnReads).toBe(0);
    expect(usageLedgerReadClient).not.toHaveBeenCalled();
  });

  it("live meter: AI Plus raises the allowance over the same spend", async () => {
    const spend = [{ cost: { actualCents: 60 }, status: "success", feature_code: "explain_match", organization_id: null }];
    const base = await readPersonAiAllowance("p-1", {
      personBillingActive: true,
      figures: FIGURES,
      addOns: { addOns: new Set(), grants: new Set(), reason: "none_held" },
      db: fakeDb(spend),
    });
    expect(base).toMatchObject({ allowed: false, allowanceCents: 50, usedCents: 60 });
    const plus = await readPersonAiAllowance("p-1", {
      personBillingActive: true,
      figures: FIGURES,
      addOns: { addOns: new Set(["person_ai_plus"]), grants: new Set([AI_PLUS_GRANT]), reason: "ok" },
      db: fakeDb(spend),
    });
    expect(plus).toMatchObject({ allowed: true, allowanceCents: 500, remainingCents: 440, aiPlus: true });
  });

  it("per run: switch off (today), unmetered tasks and organization runs return undefined with no read", async () => {
    expect(await personAiAllowanceForRun("p-1", "explain_match", null)).toBeUndefined();
    state.personState = "stripe_test";
    expect(await personAiAllowanceForRun("p-1", "extract_cv", null)).toBeUndefined();
    expect(await personAiAllowanceForRun("p-1", "explain_match", "org-1")).toBeUndefined();
    expect(state.addOnReads).toBe(0);
    expect(usageLedgerReadClient).not.toHaveBeenCalled();
  });

  it("per run, switch on, real figures: the free base is 50 cents; an unreadable ledger lets the run through", async () => {
    state.personState = "stripe_test";
    vi.mocked(usageLedgerReadClient).mockResolvedValue(
      fakeDb([{ cost: { actualCents: 49 }, status: "success", feature_code: "explain_match", organization_id: null }]),
    );
    expect(await personAiAllowanceForRun("p-1", "explain_match", null)).toMatchObject({
      enforced: true, allowed: true, allowanceCents: 50, usedCents: 49, remainingCents: 1,
    });
    vi.mocked(usageLedgerReadClient).mockResolvedValue(
      fakeDb([{ cost: { actualCents: 50 }, status: "success", feature_code: "explain_match", organization_id: null }]),
    );
    expect(await personAiAllowanceForRun("p-1", "explain_match", null)).toMatchObject({ allowed: false, allowanceCents: 50 });
    vi.mocked(usageLedgerReadClient).mockRejectedValue(new Error("down"));
    expect(await personAiAllowanceForRun("p-1", "explain_match", null)).toMatchObject({
      allowed: true, usedCents: null, reason: "spend_unreadable",
    });
  });
});
