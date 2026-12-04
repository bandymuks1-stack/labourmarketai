/**
 * Pilot-pass route — a form left open in another workspace is refused.
 *
 * The account page's pilot-pass form posts the workspace it DISPLAYED
 * (`expectedWorkspaceId`). When the person switched workspace in another tab
 * meanwhile, the route answers with the existing stale-workspace outcome (the
 * home with the "workspace changed" notice; `stale_workspace` for JSON). The
 * billing subject is resolved ONCE and that same value is compared, so no
 * checkout is created for an organization the page never showed, even when a
 * switch lands between two reads. The displayed workspace is never authority.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  user: { id: "user-1", email: "o@example.com" } as { id: string; email: string } | null,
  active: "org-B",
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: async () => ({ data: { user: state.user } }) } })),
}));
vi.mock("@/lib/company/active-organization", () => ({
  getWorkspaceContext: vi.fn(async () => ({ activeWorkspaceId: state.active, workspaces: [] })),
}));
vi.mock("next-intl/server", () => ({ getLocale: async () => "lt" }));
vi.mock("@/lib/billing/config", () => ({
  billingPilotPassEnabled: () => true,
  getBillingConfigFor: () => ({ state: "stripe_test", reason: "ok", testMode: true, paymentsEnabled: true, mode: "test" }),
}));
vi.mock("@/lib/billing/billing-subject", () => ({
  resolveBillingSubject: vi.fn(async () => ({
    subject: { type: "organization", id: "org-B" }, payerProfileId: "user-1", billingAuthority: true, role: "owner",
  })),
}));
vi.mock("@/lib/billing/effective-entitlements", () => ({
  getEffectiveEntitlements: vi.fn(async () => ({ source: "free", active: false })),
}));
vi.mock("@/lib/billing/customer-store", () => ({ ensureBillingCustomer: vi.fn(async () => ({ ok: true, customerId: "cus_1" })) }));
vi.mock("@/lib/billing/provider", () => ({ getBillingProvider: vi.fn() }));

import { resolveBillingSubject } from "@/lib/billing/billing-subject";
import { getEffectiveEntitlements } from "@/lib/billing/effective-entitlements";
import { getBillingProvider } from "@/lib/billing/provider";
import { STALE_WORKSPACE_HOME, STALE_WORKSPACE_REASON } from "@/lib/company/organization-switch";
import { CANONICAL_ORIGIN } from "@/lib/domain/canonical";
import { POST } from "@/app/api/billing/pilot-pass/route";

const createOneTimeCheckoutSession = vi.fn();

function postForm(expected?: string, accept?: string): Promise<Response> {
  const body = new URLSearchParams();
  if (expected !== undefined) body.set("expectedWorkspaceId", expected);
  return POST(new Request("http://localhost/api/billing/pilot-pass", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", ...(accept ? { accept } : {}) },
    body,
  }));
}

beforeEach(() => {
  vi.clearAllMocks();
  state.user = { id: "user-1", email: "o@example.com" };
  state.active = "org-B";
  vi.mocked(getBillingProvider).mockResolvedValue({
    id: "stripe_test", active: true, createOneTimeCheckoutSession,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any);
  createOneTimeCheckoutSession.mockResolvedValue({ ok: true, url: "https://checkout.stripe.com/c/p", sessionId: "cs_p", testMode: true });
});

describe("pilot pass — the displayed workspace against the active one", () => {
  it("a form rendered for org-A, submitted after a switch to org-B → the stale outcome, no checkout", async () => {
    const res = await postForm("org-A");
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`${CANONICAL_ORIGIN}${STALE_WORKSPACE_HOME}`);
    expect(resolveBillingSubject).toHaveBeenCalledTimes(1);
    expect(getEffectiveEntitlements).not.toHaveBeenCalled();
    expect(createOneTimeCheckoutSession).not.toHaveBeenCalled();
  });

  it("one read: the active-workspace read still says org-A, the subject resolved for the charge is org-B → refused", async () => {
    // The switch to org-B lands between two reads: a second read of the active
    // workspace would pass, the subject that would be charged would not.
    state.active = "org-A";
    const res = await postForm("org-A");
    expect(res.headers.get("location")).toBe(`${CANONICAL_ORIGIN}${STALE_WORKSPACE_HOME}`);
    expect(resolveBillingSubject).toHaveBeenCalledTimes(1);
    expect(createOneTimeCheckoutSession).not.toHaveBeenCalled();
  });

  it("a JSON caller gets the stale reason, no checkout", async () => {
    const res = await postForm("org-A", "application/json");
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ ok: false, reason: STALE_WORKSPACE_REASON });
    expect(createOneTimeCheckoutSession).not.toHaveBeenCalled();
  });

  it("the form's workspace IS the active one → checkout for it, unchanged", async () => {
    const res = await postForm("org-B");
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("https://checkout.stripe.com/c/p");
    expect(createOneTimeCheckoutSession).toHaveBeenCalledTimes(1);
    expect(createOneTimeCheckoutSession.mock.calls[0][0].metadata).toEqual(
      expect.objectContaining({ organization_id: "org-B" }),
    );
    // The plan-active read is bound to the SAME organization, not re-resolved.
    expect(getEffectiveEntitlements).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "user-1", organizationId: "org-B" }),
    );
  });

  it("no displayed workspace (an older page, a body-less JSON call) → nothing compared, unchanged", async () => {
    expect((await postForm()).headers.get("location")).toBe("https://checkout.stripe.com/c/p");
    const res = await POST(new Request("http://localhost/api/billing/pilot-pass", {
      method: "POST", headers: { accept: "application/json" },
    }));
    expect((await res.json()).ok).toBe(true);
    expect(createOneTimeCheckoutSession).toHaveBeenCalledTimes(2);
  });
});
