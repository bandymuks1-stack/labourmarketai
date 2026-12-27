import { beforeEach, describe, expect, it, vi } from "vitest";

import { resolveEntitlements, type EntitlementContext } from "@/lib/billing/entitlements-v1";
import {
  BYTES_PER_GB,
  decideStorage,
  storageAllowance,
  storageGbOfTier,
} from "@/lib/billing/storage-allowance-core";

/**
 * OI-191 — file storage allowance per plan (paid-tiers proposal §1 "File
 * storage", §2 PREMIUM "150 GB of files", §4.2 PREMIUM sale gate). It EXTENDS
 * the existing per-organization quota: the same stored-bytes count, the plan's
 * figure as the ceiling once billing is enforced.
 */

vi.mock("server-only", () => ({}));

let ctx: EntitlementContext;
const entitlementCalls: unknown[] = [];
vi.mock("@/lib/billing/effective-entitlements", () => ({
  getEffectiveEntitlements: async (caller: unknown) => {
    entitlementCalls.push(caller);
    return { ...ctx, profileId: "u-1", cancelAtPeriodEnd: false, currentPeriodEnd: null };
  },
}));

let used: number | null = 0;
vi.mock("@/lib/storage/org-storage-quota", () => ({
  readOrgStorageUsedBytes: async () => used,
  resolveOrgStorageCapBytes: () => 2 * 1024 ** 3,
}));

import { gateOrgStorage } from "./storage-allowance-gate";

const FAIR = 2 * 1024 ** 3;
const GB = BYTES_PER_GB;

const ctxFor = (plan: string | null, opts: { billingActive?: boolean; vip?: boolean } = {}) =>
  resolveEntitlements({
    billingActive: opts.billingActive ?? true,
    isAdmin: false,
    audience: "company",
    subscriptionPlanKey: plan,
    subscriptionStatus: plan ? "active" : null,
    manualOverridePlanKey: null,
    vip: opts.vip,
  });

beforeEach(() => {
  entitlementCalls.length = 0;
  used = 0;
});

describe("the figures come from the catalogue (proposal §1)", () => {
  it("START 5 GB, BUSINESS 50 GB, PREMIUM 150 GB", () => {
    expect(storageGbOfTier("start")).toBe(5);
    expect(storageGbOfTier("business")).toBe(50);
    expect(storageGbOfTier("premium")).toBe(150);
  });
});

describe("storageAllowance (pure)", () => {
  it("billing not enforced: the existing fair-use cap, unchanged", () => {
    expect(storageAllowance(ctxFor("company_premium", { billingActive: false }), FAIR, true)).toEqual({
      capBytes: FAIR,
      fromPlan: false,
      tier: null,
    });
  });

  describe("a plan paid by invoice while billing is not enforced", () => {
    const invoice = (plan: string, billingActive = false) =>
      resolveEntitlements({
        billingActive, isAdmin: false, audience: "company",
        subscriptionPlanKey: null, subscriptionStatus: null, manualOverridePlanKey: plan,
      });
    it("gives the storage that was bought", () => {
      expect(storageAllowance(invoice("company_pilot"), FAIR, true)).toEqual({ capBytes: 5 * GB, fromPlan: false, tier: "start" });
      expect(storageAllowance(invoice("company_premium"), FAIR, true)).toEqual({ capBytes: 150 * GB, fromPlan: false, tier: "premium" });
    });
    it("a count that cannot be read refuses only while billing is enforced", () => {
      const upload = (on: boolean) =>
        decideStorage({ allowance: storageAllowance(invoice("company_pilot", on), FAIR, true), usedBytes: null, incomingBytes: 1 }).allowed;
      expect(upload(false)).toBe(true);
      expect(upload(true)).toBe(false);
    });
    it("never less than the cap a free organization has", () => {
      expect(storageAllowance(invoice("company_pilot"), 9 * GB, true)).toEqual({ capBytes: 9 * GB, fromPlan: false, tier: null });
      expect(storageAllowance(invoice("company_pilot", true), 9 * GB, true).capBytes).toBe(5 * GB);
    });
    it("enforces nothing else: the context itself stays permissive", () => {
      expect(invoice("company_pilot").enforced).toBe(false);
    });
    it("a VIP or a card subscription keeps the fair-use cap there, as before", () => {
      expect(storageAllowance(ctxFor(null, { billingActive: false, vip: true }), FAIR, true).fromPlan).toBe(false);
      expect(storageAllowance(ctxFor("company_business", { billingActive: false }), FAIR, true).fromPlan).toBe(false);
    });
  });

  it("FREE carries no plan figure: the fair-use cap", () => {
    expect(storageAllowance(ctxFor(null), FAIR, true)).toEqual({ capBytes: FAIR, fromPlan: false, tier: null });
  });

  it("each paid plan's figure in bytes", () => {
    expect(storageAllowance(ctxFor("company_pilot"), FAIR, true)).toEqual({ capBytes: 5 * GB, fromPlan: true, tier: "start" });
    expect(storageAllowance(ctxFor("company_business"), FAIR, true)).toEqual({ capBytes: 50 * GB, fromPlan: true, tier: "business" });
    expect(storageAllowance(ctxFor("company_premium"), FAIR, true)).toEqual({ capBytes: 150 * GB, fromPlan: true, tier: "premium" });
  });

  it("a VIP organization is held to the top of the ladder (PREMIUM)", () => {
    expect(storageAllowance(ctxFor(null, { vip: true }), FAIR, true)).toEqual({ capBytes: 150 * GB, fromPlan: true, tier: "premium" });
  });
});

describe("decideStorage (pure)", () => {
  const start = { capBytes: 5 * GB, fromPlan: true, tier: "start" as const };
  it("refuses only the upload that would pass the allowance, naming the next plan", () => {
    expect(decideStorage({ allowance: start, usedBytes: 5 * GB - 10, incomingBytes: 10 })).toMatchObject({ allowed: true });
    expect(decideStorage({ allowance: start, usedBytes: 5 * GB - 10, incomingBytes: 11 })).toEqual({
      allowed: false,
      reason: "storage_quota_exceeded",
      capBytes: 5 * GB,
      usedBytes: 5 * GB - 10,
      next: "business",
    });
  });

  it("an organization already over after a downgrade keeps its files; only new uploads are refused", () => {
    expect(decideStorage({ allowance: start, usedBytes: 40 * GB, incomingBytes: 1 })).toMatchObject({ allowed: false });
  });

  it("unreadable count: a plan figure fails closed, the fair-use cap stays fail-open (as before)", () => {
    expect(decideStorage({ allowance: start, usedBytes: null, incomingBytes: 1 })).toMatchObject({ allowed: false });
    expect(
      decideStorage({ allowance: { capBytes: FAIR, fromPlan: false, tier: null }, usedBytes: null, incomingBytes: 1 }),
    ).toMatchObject({ allowed: true });
  });

  it("PREMIUM is the top: above it the next step is a contract", () => {
    const premium = { capBytes: 150 * GB, fromPlan: true, tier: "premium" as const };
    expect(decideStorage({ allowance: premium, usedBytes: 150 * GB, incomingBytes: 1 })).toMatchObject({ next: "enterprise" });
  });
});

describe("gateOrgStorage (server)", () => {
  const supabase = {} as never;
  it("resolves the ORGANIZATION's plan for the proven organization and applies its figure", async () => {
    ctx = ctxFor("company_pilot");
    used = 3 * GB; // over the 2 GiB fair-use cap, under START's 5 GB
    const g = await gateOrgStorage({ supabase, userId: "u-1", organizationId: "org-1" }, 1000);
    expect(entitlementCalls).toEqual([{ supabase, userId: "u-1", organizationId: "org-1" }]);
    expect(g).toMatchObject({ allowed: true, capBytes: 5 * GB });
  });

  it("FREE under enforcement keeps the fair-use cap", async () => {
    ctx = ctxFor(null);
    used = FAIR;
    expect(await gateOrgStorage({ supabase, userId: "u-1", organizationId: "org-1" }, 1)).toMatchObject({
      allowed: false,
      next: "start",
    });
  });
});
