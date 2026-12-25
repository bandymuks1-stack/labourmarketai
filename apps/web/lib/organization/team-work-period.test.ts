import { describe, expect, it } from "vitest";

import { calendarDay, resolveTeamWorkPeriod, TEAM_WORK_PERIODS } from "./team-work-period";

/**
 * The period a manager picks for "Komandos darbas" is a window of whole
 * calendar days taken from the URL. A window is never guessed or repaired:
 * dates that state no period give no window at all.
 */
describe("resolveTeamWorkPeriod", () => {
  const TODAY = "2026-03-15";

  it("offers exactly the four periods of the screen, in its order", () => {
    expect([...TEAM_WORK_PERIODS]).toEqual(["month", "last-month", "three-months", "custom"]);
  });

  it("this month runs from the 1st to today, and is the default for a missing or unknown word", () => {
    const month = { key: "month", range: { startIso: "2026-03-01", endIso: "2026-03-15" } };
    expect(resolveTeamWorkPeriod({ period: "month" }, TODAY)).toEqual(month);
    expect(resolveTeamWorkPeriod({}, TODAY)).toEqual(month);
    expect(resolveTeamWorkPeriod({ period: "year" }, TODAY)).toEqual(month);
    expect(resolveTeamWorkPeriod({ period: ["month", "custom"] }, TODAY)).toEqual(month);
  });

  it("last month is the whole previous calendar month, across a year boundary and a leap February", () => {
    expect(resolveTeamWorkPeriod({ period: "last-month" }, TODAY).range).toEqual({ startIso: "2026-02-01", endIso: "2026-02-28" });
    expect(resolveTeamWorkPeriod({ period: "last-month" }, "2026-01-10").range).toEqual({ startIso: "2025-12-01", endIso: "2025-12-31" });
    expect(resolveTeamWorkPeriod({ period: "last-month" }, "2028-03-31").range).toEqual({ startIso: "2028-02-01", endIso: "2028-02-29" });
  });

  it("the last three months start on the 1st two months back and end today", () => {
    expect(resolveTeamWorkPeriod({ period: "three-months" }, TODAY).range).toEqual({ startIso: "2026-01-01", endIso: "2026-03-15" });
    expect(resolveTeamWorkPeriod({ period: "three-months" }, "2026-01-31").range).toEqual({ startIso: "2025-11-01", endIso: "2026-01-31" });
  });

  it("a custom range is taken as written, both days inclusive, one day included", () => {
    expect(resolveTeamWorkPeriod({ period: "custom", from: "2026-02-10", to: "2026-02-20" }, TODAY)).toEqual({
      key: "custom",
      range: { startIso: "2026-02-10", endIso: "2026-02-20" },
    });
    expect(resolveTeamWorkPeriod({ period: "custom", from: "2026-02-10", to: "2026-02-10" }, TODAY).range).toEqual({
      startIso: "2026-02-10",
      endIso: "2026-02-10",
    });
  });

  it.each([
    ["no dates", {}],
    ["one date", { from: "2026-02-10" }],
    ["an end before the start", { from: "2026-02-20", to: "2026-02-10" }],
    ["a day that does not exist", { from: "2026-02-30", to: "2026-03-05" }],
    ["text that is not a day", { from: "vasaris", to: "2026-03-05" }],
    ["a date with a time", { from: "2026-02-10T00:00:00Z", to: "2026-03-05" }],
  ])("custom with %s names no window, and nothing is repaired", (_label, dates) => {
    expect(resolveTeamWorkPeriod({ period: "custom", ...dates }, TODAY)).toEqual({ key: "custom", range: null });
  });

  it("without a readable today no window is invented from the clock", () => {
    expect(resolveTeamWorkPeriod({ period: "month" }, "")).toEqual({ key: "month", range: null });
  });

  it("calendarDay accepts real days only", () => {
    expect(calendarDay("2026-02-28")).toBe("2026-02-28");
    expect(calendarDay("2026-02-29")).toBeNull();
    expect(calendarDay("2026-2-9")).toBeNull();
    expect(calendarDay(20260228)).toBeNull();
  });
});
