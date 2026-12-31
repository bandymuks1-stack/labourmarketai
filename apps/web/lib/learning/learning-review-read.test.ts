import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const { session, workspace } = vi.hoisted(() => ({ session: vi.fn(), workspace: vi.fn() }));
vi.mock("@/lib/company/active-organization", () => ({ getWorkspaceContext: workspace }));
vi.mock("@/components/app/organization/open-workspace-button", () => ({
  OpenWorkspaceButton: ({ organizationId }: { organizationId: string }) =>
    createElement("button", { "data-open-workspace": organizationId }, "Switch workspace"),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: session }));
vi.mock("@/lib/company/managed-organizations", () => ({ getManagedOrganizationIds: async () => ["org"] }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next-intl/server", () => ({ setRequestLocale: vi.fn(), getTranslations: async () => (key: string) => key }));
vi.mock("next-intl", () => ({ useTranslations: () => Object.assign((key: string) => key, { has: () => false }) }));
vi.mock("@/lib/i18n/navigation", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode }) => createElement("a", { href, ...rest }, children),
}));

import LearningPage from "@/app/[locale]/dashboard/learning/page";

type Failure = "error" | "throw" | "absent" | "null-data";
function reply(data: unknown, failure?: Failure) {
  if (failure === "throw") throw new Error("offline");
  if (failure === "error" || failure === "absent") return { data: null, error: { code: failure === "absent" ? "42P01" : "42501" } };
  return { data: failure === "null-data" ? null : data, error: null };
}

const org = "00000000-0000-4000-8000-000000000010";
const review = "00000000-0000-4000-8000-000000000020";
const other = "00000000-0000-4000-8000-000000000030";
async function render(opts: {
  focus?: { org?: string | string[]; learningReview?: string | string[] };
  active?: string; revoked?: boolean; omit?: boolean; noPolicy?: boolean;
  queue?: Failure; identity?: Failure; policy?: Failure; empty?: boolean; own?: boolean } = {}) {
  const identity = vi.fn(() => reply(opts.own ? { id: "worker" } : null, opts.identity));
  const pending = { id: "item", status: "pending", suggestion_kind: "confirm_skill", subject_worker_id: "worker", organization_id: "org" };
  workspace.mockResolvedValue({
    activeWorkspaceId: opts.active ?? org, membershipsComplete: true,
    workspaces: opts.revoked ? [] : [{ id: org, kind: "organization", governanceRole: "owner", relationship: "owner" }],
  });
  const filters = new Map<string, string>();
  const policyFilters = new Map<string, string>();
  const sweep = vi.fn();
  session.mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: { id: "viewer" } } }) },
    rpc: async (name: string, args: unknown) => {
      sweep(name, args);
      expect(name).toBe("close_stale_learning_review_items");
      return { data: null, error: null };
    },
    from: (table: string) => ({
      select: () => {
        if (table === "workers") return { eq: (field: string, value: string) => {
          expect([field, value]).toEqual(["profile_id", "viewer"]);
          return { maybeSingle: identity };
        } };
        if (table === "learning_review_queue") return {
          eq(field: string, value: string) { filters.set(field, value); return this; },
          order() {
            if (opts.focus?.learningReview === undefined) return reply(opts.empty ? [] : [pending], opts.queue);
            // The chosen suggestion is older than a full page of other work.
            const rows = Array.from({ length: 1001 }, (_, index) => ({ ...pending, id: "later-" + index, organization_id: org }));
            if (!opts.omit) rows.push({ ...pending, id: review, organization_id: org });
            return reply(rows.filter(row => (!filters.has("id") || row.id === filters.get("id")) &&
              (!filters.has("organization_id") || row.organization_id === filters.get("organization_id"))).slice(0, 1000), opts.queue);
          },
        };
        if (table === "learning_policy_settings") return {
          eq(field: string, value: string) { policyFilters.set(field, value); return this; },
          order() {
            const rows = Array.from({ length: 1001 }, (_, index) => ({ id: "other-" + index, organization_id: other, enabled: false }));
            if (!opts.noPolicy) rows.push({ id: "policy", organization_id: org, enabled: true });
            return reply((opts.focus?.learningReview === undefined ? rows.slice(-1) :
              rows.filter(row => !policyFilters.has("organization_id") || row.organization_id === policyFilters.get("organization_id"))
                .slice(0, 1000)), opts.policy);
          },
        };
        throw new Error("Unexpected table " + table);
      },
    }),
  });
  const html = renderToStaticMarkup(await LearningPage({
    params: Promise.resolve({ locale: "lt" }), searchParams: Promise.resolve(opts.focus ?? {}),
  }));
  return { html, identity, filters, policyFilters, sweep };
}

describe("learning page reads the review queue and policy independently", () => {
  it.each(["error", "throw", "null-data"] as const)("a %s queue result is retryable without hiding the policy", async (queue) => {
    const { html, identity } = await render({ queue });
    expect(html).toContain('data-testid="learning-queue-retry"');
    expect(html).toContain("manager.policyOn");
    expect(html).not.toContain('data-testid="learning-empty"');
    expect(html).not.toContain("learning-item-actions-");
    expect(identity).not.toHaveBeenCalled();
  });

  const focus = { org, learningReview: review };

  it("opens only the exact suggestion beyond the row cap and retains a way back to all", async () => {
    const { html, filters, policyFilters, sweep } = await render({ focus });
    expect(sweep).toHaveBeenCalledExactlyOnceWith("close_stale_learning_review_items", { p_organization_id: org });
    expect(Object.fromEntries(policyFilters)).toEqual({ organization_id: org });
    expect(html).toContain("manager.policyOn");
    expect(html).not.toContain("manager.policyOff");
    expect(Object.fromEntries(filters)).toEqual({ id: review, organization_id: org });
    expect(html).toContain(`id="learning-review-${review}"`);
    expect(html).toContain(`data-testid="learning-item-actions-${review}"`);
    expect(html).not.toContain("later-");
    expect(html).toContain('href="/dashboard/learning"');
    expect(html).toContain("allSuggestions");
    expect(html).toContain("selectedSuggestion");
    expect(html).not.toContain("manager.queueHeading");
  });

  it.each([
    { focus, revoked: true }, { focus, omit: true }, { focus, own: true },
    { focus: { ...focus, org: other } },
    { focus: { ...focus, learningReview: [review, other] } },
    { focus: { learningReview: review } }, { focus: { ...focus, learningReview: "invalid" } },
  ])("cannot substitute another decision on an unavailable return %j", async opts => {
    const { html } = await render(opts);
    expect(html).toContain("recordUnavailable");
    expect(html).not.toContain("learning-item-actions-");
  });

  it("blocks repeated organizations before reading a focused queue only", async () => {
    session.mockClear();
    const repeated = [org, other];
    const blocked = await render({ focus: { ...focus, org: repeated } });
    expect(blocked.html).toContain("workspace-link-guard");
    expect(blocked.html).not.toContain("learning-item-actions-");
    expect(session).not.toHaveBeenCalled();
    const general = await render({ focus: { org: repeated } });
    expect(general.html).toContain("learning-item-actions-item");
    expect(general.html).toContain("manager.queueHeading");
    expect(general.html).not.toContain("selectedSuggestion");
    expect(general.sweep).toHaveBeenCalledExactlyOnceWith("close_stale_learning_review_items", { p_organization_id: null });
    expect(general.policyFilters.size).toBe(0);
  });

  it("offers a switch without decisions after an organization change in another tab", async () => {
    const { html, filters } = await render({ focus, active: other });
    expect(filters.size).toBe(0);
    expect(html).toContain(`data-open-workspace="${org}"`);
    expect(html).not.toContain("learning-item-actions-");
  });

  it("does not infer an organization policy from management of a different company", async () => {
    const { html } = await render({ focus, noPolicy: true });
    expect(html).not.toContain("learning-policy-panel");
    expect(html).not.toContain("manager.policyOff");
  });

  it("does not turn a failed focused identity read into a decision", async () => {
    const { html } = await render({ focus, identity: "error" });
    expect(html).toContain("learning-queue-retry");
    expect(html).not.toContain("learning-item-actions-");
  });

  it("only a successful empty read shows the empty-state door", async () => {
    const { html, identity } = await render({ empty: true });
    expect(html).toContain('data-testid="learning-empty-action"');
    expect(html).not.toContain("learning-queue-retry");
    expect(identity).not.toHaveBeenCalled();
  });

  it("an absent queue table keeps the migration state", async () => {
    const { html } = await render({ queue: "absent" });
    expect(html).toContain('data-testid="learning-not-available"');
    expect(html).not.toContain("learning-queue-retry");
  });

  it.each(["error", "throw"] as const)("a %s worker lookup cannot turn an own suggestion into a manager decision", async (identity) => {
    const { html } = await render({ identity, own: true });
    expect(html).toContain('data-testid="learning-queue-retry"');
    expect(html).toContain("manager.policyOn");
    expect(html).not.toContain("learning-item-actions-");
    expect(html).not.toContain("learning-empty-action");
  });

  it("the subject can read their own suggestion without deciding it", async () => {
    const { html } = await render({ own: true });
    expect(html).toContain('data-testid="learning-own-row"');
    expect(html).not.toContain("learning-item-actions-");
  });

  it("a manager without a worker row can review an item even when the policy query throws", async () => {
    const { html } = await render({ policy: "throw" });
    expect(html).toContain('data-testid="learning-item-actions-item"');
    expect(html).not.toContain("manager.policyOff");
    expect(html).not.toContain("learning-queue-retry");
  });
});
