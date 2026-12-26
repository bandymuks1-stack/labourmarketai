import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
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

/**
 * ops/vps/lm-stripe-arm.sh accepts or refuses a portal configuration with a jq
 * copy of the adapter's conditions. Both decide the same cases here, and both
 * name the same Stripe fields, so neither can change alone.
 */
describe.skipIf(process.platform === "win32")("the arm script and the adapter accept the same configuration", () => {
  const arm = readFileSync(join(__dirname, "../../../../ops/vps/lm-stripe-arm.sh"), "utf8");
  const adapter = readFileSync(join(__dirname, "providers/stripe-test.ts"), "utf8");
  const quoted = (name: string) => new RegExp(`^${name}='([^']+)'`, "m").exec(arm)![1]!;
  const [MARKED, USABLE] = [quoted("MARKED"), quoted("USABLE")];

  it("names the same fields", () => {
    const from = adapter.indexOf('const scoped = page.data.filter');
    const block = adapter.slice(from, adapter.indexOf("configuration = eligible.id;", from));
    const strings = /"[^"]*"/g;
    const fields = (text: string) => [...new Set(text.replace(strings, "").match(/\b(?:active|livemode|application|metadata|features|enabled|mode|[a-z]+(?:_[a-z]+)+)\b/g))].filter((f) => f !== "has_more").sort();
    const values = (text: string) => [...new Set(text.match(strings))].filter((v) => !/portal_configuration|"application"/.test(v)).sort();
    expect(from).toBeGreaterThan(0);
    expect(fields(block)).toContain("subscription_pause");
    expect(fields(`${MARKED} ${USABLE}`)).toEqual(fields(block));
    expect(values(`${MARKED} ${USABLE}`)).toEqual(values(block));
  });

  it("decides every single-field change alike", async () => {
    rpc.live = true;
    type Node = Record<string, unknown>;
    const base = config() as unknown as Node;
    const cases: Node[] = [base];
    const visit = (path: string[], node: Node) => {
      for (const key of Object.keys(node)) {
        const at = [...path, key];
        const value = node[key];
        const change = (next: unknown) => {
          const copy = structuredClone(base);
          const parent = at.slice(0, -1).reduce<Node>((n, k) => n[k] as Node, copy);
          if (next === undefined) delete parent[key];
          else parent[key] = next;
          cases.push(copy);
        };
        change(undefined);
        if (key === "id") continue;
        change(null);
        if (typeof value === "boolean") change(!value);
        else if (Array.isArray(value)) for (const v of [[], ["email"], ["name"], ["name", "email", "phone"], ["email", "name", "tax_id"], ["email", "name", "address"], ["email", "name", "shipping"]]) change(v);
        else if (value !== null && typeof value === "object") { change({}); visit(at, value as Node); }
        else change("other");
      }
    };
    visit([], base);
    const script = JSON.parse(execFileSync("jq", ["-c", "--argjson", "live", "true", `[.[] | (.id != null and ${MARKED} and ${USABLE})]`], { input: JSON.stringify(cases), encoding: "utf8" })) as boolean[];
    const app: boolean[] = [];
    for (const data of cases) {
      rpc.list.mockResolvedValue({ data: [data], has_more: false });
      app.push((await open()).ok);
    }
    expect(cases.length).toBeGreaterThan(60);
    expect(app[0]).toBe(true);
    expect(cases.filter((_, i) => app[i] !== script[i])).toEqual([]);
    expect(app.filter(Boolean).length).toBeLessThan(cases.length / 4);
  });
});
