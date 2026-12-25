import { describe, expect, it } from "vitest";

import { isConflictEligible, projectStayItem, scopePlanningToOrganization } from "@/lib/planning/planning-model";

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
  it("is where the person sleeps, so it never clashes with their work", () => {
    expect(isConflictEligible(projectStayItem(STAY)!)).toBe(false);
  });
  it("shows in the calendar of its own organization only", () => {
    const items = [projectStayItem(STAY)!];
    expect(scopePlanningToOrganization(items, "org-1")).toHaveLength(1);
    expect(scopePlanningToOrganization(items, "org-2")).toHaveLength(0);
  });
});
