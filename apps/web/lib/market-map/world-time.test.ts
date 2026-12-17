import { describe, expect, it } from "vitest";

import {
  WORLD_TIME_CHOICES,
  assignmentPeriod,
  demandPeriod,
  matchesWorldTime,
  monthsCovered,
  parseWorldTime,
  phaseOf,
  worldPeriod,
} from "./world-time";

const TODAY = "2026-12-17";

describe("phaseOf — past, now, planned, or honestly undated", () => {
  it.each([
    ["ended yesterday", worldPeriod("2026-01-01", "2026-12-16"), "past"],
    ["ends today", worldPeriod("2026-01-01", TODAY), "now"],
    ["starts today", worldPeriod(TODAY, null), "now"],
    ["starts tomorrow", worldPeriod("2026-12-18", null), "planned"],
    ["started, no end stated", worldPeriod("2020-05-01", null), "now"],
    ["only a past end", worldPeriod(null, "2026-01-01"), "past"],
    ["only an end ahead: may not have begun", worldPeriod(null, "2027-01-01"), "undated"],
    ["no dates", worldPeriod(null, null), "undated"],
    ["finished but no dates", worldPeriod(null, null, true), "undated"],
    ["finished ahead of its stated end", worldPeriod("2026-01-01", "2027-01-01", true), "past"],
    ["not a date", worldPeriod("next spring", ""), "undated"],
  ] as const)("%s → %s", (_name, period, phase) => {
    expect(phaseOf(period, TODAY)).toBe(phase);
  });

  it("every record is in exactly one of past, now, planned and undated", () => {
    const days = [null, "2026-01-01", TODAY, "2027-01-01"];
    for (const s of days) for (const e of days) for (const done of [false, true]) {
      const hits = WORLD_TIME_CHOICES.filter((c) => c !== "any" && matchesWorldTime(worldPeriod(s, e, done), c, TODAY));
      expect(hits, `${s} ${e} ${done}`).toHaveLength(1);
    }
  });
});

describe("a month", () => {
  it("holds what was going on in it, whole or in part", () => {
    const p = worldPeriod("2026-01-31", "2026-03-01");
    expect(["2025-12", "2026-01", "2026-02", "2026-03", "2026-04"].filter((m) => matchesWorldTime(p, parseWorldTime(m)!, TODAY))).toEqual(["2026-01", "2026-02", "2026-03"]);
  });
  it("an open end is claimed up to today, a finished one without an end only where it began", () => {
    expect(monthsCovered([worldPeriod("2026-11-01", null)], TODAY)).toEqual(["2026-12", "2026-11"]);
    expect(monthsCovered([worldPeriod("2026-09-01", null, true)], TODAY)).toEqual(["2026-09"]);
    expect(monthsCovered([worldPeriod("2026-11-01", "2027-06-01", true)], TODAY)).toEqual(["2026-12", "2026-11"]);
    expect(monthsCovered([worldPeriod("2027-03-01", null)], TODAY)).toEqual(["2027-03"]);
  });
  it("an undated record is in no month", () => {
    expect(monthsCovered([worldPeriod(null, null)], TODAY)).toEqual([]);
    expect(matchesWorldTime(worldPeriod(null, null), "2026-12", TODAY)).toBe(false);
  });
  it("a mistyped year does not flood the list", () => {
    expect(monthsCovered([worldPeriod("0002-01-01", "2026-01-01")], TODAY)).toHaveLength(600);
  });
});

describe("parseWorldTime — the address is untrusted", () => {
  it("takes the named times and a real month, nothing else", () => {
    for (const ok of [...WORLD_TIME_CHOICES, "2026-01"]) expect(parseWorldTime(ok)).toBe(ok);
    for (const bad of ["2026-00", "2026-1", "2026-01-01", "PAST", "", null, undefined, 7]) expect(parseWorldTime(bad)).toBeNull();
  });
});

describe("where a record's dates come from", () => {
  it("a need: its earliest stated start, else the latest, and its end", () => {
    expect(demandPeriod({ start_earliest: "2027-01-10", start_latest: "2027-02-01", end_date: "2027-06-30" })).toEqual({ start: "2027-01-10", end: "2027-06-30" });
    expect(demandPeriod({ start_latest: "2027-02-01" })).toEqual({ start: "2027-02-01", end: null });
    for (const none of [null, undefined, "soon", {}, { start_earliest: 5 }]) expect(demandPeriod(none)).toEqual({ start: null, end: null });
  });
  it("a person's project time starts when they were assigned and ends when they left", () => {
    const project = worldPeriod("2026-01-01", "2027-06-30");
    expect(assignmentPeriod(project, { assignedAt: "2026-06-01T08:00:00Z", endedAt: null, ended: false })).toEqual({ start: "2026-06-01", end: "2027-06-30" });
    expect(assignmentPeriod(project, { assignedAt: "2025-12-01T08:00:00Z", endedAt: null, ended: false }).start).toBe("2026-01-01");
    const left = assignmentPeriod(project, { assignedAt: "2026-02-01", endedAt: "2026-04-01T08:00:00Z", ended: true });
    expect(left).toEqual({ start: "2026-02-01", end: "2026-04-01", finished: true });
    expect(assignmentPeriod(project, { assignedAt: "2026-02-01", endedAt: null, ended: true }).end, "never the project's end").toBeNull();
  });
});
