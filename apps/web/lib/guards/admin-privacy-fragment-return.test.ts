import { createElement } from "react";
import { renderToReadableStream } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const readers = vi.hoisted(() => ({
  listPrivacyRequestQueue: vi.fn(),
  createClient: vi.fn(),
  getDemandDraftCounts: vi.fn(),
  listRequestsForAdminReview: vi.fn(),
  countRequestsForAdminReview: vi.fn(),
  getFollowUpQueue: vi.fn(),
  getLeadIntakeOverview: vi.fn(),
  getLaunchSignals: vi.fn(),
  vacancySources: vi.fn(),
  listModerationQueue: vi.fn(),
  listDisputeQueue: vi.fn(),
  listResponseQueue: vi.fn(),
}));
const { listPrivacyRequestQueue } = readers;
const requireSuperadmin = vi.hoisted(() => vi.fn());
vi.mock("@/lib/admin/privacy-requests", () => ({
  listPrivacyRequestQueue: readers.listPrivacyRequestQueue,
  PRIVACY_REVIEW_NOTE_MAX: 500,
  PRIVACY_REVIEW_STATUSES: ["in_review", "needs_followup", "approved", "closed"],
}));
vi.mock("@/lib/admin/privacy-request-actions", () => ({ reviewPrivacyRequestAction: vi.fn() }));
vi.mock("@/lib/auth/superadmin", () => ({ requireSuperadmin }));
vi.mock("@/lib/supabase/server", () => ({ createClient: readers.createClient }));
vi.mock("@/lib/demand/demand-drafts", () => ({ getDemandDraftCounts: readers.getDemandDraftCounts }));
vi.mock("@/lib/buyer/admin-request-review", () => ({
  listRequestsForAdminReview: readers.listRequestsForAdminReview,
  countRequestsForAdminReview: readers.countRequestsForAdminReview,
}));
vi.mock("@/lib/followup/follow-up-tasks", () => ({ getFollowUpQueue: readers.getFollowUpQueue }));
vi.mock("@/lib/sales/lead-intake", () => ({ getLeadIntakeOverview: readers.getLeadIntakeOverview }));
vi.mock("@/lib/admin/launch-signals", () => ({ getLaunchSignals: readers.getLaunchSignals }));
vi.mock("@/lib/admin/company-need-intakes", () => ({ listCompanyNeedIntakes: async () => ({ kind: "ok", rows: [] }) }));
vi.mock("@/lib/email/platform-email-delivery-store", () => ({ listDeliveryProblems: async () => ({ kind: "ok", failed: [], waiting: [] }) }));
vi.mock("@/lib/trust/experience-records", () => ({
  listModerationQueue: readers.listModerationQueue,
  listDisputeQueue: readers.listDisputeQueue,
  listResponseQueue: readers.listResponseQueue,
}));
vi.mock("@/components/admin/vacancy-sources-section", () => ({ VacancySourcesSection: readers.vacancySources }));
vi.mock("@/components/app/hash-tab-redirect", () => ({ HashTabRedirect: () => null }));
vi.mock("next-intl/server", () => ({
  setRequestLocale: vi.fn(),
  getTranslations: async () => (key: string) => key,
}));
vi.mock("@/lib/i18n/navigation", () => ({ Link: "a" }));
vi.mock("@/components/navigation/card-rail", () => ({
  CardRail: ({ testId }: { testId: string }) => createElement("nav", { "data-testid": testId }),
}));

import AdminDashboardPage from "@/app/[locale]/dashboard/admin/page";

function adminPage(query: Record<string, string> = {}) {
  return createElement(AdminDashboardPage, {
    params: Promise.resolve({ locale: "en" }), searchParams: Promise.resolve(query),
  });
}

async function html(element: React.ReactElement) {
  return new Response(await renderToReadableStream(element)).text();
}

beforeEach(() => {
  vi.resetAllMocks();
  requireSuperadmin.mockResolvedValue("operator");
});

describe("admin directory routes", () => {
  it("offers all three moderation cards and categories without invoking private readers", async () => {
    const home = await html(adminPage());
    expect(home).toContain('data-testid="admin-experience-queue-links"');
    expect(home).toMatch(/<nav[^>]*data-testid="admin-control-areas"[^>]*><ul class="grid [^"]*\bauto-rows-fr grid-cols-2\b/);
    expect(home).toMatch(/<a[^>]*href="\/dashboard\/admin\?view=overview"[^>]*data-testid="admin-function-overview"/);
    expect(home).not.toContain('href="/dashboard/admin?area=overview"');
    expect(home).toContain('href="/dashboard/admin?area=operations"');
    expect(home).not.toContain('data-testid="admin-platform-summary"');
    expect(home).not.toContain('data-testid="admin-privacy-requests"');
    expect(home).not.toContain('data-testid="admin-recent-users"');
    expect(home).not.toContain('data-testid="admin-area-functions"');
    for (const read of Object.values(readers)) expect(read).not.toHaveBeenCalled();
  });

  it("opens only the selected category and invokes no private readers", async () => {
    const ops = await html(adminPage({ area: "operations" }));
    expect(ops).toMatch(/<nav[^>]*data-testid="admin-area-functions"[^>]*><ul class="grid grid-cols-1\b/);
    expect(ops).toContain("admin.room.internalBadge");
    expect(ops).toContain('href="/dashboard/admin?view=privacy"');
    expect(ops).toContain('data-testid="admin-area-back"');
    expect(ops).not.toContain('data-testid="admin-control-areas"');
    expect(ops).not.toContain('data-testid="admin-experience-queue-links"');
    expect(ops).not.toContain('data-testid="admin-privacy-requests"');
    expect(ops).not.toContain('href="/dashboard/admin?view=request-review"');
    for (const read of Object.values(readers)) expect(read).not.toHaveBeenCalled();
  });

  it("opens Overview directly and sends its Back link to the directory", async () => {
    const count = { count: 0, error: null };
    const select = vi.fn().mockReturnValue({ ...count, is: vi.fn().mockResolvedValue(count) });
    readers.createClient.mockResolvedValue({ from: vi.fn().mockReturnValue({ select }) });
    readers.getDemandDraftCounts.mockResolvedValue({ company_request: 0, agency_offer: 0, buyer_request: 0 });
    readers.countRequestsForAdminReview.mockResolvedValue(0);
    const overview = await html(adminPage({ view: "overview" }));
    expect(overview).toContain('data-testid="admin-platform-summary"');
    expect(overview).toMatch(/<a[^>]*href="\/dashboard\/admin"[^>]*data-testid="admin-function-back"/);
    expect(overview).not.toContain('data-testid="admin-area-functions"');
    expect(overview).not.toContain('data-testid="admin-control-areas"');
  });

  it("canonicalizes an explicitly requested Overview category after admission", async () => {
    await expect(renderToReadableStream(adminPage({ area: "overview" }), { onError: () => {} }))
      .rejects.toMatchObject({ digest: "NEXT_REDIRECT;replace;/en/dashboard/admin?view=overview;307;" });
    expect(requireSuperadmin).toHaveBeenCalledWith("en");
    for (const read of Object.values(readers)) expect(read).not.toHaveBeenCalled();
  });

  it("does not call any reader if admission refuses a direct function address", async () => {
    requireSuperadmin.mockRejectedValueOnce(new Error("refused"));
    await expect(renderToReadableStream(adminPage({ view: "privacy" }), { onError: () => {} }))
      .rejects.toThrow("refused");
    for (const read of Object.values(readers)) expect(read).not.toHaveBeenCalled();
  });
});

describe("privacy preview navigation", () => {
  it("opens a saved legacy preview and puts the real Close heading in the first chunk while reads are pending", async () => {
    listPrivacyRequestQueue.mockResolvedValueOnce({
      kind: "ok",
      rows: [{ id: "privacy-row", type: "account_deletion", status: "in_review", profileId: null,
        createdAtIso: "2026-01-01T00:00:00Z", dueAtIso: "2026-02-01T00:00:00Z", overdue: false }],
    });
    const previewHtml = await html(adminPage({ deletionPlanFor: "privacy-row" }));
    const collapse = previewHtml.match(/<a\b[^>]*data-testid="admin-privacy-plan-collapse"[^>]*>/)?.[0];
    const href = collapse?.match(/href="([^"]+)"/)?.[1];
    expect(href).toBe("?view=privacy#admin-privacy-requests-heading");

    const target = new URL(href!, "https://example.test/en/dashboard/admin?deletionPlanFor=privacy-row");
    expect([...target.searchParams]).toEqual([["view", "privacy"]]);
    listPrivacyRequestQueue.mockReturnValueOnce(new Promise(() => {}));
    const abort = new AbortController();
    const stream = await renderToReadableStream(adminPage(Object.fromEntries(target.searchParams)), {
      signal: abort.signal, onError: () => {},
    });
    const reader = stream.getReader();
    try {
      const { value } = await reader.read();
      const firstPaint = new TextDecoder().decode(value);
      expect(firstPaint).toContain('href="/dashboard/admin?area=operations"');
      expect(firstPaint).toContain(`<h1 id="${target.hash.slice(1)}" tabindex="-1"`);
      expect(firstPaint).not.toContain('data-testid="admin-experience-queue-links"');
      expect(firstPaint).not.toContain('data-testid="admin-privacy-plan-preview"');
      expect(firstPaint).not.toContain('data-testid="admin-platform-summary"');
      expect(listPrivacyRequestQueue).toHaveBeenCalledTimes(2);
      for (const read of Object.values(readers)) {
        if (read !== listPrivacyRequestQueue) expect(read).not.toHaveBeenCalled();
      }
    } finally {
      abort.abort();
      await reader.cancel();
    }
  });

  it("opens a saved legacy review notice in the privacy view", async () => {
    listPrivacyRequestQueue.mockResolvedValueOnce({ kind: "ok", rows: [] });
    const notice = await html(adminPage({ privacyReviewNotice: "saved" }));
    expect(notice).toContain('data-testid="admin-privacy-review-notice"');
    expect(notice).toContain('data-testid="admin-privacy-requests"');
    expect(notice).not.toContain('data-testid="admin-control-areas"');
  });
});
