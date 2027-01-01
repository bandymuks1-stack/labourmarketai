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
  focus?: { org?: string | string[]; learningReview?: string | string[]; view?: string | string[]; after?: string | string[] };
  decisions?: number; suggestions?: number;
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
  const orders: string[] = [];
  let boundary: string | undefined;
  let limit = 1000;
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
          order(field: string, options: { ascending: boolean }) {
            expect(options.ascending).toBe(false);
            orders.push(field);
            return this;
          },
          or(filter: string) { boundary = filter; return this; },
          limit(n: number) { limit = Math.min(1000, n); return this; },
          then(resolve: (result: unknown) => void, reject: (error: unknown) => void) {
            try {
              const exact = opts.focus?.learningReview !== undefined;
              const count = opts.suggestions ?? 1;
              const rows = Array.from({ length: opts.decisions ?? (exact ? 1001 : 0) }, (_, index) =>
                ({ ...pending, id: "later-" + index, organization_id: org, status: "approved" }));
              if (!opts.omit && !opts.empty) {
                for (let i = count; i > 0; i--) {
                  const id = opts.suggestions ? "00000000-0000-4000-8000-" + String(i).padStart(12, "0") : exact ? review : "item";
                  rows.push({ ...pending, id, organization_id: org });
                }
              }
              const before = boundary?.split("id.lt.")[1]?.slice(0, -1);
              resolve(reply(rows.filter(row => (!filters.has("id") || row.id === filters.get("id")) &&
                (!filters.has("status") || row.status === filters.get("status")) && (!before || row.id < before) &&
                (!filters.has("organization_id") || row.organization_id === filters.get("organization_id")))
                .slice(0, limit).map(row => ({ ...row, created_at: "2026-12-29T11:25:00.123456+00:00" })), opts.queue));
            } catch (error) { reject(error); }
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
  return { html, identity, filters, policyFilters, sweep, orders, boundary, limit };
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

  it("finds the brief's pending suggestion behind a thousand newer decisions without narrowing by organization", async () => {
    const page = await render({ focus: { view: "pending" }, decisions: 1000 });
    expect(Object.fromEntries(page.filters)).toEqual({ status: "pending" });
    expect(page.html).toContain('data-testid="learning-item-actions-item"');
    expect(page.html).toContain('href="/dashboard/learning"');
    expect(page.html).not.toContain('learning-review-later-');
    expect(page.sweep).toHaveBeenCalledWith("close_stale_learning_review_items", { p_organization_id: null });
    expect((await render({ decisions: 1 })).html).toContain("learning-review-later-0");
  });

  it.each([undefined, "pending"])("continues %s in stable order without losing timestamp precision", async view => {
    const first = await render({ focus: { view }, suggestions: 51 });
    expect(first.limit).toBe(51);
    expect(first.orders).toEqual(["created_at", "id"]);
    expect(first.html.match(/data-testid="learning-item-actions-/g)).toHaveLength(50);
    const after = first.html.match(/after=([a-zA-Z0-9_-]+)/)?.[1];
    expect(after).toBeTruthy();
    expect(first.html.includes("view=pending&amp;after=")).toBe(Boolean(view));
    const last = await render({ focus: { view, after }, suggestions: 51 });
    const at = '"2026-12-29T11:25:00.123456+00:00"';
    expect(last.boundary).toBe(`created_at.lt.${at},and(created_at.eq.${at},id.lt.00000000-0000-4000-8000-000000000002)`);
    expect(last.filters.get("status")).toBe(view);
    expect(last.html).toContain("learning-item-actions-00000000-0000-4000-8000-000000000001");
    expect(last.html).not.toContain("learning-older");
    const own = await render({ focus: { view }, suggestions: 51, own: true });
    expect(own.html).toContain("learning-older");
    expect(own.html).not.toContain("learning-empty");
    expect(own.html).not.toContain("learning-item-actions-");
  });

  it("offers a return to the pending list when a decision empties its last page", async () => {
    const first = await render({ focus: { view: "pending" }, suggestions: 51 });
    const after = first.html.match(/after=([a-zA-Z0-9_-]+)/)?.[1];
    const { html } = await render({ focus: { view: "pending", after }, empty: true });
    expect(html).toContain("learning-no-older");
    expect(html).toContain('href="/dashboard/learning?view=pending"');
    expect(html).not.toContain("learning-empty");
    const failed = await render({ focus: { view: "pending", after }, queue: "error" });
    expect(failed.html).toContain("learning-queue-retry");
    expect(failed.html).not.toContain("learning-no-older");
  });

  it("never widens invalid filters or a broken cursor to the full queue", async () => {
    for (const focus of [{ view: ["pending", "all"] }, { view: "other" }, { after: "broken" }, { after: ["a", "b"] }]) {
      const result = await render({ focus });
      expect(result.html).not.toContain("learning-item-actions-");
      expect(result.sweep).not.toHaveBeenCalled();
    }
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
