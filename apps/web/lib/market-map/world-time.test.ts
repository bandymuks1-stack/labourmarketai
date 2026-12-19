import { describe, expect, it } from "vitest";

import {
  WORLD_MONTHS_OFFERED,
  WORLD_TIME_CHOICES,
  assignmentPeriod,
  demandPeriod,
  matchesWorldTime,
  monthsCovered,
  parseWorldTime,
  phaseOf,
  projectPeriod,
  viewerDay,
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
    for (const s of days) for (const e of days) for (const done of [false, true]) for (const idle of [false, true]) {
      const hits = WORLD_TIME_CHOICES.filter((c) => c !== "any" && matchesWorldTime(worldPeriod(s, e, done, idle), c, TODAY));
      expect(hits, `${s} ${e} ${done} ${idle}`).toHaveLength(1);
    }
  });
});

describe("a project's status — only a live project is work in progress", () => {
  it.each([
    ["live, started", "2026-01-01", null, "live", "now"],
    ["draft with a start behind it: not begun as far as the record says", "2026-01-01", null, "draft", "undated"],
    ["paused in the middle of its dates", "2026-01-01", "2027-06-30", "paused", "undated"],
    ["a status that could not be read", "2026-01-01", null, null, "undated"],
    ["a status nobody defined", "2026-01-01", null, "archived", "undated"],
    ["draft that starts later", "2027-03-01", null, "draft", "planned"],
    ["paused, its end behind it", "2026-01-01", "2026-06-30", "paused", "past"],
    ["completed", "2026-01-01", null, "completed", "past"],
    ["completed ahead of its stated end", "2026-01-01", "2027-06-30", "completed", "past"],
    ["live, starts later", "2027-03-01", null, "live", "planned"],
    ["live, no dates", null, null, "live", "undated"],
  ] as const)("%s → %s", (_name, start, end, status, phase) => {
    expect(phaseOf(projectPeriod(start, end, status), TODAY)).toBe(phase);
  });

  it("a project that is not running is claimed for the months it states, never up to today", () => {
    expect(monthsCovered([projectPeriod("2026-09-01", null, "draft")], TODAY)).toEqual(["2026-09"]);
    expect(monthsCovered([projectPeriod("2026-11-01", "2027-01-31", "paused")], TODAY)).toEqual(["2027-01", "2026-12", "2026-11"]);
    expect(monthsCovered([projectPeriod("2026-11-01", null, "live")], TODAY)).toEqual(["2026-12", "2026-11"]);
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
    const months = monthsCovered([worldPeriod("0002-01-01", "2026-01-01")], TODAY);
    expect(months).toHaveLength(WORLD_MONTHS_OFFERED);
    expect([months[0], months[months.length - 1]]).toEqual(["2026-01", "2021-02"]);
  });
  it("one long open-ended record offers the months nearest today, not its whole life", () => {
    const months = monthsCovered([worldPeriod("1990-05-01", null)], TODAY);
    expect(WORLD_MONTHS_OFFERED).toBe(60);
    expect(months).toHaveLength(60);
    expect([months[0], months[months.length - 1]]).toEqual(["2026-12", "2022-01"]);
  });
  it("the window stands around today: what is nearest on either side is kept", () => {
    const months = monthsCovered([worldPeriod("2000-01-01", "2026-06-30"), worldPeriod("2026-10-01", "2040-12-31")], TODAY);
    expect(months).toHaveLength(60);
    // 2026-12 itself, then outwards on both sides; the gap months are in no record.
    expect(months).toContain("2026-12");
    expect(months).toContain("2026-10");
    expect(months).toContain("2026-06");
    expect(months).not.toContain("2026-08");
    expect([months[0], months[months.length - 1]]).toEqual(["2029-07", "2024-05"]);
    expect([...months].sort().reverse(), "newest first").toEqual(months);
  });
  it("records that all lie far from today are still offered", () => {
    expect(monthsCovered([worldPeriod("2010-03-01", "2010-05-31")], TODAY)).toEqual(["2010-05", "2010-04", "2010-03"]);
  });
});

describe("one day basis — an instant is the viewer's calendar day", () => {
  it("a plain day is never shifted; an instant falls on the day it was for the viewer", () => {
    expect(viewerDay("2026-12-17", "America/Los_Angeles")).toBe("2026-12-17");
    expect(viewerDay("2026-12-18T03:00:00Z", "America/Los_Angeles")).toBe("2026-12-17");
    expect(viewerDay("2026-12-17T22:30:00+00:00", "Europe/Vilnius")).toBe("2026-12-18");
    expect(viewerDay("2026-12-18T03:00:00Z"), "zone not known: UTC, as today is then").toBe("2026-12-18");
    expect(viewerDay("2026-12-18T03:00:00Z", "Not/AZone")).toBe("2026-12-18");
    for (const none of [null, undefined, "", "soon"]) expect(viewerDay(none, "Europe/Vilnius")).toBeNull();
  });
  it("assigned this evening is not 'upcoming' for a viewer whose day is still today", () => {
    const project = worldPeriod(null, null);
    const assignment = { assignedAt: "2026-12-18T03:00:00Z", endedAt: null, ended: false };
    // 19:00 on the 17th in Los Angeles; the UTC day is already the 18th.
    expect(phaseOf(assignmentPeriod(project, assignment, "America/Los_Angeles"), TODAY)).toBe("now");
    expect(assignmentPeriod(project, assignment, "America/Los_Angeles").start).toBe("2026-12-17");
  });
  it("left late last night, in the viewer's zone, is the day before", () => {
    const left = assignmentPeriod(worldPeriod("2026-01-01", null), { assignedAt: "2026-02-01T10:00:00Z", endedAt: "2026-12-16T23:30:00Z", ended: true }, "Europe/Vilnius");
    // 01:30 on the 17th in Vilnius: the assignment ended today, not yesterday.
    expect(left).toEqual({ start: "2026-02-01", end: "2026-12-17", finished: true });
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
  it("a person's time on a project follows the project's own state", () => {
    const today = { assignedAt: `${TODAY}T08:00:00Z`, endedAt: null, ended: false };
    expect(phaseOf(assignmentPeriod(projectPeriod("2027-03-01", null, "live"), today), TODAY), "the project has not started").toBe("planned");
    expect(phaseOf(assignmentPeriod(projectPeriod("2026-01-01", "2026-06-30", "completed"), today), TODAY)).toBe("past");
    expect(phaseOf(assignmentPeriod(projectPeriod("2026-01-01", null, "paused"), today), TODAY)).toBe("undated");
    expect(phaseOf(assignmentPeriod(projectPeriod("2026-01-01", null, "live"), today), TODAY)).toBe("now");
    // Leaving is a fact of its own, whatever the project is doing.
    expect(phaseOf(assignmentPeriod(projectPeriod("2026-01-01", null, "paused"), { assignedAt: "2026-02-01", endedAt: "2026-03-01", ended: true }), TODAY)).toBe("past");
  });
});
