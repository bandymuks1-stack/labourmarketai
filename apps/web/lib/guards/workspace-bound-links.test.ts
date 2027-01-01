import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  WORKSPACE_PARAM,
  WORKSPACE_PARAM_ALIASES,
  dashboardPathOf,
  isOrganizationScopedDestination,
  keepWorkspaceParam,
  linkedWorkspaceOf,
  linkedWorkspaceState,
  pageHandlesWorkspaceParam,
  renderedWorkspaceOf,
  workspaceHref,
  workspaceLinkGateApplies,
  workspaceLinkHref,
} from "@/lib/navigation/workspace-href";
import { inboxFocusOf, inboxKeepsEntry, memberReviewModeOf } from "@/lib/journal/review-scope";
import { accountPlanHref } from "@/lib/navigation/account-plan-href";
import { learnerInviteHref, workerInviteHref } from "@/lib/navigation/work-areas";
import { SPINE_SIGNALS, buildSpineNotifications, type SpineCounts } from "@/lib/notifications/spine-signals";
import { notificationEventHref } from "@/lib/notifications/events";
import { todayViewDecisions } from "@/lib/company/organization-today-view-model";
import { anyWorkspaceOpensCompanySpace, workspaceGovernsOrganization } from "@/lib/company/organization-authority";
import { ORG_LINK_RECOVERY_PATHS } from "@/lib/auth/role-gated-routes";
import { linkedOrganizationAdmissible, orgLinkRecoveryOrganization, pageRecoversBeforeRoleGate } from "@/lib/auth/org-link-recovery";
import { allowedInvitationOrganization, invitePanelPresetKey } from "@/lib/invitations/model";

/**
 * A LINK KEEPS THE WORKSPACE IT WAS MADE IN (owner 2026-12-04, root cause of
 * "links lose their workspace").
 *
 * The active workspace is one pointer per account (D-20). A bare path made
 * while organization A was active opened B's list after a switch in another
 * tab, on a phone or through MCP. The fix is one idiom, not per-surface
 * patches: producers bind with `workspaceHref` (one param, `org`), and one
 * SERVER-side destination gate (`workspaceLinkGate`, round 4), called by every
 * organization page in the same request as its own reads, says "your
 * workspace changed, open A" — or a page that answers the param itself uses
 * the same notice.
 */

const WEB = join(__dirname, "..", "..");
const read = (...p: string[]) => readFileSync(join(WEB, ...p), "utf8");
const ORG = "0a1b2c3d-0000-4000-8000-000000000001";
const OTHER = "0a1b2c3d-0000-4000-8000-000000000002";

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)) out.push(path);
  }
  return out;
}
const SOURCES = ["app", "components", "lib"].flatMap((d) => walk(join(WEB, d)));
const rel = (path: string) => relative(WEB, path).replace(/\\/g, "/");
/** Source without comments: a doc line naming `?outside=` is not a producer. */
const code = (path: string) => readFileSync(path, "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/^\s*\/\/.*$/gm, "");

describe("workspaceHref: the one producer helper", () => {
  it("adds org=, keeping the query and the hash; personal or empty ids change nothing", () => {
    expect(workspaceHref("/dashboard/absences", ORG)).toBe(`/dashboard/absences?org=${ORG}`);
    expect(workspaceHref("/dashboard/absences?view=pending#pending-absence-reviews", ORG))
      .toBe(`/dashboard/absences?view=pending&org=${ORG}#pending-absence-reviews`);
    expect(workspaceHref("/dashboard/account#account-plan", ORG)).toBe(`/dashboard/account?org=${ORG}#account-plan`);
    expect(workspaceHref("/dashboard/inbox", "personal")).toBe("/dashboard/inbox");
    expect(workspaceHref("/dashboard/inbox", null)).toBe("/dashboard/inbox");
    expect(workspaceHref("/dashboard/inbox", "")).toBe("/dashboard/inbox");
    // A link that already names its organization keeps it.
    expect(workspaceHref(`/dashboard/network?org=${OTHER}`, ORG)).toBe(`/dashboard/network?org=${OTHER}`);
  });

  it("the plan-limit and invite links are folded onto it", () => {
    expect(accountPlanHref(ORG)).toBe(workspaceHref("/dashboard/account#account-plan", ORG));
    expect(accountPlanHref(null)).toBe("/dashboard/account#account-plan");
    expect(workerInviteHref(ORG)).toBe(`/dashboard/network?invite=1&type=join_as_employee&org=${ORG}`);
    expect(learnerInviteHref(ORG))
      .toBe(`/dashboard/network?invite=1&type=join_organization&relationship=student&org=${ORG}`);
    for (const file of ["lib/navigation/account-plan-href.ts", "lib/navigation/work-areas.ts", "lib/documents/document-notice-target.ts"]) {
      expect(read(file), file).toContain("workspaceHref(");
    }
  });
});

describe("one destination guard", () => {
  const workspaces = [
    { id: "personal", kind: "personal", name: "" },
    { id: ORG, kind: "organization", name: "A" },
    { id: OTHER, kind: "organization", name: "B" },
  ];

  it("says nothing for the active workspace, offers another membership, refuses a stranger", () => {
    expect(linkedWorkspaceState(ORG, workspaces, ORG)).toEqual({ kind: "none" });
    expect(linkedWorkspaceState(null, workspaces, ORG)).toEqual({ kind: "none" });
    expect(linkedWorkspaceState(ORG, workspaces, OTHER)).toEqual({ kind: "changed", organizationId: ORG, name: "A" });
    expect(linkedWorkspaceState(ORG, workspaces, "personal")).toMatchObject({ kind: "changed" });
    expect(linkedWorkspaceState("0a1b2c3d-0000-4000-8000-00000000ffff", workspaces, ORG)).toEqual({ kind: "unavailable" });
  });

  it("an incomplete membership list says try again, never unavailable (round 5, decision 0022)", () => {
    const stranger = "0a1b2c3d-0000-4000-8000-00000000ffff";
    expect(linkedWorkspaceState(stranger, workspaces, ORG, false)).toEqual({ kind: "read-failed" });
    expect(linkedWorkspaceState(stranger, workspaces, ORG, true)).toEqual({ kind: "unavailable" });
    expect(linkedWorkspaceState(stranger, workspaces, ORG, undefined)).toEqual({ kind: "unavailable" });
    // A listed membership is still offered, and the active one still says nothing.
    expect(linkedWorkspaceState(ORG, workspaces, OTHER, false)).toMatchObject({ kind: "changed", organizationId: ORG });
    expect(linkedWorkspaceState(ORG, workspaces, ORG, false)).toEqual({ kind: "none" });
    // Both server callers pass the list's completeness.
    for (const file of ["lib/navigation/workspace-link-gate.tsx", "lib/navigation/linked-workspace-notice.tsx"]) {
      expect(code(join(WEB, file)), file).toMatch(/linkedWorkspaceState\([^;]*workspace\.membershipsComplete\)/);
    }
    expect(read("components/app/organization/workspace-changed-notice.tsx")).toContain('state === "read-failed"');
    // The inbox's own check answers the same way.
    // (round 9: through the one review-organization check the report shares.)
    expect(read("app/[locale]/dashboard/inbox/page.tsx")).toMatch(/access\.kind === "read-failed"\s*\?\s*<WorkspaceChangedNotice state="read-failed"/);
    expect(read("lib/journal/review-scope.ts")).toContain('return workspace.membershipsComplete === false ? { kind: "read-failed" } : { kind: "unavailable" };');
  });

  it("reads one param, `org`, with the two older spellings as aliases only", () => {
    expect(WORKSPACE_PARAM).toBe("org");
    expect([...WORKSPACE_PARAM_ALIASES]).toEqual(["organization", "outside"]);
    expect(linkedWorkspaceOf(new URLSearchParams(`org=${ORG}&outside=${OTHER}`))).toBe(ORG);
    expect(linkedWorkspaceOf(new URLSearchParams(`outside=${OTHER}`))).toBe(OTHER);
    expect(dashboardPathOf("/lt/dashboard/absences")).toBe("/dashboard/absences");
  });

  it("the dashboard layout renders NO client guard (round 4: the gate is server-side, per page)", () => {
    const layout = code(join(WEB, "app/[locale]/dashboard/layout.tsx"));
    expect(layout).not.toContain("WorkspaceLinkGuard");
    expect(layout).not.toContain("workspaceNoticeLabels");
    expect(layout).toMatch(/<Suspense key=\{workspace\.activeWorkspaceId\} fallback=\{<DashboardSectionLoading \/>\}>\s*\{children\}\s*<\/Suspense>/);
    // The racy pieces are gone: the client guard and its separate read request.
    const files = SOURCES.map(rel);
    expect(files).not.toContain("components/app/organization/workspace-link-guard.tsx");
    expect(files).not.toContain("lib/company/active-workspace-read-action.ts");
    expect(SOURCES.filter((f) => /useSearchParams[\s\S]*WorkspaceChangedNotice/.test(readFileSync(f, "utf8"))).map(rel)).toEqual([]);
  });

  it("the gate compares in the page's own request, through the ONE resolver", () => {
    const gate = code(join(WEB, "lib/navigation/workspace-link-gate.tsx"));
    expect(gate).toContain('import "server-only"');
    expect(gate).not.toContain('"use client"');
    expect(gate).toContain("if (!workspaceLinkGateApplies(path, params)) return null;");
    expect(gate).toContain("const workspace = await getWorkspaceContext();");
    // Round 14: one parse — a repeated `org` is "unavailable", never its first value.
    expect(gate).toContain("const linked = linkedWorkspaceParam(params);");
    expect(gate).toContain("linkedWorkspaceState(linked.kind === \"one\" ? linked.id : null, workspace.workspaces,");
    expect(gate).toContain('<WorkspaceChangedNotice state="changed" organizationId={state.organizationId} labels={labels} />');
    expect(gate).toContain('unavailableDestination={{ href: "/dashboard", label: labels.home }}');
    expect(read("lib/navigation/workspace-notice-labels.ts")).toContain('home: common("backHome")');
    // The switch revalidates the layout: the same page re-renders under the
    // opened workspace and the gate answers null.
    expect(code(join(WEB, "lib/company/organization-actions.ts"))).toContain('revalidatePath("/", "layout")');
  });

  it("the gate compares only org-named requests to organization pages that do not answer it themselves", () => {
    const at = (path: string, query: string) => workspaceLinkGateApplies(path, new URLSearchParams(query));
    expect(at("/lt/dashboard/company/planning", `org=${ORG}`)).toBe(true);
    expect(at("/dashboard/projects/abc", `org=${ORG}&area=x`)).toBe(true);
    expect(at("/dashboard/planning", `org=${ORG}`)).toBe(true);
    // No `org`, a personal id, outside the dashboard, a personal page, a self-handled page.
    expect(at("/dashboard/company/planning", "")).toBe(false);
    expect(at("/dashboard/company/planning", "view=x")).toBe(false);
    expect(at("/dashboard/company/planning", "org=personal")).toBe(false);
    expect(at("/lt/jobs", `org=${ORG}`)).toBe(false);
    expect(at("/dashboard/bookings", `org=${ORG}`)).toBe(false);
    expect(at("/dashboard/company/history", `org=${ORG}`)).toBe(false);
    expect(at("/dashboard/company/people", `org=${ORG}&view=members&review=off`)).toBe(false);
    // The account-wide queues are not organization pages (round 4).
    expect(at("/dashboard/absences", `org=${ORG}`)).toBe(false);
    expect(at("/dashboard/inbox", `org=${ORG}`)).toBe(false);
    expect(at("/dashboard/inbox/quick", `org=${ORG}`)).toBe(false);
    // Participation-scoped across organizations (round 5).
    expect(at("/dashboard/communication", `org=${ORG}`)).toBe(false);
    expect(at("/dashboard/learning", `org=${ORG}`)).toBe(false);
  });

  it("pages that answer the param themselves are skipped, so the notice never shows twice", () => {
    const none = new URLSearchParams();
    expect(pageHandlesWorkspaceParam("/dashboard/account", none)).toBe(true);
    expect(pageHandlesWorkspaceParam("/dashboard/inbox", none)).toBe(true);
    expect(pageHandlesWorkspaceParam("/dashboard/company/people/abc", none)).toBe(true);
    expect(pageHandlesWorkspaceParam("/dashboard/company/people", new URLSearchParams("view=members&review=off"))).toBe(true);
    expect(pageHandlesWorkspaceParam("/dashboard/company/people", new URLSearchParams("view=team"))).toBe(false);
    expect(pageHandlesWorkspaceParam("/dashboard/company/scouting", new URLSearchParams("offerNotice=team"))).toBe(true);
    expect(pageHandlesWorkspaceParam("/dashboard/absences", none)).toBe(false);
    expect(pageHandlesWorkspaceParam("/dashboard/learning", none)).toBe(false);
    const learning = new URLSearchParams({ org: ORG });
    expect(pageHandlesWorkspaceParam("/dashboard/learning", learning)).toBe(false);
    learning.set("learningReview", ORG);
    expect(pageHandlesWorkspaceParam("/dashboard/learning", learning)).toBe(true);
    learning.append("learningReview", "");
    expect(pageHandlesWorkspaceParam("/dashboard/learning", learning)).toBe(true);
  });

  it("every page that reads `org` / `organization` / `outside` itself is on that list", () => {
    const pages = SOURCES.filter((f) => /app[\\/]\[locale\][\\/]dashboard[\\/].*page\.tsx$/.test(f));
    const reading = pages.filter((f) => /\b(sp|filters|params)\??\.(org|organization|outside)\b|\b(org|organization|outside)\?: string/.test(readFileSync(f, "utf8"))
      || /const \{[^}]*\b(org|outside)\b[^}]*\} = await searchParams/.test(readFileSync(f, "utf8")));
    const unhandled = reading
      .map((f) => "/" + rel(f).replace(/^app\/\[locale\]\//, "").replace(/\/page\.tsx$/, ""))
      .map((p) => p.replace(/\/\[[^\]]+\]/g, "/x"))
      .filter((p) => {
        const everyMode = new URLSearchParams("view=members&review=off&offerNotice=team&interestNotice=x&orgDocument=x&learningReview=x");
        return !pageHandlesWorkspaceParam(p, everyMode);
      });
    expect(unhandled).toEqual([]);
  });

  it("the inbox reads `org` as THIS organization, never as `outside` (other organizations)", () => {
    // `org`: bound to the workspace, the full inbox, no "other organizations" filter.
    expect(inboxFocusOf({ org: ORG })).toEqual({ outside: undefined, bound: ORG, unassignedOnly: false, focused: false });
    // `outside`: entries from organizations other than X, bound to X.
    expect(inboxFocusOf({ outside: ORG })).toEqual({ outside: ORG, bound: ORG, unassignedOnly: false, focused: true });
    // An `outside` link that a producer also bound keeps its own meaning.
    expect(inboxFocusOf({ outside: ORG, org: ORG })).toMatchObject({ outside: ORG, focused: true });
    expect(inboxFocusOf({ coverage: "unassigned", org: ORG })).toMatchObject({ unassignedOnly: true, focused: true, bound: ORG });
    expect(inboxFocusOf(undefined)).toEqual({ outside: undefined, bound: undefined, unassignedOnly: false, focused: false });
    const page = code(join(WEB, "app/[locale]/dashboard/inbox/page.tsx"));
    expect(page).not.toMatch(/filters\?\.org \?\? filters\?\.outside/);
    expect(page).toContain("inboxFocusOf(filters)");
    // The review inbox is an account-wide queue: a conversation or brief
    // door to it stays bare (round 4); an older `org` link still reads as above.
    expect(workspaceLinkHref("/dashboard/inbox", ORG)).toBe("/dashboard/inbox");
    expect(inboxFocusOf(Object.fromEntries(new URLSearchParams(`org=${ORG}`)))).toMatchObject({ focused: false, outside: undefined });
  });

  it("the `org` inbox lists only that organization's entries (the inverse of `outside`)", () => {
    // `?org=A`: A's entries only — never B's, never an unreadable one claimed for A.
    expect(inboxKeepsEntry({ org: ORG }, ORG)).toBe(true);
    expect(inboxKeepsEntry({ org: ORG }, OTHER)).toBe(false);
    expect(inboxKeepsEntry({ org: ORG }, null)).toBe(false);
    // `?outside=A`: other known organizations.
    expect(inboxKeepsEntry({ outside: ORG }, ORG)).toBe(false);
    expect(inboxKeepsEntry({ outside: ORG }, OTHER)).toBe(true);
    expect(inboxKeepsEntry({ outside: ORG }, null)).toBe(false);
    // `?coverage=unassigned`: only unreadable.
    expect(inboxKeepsEntry({ coverage: "unassigned", org: ORG }, null)).toBe(true);
    expect(inboxKeepsEntry({ coverage: "unassigned", org: ORG }, ORG)).toBe(false);
    // Nothing named: every reviewable entry.
    expect(inboxKeepsEntry(undefined, OTHER)).toBe(true);
    expect(inboxKeepsEntry({}, null)).toBe(true);
    const page = code(join(WEB, "app/[locale]/dashboard/inbox/page.tsx"));
    expect(page).toContain("return inboxKeepsEntry(filters, orgId);");
    expect(page).toContain("!focused && bound === undefined ? visible");
  });

  it("with `?org=` the confirmed and automatic totals follow the pending list's filter (round 5)", () => {
    const page = code(join(WEB, "app/[locale]/dashboard/inbox/page.tsx"));
    const totals = page.slice(page.indexOf('.from("journal_entry_confirmations")'));
    expect(totals).toContain("engagement_contexts(organization_id)");
    expect(totals).toMatch(/\.filter\(\(r\) => bound === undefined\s*\|\| inboxKeepsEntry\(filters, r\.journal_entries\?\.engagement_contexts\?\.organization_id \?\? null\)\)/);
    expect(totals.indexOf(".filter((r) => bound === undefined")).toBeLessThan(totals.indexOf("confirmedCount = counted.confirmed"));
    // The same rule decides both: A's totals never include B's or an unreadable entry.
    expect(inboxKeepsEntry({ org: ORG }, OTHER)).toBe(false);
    expect(inboxKeepsEntry({ org: ORG }, null)).toBe(false);
  });

  it("the hand-copied notice blocks are one shared component", () => {
    for (const page of [
      "app/[locale]/dashboard/company/people/page.tsx",
      "app/[locale]/dashboard/inbox/page.tsx",
      "app/[locale]/dashboard/inbox/quick/page.tsx",
      "app/[locale]/dashboard/account/page.tsx",
      "app/[locale]/dashboard/documents/page.tsx",
    ]) {
      const src = read(page);
      expect(src, page).toContain("<WorkspaceChangedNotice");
      expect(src, page).not.toContain("<OpenWorkspaceButton");
    }
  });
});

describe("scouting: workspace recovery before the role gate", () => {
  const managerOfA = {
    workspaces: [
      { id: "personal", kind: "personal" as const, name: "", accentIndex: 0 },
      { id: ORG, kind: "organization" as const, name: "A", accentIndex: 0, relationship: "manager" as const },
      { id: OTHER, kind: "organization" as const, name: "B", accentIndex: 0, relationship: "employee" as const },
    ],
  };

  it("a manager whose access is membership in A governs A, not B", () => {
    expect(workspaceGovernsOrganization(managerOfA as never, ORG)).toBe(true);
    expect(workspaceGovernsOrganization(managerOfA as never, ORG.toUpperCase())).toBe(true);
    expect(workspaceGovernsOrganization(managerOfA as never, OTHER)).toBe(false);
    expect(workspaceGovernsOrganization(managerOfA as never, null)).toBe(false);
    expect(anyWorkspaceOpensCompanySpace(managerOfA as never)).toBe(true);
    expect(anyWorkspaceOpensCompanySpace({ workspaces: [managerOfA.workspaces[2]] } as never)).toBe(false);
  });

  it("the page answers `?org=` naming a governed organization BEFORE requireRoleOrRedirect", () => {
    const page = code(join(WEB, "app/[locale]/dashboard/company/scouting/page.tsx"));
    // Outside its notices, the shared server gate answers first.
    expect(page.indexOf('await workspaceLinkGate("/dashboard/company/scouting"')).toBeGreaterThan(-1);
    expect(page.indexOf('await workspaceLinkGate("/dashboard/company/scouting"'))
      .toBeLessThan(page.indexOf("linkedOrganizationAdmissible(recoveryWorkspace, requestedOrg)"));
    const recovery = page.indexOf("linkedOrganizationAdmissible(recoveryWorkspace, requestedOrg)");
    const gate = page.indexOf('await requireRoleOrRedirect(locale, "company")');
    expect(recovery).toBeGreaterThan(-1);
    expect(gate).toBeGreaterThan(recovery);
    expect(page).toContain("await linkedWorkspaceNotice(requestedOrg)");
  });

  it("the layout lets only the recovery paths through, for someone who governs some organization", () => {
    expect([...ORG_LINK_RECOVERY_PATHS]).toEqual(["/dashboard/company/scouting", "/dashboard/company/history", "/dashboard/company/education"]);
    const layout = code(join(WEB, "app/[locale]/dashboard/layout.tsx"));
    expect(layout).toContain("orgLinkRecoveryOrganization({ path: gatedPath, search: gateHeaders.get(DASHBOARD_SEARCH_HEADER), workspace }) !== null");
    expect(layout).toContain("!historyGrantPage && !orgLinkRecoveryPage");
    // The old path-only arm (anyone governing SOME organization) is gone.
    expect(layout).not.toContain("anyWorkspaceOpensCompanySpace(workspace)");
  });
});

describe("every company page: `?org=` workspace recovery (round 3)", () => {
  const STRANGER = "0a1b2c3d-0000-4000-8000-00000000ffff";
  const managerOfA = {
    activeWorkspaceId: "personal",
    workspaces: [
      { id: "personal", kind: "personal" as const, name: "", accentIndex: 0 },
      { id: ORG, kind: "organization" as const, name: "A", accentIndex: 0, relationship: "manager" as const },
      { id: OTHER, kind: "organization" as const, name: "B", accentIndex: 0, relationship: "employee" as const },
    ],
  };
  const recover = (path: string, search: string | null, workspace = managerOfA) =>
    orgLinkRecoveryOrganization({ path, search, workspace: workspace as never });

  it("admits a company route only when `?org=` names an organization the person governs, not active", () => {
    for (const path of [
      "/dashboard/company",
      "/dashboard/company/needs",
      "/dashboard/company/planning",
      "/dashboard/company/settings",
      "/dashboard/company/education",
      "/dashboard/company/projects/new",
      "/dashboard/company/people",
      "/dashboard/company/partners",
      "/dashboard/company/scouting",
    ]) {
      expect(recover(path, `?org=${ORG}`), path).toBe(ORG);
      expect(recover(path, `view=x&org=${ORG}`), path).toBe(ORG);
    }
  });

  it("SECURITY: refused exactly as before for everyone else", () => {
    const path = "/dashboard/company/needs";
    // No `?org=` → unchanged behaviour.
    expect(recover(path, "")).toBeNull();
    expect(recover(path, null)).toBeNull();
    expect(recover(path, "?view=x")).toBeNull();
    // An organization they do not govern: a stranger, an employee-only membership.
    expect(recover(path, `?org=${STRANGER}`)).toBeNull();
    expect(recover(path, `?org=${OTHER}`)).toBeNull();
    // A person who governs no organization with that id at all.
    const employeeOnly = { ...managerOfA, workspaces: [managerOfA.workspaces[0], managerOfA.workspaces[2]] };
    expect(recover(path, `?org=${ORG}`, employeeOnly as never)).toBeNull();
    // The older aliases never recover; only `org`.
    expect(recover(path, `?organization=${ORG}`)).toBeNull();
    // Already active → the ordinary gate decides.
    expect(recover(path, `?org=${ORG}`, { ...managerOfA, activeWorkspaceId: ORG })).toBeNull();
    // Not a company route, or a page that answers the param itself (the guard is silent there).
    expect(recover("/dashboard/opportunities", `?org=${ORG}`)).toBeNull();
    expect(recover("/dashboard/admin", `?org=${ORG}`)).toBeNull();
    // History recovers before its access gate under the same rule (round 11).
    expect(recover("/dashboard/company/history", `?org=${ORG}`)).toBe(ORG);
    // The historical person card recovers the same way (round 12).
    expect(recover("/dashboard/company/people/abc", `?org=${ORG}`)).toBe(ORG);
    expect(recover("/dashboard/company/people/abc", `?org=${STRANGER}`)).toBeNull();
    // People's member review recovers itself before its role gate (round 8).
    expect(recover("/dashboard/company/people", `?org=${ORG}&view=members&review=off`)).toBe(ORG);
    // People and Partners recover an offer notice before their role gate (round 14).
    expect(recover("/dashboard/company/partners", `?org=${ORG}&offerNotice=team`)).toBe(ORG);
    expect(recover("/dashboard/company/people", `?org=${ORG}&offerNotice=team`)).toBe(ORG);
    expect(recover("/dashboard/company/partners", `?org=${STRANGER}&offerNotice=team`)).toBeNull();
    // Scouting answers its notices itself, before its gate.
    expect(recover("/dashboard/company/scouting", `?org=${ORG}&offerNotice=team`)).toBe(ORG);
  });

  it("the middleware carries the query verbatim; the layout and the page gate share the one rule", () => {
    const mw = code(join(WEB, "middleware.ts"));
    expect(mw).toContain("headers.set(DASHBOARD_SEARCH_HEADER, request.nextUrl.search);");
    expect(mw).not.toContain("orgLinkRecoveryOrganization");
    const gate = code(join(WEB, "lib/navigation/workspace-link-gate.tsx"));
    expect(gate).toContain("if (options?.roleGate && orgLinkRecoveryOrganization({ path, search: params.toString(), workspace }) === null) {");
    expect(gate).toContain("await options.roleGate();");
    // The recovery admits exactly what the gate replaces.
    expect(code(join(WEB, "lib/auth/org-link-recovery.ts"))).toContain("workspaceLinkGateApplies(path, params)");
    // The page gate is unchanged: no recovery option reaches it (server actions call it too).
    expect(code(join(WEB, "lib/auth/require-role.ts"))).not.toContain("orgLinkRecovery");
  });

  it("every company page passes its role gate to the link gate, which runs BEFORE its own role gate", () => {
    const pages = SOURCES.filter((f) => /app[\\/]\[locale\][\\/]dashboard[\\/]company[\\/].*page\.tsx$|app[\\/]\[locale\][\\/]dashboard[\\/]company[\\/]page\.tsx$/.test(f));
    expect(pages.length).toBeGreaterThanOrEqual(10);
    for (const file of pages) {
      const src = code(file);
      const path = pagePathOf(file);
      if (pageHandlesWorkspaceParam(path, new URLSearchParams())) {
        expect(src, path).not.toContain("workspaceLinkGate(");
        continue;
      }
      const linkGate = src.indexOf(`await workspaceLinkGate("${path}"`);
      const roleGate = src.search(/(?<!=> )requireRoleOrRedirect\(locale, "company"\);/);
      expect(linkGate, path).toBeGreaterThan(-1);
      expect(src.slice(linkGate, linkGate + 200), path).toContain('roleGate: () => requireRoleOrRedirect(locale, "company")');
      expect(src, path).toContain("if (linkGate) return linkGate;");
      expect(roleGate, path).toBeGreaterThan(linkGate);
    }
  });
});

/** `app/[locale]/dashboard/x/[id]/page.tsx` → `/dashboard/x/[id]`. */
function pagePathOf(file: string): string {
  return "/" + rel(file).replace(/^app\/\[locale\]\//, "").replace(/\/page\.tsx$/, "");
}

describe("every organization page calls the gate as its first await (round 4)", () => {
  const pages = SOURCES.filter((f) => /app[\\/]\[locale\][\\/]dashboard[\\/].*page\.tsx$/.test(f));
  // The allow-list decides which pages are the organization's; a page that
  // answers `org` itself in every mode keeps its own handling.
  const gated = pages.filter((f) => {
    const sample = pagePathOf(f).replace(/\/\[[^\]]+\]/g, "/x");
    return isOrganizationScopedDestination(sample) && !pageHandlesWorkspaceParam(sample, new URLSearchParams());
  });

  it("covers the organization pages", () => {
    expect(gated.map(pagePathOf).sort()).toEqual([
      "/dashboard/assets",
      "/dashboard/company",
      "/dashboard/company/needs",
      "/dashboard/company/partners",
      "/dashboard/company/people",
      "/dashboard/company/planning",
      "/dashboard/company/projects/new",
      "/dashboard/company/scouting",
      "/dashboard/company/settings",
      "/dashboard/instructions",
      "/dashboard/planning",
      "/dashboard/projects",
      "/dashboard/projects/[id]",
      "/dashboard/projects/[id]/operations",
    ]);
  });

  it.each(gated.map((f) => [pagePathOf(f), f] as const))("%s", (_path, file) => {
    const src = code(file);
    const body = src.slice(src.indexOf("export default async function"));
    const at = body.indexOf("await workspaceLinkGate(");
    expect(at, _path).toBeGreaterThan(-1);
    // Only the route's own props are awaited before it: no data read. A page
    // that also reads `org` itself first refuses a repeated one (round 15,
    // `repeatedWorkspaceParamNotice`: a parse of the props, no read).
    const before = [...body.slice(0, at).matchAll(/await\s+([^;\n]*)/g)].map((m) => m[1]!.trim());
    for (const awaited of before) {
      expect(awaited, _path).toMatch(/^\(?(params|searchParams)\b|^repeatedWorkspaceParamNotice\(searchParams\b/);
    }
    expect(body, _path).toContain("if (linkGate) return linkGate;");
  });
});

describe("producers bind the workspace their count was read in", () => {
  it("the employer opening brief: no bare link chip; the learner invite names its institution", () => {
    const src = read("lib/conversation/opening-brief.ts");
    const employer = src.slice(src.indexOf("export async function loadEmployerOpeningBrief"));
    // Bare doors: bookings (entity-bound), the review inbox, pending
    // absences (round 3), the learning review and Messages (round 5) — each
    // destination lists everything the person may decide or takes part in,
    // across organizations: none shows exactly one organization.
    expect([...employer.matchAll(/addChip\("link:([^"]+)"/g)].map((m) => m[1]))
      .toEqual(["/dashboard/bookings", "/dashboard/inbox", "/dashboard/learning?view=pending", "/dashboard/absences", "/dashboard/absences", "/dashboard/communication"]);
    expect(employer).not.toContain("addLink(");
    expect(employer).not.toContain("workspaceLinkHref(");
    // The inbox default view keeps every reviewable entry, whichever organization.
    expect(inboxKeepsEntry({}, ORG)).toBe(true);
    expect(inboxKeepsEntry({}, OTHER)).toBe(true);
    expect(employer).toContain("addChip(`link:${learnerInviteHref(ws.organizationId)}`");
  });

  it("a chat link chip opens the path the server wrote, never the tab's click-time workspace (round 5)", () => {
    const chat = code(join(WEB, "components/app/conversation/chat/conversation-chat.tsx"));
    const branch = chat.slice(chat.indexOf('chip.id.startsWith("link:")'));
    const body = branch.slice(0, branch.indexOf("router.push(") + 60);
    expect(body).toContain("const href: string = chip.id.slice(5);");
    expect(body).toContain('router.push(href as "/dashboard")');
    // No client-side binding: the server answer's own `org=` (if any) is in the id.
    expect(body).not.toContain("expectedWorkspaceId");
    expect(chat).not.toMatch(/workspaceLinkHref\(|router\.push\(workspaceHref\(/);
    // A server-bound chip keeps its workspace verbatim; a bare one stays bare.
    const bound = `link:${workspaceHref("/dashboard/company/planning", ORG)}`;
    expect(bound.slice(5)).toBe(`/dashboard/company/planning?org=${ORG}`);
    expect("link:/dashboard/company".slice(5)).toBe("/dashboard/company");
  });

  it("personal destinations stay bare; organization ones name the workspace (one shared list)", () => {
    for (const personal of [
      "/dashboard/account#lmc",
      "/dashboard/account",
      "/dashboard/profile#profile-edit",
      "/dashboard/journal#journal-entries",
      "/dashboard/cv",
      "/dashboard/settings",
      "/dashboard/documents",
      "/dashboard/opportunities#opportunities-saved",
      "/dashboard/network?area=requests",
      // Entity-bound, listed across every organization by the bookings page.
      "/dashboard/bookings",
      "/dashboard/bookings?view=responses",
      "/dashboard/start/company?new=1",
      "/dashboard",
      // Account-wide queues: every item the person may decide (round 4).
      "/dashboard/absences",
      "/dashboard/absences?view=pending#pending-absence-reviews",
      "/dashboard/inbox",
      "/dashboard/inbox/quick",
      "/dashboard/inbox/counterparty",
      // Participation-scoped across organizations (round 5): the Messages
      // inbox and the learning review.
      "/dashboard/communication",
      "/dashboard/learning",
      "/dashboard/learning?view=pending",
      // The person's own received instructions, under the composer's path (FN-3.26).
      "/dashboard/instructions?view=received",
      "/dashboard/instructions?view=attention#attention-instruction-records",
      "/dashboard/instructions?instruction=abc#instruction-abc",
    ]) {
      expect(isOrganizationScopedDestination(personal), personal).toBe(false);
      expect(workspaceLinkHref(personal, ORG), personal).toBe(personal);
    }
    for (const scoped of [
      "/dashboard/company/people#people-import-section",
      "/dashboard/company",
      "/dashboard/projects/abc",
      "/dashboard/planning?section=timesheets",
      "/dashboard/assets#asset-abc",
      "/dashboard/instructions",
      "/dashboard/network?invite=1&type=join_as_employee",
    ]) {
      expect(isOrganizationScopedDestination(scoped), scoped).toBe(true);
      expect(workspaceLinkHref(scoped, ORG), scoped).toBe(workspaceHref(scoped, ORG));
    }
    expect(workspaceLinkHref("/dashboard/company/planning", "personal")).toBe("/dashboard/company/planning");
    // The opening brief uses the SAME binding, and every door it binds is the organization's.
    const brief = read("lib/conversation/opening-brief.ts");
    // Round 5: no brief door opens a one-organization page, so none is bound.
    expect(brief).not.toContain("addLink(");
    // The booking-response count reads every accessible booking: its door stays unbound.
    expect(brief).toContain('addChip("link:/dashboard/bookings", t("chipEmployerBookings"));');
    expect(brief).not.toContain('addLink("link:/dashboard/bookings"');
  });

  it("org-scoped spine signals name the workspace; personal ones stay bare", () => {
    const all = new Proxy({}, { get: () => 1 }) as SpineCounts;
    const rows = buildSpineNotifications(all, "company", ORG);
    const scoped = new Set(SPINE_SIGNALS.filter((s) => s.orgScoped).map((s) => s.id));
    expect(scoped.size).toBeGreaterThan(0);
    for (const row of rows) {
      if (scoped.has(row.id)) expect(row.href, row.id).toContain(`org=${ORG}`);
      else expect(row.href, row.id).not.toContain("org=");
    }
    expect(read("app/[locale]/dashboard/layout.tsx")).toContain("<SpineStream activeRole={activeRole} workspaceId={workspace.activeWorkspaceId} />");
    // The absence queue is account-wide: its badge names no workspace (round 3).
    expect(scoped.has("pending-absence-reviews")).toBe(false);
    expect(rows.find((r) => r.id === "pending-absence-reviews")?.href).toBe("/dashboard/absences?view=pending#pending-absence-reviews");
  });

  it("the organization's today decisions name it; the account-wide queues stay bare", () => {
    const counts = { absences: 2, clientReview: 1, reviewOff: 0, conflicts: 1, invitations: 0, claims: 0 };
    const hrefs = Object.fromEntries(todayViewDecisions(counts, ORG).items.map((i) => [i.key, i.href]));
    expect(hrefs.absences).toBe("/dashboard/absences?view=pending#pending-absence-reviews");
    expect(hrefs.clientReview).toBe("/dashboard/inbox/counterparty");
    expect(hrefs.conflicts).toBe(`/dashboard/company/planning?org=${ORG}#roster-timeline`);
    expect(todayViewDecisions(counts).items.find((i) => i.key === "conflicts")?.href).toBe("/dashboard/company/planning#roster-timeline");
    expect(read("lib/company/organization-today-view-model.ts")).not.toMatch(/[^k]workspaceHref\(DECISION_DOORS/);
  });

  it("a NOTIFICATION sent for an organization names it; an older row is unchanged", () => {
    const offer = "0a1b2c3d-0000-4000-8000-0000000000aa";
    expect(notificationEventHref("team_demand_offer_response", { organizationId: ORG }, offer))
      .toBe(`/dashboard/company/people?offerNotice=team&offer=${offer}&org=${ORG}`);
    expect(notificationEventHref("team_demand_offer_response", undefined, offer))
      .toBe(`/dashboard/company/people?offerNotice=team&offer=${offer}`);
    expect(notificationEventHref("demand_interest_signal", { organizationId: ORG }, offer))
      .toBe(`/dashboard/company/scouting?interestNotice=${offer}&org=${ORG}#scouting-interest-notice`);
    // Not a uuid → not trusted as a link target.
    expect(notificationEventHref("worker_absence", { organizationId: "x" } as never, offer)).toBe(`/dashboard/absences?absence=${offer}`);
    // Public pages never carry it.
    expect(notificationEventHref("public_vacancy", { vacancyId: offer, organizationId: ORG }, offer)).toBe(`/jobs/${offer}`);
  });

  it("the app-side offer and interest emitters can carry the recipient's organization", () => {
    const emitters = read("lib/notifications/event-emitters.ts");
    expect(emitters).toContain("if (facts.organizationId) metadata = { ...(metadata ?? {}), organizationId: facts.organizationId };");
    expect(emitters).toContain("...(facts.organizationId ? { organizationId: facts.organizationId } : {}),");
    expect(read("lib/agency/bridge-actions.ts")).toContain("organizationId: needRow?.organization_id ?? null,");
    const teamOffer = code(join(WEB, "lib/company/team-offer.ts"));
    // The buyer responding cannot SELECT the offer row: no dead lookup
    // pretends to bind the team's bell (SQL follow-up: RPC returns team_org_id).
    expect(teamOffer).not.toContain("offerNotificationOrganization");
    expect(teamOffer).not.toMatch(/from\("team_demand_offers"\)/);
    expect(read("lib/company/team-offer.ts")).toContain("follow-up: return `team_org_id` from the RPC");
    // The supplier's session cannot read the buyer's unshared need and the
    // offer RPC does not return its organization: no dead read pretends to
    // bind the owner's bell (SQL follow-up).
    expect(teamOffer).not.toContain('"customer_requests"');
    // The board row never carries organization_id and the worker may not read
    // the need's row: no dead branch pretends to bind it (SQL follow-up).
    expect(code(join(WEB, "lib/opportunities/interest.ts"))).not.toContain("visibleRow.organization_id");
  });

  it("an offer or interest notice for another membership says so, never 'needs migration'", () => {
    const panel = read("app/[locale]/dashboard/company/offer-notice-panel.tsx");
    expect(panel).toContain("await linkedWorkspaceNotice(rawOrganizationId");
    expect(panel).toContain("{content ?? elsewhere ?? <Notice");
    for (const page of ["people", "partners", "scouting"]) {
      expect(read(`app/[locale]/dashboard/company/${page}/page.tsx`), page).toMatch(/rawOrganizationId=\{(sp\.)?org\}/);
    }
    expect(read("app/[locale]/dashboard/company/scouting/page.tsx")).toContain("interestElsewhere ?? (");
  });
});

describe("one param name", () => {
  it("only the review-scope helpers still emit the older aliases", () => {
    const emitters = SOURCES.filter((f) => /[?&](organization|outside)=/.test(code(f))).map(rel);
    expect(emitters).toEqual(["lib/journal/review-scope.ts"]);
    const scope = read("lib/journal/review-scope.ts");
    // Round 10: the member-review list names its organization as `org` (the
    // layout recovery reads it); only the quick queue keeps the older alias.
    expect(scope).toContain('params.set("org", organizationId)');
    expect(scope).not.toContain('params.set("organization", organizationId)');
  });

  it("no other workspace param name is introduced", () => {
    const offenders = SOURCES.filter((f) => /[?&](workspace|workspaceId|orgId|organizationId)=\$\{/.test(code(f))).map(rel);
    expect(offenders).toEqual([]);
  });
});

/**
 * WRITES: a "use server" module that resolves the ACTIVE organization at
 * execution time and writes must refuse a stale screen
 * (`refuseStaleWorkspace`, the chat's `isStaleWorkspaceContext`), or be listed
 * here with why the target does not come from the active workspace.
 */
const ENTITY_BOUND_WRITERS: Readonly<Record<string, string>> = {
  "lib/conversation/dispatch.ts": "the chat dispatcher: compares expectedWorkspaceId itself (isStaleWorkspaceContext)",
  "lib/commercial/commercial-actions.ts": "proposals and contracts are owned by the person (owner_id = auth.uid()); the service-request proposal requires the personal workspace",
  "lib/engagements/engagements-result.ts": "reads only (owns_company is an authority read)",
  "lib/projects/project-workspace.ts": "reads, and set_project_status_v1 acts on the project id under its own authority check",
  "lib/assistant/transcript.ts": "the assistant's own transcript, appended by the chat whose writes carry expectedWorkspaceId (follow-up: bind the append too)",
};

describe("active-workspace writers refuse a stale screen", () => {
  it("every such module calls refuseStaleWorkspace or is entity-bound", () => {
    const offenders = SOURCES.filter((f) => {
      const src = readFileSync(f, "utf8");
      if (!/^["']use server["']/m.test(src)) return false;
      if (!/(resolveEmployerCompanyContext|getActiveOrganizationContext|getWorkspaceContext|resolveActiveWorkspaceForCaller)\(/.test(src)) return false;
      if (!/\.(insert|update|upsert|delete|rpc)\(/.test(src)) return false;
      return !/refuseStaleWorkspace\(|isStaleWorkspaceContext\(/.test(src);
    }).map(rel).filter((f) => !(f in ENTITY_BOUND_WRITERS));
    expect(offenders).toEqual([]);
  });

  it("the historical consolidation write is bound to the displayed workspace", () => {
    expect(read("lib/projects/historical-consolidation-actions.ts")).toContain("await refuseStaleWorkspace(displayedWorkspaceOf(form));");
    // The workspace the Projects page read the proposal in, not the cached shell's.
    expect(read("components/app/historical-consolidation-apply-form.tsx")).toContain("<DisplayedWorkspaceField workspaceId={workspaceId} />");
    expect(read("components/app/historical-consolidation-panel.tsx")).toContain("workspaceId={workspaceId}");
    expect(read("app/[locale]/dashboard/projects/page.tsx")).toContain("workspaceId={workspace.activeWorkspaceId}");
  });

  it("the allow-list holds no stale entry", () => {
    for (const file of Object.keys(ENTITY_BOUND_WRITERS)) expect(SOURCES.map(rel), file).toContain(file);
  });
});

describe("PR #4014 round 6", () => {
  const STRANGER = "0a1b2c3d-0000-4000-8000-00000000ffff";
  const base = {
    activeWorkspaceId: "personal",
    workspaces: [
      { id: "personal", kind: "personal" as const, name: "", accentIndex: 0 },
      { id: ORG, kind: "organization" as const, name: "A", accentIndex: 0, relationship: "manager" as const },
      { id: OTHER, kind: "organization" as const, name: "B", accentIndex: 0, relationship: "employee" as const },
    ],
  };
  const recover = (path: string, search: string, workspace: object) =>
    orgLinkRecoveryOrganization({ path, search, workspace: workspace as never });

  it("the invite form is keyed by its address: a query-only navigation is a new form", () => {
    const a = invitePanelPresetKey({ defaultType: "join_organization", defaultOrganizationId: ORG, defaultRelationshipSlug: "student" });
    const b = invitePanelPresetKey({ defaultType: "join_organization", defaultOrganizationId: OTHER, defaultRelationshipSlug: "student" });
    expect(a).not.toBe(b);
    expect(invitePanelPresetKey({})).toBe("|||");
    const panel = read("components/app/invite-panel.tsx");
    expect(panel).toContain("return <InvitePanelForm key={invitePanelPresetKey(props)} {...props} />;");
    expect(panel).toContain("export function InvitePanel(props: InvitePanelProps)");
    // The name shown is the organization the form sends, never the prop.
    expect(panel).toMatch(/presetOrganizationName = preset\s*\?\s*\(organizations\.find\(\(o\) => o\.id === organizationId\)/);
    // Both sends carry the same state the line displays.
    expect(panel.match(/organizationId: needsOrg \? organizationId : null/g)).toHaveLength(2);
  });

  it("the company hub's organization counts link with their organization", () => {
    const hub = code(join(WEB, "app/[locale]/dashboard/company/page.tsx"));
    for (const path of [
      "/dashboard/company/planning#roster-timeline",
      "/dashboard/company/people?view=team#company-invitations",
      "/dashboard/company/needs#company-claims",
    ]) {
      expect(hub, path).toContain(`workspaceLinkHref("${path}", capabilityOrgId)`);
      expect(isOrganizationScopedDestination(path), path).toBe(true);
      expect(workspaceLinkHref(path, ORG), path).toContain(`org=${ORG}`);
    }
    expect(hub).not.toMatch(/href: `\/\$\{locale\}\/dashboard\/company\/(planning|people|needs)/);
    expect(workspaceLinkHref("/dashboard/company/people?view=team#company-invitations", ORG))
      .toBe(`/dashboard/company/people?view=team&org=${ORG}#company-invitations`);
  });

  it("an incomplete membership list admits the `?org=` link to the replacing gate (try again)", () => {
    const incomplete = { ...base, membershipsComplete: false, workspaces: [base.workspaces[0]] };
    expect(linkedOrganizationAdmissible(incomplete as never, ORG)).toBe(true);
    expect(recover("/dashboard/company/needs", `?org=${ORG}`, incomplete)).toBe(ORG);
    expect(recover("/dashboard/company/scouting", `?org=${ORG}&offerNotice=team`, incomplete)).toBe(ORG);
    // The gate it reaches renders the read-failed notice, not the page.
    expect(linkedWorkspaceState(ORG, incomplete.workspaces, "personal", false)).toEqual({ kind: "read-failed" });
  });

  it("SECURITY: a complete list that does not show governance is refused exactly as before", () => {
    const complete = { ...base, membershipsComplete: true };
    expect(recover("/dashboard/company/needs", `?org=${STRANGER}`, complete)).toBeNull();
    expect(recover("/dashboard/company/needs", `?org=${OTHER}`, complete)).toBeNull();
    // Unspecified completeness reads as complete.
    expect(recover("/dashboard/company/needs", `?org=${STRANGER}`, base)).toBeNull();
    // Incomplete, but the organization IS listed as employee-only: known, not governed.
    const incomplete = { ...base, membershipsComplete: false };
    expect(linkedOrganizationAdmissible(incomplete as never, OTHER)).toBe(false);
    expect(recover("/dashboard/company/needs", `?org=${OTHER}`, incomplete)).toBeNull();
    // Incomplete but no `org`, a non-company route, or a page that answers the param itself.
    expect(recover("/dashboard/company/needs", "?view=x", incomplete)).toBeNull();
    expect(recover("/dashboard/opportunities", `?org=${STRANGER}`, incomplete)).toBeNull();
    // History answers "try again" itself (round 11) — admitted only while
    // the list is incomplete; a complete list refuses it exactly as before.
    expect(recover("/dashboard/company/history", `?org=${STRANGER}`, incomplete)).toBe(STRANGER);
    expect(recover("/dashboard/company/history", `?org=${STRANGER}`, complete)).toBeNull();
    // The page's own role gate still runs whenever the rule does not admit.
    const gate = code(join(WEB, "lib/navigation/workspace-link-gate.tsx"));
    expect(gate).toContain("orgLinkRecoveryOrganization({ path, search: params.toString(), workspace }) === null");
  });

  it("the inbox filters confirmations by organization IN the query, and a capped read is unknown", () => {
    const page = code(join(WEB, "app/[locale]/dashboard/inbox/page.tsx"));
    expect(page).toContain("journal_entries!inner(workers(profile_id), engagement_contexts!inner(organization_id))");
    expect(page).toContain('.eq("journal_entries.engagement_contexts.organization_id", boundOrganization)');
    // Two confirmation reads and two pending reads (round 7).
    expect(page.match(/\.limit\(INBOX_READ_CAP\)/g)).toHaveLength(4);
    expect(page).toContain("confRows.length < INBOX_READ_CAP");
    expect(page).toContain("const INBOX_READ_CAP = 1000;");
    expect(read("..", "..", "supabase", "config.toml")).toMatch(/max_rows = 1000/);
  });

  it("the filtered inbox's pending-evidence link keeps `org`", () => {
    const page = code(join(WEB, "app/[locale]/dashboard/inbox/page.tsx"));
    expect(page).toContain("workspaceHref(`/dashboard/inbox#${PENDING_EVIDENCE_ANCHOR}`, boundOrganization)");
    expect(workspaceHref("/dashboard/inbox#inbox-pending-entries", ORG)).toBe(`/dashboard/inbox?org=${ORG}#inbox-pending-entries`);
    expect(workspaceHref("/dashboard/inbox#inbox-pending-entries", null)).toBe("/dashboard/inbox#inbox-pending-entries");
  });

  it("quick review, people review and documents say try again on an incomplete membership list", () => {
    expect(code(join(WEB, "app/[locale]/dashboard/inbox/quick/page.tsx")))
      .toMatch(/workspace\.membershipsComplete === false\s*\?\s*<WorkspaceChangedNotice state="read-failed"/);
    const people = code(join(WEB, "app/[locale]/dashboard/company/people/page.tsx"));
    expect(people).toContain('context?.membershipsComplete === false');
    expect(people).toMatch(/: unknown\s*\?\s*<WorkspaceChangedNotice state="read-failed"/);
    const docs = code(join(WEB, "app/[locale]/dashboard/documents/page.tsx"));
    expect(docs).toMatch(/!owning && workspace\.membershipsComplete === false\) \{\s*panel = \(\s*<WorkspaceChangedNotice state="read-failed"/);
  });
});

describe("PR #4014 round 7", () => {
  it("the `org` inbox narrows its pending read IN the query, and a capped read is unknown", () => {
    const page = code(join(WEB, "app/[locale]/dashboard/inbox/page.tsx"));
    const pendingRead = page.slice(page.indexOf('const entriesQuery = supabase.from("journal_entries");'));
    expect(pendingRead).toContain("engagement_contexts!inner(organization_id), journal_entry_metrics");
    expect(pendingRead).toContain('.eq("engagement_contexts.organization_id", boundOrganization)');
    expect(pendingRead.slice(0, pendingRead.indexOf("if (rowsError) loadFailed = true;")).match(/\.limit\(INBOX_READ_CAP\)/g)).toHaveLength(2);
    // The bound organization is decided BEFORE the pending read, once.
    expect(page.indexOf("const boundOrganization =")).toBeLessThan(page.indexOf("const entriesQuery ="));
    expect(page.match(/const boundOrganization =/g)).toHaveLength(1);
    // Either read reaching the cap makes the list incomplete: "—", never a count.
    expect(page).toContain("let pendingCapped = !loadFailed && reviewableIds.length >= INBOX_READ_CAP;");
    expect(page).toContain("if (!rowsError && visible.length >= INBOX_READ_CAP) pendingCapped = true;");
    expect(page).toContain('{loadFailed || pendingCapped ? "—" : pending.length}');
    expect(page).toContain("pendingCapped && pending.length === 0 ? (");
    expect(page.match(/t\("inbox\.mayBeIncomplete"\)/g)!.length).toBeGreaterThanOrEqual(3);
    // An incomplete list never claims "nothing to review".
    expect(page).toContain("!loadFailed && !partial && !pendingCapped && pending.length === 0");
    for (const locale of ["en", "lt", "da", "de", "et", "lv", "nl", "no", "pl", "ru", "sv", "uk"]) {
      const messages = JSON.parse(read("messages", locale, "journal.json")) as { inbox: Record<string, unknown> };
      expect(typeof messages.inbox.mayBeIncomplete, locale).toBe("string");
    }
  });

  it("keepWorkspaceParam: an organization destination keeps the page's `org`; nothing else changes", () => {
    expect(keepWorkspaceParam("/dashboard/company/planning?from=2026-12-07", ORG))
      .toBe(`/dashboard/company/planning?from=2026-12-07&org=${ORG}`);
    expect(keepWorkspaceParam("/lt/dashboard/company/needs#demand-intake", ORG)).toBe(`/lt/dashboard/company/needs?org=${ORG}#demand-intake`);
    expect(keepWorkspaceParam("/dashboard/projects/abc", ORG)).toBe(`/dashboard/projects/abc?org=${ORG}`);
    expect(keepWorkspaceParam("/dashboard/network?invite=1&type=join_project", ORG)).toBe(`/dashboard/network?invite=1&type=join_project&org=${ORG}`);
    // No `org` on the current URL, a repeated or empty one, or a personal destination: unchanged.
    expect(keepWorkspaceParam("/dashboard/company/planning", undefined)).toBe("/dashboard/company/planning");
    expect(keepWorkspaceParam("/dashboard/company/planning", [ORG, OTHER])).toBe("/dashboard/company/planning");
    expect(keepWorkspaceParam("/dashboard/company/planning", " ")).toBe("/dashboard/company/planning");
    expect(keepWorkspaceParam("/dashboard/company/planning", "personal")).toBe("/dashboard/company/planning");
    for (const personal of ["/dashboard/communication", "/lt/dashboard/communication", "/dashboard/inbox", "/dashboard/candidates", "/dashboard"]) {
      expect(keepWorkspaceParam(personal, ORG), personal).toBe(personal);
    }
    // An `org` the link already names is kept as written.
    expect(keepWorkspaceParam(`/dashboard/company/history?org=${OTHER}`, ORG)).toBe(`/dashboard/company/history?org=${OTHER}`);
  });

  describe("on every gated organization page, in-page organization links go through the helper", () => {
    const gatedPages = SOURCES.filter((f) => /app[\\/]\[locale\][\\/]dashboard[\\/].*page\.tsx$/.test(f)).filter((f) => {
      const sample = pagePathOf(f).replace(/\/\[[^\]]+\]/g, "/x");
      return isOrganizationScopedDestination(sample) && !pageHandlesWorkspaceParam(sample, new URLSearchParams());
    });
    const ORG_PATH = /(?:\/\$\{locale\})?\/dashboard\/(?:company|projects|planning|assets|instructions)\b|\/dashboard\/network\?invite=1/g;
    // A call that takes the path as data, not as a link the page renders.
    const PATH_DATA_CALLS = /\b(?:keepWorkspaceParam|workspaceLinkHref|workspaceHref|workspaceLinkGate|dashboardPageMetadata|revalidatePath)$/;
    /** Whether `at` is inside an (unclosed) call of a helper, within its statement. */
    const insideHelper = (src: string, at: number): boolean => {
      let depth = 0;
      for (let i = at - 1; i >= 0 && at - i < 600; i--) {
        const c = src[i];
        if (c === ";") return false;
        if (c === ")") depth += 1;
        else if (c === "(") {
          if (depth > 0) depth -= 1;
          else if (PATH_DATA_CALLS.test(src.slice(Math.max(0, i - 40), i))) return true;
        }
      }
      return false;
    };
    it.each(gatedPages.map((f) => [pagePathOf(f), f] as const))("%s", (_path, file) => {
      const src = code(file);
      const bare: string[] = [];
      const constants: string[] = [];
      for (const match of src.matchAll(ORG_PATH)) {
        const at = match.index!;
        const lineStart = src.lastIndexOf("\n", at) + 1;
        const declared = /const (\w+)\s*=\s*["`]$/.exec(src.slice(lineStart, at));
        if (declared) { constants.push(declared[1]!); continue; }
        // A GET form's action: its `org` travels as a hidden field (asserted below).
        if (/\baction=\{`$/.test(src.slice(lineStart, at))) continue;
        if (!insideHelper(src, at)) bare.push(src.slice(lineStart, src.indexOf("\n", at)).trim());
      }
      // A path constant is used only through the helper too.
      for (const name of constants) {
        for (const use of src.matchAll(new RegExp(`\\b${name}\\b`, "g"))) {
          const at = use.index!;
          const lineStart = src.lastIndexOf("\n", at) + 1;
          if (/\bconst\s+$/.test(src.slice(lineStart, at))) continue;
          if (!insideHelper(src, at)) bare.push(src.slice(lineStart, src.indexOf("\n", at)).trim());
        }
      }
      expect(bare, _path).toEqual([]);
    });
  });

  it("the roster timeline's Next / Previous and the date jump keep `org`", () => {
    const planning = code(join(WEB, "app/[locale]/dashboard/company/planning/page.tsx"));
    expect(planning).toMatch(/return keepWorkspaceParam\(\s*\(s \? `\/dashboard\/company\/planning\?\$\{s\}` : "\/dashboard\/company\/planning"\)/);
    expect(planning).toContain('{currentOrg ? <input type="hidden" name="org" value={currentOrg} /> : null}');
    const calendar = code(join(WEB, "app/[locale]/dashboard/planning/page.tsx"));
    expect(calendar).toContain('{currentOrg ? <input type="hidden" name="org" value={currentOrg} /> : null}');
    expect(calendar).toContain("return keepWorkspaceParam(qs ? `/dashboard/planning?${qs}` : \"/dashboard/planning\", opts.workspace);");
    expect(calendar.match(/today, workspace: currentOrg \}\)/g)).toHaveLength(13);
  });

  it("the inbox Quick review link keeps the inbox's `org`", () => {
    const inbox = code(join(WEB, "app/[locale]/dashboard/inbox/page.tsx"));
    expect(inbox).toContain('href={workspaceHref("/dashboard/inbox/quick", boundOrganization)}');
  });

  it("a chat chip from a server answer about one organization carries the `org` the SERVER bound", () => {
    // The server adapters bind each chip href to the organization they read.
    const education = code(join(WEB, "lib/conversation/education-workspace.ts"));
    expect(education).toContain("const programmesHref = workspaceHref(EDUCATION_PROGRAMMES_PATH, organizationId);");
    expect(education).toContain('capabilitiesHref: workspaceHref(EDUCATION_CAPABILITIES_PATH, organizationId)');
    expect(education.match(/kind: "unavailable", programmesHref/g)).toHaveLength(2);
    const answers = code(join(WEB, "lib/conversation/education-answers.ts"));
    expect(answers).toContain("const programmesHref = workspaceHref(EDUCATION_PROGRAMMES_PATH, organizationId);");
    expect(answers.match(/kind: "unavailable", line: t\("[A-Za-z]+"\), programmesHref/g)).toHaveLength(2);
    const agency = code(join(WEB, "lib/conversation/agency-workspace.ts"));
    // Round 13: the agency answer is account-wide, so its hub chip names no workspace.
    expect(agency).toContain("const hubHref = AGENCY_CHAT_HUB_PATH;");
    expect(agency).not.toMatch(/return \{ kind: "(not-agency|needs-migration|error)" \}/);
    const client = code(join(WEB, "lib/conversation/client-bridge.ts"));
    expect(client).toContain("const partnersHref = workspaceHref(CLIENT_BRIDGE_PARTNERS_PATH, company.organizationId);");
    expect(client).not.toMatch(/return \{ kind: "(needs-migration|error)" \}/);
    // The chat opens the server's href; a bare path is left only where no
    // server answer exists (a failed call: `.catch`, or "no organization").
    const chat = code(join(WEB, "components/app/conversation/chat/conversation-chat.tsx"));
    const region = (from: string, to: string) => chat.slice(chat.indexOf(from), chat.indexOf(to, chat.indexOf(from)));
    const educationThen = [
      region("loadEducationAnswerForChat(mode)", ".catch("),
      region("loadEducationWorkspaceForChat()", ".catch("),
    ].join("\n");
    expect(educationThen).not.toContain('"link:/dashboard/company');
    expect(educationThen.match(/`link:\$\{res\.programmesHref\}`/g)).toHaveLength(3);
    expect(educationThen.match(/`link:\$\{res\.capabilitiesHref\}`/g)).toHaveLength(2);
    const agencyThen = region("loadAgencyBridgeForChat()", ".catch(");
    expect(agencyThen).not.toContain('"link:/dashboard/company');
    expect(agencyThen.match(/res\.hubHref/g)).toHaveLength(3);
    const clientThen = region("loadClientBridgeForChat()", ".catch(");
    expect(clientThen).not.toContain('"link:/dashboard/company');
    expect(clientThen.match(/res\.partnersHref/g)).toHaveLength(2);
    // What the chip id then holds: the bound path, verbatim.
    expect(`link:${workspaceHref("/dashboard/company/education?view=programs#institution-programs-title", ORG)}`.slice(5))
      .toBe(`/dashboard/company/education?view=programs&org=${ORG}#institution-programs-title`);
  });

  it("People exempts EXACTLY its member review mode; any other `review` goes through the gate", () => {
    const at = (query: string) => workspaceLinkGateApplies("/dashboard/company/people", new URLSearchParams(query));
    expect(at(`org=${ORG}&view=members&review=off`)).toBe(false);
    expect(at(`org=${ORG}&view=members&review=recorded`)).toBe(false);
    expect(at(`org=${ORG}&offerNotice=team`)).toBe(false);
    expect(at(`org=${ORG}&view=team&review=off`)).toBe(true);
    expect(at(`org=${ORG}&review=off`)).toBe(true);
    expect(at(`org=${ORG}&view=members&review=other`)).toBe(true);
    expect(at(`org=${ORG}&view=members&view=members&review=off`)).toBe(true);
    expect(at(`org=${ORG}&view=members`)).toBe(true);
    // B active, `?org=A&view=team&review=off`: the gate's notice, not the page.
    expect(linkedWorkspaceState(ORG, [{ id: ORG, kind: "organization", name: "A" }, { id: OTHER, kind: "organization", name: "B" }], OTHER))
      .toEqual({ kind: "changed", organizationId: ORG, name: "A" });
    // The page and the gate read the mode through the ONE helper.
    expect(memberReviewModeOf("members", "off")).toBe("off");
    expect(memberReviewModeOf("team", "off")).toBeNull();
    expect(memberReviewModeOf("members", ["off"])).toBeNull();
    const people = code(join(WEB, "app/[locale]/dashboard/company/people/page.tsx"));
    expect(people).toContain("const reviewMode = memberReviewModeOf(requestedView, sp.review);");
  });
});

describe("PR #4014 round 8", () => {
  const STRANGER = "0a1b2c3d-0000-4000-8000-00000000ffff";
  const managerOfA = {
    activeWorkspaceId: OTHER,
    workspaces: [
      { id: "personal", kind: "personal" as const, name: "", accentIndex: 0 },
      { id: ORG, kind: "organization" as const, name: "A", accentIndex: 0, relationship: "manager" as const },
      { id: OTHER, kind: "organization" as const, name: "B", accentIndex: 0, relationship: "employee" as const },
    ],
  };
  const recover = (path: string, search: string, workspace: object = managerOfA) =>
    orgLinkRecoveryOrganization({ path, search, workspace: workspace as never });
  const GATED_LIST_PAGES = [
    "company/page.tsx", "company/education/page.tsx", "company/needs/page.tsx", "company/people/page.tsx",
    "company/planning/page.tsx", "company/projects/new/page.tsx", "company/settings/page.tsx",
    "company/partners/page.tsx", "company/scouting/page.tsx", "projects/page.tsx", "instructions/page.tsx",
  ].map((f) => `app/[locale]/dashboard/${f}`);

  it("the calendar keeps only its URL's `org` (round 11): an unscoped calendar stays unscoped", () => {
    const src = code(join(WEB, "app/[locale]/dashboard/planning/page.tsx"));
    expect(src).toContain("const currentOrg = workspaceParamOf(await searchParams);");
    expect(src).not.toContain("pageWorkspaceOf(");
    expect(src.indexOf("if (linkGate) return linkGate;")).toBeLessThan(src.indexOf("const currentOrg = workspaceParamOf("));
  });

  it("a page's links bind to the workspace it RENDERED for: its `org`, else the active organization", () => {
    expect(renderedWorkspaceOf(ORG, OTHER)).toBe(ORG);
    expect(renderedWorkspaceOf(null, ORG)).toBe(ORG);
    expect(renderedWorkspaceOf(" ", ORG)).toBe(ORG);
    expect(renderedWorkspaceOf(undefined, "personal")).toBeNull();
    expect(renderedWorkspaceOf(null, null)).toBeNull();
    // A bare Company page rendered for A: its New Project link names A.
    expect(keepWorkspaceParam("/dashboard/company/projects/new", renderedWorkspaceOf(null, ORG)))
      .toBe(`/dashboard/company/projects/new?org=${ORG}`);
    const gate = code(join(WEB, "lib/navigation/workspace-link-gate.tsx"));
    expect(gate).toContain("export async function pageWorkspaceOf(searchParams: SearchParamsInput): Promise<string | null> {");
    expect(gate).toContain("return renderedWorkspaceOf(null, workspace.activeWorkspaceId);");
  });

  it.each(GATED_LIST_PAGES)("%s takes its in-page binding from pageWorkspaceOf, after its gate", (file) => {
    const src = code(join(WEB, file));
    expect(src).toContain("const currentOrg = await pageWorkspaceOf(searchParams);");
    expect(src).not.toContain("workspaceParamOf(");
    expect(src.indexOf("if (linkGate) return linkGate;")).toBeLessThan(src.indexOf("const currentOrg = await pageWorkspaceOf("));
  });

  it("the company hub's New Project link goes through the page's rendered workspace", () => {
    const hub = code(join(WEB, "app/[locale]/dashboard/company/page.tsx"));
    expect(hub).toContain('href: keepWorkspaceParam("/dashboard/company/projects/new", currentOrg)');
  });

  it("People's member review recovers BEFORE its role gate, under the one admissible rule", () => {
    expect(pageRecoversBeforeRoleGate("/dashboard/company/people", new URLSearchParams("view=members&review=off"))).toBe(true);
    expect(pageRecoversBeforeRoleGate("/dashboard/company/people", new URLSearchParams("view=members&review=recorded"))).toBe(true);
    expect(pageRecoversBeforeRoleGate("/dashboard/company/people", new URLSearchParams("view=team&review=off"))).toBe(false);
    expect(pageRecoversBeforeRoleGate("/dashboard/company/people", new URLSearchParams("view=members&review=off&review=off"))).toBe(false);
    expect(pageRecoversBeforeRoleGate("/dashboard/company/scouting", new URLSearchParams())).toBe(true);
    expect(pageRecoversBeforeRoleGate("/dashboard/company/needs", new URLSearchParams())).toBe(false);
    // The layout admits the governor of A to People's member review of A.
    expect(recover("/dashboard/company/people", `?org=${ORG}&view=members&review=off`)).toBe(ORG);
    expect(recover("/dashboard/company/people", `?org=${ORG}&view=members&review=recorded`)).toBe(ORG);
    const people = code(join(WEB, "app/[locale]/dashboard/company/people/page.tsx"));
    const recovery = people.indexOf("linkedOrganizationAdmissible(recoveryWorkspace, reviewedOrganizationId)");
    expect(recovery).toBeGreaterThan(-1);
    expect(recovery).toBeLessThan(people.indexOf('await requireRoleOrRedirect(locale, "company");'));
    expect(people).toMatch(/&& reviewedOrganizationId !== recoveryWorkspace\.activeWorkspaceId\.toLowerCase\(\)\s*\) \{\s*return <ReviewWorkspaceRecovery organizationId=\{reviewedOrganizationId\} title=\{reviewTitle\} \/>;/);
  });

  it("SECURITY: a person who does not govern the named organization is still refused", () => {
    // An employee-only membership, a stranger, and no governance at all.
    expect(recover("/dashboard/company/people", `?org=${OTHER}&view=members&review=off`, { ...managerOfA, activeWorkspaceId: "personal" })).toBeNull();
    expect(recover("/dashboard/company/people", `?org=${STRANGER}&view=members&review=off`)).toBeNull();
    const employeeOnly = { ...managerOfA, workspaces: [managerOfA.workspaces[0], managerOfA.workspaces[2]] };
    expect(recover("/dashboard/company/people", `?org=${ORG}&view=members&review=off`, employeeOnly)).toBeNull();
    expect(linkedOrganizationAdmissible(employeeOnly as never, ORG)).toBe(false);
    expect(linkedOrganizationAdmissible({ ...managerOfA, activeWorkspaceId: "personal" } as never, OTHER)).toBe(false);
    // The older alias never recovers in the layout.
    expect(recover("/dashboard/company/people", `?organization=${ORG}&view=members&review=off`)).toBeNull();
  });

  it("the `org` inbox never silently loses A's entries behind the account-wide capped set", () => {
    const page = code(join(WEB, "app/[locale]/dashboard/inbox/page.tsx"));
    // The set reaching the cap makes the A inbox incomplete, before any filter.
    expect(page).toContain("let pendingCapped = !loadFailed && reviewableIds.length >= INBOX_READ_CAP;");
    expect(page.indexOf("let pendingCapped =")).toBeLessThan(page.indexOf("const entriesQuery ="));
    expect(page).toContain("pendingCapped && pending.length === 0 ? (");
    expect(page).toContain('{loadFailed || pendingCapped ? "—" : pending.length}');
  });

  it("the `org` inbox links to the SAME organization's report, which narrows in its query", () => {
    const inbox = code(join(WEB, "app/[locale]/dashboard/inbox/page.tsx"));
    expect(inbox).toContain('href={workspaceHref("/dashboard/inbox/report", boundOrganization)}');
    expect(inbox).not.toContain('href="/dashboard/inbox/report"');
    expect(workspaceHref("/dashboard/inbox/report", ORG)).toBe(`/dashboard/inbox/report?org=${ORG}`);
    expect(pageHandlesWorkspaceParam("/dashboard/inbox/report", new URLSearchParams())).toBe(true);
    const report = code(join(WEB, "app/[locale]/dashboard/inbox/report/page.tsx"));
    expect(report).toContain("const organizationId = isUuid(rawOrg) ? rawOrg.toLowerCase() : null;");
    expect(report).toContain("{ organizationId },");
    expect(report).toContain('{report.totals.confirmations ?? "—"}');
    expect(report.match(/tJournal\("inbox\.mayBeIncomplete"\)/g)).toHaveLength(2);
    const loader = code(join(WEB, "lib/journal/review-report.ts"));
    expect(loader).toContain('.eq("engagement_contexts.organization_id", organizationId)');
    expect(loader).toContain("engagement_contexts!inner(organization_id)");
    expect(loader).toContain("let mayBeIncomplete = !loadFailed && reviewableIds.length >= REVIEW_REPORT_READ_CAP;");
    // Account-wide review totals are never claimed for one organization.
    expect(loader).toContain("const evidence = organizationId ? null : await getManagerEvidence();");
  });

  it("the invite form never sends an organization that dropped out of its options", () => {
    const A = { id: ORG }, B = { id: OTHER };
    expect(allowedInvitationOrganization(ORG, [A, B])).toBe(ORG);
    // A revoked: no organization — never a silent fallback (round 9).
    expect(allowedInvitationOrganization(ORG, [B])).toBe("");
    expect(allowedInvitationOrganization(ORG, [])).toBe("");
    expect(allowedInvitationOrganization("", [B])).toBe("");
    expect(allowedInvitationOrganization(undefined, [])).toBe("");
    const panel = code(join(WEB, "components/app/invite-panel.tsx"));
    expect(panel).toContain("const organizationId = allowedInvitationOrganization(chosenOrganizationId, organizations);");
    // The select, the preset line and the send all read that one value.
    expect(panel).toContain("value={organizationId}");
    expect(panel.match(/organizationId: needsOrg \? organizationId : null/g)).toHaveLength(2);
    expect(panel).not.toMatch(/needsOrg \? chosenOrganizationId/);
  });
});

describe("the company home's roles link (P1 after PR #4077)", () => {
  it("names the organization the home rendered, and is hidden when that organization is unknown", () => {
    expect(workspaceLinkHref("/dashboard/company/settings#company-capabilities", ORG)).toBe(
      `/dashboard/company/settings?org=${ORG}#company-capabilities`,
    );
    const section = code(join(WEB, "components/app/company-home-field-section.tsx"));
    expect(section).toContain('workspaceLinkHref("/dashboard/company/settings#company-capabilities", capabilityOrgId)');
    expect(section).toMatch(/\{capabilityOrgId \? \(\s*<Link/);
    expect(section).not.toContain('href={"/dashboard/company/settings');
    expect(code(join(WEB, "app/[locale]/dashboard/company/page.tsx"))).toContain("capabilityOrgId={capabilityOrgId}");
  });
});
