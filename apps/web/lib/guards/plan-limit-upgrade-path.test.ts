import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { accountPlanHref } from "@/lib/navigation/account-plan-href";

/**
 * A PLAN LIMIT SAYS WHERE TO GO (register 7.2, 7.13, 7.22). The free-plan
 * open-need limit and the booking feature gate used to answer with a sentence
 * only ("activate the plan in your organization account", "see your plan in
 * the account settings") and no way to get there. Each refusal now carries
 * ONE link (`PlanLimitLink`) to the plan fold of the account page,
 * `#account-plan`, which the page's `DetailsHashOpener` opens on arrival.
 * The link names the organization that refused (`?org=`); when another
 * workspace is active the account page offers the existing switch to it
 * instead of silently showing the active workspace's plan. No price, no
 * purchase and no billing logic is touched here.
 */
const web = join(__dirname, "..", "..");
const read = (p: string) => readFileSync(join(web, p), "utf8");
const LOCALES = ["da", "de", "en", "et", "lt", "lv", "nl", "no", "pl", "ru", "sv", "uk"] as const;

describe("plan limits link to the plan of the organization that refused", () => {
  it("the link carries the refusing organization and lands on the plan fold", () => {
    expect(accountPlanHref("org-1")).toBe("/dashboard/account?org=org-1#account-plan");
    expect(accountPlanHref(null)).toBe("/dashboard/account#account-plan");
  });

  it("the link is a 44 x 44 px target even inside a sentence", () => {
    const src = read("components/app/plan-limit-link.tsx");
    expect(src).toMatch(/className="[^"]*\binline-flex\b[^"]*\bmin-h-11\b[^"]*\bmin-w-11\b/);
  });

  it("the account page holds the target fold, opens it from the hash and offers the refusing workspace", () => {
    const page = read("app/[locale]/dashboard/account/page.tsx");
    expect(page).toMatch(/<DetailsHashOpener targetId="account-plan" \/>/);
    expect(page).toMatch(/<Fold id="account-plan"/);
    expect(page).toContain("w.kind === \"organization\" && w.id === org && w.id !== planWorkspace.activeWorkspaceId");
    expect(page).toContain("<OpenWorkspaceButton organizationId={planTarget.id}");
  });

  it("the open-need limit in the demand form links to the plan of the form's organization (free plan only)", () => {
    const src = read("components/app/demand-request-button.tsx");
    expect(src).toMatch(
      /state === "limitUpgrade" \? \(\s*<PlanLimitLink workspaceId=\{organizationId\} testId="demand-open-need-limit-plan" \/>/,
    );
  });

  it("the same limit in the chat form links to the plan, and only that refusal does", () => {
    const src = read("components/app/conversation/inline-action-form.tsx");
    expect(src).toContain('<PlanLimitLink workspaceId={expectedWorkspaceId} testId="inline-action-plan-link" />');
    expect(src).toContain('planLink: res.code === "over_open_need_limit_upgrade"');
  });

  it("the booking gate links to the plan and keeps the typed date and note as a tab draft", () => {
    const src = read("components/app/propose-booking-button.tsx");
    expect(src).toContain('testId="propose-booking-plan-link"');
    expect(src).toContain("workspaceId={expectedWorkspaceId}");
    expect(src).toContain("onNavigate={() => writeTabDraft(draftSurface, draftOwner, { startDate, note })}");
    expect(src).toMatch(/readTabDraft\(draftSurface, draftOwner\)[\s\S]*setStartDate\(kept\.startDate[\s\S]*setNote\(kept\.note[\s\S]*setOpen\(true\)/);
  });

  it("no plan link is hand-written outside the one component", () => {
    for (const p of [
      "components/app/demand-request-button.tsx",
      "components/app/conversation/inline-action-form.tsx",
      "components/app/propose-booking-button.tsx",
    ]) {
      expect(read(p), p).not.toContain("#account-plan");
    }
  });

  it("the link label exists in all twelve catalogs and matches the account page's plan title where it has one", () => {
    for (const loc of LOCALES) {
      const j = JSON.parse(read(`messages/${loc}.json`));
      const label = j.bookings?.propose?.seePlan;
      expect(typeof label === "string" && label.trim() !== "", loc).toBe(true);
      if (j.accountPlan?.title) expect(label, loc).toBe(j.accountPlan.title);
    }
  });
});
