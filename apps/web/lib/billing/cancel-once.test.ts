/** The adapter's cancel of a departed starter works once per subscription. */
import { expect, it, vi } from "vitest";

const sub = vi.hoisted(() => ({ id: "sub_1", status: "active", cancel_at_period_end: false, schedule: null, metadata: {} as Record<string, string> }));
vi.mock("stripe", () => ({
  default: class {
    subscriptions = {
      retrieve: async () => ({ ...sub, metadata: { ...sub.metadata } }),
      update: async (_id: string, p: { cancel_at_period_end: boolean; metadata: Record<string, string> }) => {
        sub.cancel_at_period_end = p.cancel_at_period_end;
        Object.assign(sub.metadata, p.metadata);
      },
    };
  },
}));
vi.mock("@/lib/billing/config", () => ({
  getBillingConfig: () => ({ state: "stripe_test", testMode: true }),
  requireStripeSecret: () => "sk_test_x",
}));
import { createStripeProvider } from "@/lib/billing/providers/stripe-test";

it("cancels once; what a manager resumed is not cancelled again", async () => {
  const cancel = () => createStripeProvider().cancelSubscriptionAtPeriodEnd!("sub_1");
  expect(await cancel()).toEqual({ ok: true });
  expect(await cancel()).toEqual({ ok: true }); // a repeated click
  expect(sub.cancel_at_period_end).toBe(true);
  sub.cancel_at_period_end = false; // a manager resumed it
  expect(await cancel()).toEqual({ ok: false, reason: "already_cancelled_once" });
  expect(sub.cancel_at_period_end).toBe(false);
});
