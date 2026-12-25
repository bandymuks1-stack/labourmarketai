import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { WeekStrip } from "@/components/app/workspace/week-strip";

const read = (rel: string) => readFileSync(join(__dirname, "../..", rel), "utf8");
const PANEL = read("components/app/workspace/calendar-result.tsx");
const LOADER = read("lib/planning/calendar-result.ts");

/** The assistant's calendar answer opens what it lists (owner order 2026-12-22). */
describe("calendar result", () => {
  it("an item opens the object the calendar itself opens for it", () => {
    expect(LOADER).toMatch(/id: item\.id,\s*href: item\.href,/);
    expect(PANEL).toContain("onClick={() => onOpenFull(item.href)}");
  });

  it("a day, its hidden items, conflicts and the later rest open the calendar at that place", () => {
    expect(PANEL).toContain("onOpenFull(`${FULL_ROUTE}?view=day&date=${day}`)");
    expect(PANEL.match(/onClick=\{\(\) => openDay\(d\.day\)\}/g)).toHaveLength(2);
    expect(PANEL.match(/onClick=\{openAgenda\}/g)).toHaveLength(3);
  });

  it("each bar of the week is a control only when it can open its day", () => {
    const week = {
      totalLabel: "8 h",
      scaleMinutes: 480,
      days: [{ day: "2026-12-21", weekday: "Mo", minutes: 480, hoursLabel: "8", confirmed: "none" as const, isToday: false, isFuture: false }],
    };
    const open = renderToStaticMarkup(createElement(WeekStrip, { week, label: "Week", onOpenDay: () => {} }));
    expect(open).toMatch(/<button type="button" aria-label="Mo · 8"/);
    expect(open).not.toContain('<div class="grid grid-cols-7 items-end gap-1.5" aria-hidden');
    expect(renderToStaticMarkup(createElement(WeekStrip, { week, label: "Week" }))).not.toContain("<button");
  });
});
