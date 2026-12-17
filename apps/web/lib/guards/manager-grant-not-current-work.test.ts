import { describe, expect, it } from "vitest";
import {
  countCurrentEngagements,
  deriveWorkHistory,
  isCurrentWork,
  type WorkHistorySourceRow,
} from "@/lib/player-card/work-history-model";

/**
 * AUTHORITY IS NOT CURRENT WORK (Codex P2 on #3729).
 *
 * `grant_org_manager` gives a person workspace authority as an active
 * `manager` engagement with no work dates. The history keeps that role, but
 * the profile's identity stage, work-context labels and current-engagement
 * count must not read it as somewhere the person is working now.
 */
const row = (o: Partial<WorkHistorySourceRow> = {}): WorkHistorySourceRow => ({
  id: "e1",
  title: null,
  relationship_slug: "employee",
  started_at: null,
  ended_at: null,
  status: "active",
  country_code: "LT",
  organizations: { display_name: "Synthetic Org", legal_name: null },
  ...o,
});

describe("a manager grant is a role, not current work", () => {
  it("an undated manager engagement stays in the history but is not current work", () => {
    const entries = deriveWorkHistory([row({ relationship_slug: "manager" })]);
    expect(entries).toHaveLength(1);
    expect(entries.filter(isCurrentWork)).toHaveLength(0);
    expect(countCurrentEngagements(entries)).toBe(0);
  });

  it("a dated manager engagement is still current work", () => {
    const entries = deriveWorkHistory([row({ relationship_slug: "manager", started_at: "2025-03-01" })]);
    expect(entries.filter(isCurrentWork)).toHaveLength(1);
  });

  it("an undated employee engagement with an organization is still current work", () => {
    expect(countCurrentEngagements(deriveWorkHistory([row()]))).toBe(1);
  });
});
