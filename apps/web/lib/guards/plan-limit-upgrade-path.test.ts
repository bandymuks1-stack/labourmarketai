import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { accountPlanHref } from "@/lib/navigation/account-plan-href";
import { tabDraftOwner } from "@/lib/drafts/use-tab-draft-owner";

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
    expect(page).toContain("const planElsewhere = !!planWorkspace && org !== planWorkspace.activeWorkspaceId;");
    expect(page).toContain('w.kind === "organization" && w.id === org');
    expect(page).toContain("<OpenWorkspaceButton organizationId={planTarget.id}");
  });

  it("another organization's plan link never shows the active workspace's plan or billing", () => {
    const page = read("app/[locale]/dashboard/account/page.tsx");
    const fold = page.slice(page.indexOf('<Fold id="account-plan"'), page.indexOf("</Fold>"));
    // The switch when the person still has the named workspace, an honest
    // "unavailable" when they no longer do — never a silent fall back.
    expect(fold).toContain('testId="account-plan-workspace-changed"');
    expect(fold).toMatch(/testId="account-plan-workspace-unavailable">\{tReview\("workspaceUnavailable"\)\}/);
    // Everything below the notice is the ACTIVE workspace's, so it is skipped.
    const gate = fold.indexOf("{planElsewhere ? null : (<>");
    expect(gate).toBeGreaterThan(-1);
    for (const part of ['data-testid="account-plan-status"', "<AccountBillingSection", "<LmcBalanceSection", 'testId="account-payment-readiness"']) {
      expect(fold.indexOf(part), part).toBeGreaterThan(gate);
    }
  });

  it("the switch notice's words exist in all twelve catalogs", () => {
    for (const loc of LOCALES) {
      const today = JSON.parse(read(`messages/${loc}.json`)).companyModel?.today ?? {};
      for (const k of ["workspaceChanged", "openWorkspace", "workspaceUnavailable"]) {
        expect(typeof today[k] === "string" && today[k].trim() !== "", `${loc} ${k}`).toBe(true);
      }
    }
  });

  it("the open-need limit in the demand form links to the plan of the form's organization (free plan only)", () => {
    const src = read("components/app/demand-request-button.tsx");
    expect(src).toMatch(
      /state === "limitUpgrade" \? \(\s*<PlanLimitLink workspaceId=\{organizationId\} testId="demand-open-need-limit-plan" onNavigate=\{keepForPlan\} \/>/,
    );
  });

  it("the demand wizard keeps every typed field across the plan link and ends the draft once saved", () => {
    const src = read("components/app/demand-request-button.tsx");
    expect(src).toContain("const draftOwner = useTabDraftOwner(organizationId);");
    expect(src).toContain("if (draftOwner) writeTabDraft(draftSurface, draftOwner, tabSnapshot());");
    for (const f of ["role,", "description,", "country,", "teamSize,", "adv: JSON.stringify(adv)", "estimate: JSON.stringify(estimate)"]) {
      expect(src, f).toContain(f);
    }
    expect(src).toMatch(/readTabDraft\(draftSurface, draftOwner\)[\s\S]*setDescription\(kept\.description/);
    expect(src).toMatch(/if \(state === "done"\) \{\s*clearTabDraft\(draftSurface\);/);
  });

  it("the same limit in the chat form links to the plan, and only that refusal does", () => {
    const src = read("components/app/conversation/inline-action-form.tsx");
    expect(src).toContain('<PlanLimitLink workspaceId={expectedWorkspaceId} testId="inline-action-plan-link" onNavigate={keepForPlan} />');
    expect(src).toContain('planLink: res.code === "over_open_need_limit_upgrade"');
    // The chat form's values survive the trip and are dropped once written.
    expect(src).toContain("writeTabDraft(draftSurface, draftOwner, { values: JSON.stringify(values) })");
    expect(src).toMatch(/readTabDraft\(draftSurface, draftOwner\)[\s\S]*setValues\(/);
    expect(src).toMatch(/clearTabDraft\(draftSurface\);\s*setPhase\(\{ kind: "done" \}\)/);
  });

  it("the booking gate links to the plan and keeps the typed date and note as a tab draft", () => {
    const src = read("components/app/propose-booking-button.tsx");
    expect(src).toContain('testId="propose-booking-plan-link"');
    expect(src).toContain("workspaceId={expectedWorkspaceId}");
    expect(src).toContain("if (draftOwner) writeTabDraft(draftSurface, draftOwner, { startDate, note });");
    expect(src).toMatch(/readTabDraft\(draftSurface, draftOwner\)[\s\S]*setStartDate\(kept\.startDate[\s\S]*setNote\(kept\.note[\s\S]*setOpen\(true\)/);
  });

  it("the booking draft is owned by the person AND the workspace, and lives until sent or cancelled", () => {
    const src = read("components/app/propose-booking-button.tsx");
    expect(tabDraftOwner("u-1", "org-1")).toBe("u-1:org-1");
    expect(tabDraftOwner("u-1", null)).toBe("u-1:personal");
    expect(src).toContain("const draftOwner = useTabDraftOwner(expectedWorkspaceId);");
    expect(src).not.toContain("`workspace:${");
    // Returning does not delete it: the restore reads, it never clears.
    const restore = src.slice(src.indexOf("const kept = readTabDraft(draftSurface, draftOwner);"), src.indexOf("setOpen(true);"));
    expect(restore).not.toContain("clearTabDraft");
    expect(src).toMatch(/if \(state === "sent"\) clearTabDraft\(draftSurface\);/);
    expect(src).toMatch(/onClick=\{\(\) => \{\s*clearTabDraft\(draftSurface\);\s*setOpen\(false\);/);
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
