import { resolveWorkToday } from "@/lib/time/local-day";
import { describe, expect, it } from "vitest";

import { buildAgenda, isConflictEligible, itemsForDay, planningEventOnDay, planningItemsKeepWorkspace, projectStayItem, scopePlanningToOrganization } from "@/lib/planning/planning-model";

/** Where a person stays (registry 6.25) in their own calendar. */

const STAY = {
  rentalId: "r1",
  place: "House, 6 places",
  town: "Oslo",
  organizationId: "org-1",
  organizationName: "Company",
  startDate: "2026-12-05",
  endDate: "2027-01-05",
};

describe("a place to stay in the calendar", () => {
  it("names the place, the town, the organization and the days", () => {
    expect(projectStayItem(STAY)).toMatchObject({
      sourceType: "stay",
      label: "House, 6 places",
      detail: "Company",
      place: "Oslo",
      startDate: "2026-12-05",
      endDate: "2027-01-05",
      href: "/dashboard/planning?view=day&date=2026-12-05",
    });
  });
  it("counts nights and keeps a departure distinct from the next stay on the same day", () => {
    const leaving = projectStayItem({ ...STAY, startDate: "2026-12-31", endDate: "2027-01-01" })!;
    const arriving = projectStayItem({ ...STAY, rentalId: "r2", startDate: "2027-01-01", endDate: "2027-01-05" })!;
    const day = "2027-01-01";
    expect(leaving.duration).toBe("1|nights");
    expect(arriving.duration).toBe("4|nights");
    const rows = planningItemsKeepWorkspace([leaving, arriving], "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    const agenda = buildAgenda(rows, new Date(day + "T00:00:00Z"));
    const onDay = itemsForDay(rows, day);
    expect(onDay).toHaveLength(2);
    for (const events of [onDay, agenda.days[0]!.items]) {
      const shown = events.map((row) => planningEventOnDay(row, day));
      expect(shown.map((event) => event.sourceKey).sort()).toEqual(["source.stay", "stayDeparture"]);
      const link = new URL(shown.find((event) => event.sourceKey === "stayDeparture")!.href, "https://example.test");
      expect(link.searchParams.get("date")).toBe(day);
      expect(link.searchParams.get("org")).toBe("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    }
    expect(planningEventOnDay(leaving, "2026-12-31").sourceKey).toBe("source.stay");
    expect(itemsForDay(rows, "2027-01-02")).toEqual([rows[1]]);
  });
  it("uses the local work day for an ongoing stay and for its departure after midnight", () => {
    const [item] = planningItemsKeepWorkspace([projectStayItem(STAY)!], "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    for (const [instant, day, source] of [
      ["2027-01-03T22:30:00Z", "2027-01-04", "source.stay"],
      ["2027-01-04T22:30:00Z", "2027-01-05", "stayDeparture"],
    ] as const) {
      const { todayIso } = resolveWorkToday({ now: new Date(instant), timeZone: "Europe/Vilnius" });
      const agenda = buildAgenda([item!], new Date(todayIso + "T00:00:00Z"));
      const group = agenda.days[0]!;
      expect(group.day).toBe(day);
      const event = planningEventOnDay(group.items[0]!, group.day);
      expect(event.sourceKey).toBe(source);
      expect(event.href).toContain("date=" + day);
      expect(event.href).toContain("org=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    }
    expect(planningEventOnDay(item!, "2026-12-01").href).toBe(item!.href);
  });
  it("is where the person sleeps, so it never clashes with their work", () => {
    expect(isConflictEligible(projectStayItem(STAY)!)).toBe(false);
  });
  it("shows in the calendar of its own organization only", () => {
    const items = [projectStayItem(STAY)!];
    expect(scopePlanningToOrganization(items, "org-1")).toHaveLength(1);
    expect(scopePlanningToOrganization(items, "org-2")).toHaveLength(0);
  });
});
