import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { readDurableNotifications } from "@/lib/notifications/spine";
import en from "@/messages/en.json";
import { createTranslator } from "next-intl";

const history = vi.hoisted(() => vi.fn<typeof readDurableNotifications>());

vi.mock("next-intl/server", () => ({
  setRequestLocale: vi.fn(),
  getTranslations: async (namespace?: string) =>
    createTranslator({ locale: "en", messages: en, namespace: namespace as never }),
}));
vi.mock("@/lib/i18n/navigation", () => ({
  Link: (props: ComponentProps<"a">) => createElement("a", props),
}));
vi.mock("@/lib/notifications/spine", () => ({
  getSpineCounts: async () => ({ pendingIncomingBookings: 2 }),
  readDurableNotifications: history,
  getDurableNotifications: async (limit: number) => {
    const result = await history(limit);
    return result.kind === "ready" ? result.items : [];
  },
}));

import ActivityCentrePage from "@/app/[locale]/dashboard/activity/page";

async function renderPage() {
  const page = await ActivityCentrePage({
    params: Promise.resolve({ locale: "en" }),
    searchParams: Promise.resolve({ state: "all", module: "bookings" }),
  });
  const html = renderToStaticMarkup(page);
  expect(history.mock.calls).toEqual([[100]]);
  expect(html).toContain('data-testid="activity-filter-module-bookings"');
  expect(html).toContain('data-testid="activity-signal-pending-bookings"');
  return html;
}

beforeEach(() => {
  history.mockReset();
});

describe("stored notification history on the activity page", () => {
  it("shows a real empty history after a successful read", async () => {
    history.mockResolvedValue({ kind: "ready", items: [] });
    const html = await renderPage();
    expect(html).toContain('data-testid="activity-stored-empty"');
    expect(html).not.toContain('data-testid="activity-stored-retry"');
  });

  it("keeps a recorded event's destination and persisted read state", async () => {
    history.mockResolvedValue({ kind: "ready", items: [{
      id: "event", type: "event", read_at: null, created_at: "2026-12-27T00:00:00Z",
      href: "/dashboard/inbox?org=original", metadata: {},
    }] });
    const html = await renderPage();
    expect(html).toContain('href="/dashboard/inbox?org=original"');
    expect(html).toContain('data-testid="activity-stored-unread-event"');
    expect(html).not.toContain('data-testid="activity-stored-empty"');
  });

  it("distinguishes an unavailable store from an empty history", async () => {
    history.mockResolvedValue({ kind: "feature_unavailable" });
    const html = await renderPage();
    expect(html).toContain('data-testid="activity-stored-unavailable"');
    expect(html).toContain(en.landing.conv.comingLabel);
    expect(html).not.toContain('data-testid="activity-stored-empty"');
    expect(html).not.toContain('data-testid="activity-stored-retry"');
  });

  it("offers a fresh read with the same filters after a read error", async () => {
    history.mockResolvedValue({ kind: "error" });
    const html = await renderPage();
    expect(html).toContain('data-testid="activity-stored-error"');
    expect(html).toContain(en.homeRegions.because.unknown);
    expect(html).toContain(en.homeRegions.retry);
    expect(html).not.toContain('data-testid="activity-stored-empty"');
    const retry = html.match(/<a\b[^>]*data-testid="activity-stored-retry"[^>]*>/)?.[0];
    expect(retry).toContain('href="/en/dashboard/activity?state=all&amp;module=bookings"');
  });
});
