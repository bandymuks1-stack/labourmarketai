import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTranslator } from "next-intl";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/i18n/navigation", () => ({
  Link: ({ children, href, ...rest }: { children: ReactNode; href: string }) => createElement("a", { href, "data-entries": (rest as Record<string, unknown>)["data-entries"] }, children),
}));

import { DominantLead } from "@/components/app/work-in-numbers/dominant-lead";
import { recordedHours, type Translate } from "@/components/app/work-in-numbers/format";
import type { WorkPeriodTotals } from "@/lib/journal/work-intelligence";
import home from "@/messages/en.json";
import journal from "@/messages/en/journal.json";

const t = createTranslator({ locale: "en", messages: journal.intelligence as never }) as unknown as Translate;
const open = createTranslator({ locale: "en", messages: home.todayScreen.home.open as never }) as unknown as Translate;

const lead = (patch: Partial<WorkPeriodTotals>) => renderToStaticMarkup(createElement(DominantLead, {
  answer: { kind: "untimed", entries: 4 },
  period: { key: "month", startIso: "2031-05-03", endIso: "2031-06-01", hours: 0, dayUnits: 0, confirmedHours: 0, entries: 4, entriesWithoutDuration: 0, daysWorked: 0, ...patch } as WorkPeriodTotals,
  scope: "last 30 days", locale: "en", t, untimedWords: (n: number) => open("untimed", { n }),
}));

/** The records without a stated time open exactly those records, for any period (owner order 2026-12-22). */
describe("records without a stated time", () => {
  it("their count opens them, over the period it was counted in", () => {
    const html = lead({ hours: 6, daysWorked: 1, entriesWithoutDuration: 3 });
    expect(html).toMatch(/href="\/dashboard\/journal\?review=untimed&amp;to=2031-06-01&amp;from=2031-05-03#journal-focused-records"[^>]*data-entries="3"/);
    expect(html).toContain("3 records without a duration");
    expect(html).toContain("6 h · last 30 days");
    expect(lead({ hours: 6, startIso: null, entriesWithoutDuration: 3 })).toContain("review=untimed&amp;to=2031-06-01#");
    expect(lead({ hours: 6 })).not.toContain("review=untimed");
  });

  it("unknown hours are never shown as 0 h", () => {
    expect(lead({ entriesWithoutDuration: 4 })).not.toMatch(/\b0 h\b/);
    expect(lead({ entries: 4, dayUnits: 2 })).not.toMatch(/\b0 h\b/);
    expect(recordedHours({ hours: 0, entries: 1 }, "en", t)).toBe("—");
    expect(recordedHours({ hours: 0, entries: 0 }, "en", t)).toBe("0 h");
    expect(recordedHours({ hours: 7.5, entries: 1 }, "en", t)).toBe("7.5 h");
  });
});
