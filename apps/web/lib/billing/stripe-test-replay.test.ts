import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { retrieve, sign } = vi.hoisted(() => ({ retrieve: vi.fn(), sign: vi.fn(() => "local-signature") }));
vi.mock("stripe", () => ({
  default: class {
    events = { retrieve };
    webhooks = { generateTestHeaderString: sign };
  },
}));
import { replayFailureMessage, replayPilotDuplicate } from "../../scripts/stripe-test-replay";

const org = "10000000-0000-4000-8000-000000000001";
const other = "10000000-0000-4000-8000-000000000002";
const id = "evt_pilot";
const type = "customer.subscription.updated";
const sub = { id: "sub_pilot", customer: "cus_pilot", object: "subscription", livemode: false, metadata: { organization_id: org } };
const event = { id, object: "event", type, livemode: false, data: { object: sub } };
const api = "http://127.0.0.1:54321";
const target = "http://127.0.0.1:3000/api/billing/webhook";

describe("Stripe TEST pilot duplicate replay", () => {
  let marker: Record<string, unknown>, binding: Record<string, unknown>, ack: unknown, status: number;
  let post: RequestInit | undefined;

  beforeEach(() => {
    vi.clearAllMocks();
    for (const [k, v] of Object.entries({
      BILLING_PROVIDER: "stripe", PAYMENTS_ENABLED: "true", STRIPE_MODE: "test",
      STRIPE_SECRET_KEY: "sk_test_fixture", STRIPE_WEBHOOK_SECRET: "whsec_fixture",
      NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: "pk_test_fixture", BILLING_PILOT_ORGANIZATION_IDS: org,
      E2E_SUPABASE_URL: api, E2E_SUPABASE_ANON_KEY: "fixture-anon", E2E_SUPABASE_SERVICE_ROLE_KEY: "fixture-service",
    })) vi.stubEnv(k, v);
    marker = { provider: "stripe", event_id: id, event_type: type, processed: true, test_mode: true };
    binding = { provider: "stripe", test_mode: true, organization_id: org, provider_subscription_id: sub.id, provider_customer_id: sub.customer };
    ack = { ok: true, received: true, duplicate: true };
    status = 200;
    post = undefined;
    retrieve.mockResolvedValue(event);
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      expect(init?.redirect).toBe("error");
      if (url.href === target) {
        expect(init?.method).toBe("POST");
        post = init;
        return Response.json(ack, { status });
      }
      expect(url.origin).toBe(api);
      expect(init?.method).toBe("GET");
      const row = url.pathname.endsWith("/payment_webhook_events") ? marker : binding;
      const matches = Object.entries(row).every(([key, value]) => url.searchParams.get(key) === `eq.${value}`);
      return Response.json(matches ? [row] : []);
    }));
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it("sends the original event once and requires the route's duplicate acknowledgement", async () => {
    await replayPilotDuplicate(id);
    expect(retrieve).toHaveBeenCalledWith(id);
    expect(sign).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(post?.body))).toEqual(event);
  });

  it("accepts the same customer as an expanded Stripe object", async () => {
    const expandedEvent = { ...event, data: { object: { ...sub, customer: { object: "customer", id: sub.customer } } } };
    retrieve.mockResolvedValueOnce(expandedEvent);
    await replayPilotDuplicate(id);
    expect(sign).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(post?.body))).toEqual(expandedEvent);
  });

  it.each([
    undefined, null, "", "sub_pilot", "cus_foreign",
    { object: "customer" }, { object: "subscription", id: sub.customer },
    { object: "customer", id: "cus_foreign" },
  ])("rejects a missing, invalid or mismatched Stripe customer before signing", async (customer) => {
    retrieve.mockResolvedValueOnce({ ...event, data: { object: { ...sub, customer } } });
    const error = await replayPilotDuplicate(id).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect(replayFailureMessage(error)).not.toMatch(/cus_|sub_|evt_/);
    expect(sign).not.toHaveBeenCalled();
    expect(post).toBeUndefined();
  });

  it.each([
    { processed: false }, { test_mode: false }, { event_id: "evt_other" },
    { event_type: "invoice.paid" }, { provider: "other" },
  ])("rejects a missing or mismatched local delivery before contacting Stripe (%o)", async (change) => {
    Object.assign(marker, change);
    await expect(replayPilotDuplicate(id)).rejects.toThrow("local ledger");
    expect(retrieve).not.toHaveBeenCalled();
    expect(sign).not.toHaveBeenCalled();
  });

  it.each([
    { id: "evt_other" }, { livemode: true }, { type: "invoice.paid" }, { object: "other" },
    { data: { object: { ...sub, livemode: true } } },
    { data: { object: { ...sub, id: "other" } } },
    { data: { object: { ...sub, metadata: { organization_id: other } } } },
  ])("never signs a different event, mode, type or pilot (%o)", async (change) => {
    retrieve.mockResolvedValueOnce({ ...event, ...change });
    await expect(replayPilotDuplicate(id)).rejects.toThrow();
    expect(sign).not.toHaveBeenCalled();
    expect(post).toBeUndefined();
  });

  it.each([{ organization_id: other }, { test_mode: false }, { provider_subscription_id: "sub_other" },
    { provider_customer_id: null }, { provider_customer_id: "cus_other" }])(
    "requires the local subscription binding (%o)", async (change) => {
      Object.assign(binding, change);
      await expect(replayPilotDuplicate(id)).rejects.toThrow("not linked");
      expect(sign).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["STRIPE_MODE", "live"], ["BILLING_PILOT_ORGANIZATION_IDS", "ALL_ORGANIZATIONS"],
    ["E2E_SUPABASE_URL", "http://127.0.0.1:54320"], ["E2E_SUPABASE_URL", "https://example.invalid"],
  ])("refuses an unsafe configuration before any network call (%s)", async (key, value) => {
    vi.stubEnv(key, value);
    await expect(replayPilotDuplicate(id)).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
    expect(retrieve).not.toHaveBeenCalled();
  });

  it.each([
    [200, { ok: true, received: true, processed: false }],
    [200, { ok: true, received: true, processed: true }],
    [200, { ok: true, received: true, duplicate: true, processed: false }],
    [200, { ok: true, received: true, duplicate: "true" }],
    [302, { ok: true, received: true, duplicate: true }], [503, {}],
  ])("never treats another response as a replay pass (%i %o)", async (code, body) => {
    status = code;
    ack = body;
    await expect(replayPilotDuplicate(id)).rejects.toThrow();
  });

  it("keeps raw local database, provider and HTTP exceptions out of CLI output", async () => {
    retrieve.mockRejectedValueOnce(new Error("secret-bearing provider diagnostics"));
    const error = await replayPilotDuplicate(id).catch((e: unknown) => e);
    expect(replayFailureMessage(error)).toBe("Replay failed. Check the local stack and the TEST pilot configuration.");
    expect(replayFailureMessage("arbitrary server body")).not.toContain("body");
    expect(sign).not.toHaveBeenCalled();
  });
});
