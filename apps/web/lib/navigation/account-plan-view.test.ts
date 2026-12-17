/**
 * The read-only organization plan view (`/dashboard/account?org=…`): a failed
 * governance / membership read is "try again", never "unavailable" and never
 * the personal plan in the organization's place (PR #3922 review, decision
 * 0022). And a count the submit gate could not read is no usage line, never
 * "0 of 1 used".
 */
import { describe, expect, it } from "vitest";

import { accountPlanNotice, openNeedsUsageReading } from "@/lib/navigation/account-plan-view";

const base = { namedIsActive: false, namedInList: false, verdict: null, membershipsComplete: true } as const;

describe("accountPlanNotice — the named organization is ACTIVE but billing fell back", () => {
  it("its governance read failed → read-failed (retry), not unavailable", () => {
    expect(accountPlanNotice({ ...base, namedIsActive: true, verdict: "unknown" })).toBe("read-failed");
  });

  it("a fresh check now says it bills → the earlier read failed → read-failed", () => {
    expect(accountPlanNotice({ ...base, namedIsActive: true, verdict: "yes" })).toBe("read-failed");
  });

  it("a membership source failed (incomplete list) → read-failed even when active", () => {
    // wouldBillForOrganization reports not-a-member from an incomplete list as unknown.
    expect(accountPlanNotice({ ...base, namedIsActive: true, verdict: "unknown", membershipsComplete: false })).toBe("read-failed");
  });

  it("a proven 'no' (the employer role is gone) → unavailable", () => {
    expect(accountPlanNotice({ ...base, namedIsActive: true, verdict: "no" })).toBe("unavailable");
  });
});

describe("accountPlanNotice — the named organization is another workspace", () => {
  it("it bills there → switch", () => {
    expect(accountPlanNotice({ ...base, namedInList: true, verdict: "yes" })).toBe("switch");
  });

  it("the role check failed → read-failed", () => {
    expect(accountPlanNotice({ ...base, namedInList: true, verdict: "unknown" })).toBe("read-failed");
  });

  it("a proven 'no' → unavailable", () => {
    expect(accountPlanNotice({ ...base, namedInList: true, verdict: "no" })).toBe("unavailable");
  });

  it("not in the list while a membership source failed → read-failed", () => {
    expect(accountPlanNotice({ ...base, membershipsComplete: false })).toBe("read-failed");
  });

  it("not in a complete list → unavailable", () => {
    expect(accountPlanNotice(base)).toBe("unavailable");
    expect(accountPlanNotice({ ...base, membershipsComplete: undefined })).toBe("unavailable");
  });
});

describe("openNeedsUsageReading — a failed count is not a reading", () => {
  it("the gate's fail-closed block on an unreadable count (used 0 < limit 1) → failed", () => {
    expect(openNeedsUsageReading({ visible: true, used: 0, limit: 1, remaining: 0, atLimit: true, next: "upgrade" })).toEqual({ kind: "failed" });
  });

  it("a real block at the limit stays a reading", () => {
    const view = { visible: true, used: 1, limit: 1, remaining: 0, atLimit: true, next: "upgrade" } as const;
    expect(openNeedsUsageReading(view)).toEqual({ kind: "ok", view });
  });

  it("a plan without the entitlement (limit 0, used 0) stays a reading", () => {
    const view = { visible: true, used: 0, limit: 0, remaining: 0, atLimit: true, next: "upgrade" } as const;
    expect(openNeedsUsageReading(view).kind).toBe("ok");
  });

  it("below the limit, and the pilot (nothing visible), stay as they are", () => {
    const below = { visible: true, used: 0, limit: 1, remaining: 1, atLimit: false, next: null } as const;
    expect(openNeedsUsageReading(below)).toEqual({ kind: "ok", view: below });
    expect(openNeedsUsageReading({ visible: false })).toEqual({ kind: "ok", view: { visible: false } });
  });
});
