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
 * The link names the organization that refused (`?org=`); the page shows the
 * plan only when the resolved billing subject IS that organization, and
 * otherwise offers the existing switch or says it is unavailable — never
 * another subject's plan; that view is read-only (no purchase, refresh or
 * LMC control). The link opens the plan in a NEW TAB, so the form,
 * its state and the chat stay exactly as they were: no draft is saved or
 * restored for it. No price, no purchase and no billing logic is touched here.
 */
const web = join(__dirname, "..", "..");
const read = (p: string) => readFileSync(join(web, p), "utf8");
const LOCALES = ["da", "de", "en", "et", "lt", "lv", "nl", "no", "pl", "ru", "sv", "uk"] as const;
const FORMS = [
  "components/app/demand-request-button.tsx",
  "components/app/conversation/inline-action-form.tsx",
  "components/app/propose-booking-button.tsx",
] as const;

describe("plan limits link to the plan of the organization that refused", () => {
  it("the link carries the refusing organization and lands on the plan fold", () => {
    expect(accountPlanHref("org-1")).toBe("/dashboard/account?org=org-1#account-plan");
    expect(accountPlanHref(null)).toBe("/dashboard/account#account-plan");
  });

  it("the link is a 44 x 44 px target even inside a sentence", () => {
    const src = read("components/app/plan-limit-link.tsx");
    expect(src).toMatch(/className="[^"]*\binline-flex\b[^"]*\bmin-h-11\b[^"]*\bmin-w-11\b/);
  });

  it("the link opens the plan in a new tab and says so, so nothing typed is left behind", () => {
    const src = read("components/app/plan-limit-link.tsx");
    expect(src).toContain('target="_blank"');
    expect(src).toContain('rel="noopener noreferrer"');
    expect(src).toMatch(/<ExternalLink aria-hidden/);
    expect(src).toContain('<span className="sr-only">{t("opensInNewTab")}</span>');
    expect(src).not.toContain("onNavigate");
    for (const loc of LOCALES) {
      const label = JSON.parse(read(`messages/${loc}.json`)).bookings?.propose?.opensInNewTab;
      expect(typeof label === "string" && label.trim() !== "", loc).toBe(true);
    }
  });

  it("no tab-draft save or restore is wired to the plan link", () => {
    for (const p of FORMS) {
      const src = read(p);
      expect(src, p).not.toContain("useTabDraftOwner");
      expect(src, p).not.toContain("keepForPlan");
    }
  });

  it("the account page holds the target fold, opens it from the hash and offers the refusing workspace", () => {
    const page = read("app/[locale]/dashboard/account/page.tsx");
    expect(page).toMatch(/<DetailsHashOpener targetId="account-plan" \/>/);
    expect(page).toMatch(/<Fold id="account-plan"/);
    expect(page).toContain('w.kind === "organization" && w.id === org');
    expect(page).toContain('<WorkspaceChangedNotice state="changed" organizationId={planTarget.id}');
  });

  it("with ?org= the plan shows only when the billing subject IS that organization", () => {
    const page = read("app/[locale]/dashboard/account/page.tsx");
    // A caller who lost the employer role but kept an engagement in the named
    // workspace resolves to PERSONAL billing: that is never shown at the org URL.
    expect(page).toMatch(
      /const planElsewhere =\s*!!org && !\(billingWorkspace\?\.type === "organization" && billingWorkspace\.id === org\);/,
    );
    // The switch is offered only when the named organization is not the active one.
    expect(page).toContain("planWorkspace && org !== planWorkspace.activeWorkspaceId");
  });

  it("another organization's plan link never shows another subject's plan or billing", () => {
    const page = read("app/[locale]/dashboard/account/page.tsx");
    const fold = page.slice(page.indexOf('<Fold id="account-plan"'), page.indexOf("</Fold>"));
    // The switch when the person still has the named workspace, an honest
    // "unavailable" when they no longer do — never a silent fall back.
    expect(fold).toContain('testId="account-plan-workspace-changed"');
    expect(fold).toContain('testId="account-plan-workspace-unavailable"');
    expect(fold).toContain('{tReview("workspaceUnavailable")}</Notice>');
    // "Unavailable" is never a dead end: the lawful next step is home, where
    // the switcher lists the workspaces the account still has.
    expect(fold).toContain('destination={{ href: "/dashboard", label: tRoot("common.backHome"), testId: "account-plan-workspace-home" }}');
    // Everything below the notice is the resolved subject's, so it is skipped.
    const gate = fold.indexOf("{planElsewhere ? null : (<>");
    expect(gate).toBeGreaterThan(-1);
    for (const part of ['data-testid="account-plan-status"', "<AccountBillingSection", "<LmcBalanceSection", 'testId="account-payment-readiness"']) {
      expect(fold.indexOf(part), part).toBeGreaterThan(gate);
    }
  });

  it("the org-scoped view is read-only: no order, refresh, portal or LMC (the pilot pass is retired, FN-7.6)", () => {
    const page = read("app/[locale]/dashboard/account/page.tsx");
    // The retired pilot pass offers nothing anywhere on the page any more.
    expect(page).not.toContain("PilotPassSection");
    expect(page).not.toContain("pilot_pass");
    expect(page).toContain(
      "<AccountBillingSection billingReturn={org ? null : billing ?? null} readOnly={!!org} openNeedsUsage={planUsage} />",
    );
    expect(page.match(/<AccountBillingSection /g)?.length).toBe(1);
    const section = read("components/app/account-billing-section.tsx");
    // readOnly only withholds at render: order, refresh, portal and tax line.
    for (const gate of ["{canOrder && !readOnly ? (", "{showRefresh && !readOnly ? (", "{portalAvailable && !readOnly ? (", "row={readOnly ? null : taxEvidence}"]) {
      expect(section, gate).toContain(gate);
    }
  });

  it("the switch is offered only where it shows that plan (the billing subject's role predicate)", () => {
    const page = read("app/[locale]/dashboard/account/page.tsx");
    // Membership alone is not enough: an engagement kept after the employer
    // role ended would switch into "unavailable". The candidate must also pass
    // wouldBillForOrganization, the SAME gate chain resolveBillingSubject uses.
    expect(page).toContain("? await wouldBillForOrganization(planCandidate.id)");
    expect(page).toContain('const planTarget = planNotice === "switch" ? planCandidate : null;');
    expect(read("lib/company/would-bill-for-organization.ts")).toMatch(
      /resolveEmployerCompanyCore\(\s*\{ supabase, userId: user\.id \},\s*\{ \.\.\.workspace, activeWorkspaceId: organizationId \},?\s*\)/,
    );
  });

  it("this path touches no billing route: purchases stay as on the plain account page", () => {
    for (const route of ["app/api/billing/pilot-pass/route.ts", "app/api/billing/test-checkout/route.ts", "app/api/billing/refresh/route.ts"]) {
      expect(read(route), route).not.toContain("expectedWorkspaceId");
    }
  });

  it("the org-scoped view never shows the signed-in person's own LMC balance or movements", () => {
    // LMC is per person (profile_id), never per organization.
    expect(read("lib/lmc/lmc-account.ts")).toContain('.eq("profile_id", user.id)');
    const page = read("app/[locale]/dashboard/account/page.tsx");
    expect(page).toContain("{org ? null : <LmcBalanceSection locale={locale} history={lmcHistory} />}");
    expect(page.match(/<LmcBalanceSection /g)?.length).toBe(1);
  });

  it("the booking form links to the plan only for the plan limit, not for missing employer access", () => {
    const actions = read("lib/booking/booking-actions.ts");
    expect(actions).toContain("employerGateRefusal(await resolveEmployerCompanyContext())");
    // Only a genuine absence is "no access"; a failed read is the retryable error.
    const gate = read("lib/booking/propose-outcome.ts");
    expect(gate).toContain('if (ctx.reason === "error" || ctx.reason === "company-missing" || ctx.reason === "ambiguous-binding") {');
    expect(gate).toContain('return { kind: "not-entitled", reason: "no-employer-access" };');
    expect(actions).toContain('if (!(await hasFeature("booking_requests"))) return { kind: "not-entitled", reason: "plan" };');
    const src = read("components/app/propose-booking-button.tsx");
    const noAccess = src.slice(src.indexOf('state === "no_employer_access"'));
    expect(noAccess.indexOf('data-testid="propose-booking-no-access"')).toBeGreaterThan(-1);
    const branch = noAccess.slice(0, noAccess.indexOf(") : state ==="));
    expect(branch).not.toContain("PlanLimitLink");
    expect(branch).toContain('tWorkspace("workspaceUnavailable")');
    expect(src.match(/<PlanLimitLink /g)?.length).toBe(1);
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
    // The limit is already visible while the person is editing. The same
    // scoped, new-tab link must preserve this unsent form before submit.
    expect(src).toMatch(
      /usage\.atLimit && usage\.next === "upgrade" \? \(\s*<PlanLimitLink workspaceId=\{organizationId\} testId="demand-open-need-upgrade-cta" \/>/,
    );
    expect(src).toMatch(
      /state === "limitUpgrade" \? \(\s*<PlanLimitLink workspaceId=\{organizationId\} testId="demand-open-need-limit-plan" \/>/,
    );
  });

  it("the same limit in the chat form links to the plan, and only that refusal does", () => {
    const src = read("components/app/conversation/inline-action-form.tsx");
    expect(src).toContain('<PlanLimitLink workspaceId={expectedWorkspaceId} testId="inline-action-plan-link" />');
    expect(src).toContain('planLink: res.code === "over_open_need_limit_upgrade"');
  });

  it("the booking gate links to the plan of the displayed workspace", () => {
    const src = read("components/app/propose-booking-button.tsx");
    expect(src).toContain('<PlanLimitLink workspaceId={expectedWorkspaceId} testId="propose-booking-plan-link" />');
  });

  it("the chat booking keeps the plan reason and links the plan like the standalone form", () => {
    const exec = read("lib/conversation/company-executors.ts");
    expect(exec).toContain('if (r.kind === "not-entitled" && r.reason === "plan") return { ok: false, code: "plan_limit" };');
    const chat = read("components/app/workspace/candidates-result.tsx");
    expect(chat).toContain('setPlanLink(res.code === "plan_limit" || res.code === "over_open_need_limit_upgrade");');
    expect(chat).toMatch(/res\.code === "plan_limit"\s*\? t\("actionPlanLimit"\)/);
    expect(chat).toContain("{planLink ? <PlanLimitLink workspaceId={expectedWorkspaceId} testId={`${testId}-plan-link`} /> : null}");
    for (const loc of LOCALES) {
      const label = JSON.parse(read(`messages/${loc}.json`)).conversation?.results?.actionPlanLimit;
      expect(typeof label === "string" && label.trim() !== "", loc).toBe(true);
    }
  });

  it("no plan link is hand-written outside the one component", () => {
    for (const p of FORMS) {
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

  it("a failed role / membership read on the switch check says try again, never 'unavailable' (decision 0022)", () => {
    const page = read("app/[locale]/dashboard/account/page.tsx");
    // The named organization ACTIVE but billing fell back, or another one: the
    // SAME check decides, and the notice comes from the one pure mapping.
    expect(page).toContain("planNamedActive && org ? await wouldBillForOrganization(org) : null");
    expect(page).toContain('const planReadFailed = planNotice === "read-failed";');
    expect(page).toContain("membershipsComplete: planWorkspace.membershipsComplete,");
    const fold = page.slice(page.indexOf('<Fold id="account-plan"'), page.indexOf("</Fold>"));
    const failed = fold.indexOf('testId="account-plan-workspace-read-failed"');
    expect(failed).toBeGreaterThan(-1);
    // It is checked BEFORE the "unavailable" branch.
    expect(failed).toBeLessThan(fold.indexOf('testId="account-plan-workspace-unavailable"'));
    // The retry RE-READS (router.refresh, the shared HomeRetry). A link to the
    // same URL + #account-plan was a fragment jump: nothing was read again and
    // the warning stayed (PR #3922 review).
    expect(fold).toContain('action={<HomeRetry label={tRetry("retry")} pendingLabel={tRetry("retrying")} testid="account-plan-workspace-retry" />}>{tBillingRead("tryLater")}</Notice>');
    expect(fold).not.toContain("accountPlanHref(");
    expect(page).toContain('const tRetry = planReadFailed ? await getTranslations("homeRegions") : null;');
    expect(read("components/app/home/home-retry.tsx")).toContain("onClick={() => start(() => router.refresh())}");
    for (const loc of ["lt", "en", "ru", "nl", "de", "pl", "sv", "da"]) {
      expect(typeof JSON.parse(read(`messages/${loc}.json`)).accountBilling?.refresh?.tryLater, loc).toBe("string");
    }
    for (const loc of LOCALES) {
      const j = JSON.parse(read(`messages/${loc}.json`));
      expect(typeof j.homeRegions?.retry, loc).toBe("string");
      expect(typeof j.homeRegions?.retrying, loc).toBe("string");
    }
  });

  it("the page reads membership completeness from the session workspace context that now carries it", () => {
    const resolver = read("lib/company/active-organization.ts");
    const session = resolver.slice(resolver.indexOf("export const getWorkspaceContext = cache("));
    expect(session).toContain("membershipsComplete: resolved.membershipsComplete,");
  });

  it("the org-scoped view names the plan the gate applies (override or free), never a raw key", () => {
    const page = read("app/[locale]/dashboard/account/page.tsx");
    // The same read (and the same gate) the needs page uses; only when the
    // named organization IS the billing subject.
    expect(page).toContain("const planUsage = org && !planElsewhere ? await readOpenNeedsUsage() : null;");
    const section = read("components/app/account-billing-section.tsx");
    // A manual override or the free plan. The free fallback is also what a
    // failed subscription read yields (OI-140, owner); the gate that sent the
    // person here treats it as free, so the view shows the same plan.
    expect(section).toMatch(/const showEffectivePlan =\s*readOnly && billingOn && !hasSubscription && !syncing &&\s*\(ent\.source === "manual_override" \|\| ent\.source === "free"\);/);
    expect(section).toContain('getTranslations("planBoundary")');
    expect(section).toContain("getPlan(ent.effectivePlanKey)");
    // Never a raw plan key on screen.
    expect(section).not.toContain("{t(\"planLabel\")}: {ent.effectivePlanKey}");
    expect(section).not.toMatch(/:\s*ent\.effectivePlanKey\s*$/m);
    expect(section).toContain('tUsage("openNeedUsage", {');
  });

  it("reopening a need from chat over the free limit names the limit and links the plan", () => {
    const chat = read("components/app/workspace/candidates-result.tsx");
    expect(chat).toMatch(/res\.code === "over_open_need_limit_upgrade"\s*\? tUi\("errorOpenNeedLimitUpgrade"\)/);
    expect(chat).toMatch(/res\.code === "over_open_need_limit_individual"\s*\? tUi\("errorOpenNeedLimitIndividual"\)/);
    for (const loc of LOCALES) {
      const ui = JSON.parse(read(`messages/${loc}.json`)).conversation?.forms?.ui ?? {};
      for (const k of ["errorOpenNeedLimitUpgrade", "errorOpenNeedLimitIndividual"]) {
        expect(typeof ui[k] === "string" && ui[k].trim() !== "", `${loc} ${k}`).toBe(true);
      }
    }
  });
});
