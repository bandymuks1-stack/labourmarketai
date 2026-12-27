import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { QuickConfirmCard } from "@/components/app/quick-confirm-card";

import { quickConfirmEntryView } from "./quick-confirm-model";

vi.mock("@/lib/i18n/navigation", () => ({
  Link: ({ href, className, children }: { href: string; className?: string; children: ReactNode }) =>
    createElement("a", { href, className }, children),
}));
vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key, useLocale: () => "en" }));
vi.mock("@/lib/journal/quick-confirm-actions", () => ({ quickConfirmEntry: vi.fn() }));
vi.mock("@/lib/journal/review-actions", () => ({ reviewJournalEntry: vi.fn() }));

const WORKER = "11111111-1111-4111-8111-111111111111";
const card = (readableWorkerId: string | null) =>
  renderToStaticMarkup(
    createElement(QuickConfirmCard, {
      entry: quickConfirmEntryView(
        {
          id: "e1",
          workerName: "R. P.",
          readableWorkerId,
          createdAt: "2026-12-01T10:00:00Z",
          workDay: "2026-12-01",
          hours: null,
          originalText: "Long text",
          recognizedSlugs: [],
          skillsToConfirm: [],
          confirmScope: "entry_links",
        },
        (s) => s,
        (s) => s,
      ),
    }),
  );

/** Who and what one tap confirms can be opened first (owner order 2026-12-22). */
describe("quick-confirm card", () => {
  it("the name opens the person the viewer may read", () => {
    expect(card(WORKER)).toMatch(new RegExp(`<a href="/dashboard/people/${WORKER}"[^>]*>R\\. P\\.</a>`));
  });

  it("a person the viewer may not read stays a name", () => {
    const html = card(null);
    expect(html).toContain("R. P.");
    expect(html).not.toContain("/dashboard/people/");
  });

  it("the cut text opens in full before the decision", () => {
    expect(card(null)).toMatch(/<details class="group"><summary[^>]*><span class="line-clamp-4[^"]*group-open:line-clamp-none">Long text/);
  });
});
