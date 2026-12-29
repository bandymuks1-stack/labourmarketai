import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const { session } = vi.hoisted(() => ({ session: vi.fn() }));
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

async function render(opts: { queue?: Failure; identity?: Failure; policy?: Failure; empty?: boolean; own?: boolean } = {}) {
  const identity = vi.fn(() => reply(opts.own ? { id: "worker" } : null, opts.identity));
  const pending = { id: "item", status: "pending", suggestion_kind: "confirm_skill", subject_worker_id: "worker", organization_id: "org" };
  session.mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: { id: "viewer" } } }) },
    rpc: async (name: string) => {
      expect(name).toBe("close_stale_learning_review_items");
      return { data: null, error: null };
    },
    from: (table: string) => ({
      select: () => {
        if (table === "workers") return { eq: (field: string, value: string) => {
          expect([field, value]).toEqual(["profile_id", "viewer"]);
          return { maybeSingle: identity };
        } };
        if (table === "learning_review_queue") return { order: () => reply(opts.empty ? [] : [pending], opts.queue) };
        if (table === "learning_policy_settings") return { order: () => reply([{ id: "policy", organization_id: "org", enabled: true }], opts.policy) };
        throw new Error("Unexpected table " + table);
      },
    }),
  });
  const html = renderToStaticMarkup(await LearningPage({ params: Promise.resolve({ locale: "lt" }) }));
  return { html, identity };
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
