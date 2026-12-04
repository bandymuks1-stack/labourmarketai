import { describe, expect, it } from "vitest";

import { isDisplayedBillingSubject } from "@/lib/billing/displayed-billing-subject";

const ORG_A = { type: "organization" as const, id: "org-A" };
const ME = { type: "profile" as const, id: "user-1" };

describe("isDisplayedBillingSubject — the displayed workspace against the ONE resolved subject", () => {
  it("an organization subject passes only for that organization", () => {
    expect(isDisplayedBillingSubject(ORG_A, "org-A")).toBe(true);
    expect(isDisplayedBillingSubject(ORG_A, "org-B")).toBe(false);
    expect(isDisplayedBillingSubject(ORG_A, "personal")).toBe(false);
  });

  it("a personal subject passes only for the personal workspace", () => {
    expect(isDisplayedBillingSubject(ME, "personal")).toBe(true);
    expect(isDisplayedBillingSubject(ME, "org-A")).toBe(false);
    expect(isDisplayedBillingSubject(ME, "user-1")).toBe(false);
  });

  it("nothing displayed or a malformed value compares nothing; it never widens", () => {
    for (const v of [undefined, null, "", 42, {}, "x".repeat(65)]) {
      expect(isDisplayedBillingSubject(ORG_A, v)).toBe(true);
    }
    expect(isDisplayedBillingSubject(null, "org-A")).toBe(true);
  });
});
