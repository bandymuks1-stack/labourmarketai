import { createElement } from "react";
import { renderToReadableStream } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const listPrivacyRequestQueue = vi.hoisted(() => vi.fn());
vi.mock("@/lib/admin/privacy-requests", () => ({
  listPrivacyRequestQueue,
  PRIVACY_REVIEW_NOTE_MAX: 500,
  PRIVACY_REVIEW_STATUSES: ["in_review", "needs_followup", "approved", "closed"],
}));
vi.mock("@/lib/admin/privacy-request-actions", () => ({ reviewPrivacyRequestAction: vi.fn() }));
vi.mock("@/lib/auth/superadmin", () => ({ requireSuperadmin: async () => "operator" }));
// The overview has not returned when the browser tries to follow the fragment.
vi.mock("@/lib/supabase/server", () => ({ createClient: () => new Promise(() => {}) }));
vi.mock("next-intl/server", () => ({
  setRequestLocale: vi.fn(),
  getTranslations: async () => (key: string) => key,
}));
vi.mock("@/lib/i18n/navigation", () => ({ Link: "a" }));
vi.mock("@/components/navigation/card-rail", () => ({
  CardRail: ({ testId }: { testId: string }) => createElement("nav", { "data-testid": testId }),
}));

import AdminDashboardPage from "@/app/[locale]/dashboard/admin/page";
import { PrivacyRequestsSection } from "@/components/admin/privacy-requests-section";

describe("privacy preview Close with the admin overview still loading", () => {
  it("puts the actual destination heading and moderation cards in the first response chunk", async () => {
    listPrivacyRequestQueue.mockResolvedValueOnce({
      kind: "ok",
      rows: [{ id: "privacy-row", type: "account_deletion", status: "in_review", profileId: null,
        createdAtIso: "2026-01-01T00:00:00Z", dueAtIso: "2026-02-01T00:00:00Z", overdue: false }],
    });
    const preview = await renderToReadableStream(createElement(PrivacyRequestsSection, {
      locale: "en", deletionPlanFor: "privacy-row",
    }));
    const previewHtml = await new Response(preview).text();
    const collapse = previewHtml.match(/<a\b[^>]*data-testid="admin-privacy-plan-collapse"[^>]*>/)?.[0];
    const href = collapse?.match(/href="([^"]+)"/)?.[1];
    expect(href).toBe("?#admin-privacy-requests-heading");

    const target = new URL(href!, "https://example.test/en/dashboard/admin?deletionPlanFor=privacy-row");
    expect(target.searchParams.size).toBe(0);
    listPrivacyRequestQueue.mockReturnValueOnce(new Promise(() => {}));
    const abort = new AbortController();
    const stream = await renderToReadableStream(createElement(AdminDashboardPage, {
      params: Promise.resolve({ locale: "en" }), searchParams: Promise.resolve({}),
    }), { signal: abort.signal, onError: () => {} });
    const reader = stream.getReader();
    try {
      const { value } = await reader.read();
      const firstPaint = new TextDecoder().decode(value);
      expect(firstPaint).toContain('data-testid="admin-experience-queue-links"');
      expect(firstPaint).toContain(`<h2 id="${target.hash.slice(1)}" tabindex="-1"`);
      expect(firstPaint).not.toContain('data-testid="admin-privacy-plan-preview"');
      expect(firstPaint).not.toContain('data-testid="admin-platform-summary"');
    } finally {
      abort.abort();
      await reader.cancel();
    }
  });
});
