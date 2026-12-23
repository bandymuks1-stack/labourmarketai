import { readFileSync } from "node:fs";
import { join } from "node:path";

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

  it("the reviewed job is named also when it has ended", () => {
    // The heading reads the chips' map, which holds the ended jobs too.
    const page = readFileSync(join(process.cwd(), "app/[locale]/dashboard/journal/page.tsx"), "utf8");
    expect(page).toContain("reviewedJob ? engagementChips.get(reviewedJob)?.label : null");
  });

  it("when nothing in the period states a time, one line says it and opens the records", () => {
    const html = lead({ entriesWithoutDuration: 4 });
    expect(html.match(/<p[ >]/g)).toHaveLength(1);
    expect(html.match(/<a /g)).toHaveLength(1);
    expect(html).toMatch(/href="[^"]*review=untimed[^"]*"[^>]*data-entries="4"/);
    expect([...html.matchAll(/>([^<]+)</g)].map((m) => m[1]).join("")).toBe("Last 30 days: 4 records without a duration — add the hours");
    // Part of it timed, or recorded in days: the figures stay.
    expect(lead({ dayUnits: 2, entriesWithoutDuration: 3 }).match(/<p[ >]/g)).toHaveLength(3);
  });

  it("unknown hours are never shown as 0 h", () => {
    expect(lead({ entriesWithoutDuration: 4 })).not.toMatch(/\b0 h\b/);
    expect(lead({ entries: 4, dayUnits: 2 })).not.toMatch(/\b0 h\b/);
    expect(recordedHours({ hours: 0, entries: 1 }, "en", t)).toBe("—");
    expect(recordedHours({ hours: 0, entries: 0 }, "en", t)).toBe("0 h");
    expect(recordedHours({ hours: 7.5, entries: 1 }, "en", t)).toBe("7.5 h");
  });
});
