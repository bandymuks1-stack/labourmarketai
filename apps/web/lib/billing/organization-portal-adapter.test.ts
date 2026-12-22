import { beforeEach, describe, expect, it, vi } from "vitest";
import { createStripeProvider } from "./providers/stripe-test";

const rpc = vi.hoisted(() => ({ list: vi.fn(), create: vi.fn(), live: false }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/billing/config", () => ({
  getBillingConfig: () => ({ state: rpc.live ? "stripe_live" : "stripe_test" }),
  requireStripeSecret: () => "unused",
}));
vi.mock("stripe", () => ({ default: class {
  billingPortal = { configurations: { list: rpc.list }, sessions: { create: rpc.create } };
} }));

const input = { scope: "organization_or_legacy", customerId: "cus_fixture", returnUrl: "https://local.invalid/" } as const;
function config() {
  return {
    active: true, application: null, is_default: false, livemode: rpc.live, id: "bpc_org",
    login_page: { enabled: false }, metadata: { labourmarket_portal: "organization_vat_v1" },
    features: {
      invoice_history: { enabled: true }, payment_method_update: { enabled: true },
      subscription_update: { enabled: false }, subscription_pause: { enabled: false },
      subscription_cancel: { enabled: true, mode: "at_period_end", proration_behavior: "none" },
      customer_update: { enabled: true, allowed_updates: ["email", "name"] },
    },
  };
}
function result() {
  return { customer: input.customerId, configuration: "bpc_org", livemode: rpc.live, url: "https://billing.stripe.com/fixture" };
}
const open = () => createStripeProvider().createPortalSession(input);
beforeEach(() => {
  rpc.live = false;
  rpc.create.mockReset().mockImplementation(async () => result());
  rpc.list.mockReset().mockImplementation(async () => ({ data: [config()], has_more: false }));
});
describe("verified organization portal", () => {
  it.each([false, true])("pins the existing organization configuration in live=%s independently of new sales", async live => {
    rpc.live = live;
    expect(await open()).toEqual({ ok: true, url: result().url });
    expect(rpc.create).toHaveBeenCalledWith({ configuration: "bpc_org", customer: input.customerId, return_url: input.returnUrl });
  });
  it("preserves the separate personal add-on", async () => {
    expect((await createStripeProvider().createPortalSession({ ...input, scope: "profile" })).ok).toBe(true);
    expect(rpc.list).not.toHaveBeenCalled();
    expect(rpc.create).toHaveBeenCalledWith({ customer: input.customerId, return_url: input.returnUrl });
  });
  it.each(["tax_id", "shipping", "address", "unexpected"])("forbids uncontrolled %s edits", async edit => {
    const p = config();
    p.features.customer_update.allowed_updates.push(edit);
    rpc.list.mockResolvedValue({ data: [p], has_more: false });
    expect((await open()).ok).toBe(false);
    expect(rpc.create).not.toHaveBeenCalled();
  });
  it("never issues an ambiguous, degraded or editable fallback session", async () => {
    const x = config();
    const f = x.features;
    for (const data of [
      [], [x, x], [{ ...x, is_default: true }], [{ ...x, application: "ca_other" }],
      [{ ...x, livemode: true }], [{ ...x, metadata: {} }], [{ ...x, login_page: { enabled: true } }],
      ...["invoice_history", "payment_method_update", "subscription_cancel"].map(k =>
        [{ ...x, features: { ...f, [k]: { enabled: false } } }]),
      ...["subscription_pause", "subscription_update"].map(k =>
        [{ ...x, features: { ...f, [k]: { enabled: true } } }]),
      [{ ...x, features: { ...f, subscription_cancel: { ...f.subscription_cancel, mode: "immediately" } } }],
    ]) {
      rpc.list.mockResolvedValue({ data, has_more: false });
      expect((await open()).ok).toBe(false);
    }
    rpc.list.mockResolvedValue({ data: [x], has_more: true });
    expect((await open()).ok).toBe(false);
    rpc.list.mockRejectedValue(new Error("provider details"));
    expect(await open()).toEqual({ ok: false, reason: "portal_unavailable" });
    expect(rpc.create).not.toHaveBeenCalled();
  });
  it("never returns a link for a different account, mode or portal", async () => {
    for (const delta of [{ configuration: "default" }, { livemode: true }, { customer: "cus_other" }]) {
      rpc.create.mockResolvedValue({ ...result(), ...delta });
      expect(await open()).toEqual({ ok: false, reason: "portal_session_mismatch" });
    }
  });
});
