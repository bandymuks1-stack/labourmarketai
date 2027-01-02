import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

const { session, reviewable, workspace } = vi.hoisted(() => ({ session: vi.fn(), reviewable: vi.fn(), workspace: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: session }));
vi.mock("@/lib/company/active-organization", () => ({ getWorkspaceContext: workspace }));
vi.mock("@/components/app/organization/open-workspace-button", () => ({
  OpenWorkspaceButton: ({ organizationId }: { organizationId: string }) =>
    createElement("button", { "data-open-workspace": organizationId }, "Switch workspace"),
}));
vi.mock("@/lib/journal/reviewable-count", () => ({ readReviewableJournalEntryIds: reviewable }));
vi.mock("next-intl/server", () => ({ setRequestLocale: vi.fn(), getTranslations: async () => (key: string) => key }));
vi.mock("@/lib/i18n/navigation", () => ({
  Link: ({ href, children }: { href: string; children: ReactNode }) => createElement("a", { href }, children),
}));
vi.mock("@/components/app/journal-inbox-entry", () => ({
  JournalInboxEntry: ({ entry }: { entry: { id: string; originalText: string } }) =>
    createElement("li", { "data-testid": `inbox-entry-${entry.id}` }, entry.originalText, createElement("button", {}, "review")),
}));

import InboxPage from "@/app/[locale]/dashboard/inbox/page";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [reviewId, workerId, orgId, userId, entryId, other] = [1, 2, 3, 4, 5, 6].map(uuid);
const original = "Source of the selected learning suggestion";
const createdAt = "2026-03-07T10:00:00Z";
const liveEntry = {
  id: entryId, worker_id: workerId, original_text: original, created_at: createdAt,
  deleted_at: null as string | null, superseded_by: null as string | null, context: { organization_id: orgId },
};

async function render(opts: {
  entry?: typeof liveEntry | null;
  ownWorker?: boolean;
  unreadable?: boolean;
  queueVisible?: boolean;
  reviewableIds?: string[];
  key?: string | string[];
  org?: string;
  active?: string;
  failReviewable?: boolean;
  failPendingRead?: boolean;
  missPendingRow?: boolean;
} = {}) {
  const calls: string[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    const { pathname, searchParams } = new URL(String(input));
    const table = pathname.split("/").at(-1)!;
    calls.push(table);
    if (table === "learning_review_queue") {
      expect(searchParams.get("id")).toBe(`eq.${reviewId}`);
      expect(searchParams.get("select")).toContain("journal_entries!learning_review_queue_journal_entry_id_fkey");
      if (opts.unreadable) return Response.json({ code: "42501" }, { status: 403 });
      return Response.json(opts.queueVisible === false ? [] : [{
        id: reviewId, journal_entry_id: entryId, subject_worker_id: workerId, organization_id: orgId,
        entry: opts.entry === undefined ? liveEntry : opts.entry,
      }]);
    }
    if (table === "workers") {
      expect(searchParams.get("profile_id")).toBe(`eq.${userId}`);
      return Response.json(opts.ownWorker ? [{ id: workerId }] : []);
    }
    if (table === "journal_entries") {
      expect(searchParams.get("id")).toBe(`in.(${entryId})`);
      if (opts.failPendingRead) return Response.json({ code: "42501" }, { status: 403 });
      if (opts.missPendingRow) return Response.json([]);
      return Response.json([{
        ...liveEntry, engagement_contexts: { organization_id: orgId }, workers: null, journal_entry_metrics: [],
      }]);
    }
    if (table === "engagement_contexts") return Response.json([{ organization_id: orgId }]);
    if (table === "worker_skills" || table === "journal_entry_skills") return Response.json([]);
    throw new Error(`Unexpected source read: ${table}`);
  });
  const client = createClient("https://example.invalid", "synthetic-only", {
    global: { fetch }, auth: { autoRefreshToken: false, persistSession: false },
    realtime: { transport: class { constructor() { throw new Error("Unexpected realtime connection"); } } as never },
  });
  session.mockResolvedValue({
    from: client.from.bind(client), auth: { getUser: async () => ({ data: { user: { id: userId } } }) },
  });
  workspace.mockResolvedValue({
    activeWorkspaceId: opts.active ?? orgId, membershipsComplete: true,
    workspaces: [orgId, other].map(id => ({ id, kind: "organization", governanceRole: "owner", relationship: "owner" })),
  });
  reviewable.mockResolvedValue(opts.failReviewable ? { data: null, error: { code: "42501" } }
    : { data: opts.reviewableIds ?? [], error: null });
  const html = renderToStaticMarkup(await InboxPage({
    params: Promise.resolve({ locale: "en" }), searchParams: Promise.resolve({ learningReview: opts.key ?? reviewId, org: opts.org }),
  }));
  return { html, calls };
}

describe("the journal source opened from a manager's learning queue", () => {
  it("opens the decided entry as read-only even when other entries await a journal decision", async () => {
    const { html, calls } = await render({ reviewableIds: [other] });
    expect(html).toContain(`data-review-id="${reviewId}"`);
    expect(html).toContain(`data-testid="inbox-entry-${entryId}"`);
    expect(html).toContain(original);
    expect(html).toContain(`href="/dashboard/learning?learningReview=${reviewId}&amp;org=${orgId}#learning-review-${reviewId}"`);
    expect(html).not.toContain("<button");
    expect(calls.sort()).toEqual(["learning_review_queue", "workers"]);
  });

  it("passes only this entry to the existing journal action card when it is still reviewable", async () => {
    const { html } = await render({ reviewableIds: [other, entryId] });
    expect(html).toContain(`data-testid="inbox-entry-${entryId}"`);
    expect(html).not.toContain(`inbox-entry-${other}`);
    expect(html).toContain("<button>review</button>");
  });

  it.each([
    { queueVisible: false }, { entry: null }, { ownWorker: true },
    { entry: { ...liveEntry, worker_id: other } }, { entry: { ...liveEntry, id: other } },
    { entry: { ...liveEntry, context: { organization_id: other } } },
    { entry: { ...liveEntry, deleted_at: createdAt } }, { entry: { ...liveEntry, superseded_by: other } },
  ])("returns an unavailable notice and the queue door for an inaccessible or mismatched source", async (opts) => {
    const { html, calls } = await render({ ...opts, reviewableIds: [entryId] });
    expect(html).toContain("recordUnavailable");
    expect(html).toContain('href="/dashboard/learning"');
    expect(html).not.toContain("learning-review-");
    expect(html).not.toContain(original);
    expect(calls).not.toContain("journal_entries");
  });

  it("keeps an otherwise readable source out of a different explicitly named workspace", async () => {
    const { html } = await render({ org: other, active: other, reviewableIds: [entryId] });
    expect(html).toContain("recordUnavailable");
    expect(html).toContain('href="/dashboard/learning"');
    expect(html).not.toContain("learning-review-");
    expect(html).not.toContain(original);
  });

  it.each([other, "personal"])("offers the existing switch to the source organization from another workspace", async active => {
    for (const org of [orgId, undefined]) {
      const { html } = await render({ org, active, reviewableIds: [entryId] });
      expect(html).toContain("workspace-link-changed");
      expect(html).toContain(`data-open-workspace="${orgId}"`);
      expect(html).not.toContain(original);
      expect(html).not.toContain("<button>review</button>");
    }
  });

  it.each([{ failReviewable: true }, { failPendingRead: true }, { missPendingRow: true }])(
    "distinguishes an unreadable decision state from a decided source and offers no actions",
    async failure => {
      const { html } = await render({ reviewableIds: [entryId], ...failure });
      expect(html).toContain("inbox.loadFailed");
      expect(html).toContain(`href="/dashboard/learning?learningReview=${reviewId}&amp;org=${orgId}#learning-review-${reviewId}"`);
      expect(html).not.toContain("<button>review</button>");
    },
  );

  it("keeps a failed read distinct from a missing record", async () => {
    const { html } = await render({ unreadable: true });
    expect(html).toContain("recordReadFailed");
    expect(html).not.toContain(original);
  });

  it("does not query on malformed or repeated input", async () => {
    for (const key of ["not-an-id", [reviewId, other]]) {
      const { html, calls } = await render({ key });
      expect(html).toContain("recordUnavailable");
      expect(calls).toEqual([]);
    }
  });
});
