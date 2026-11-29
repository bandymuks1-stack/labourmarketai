import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const reads = vi.hoisted(() => ({
  active: "org-a",
  allowed: vi.fn(),
  queue: vi.fn(),
  memberships: [{ kind: "organization", id: "org-a", name: "A" }, { kind: "organization", id: "org-b", name: "B" }],
}));

vi.mock("next-intl/server", () => ({ setRequestLocale: vi.fn(), getTranslations: async () => (key: string) => key }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "reviewer" } } }) } }) }));
vi.mock("@/lib/company/active-organization", () => ({
  getActiveOrganizationContext: async () => ({ activeOrganizationId: reads.active }),
  getWorkspaceContext: async () => ({ activeWorkspaceId: reads.active, workspaces: reads.memberships }),
}));
vi.mock("@/lib/i18n/navigation", () => ({
  Link: ({ href, children }: { href: string; children: ReactNode }) => createElement("a", { href }, children),
}));
vi.mock("@/lib/journal/organization-approvals", () => ({ readerReviewsOrganization: reads.allowed }));
vi.mock("@/lib/journal/review-queue", () => ({ fetchQuickReviewQueue: reads.queue }));
vi.mock("@/lib/journal/batch-review", () => ({ fetchBatchExceptions: async () => new Map() }));
vi.mock("@/lib/journal/quick-confirm-model", () => ({ quickConfirmEntryView: (row: { id: string }) => row }));
vi.mock("@/components/app/quick-confirm-queue", () => ({
  QuickConfirmQueue: ({ entries, unavailable }: { entries: { id: string }[]; unavailable?: boolean }) =>
    createElement("section", { "data-unavailable": Boolean(unavailable) }, entries.map((e) => createElement("div", { key: e.id }, e.id))),
}));
vi.mock("@/components/app/organization/open-workspace-button", () => ({
  OpenWorkspaceButton: ({ organizationId }: { organizationId: string }) => createElement("button", { type: "button" }, organizationId),
}));

import QuickConfirmPage from "@/app/[locale]/dashboard/inbox/quick/page";

async function render(organization: string) {
  return renderToStaticMarkup(await QuickConfirmPage({
    params: Promise.resolve({ locale: "lt" }),
    searchParams: Promise.resolve({ organization }),
  }));
}

beforeEach(() => {
  vi.clearAllMocks();
  reads.active = "org-a";
  reads.allowed.mockResolvedValue(true);
  reads.queue.mockResolvedValue([
    { id: "entry-a", organizationId: "org-a", projectId: null, createdAt: "2026-11-01T12:00:00Z" },
    { id: "entry-b", organizationId: "org-b", projectId: null, createdAt: "2026-11-01T12:00:00Z" },
  ]);
});

describe("following an organization approval count", () => {
  it("opens only the entries behind that organization's count", async () => {
    const html = await render("org-a");
    expect(html).toContain("entry-a");
    expect(html).not.toContain("entry-b");
    expect(html).toContain("/dashboard/inbox?outside=org-a");
  });

  it("offers an explicit switch after a tab changes workspace without loading a different queue", async () => {
    reads.active = "org-b";
    const html = await render("org-a");
    expect(html).toContain("workspaceChanged");
    expect(html).toContain('type="button">org-a');
    expect(reads.queue).not.toHaveBeenCalled();
  });

  it("offers targeted help when the organization is no longer held", async () => {
    const html = await render("old-workspace");
    expect(html).toContain("workspaceUnavailable");
    expect(html).toContain("/dashboard/communication?support=work-review");
    expect(html).not.toContain("old-workspace");
    expect(reads.queue).not.toHaveBeenCalled();
  });

  it("shows a lawful next step and no entries after approval rights are removed", async () => {
    reads.allowed.mockResolvedValue(false);
    const html = await render("org-a");
    expect(html).toContain("notReviewer");
    expect(html).toContain("/dashboard/communication?support=work-review");
    expect(reads.queue).not.toHaveBeenCalled();
  });

  it("distinguishes an unreadable permission from an empty queue", async () => {
    reads.allowed.mockResolvedValue(null);
    expect(await render("org-a")).toContain('data-unavailable="true"');
    expect(reads.queue).not.toHaveBeenCalled();
  });
});
