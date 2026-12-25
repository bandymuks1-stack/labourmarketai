/**
 * What a person may ORDER and WITHDRAW from on their account page (FN-7.31).
 * First the real state: nothing is offered. Then test-only terms, statements
 * and sellable copies of the catalogue prove that each missing piece alone
 * keeps the box closed.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  config: { state: "stripe_test", testMode: true, paymentsEnabled: true, reason: "ok" } as Record<string, unknown>,
  live: true, prices: {} as Record<string, string>, raw: vi.fn(), provider: vi.fn(),
  events: {} as Record<string, { processed: boolean; payload: Record<string, unknown> } | undefined>,
}));
vi.mock("@/lib/billing/config", () => ({ getPersonBillingConfig: () => m.config }));
vi.mock("@/lib/commercial/live-payments-flag", () => ({ readLiveOrdersOpen: async () => m.live }));
vi.mock("@/lib/billing/prices", () => ({ personAddOnPriceIdFor: (s: string, i: string) => m.prices[`${s}:${i}`] ?? null }));
vi.mock("@/lib/billing/subscription-store", () => ({
  readWebhookEvent: async (id: string) => (id in m.events ? m.events[id] : null),
}));
vi.mock("@/lib/billing/provider", () => ({ getBillingProvider: m.provider }));

import { listPersonAddOnContracts, readPersonAddOnAccount } from "@/lib/billing/person-addon-account";
import { PERSON_ADDON_CATALOGUE } from "@/lib/commercial/plan-catalogue";
import { locales } from "@/lib/i18n/config";

const NOW = new Date("2026-12-23T12:00:00Z");
const TERMS = { slug: "consumer-terms", version: "v1", documentSha256: "a".repeat(64), path: "/x" };
const TEXTS = {
  lt: {
    termsVersion: "v1", acceptTerms: "f", withdrawalRight: "f", immediateStart: "f",
    products: Object.fromEntries(PERSON_ADDON_CATALOGUE.map((a) => [a.slug, "f"])),
  },
};
const SELLABLE = PERSON_ADDON_CATALOGUE.map((a) => ({ ...a, launch: "sellable" as const, blockedBy: [] }));

let rows: Record<string, unknown>[] | null = [];
const filters: unknown[][] = [];
const supabase = {
  from: () => {
    const q: Record<string, unknown> = {};
    for (const k of ["select", "eq", "in"]) q[k] = (...a: unknown[]) => { filters.push([k, ...a]); return q; };
    q.limit = async () => (rows ? { data: rows, error: null } : { data: null, error: { code: "x" } });
    return q;
  },
  auth: { getUser: async () => ({ data: { user: { email: "p@example.com" } } }) },
} as never;
const row = (o: Record<string, unknown> = {}) => ({
  id: "row-1", plan_key: "person_ai_plus", status: "active", provider_customer_id: "cus_1", provider_subscription_id: "sub_1",
  organization_id: null, origin_organization_id: null, ...o,
});
const read = (o: Partial<Parameters<typeof readPersonAddOnAccount>[0]> = {}) =>
  readPersonAddOnAccount({ supabase, userId: "person-1", locale: "lt", testMode: true, justOrdered: false, ...o });
const open = (o: Partial<Parameters<typeof readPersonAddOnAccount>[0]> = {}) =>
  read({ terms: TERMS, texts: TEXTS, catalogue: SELLABLE, ...o });
const slugs = (a: Awaited<ReturnType<typeof read>>) => a.offers.map((o) => o.addOn.slug);

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  rows = [];
  filters.length = 0;
  m.events = {};
  m.live = true;
  m.config = { state: "stripe_test", testMode: true, paymentsEnabled: true, reason: "ok" };
  m.prices = {
    "person_ai_plus:month": "p1", "person_ai_plus:year": "p2", "person_cv_languages:month": "p3",
    "person_ai_cv_bundle:month": "p4",
  };
  m.raw.mockReset().mockResolvedValue({ ok: true, object: { created: NOW.getTime() / 1000 - 86_400 } });
  m.provider.mockReset().mockResolvedValue({ retrieveSubscriptionRaw: m.raw });
  return () => vi.useRealTimers();
});

describe("ordering is off", () => {
  it.each(locales)("%s: with payments, the person switch and every price on, nothing is offered", async (locale) => {
    expect(await read({ locale })).toEqual({ offers: [], withdrawable: [], email: "" });
    expect(m.provider).not.toHaveBeenCalled();
  });

  it("each missing piece alone keeps every box closed; all together open them", async () => {
    expect(slugs(await open())).toEqual(["person_ai_plus", "person_cv_languages", "person_ai_cv_bundle"]);
    expect(slugs(await open({ terms: null }))).toEqual([]);
    expect(slugs(await open({ texts: {} }))).toEqual([]);
    expect(slugs(await open({ locale: "de" }))).toEqual([]);
    expect(slugs(await open({ catalogue: PERSON_ADDON_CATALOGUE }))).toEqual([]);
    expect(slugs(await open({ justOrdered: true }))).toEqual([]);
    m.live = false;
    expect(slugs(await open())).toEqual([]);
    m.live = true;
    m.config = { ...m.config, state: "disabled", reason: "person_billing_disabled" };
    expect(slugs(await open())).toEqual([]);
    m.config = { ...m.config, state: "stripe_test", reason: "ok" };
    m.prices = {};
    expect(slugs(await open())).toEqual([]);
    rows = null;
    expect(slugs(await open())).toEqual([]);
  });

  it("the approved gross prices, unchanged: 2.99 or 24.99, 2.49, 3.99", async () => {
    const all = (await open()).offers.map((o) => [o.addOn.slug, o.options.map((c) => [c.interval, c.grossCents])]);
    expect(all).toEqual([
      ["person_ai_plus", [["month", 299], ["year", 2499]]],
      ["person_cv_languages", [["month", 249]]],
      ["person_ai_cv_bundle", [["month", 399]]],
    ]);
  });

  it("what the person already holds, or a part of it, is not offered again", async () => {
    rows = [row({ status: "incomplete" })];
    expect(slugs(await open())).toEqual(["person_cv_languages"]);
    rows = [row({ status: "cancelled" })];
    expect(slugs(await open())).toHaveLength(3);
  });
});

describe("withdrawal follows what was bought", () => {
  it("offered to the end of day 14 from the provider's contract time, whatever the sales switch says", async () => {
    m.config = { state: "disabled", testMode: false, paymentsEnabled: false, reason: "person_billing_disabled" };
    rows = [row()];
    const a = await read();
    expect(a.offers).toEqual([]);
    expect(a.email).toBe("p@example.com");
    expect(a.withdrawable).toEqual([expect.objectContaining({ id: "row-1", until: new Date("2027-01-05T23:59:59Z") })]);
    m.raw.mockResolvedValue({ ok: true, object: { created: Date.parse("2026-11-01T00:00:00Z") / 1000 } });
    expect((await read()).withdrawable).toEqual([]);
  });

  it("an unreadable contract time still offers it: the server decides on the press", async () => {
    rows = [row()];
    m.raw.mockRejectedValue(new Error("down"));
    expect((await read()).withdrawable).toEqual([expect.objectContaining({ until: null })]);
  });

  it("a stated withdrawal that is not finished stays shown, past day 14 and after the subscription ended", async () => {
    const EVENT = "internal:withdrawal:test:sub_1";
    const stated = { stated_at: "2026-11-02T00:00:00.000Z" };
    m.raw.mockResolvedValue({ ok: true, object: { created: Date.parse("2026-11-01T00:00:00Z") / 1000 } });
    const shown = async () => (await read()).withdrawable.map((w) => [w.id, w.until, w.waiting]);
    for (const status of ["active", "cancelled"]) {
      rows = [row({ status })];
      m.events = { [EVENT]: { processed: false, payload: stated } };
      expect(await shown()).toEqual([["row-1", null, "money"]]);
      m.events = { [EVENT]: { processed: false, payload: { ...stated, refunded: true } } };
      expect(await shown()).toEqual([["row-1", null, "receipt"]]);
      m.events = { [EVENT]: { processed: true, payload: { ...stated, refunded: true, receipt: "final" } } };
      expect(await shown()).toEqual([]);
      // Finished: the route still knows it, so a repeat press gets its answer.
      const r = await listPersonAddOnContracts({ supabase, userId: "person-1", testMode: true });
      expect(r.status === "ok" && r.contracts.map((c) => c.id)).toEqual(["row-1"]);
      m.events = { "internal:withdrawal:live:sub_1": { processed: false, payload: stated } };
      expect(await shown()).toEqual([]);
    }
    // The record cannot be read: a live contract is never hidden.
    rows = [row()];
    m.events = { [EVENT]: undefined };
    expect(await shown()).toEqual([["row-1", null, null]]);
  });

  it("only the person's own live add-on subscriptions, by owner and mode", async () => {
    rows = [
      row(), row({ id: "org", organization_id: "o" }), row({ id: "left", origin_organization_id: "o" }),
      row({ id: "plan", plan_key: "company_pilot" }), row({ id: "ended", status: "cancelled" }),
      row({ id: "manual", provider_subscription_id: "manual_1" }), row({ id: "once", provider_subscription_id: "onetime_cs_1" }),
    ];
    const r = await listPersonAddOnContracts({ supabase, userId: "person-1", testMode: true });
    expect(r.status === "ok" && r.contracts.map((c) => c.id)).toEqual(["row-1"]);
    expect(filters).toContainEqual(["eq", "owner_id", "person-1"]);
    expect(filters).toContainEqual(["eq", "test_mode", true]);
  });
});
