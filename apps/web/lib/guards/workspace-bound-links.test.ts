import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  WORKSPACE_PARAM,
  WORKSPACE_PARAM_ALIASES,
  dashboardPathOf,
  isOrganizationScopedDestination,
  linkedWorkspaceOf,
  linkedWorkspaceState,
  pageHandlesWorkspaceParam,
  workspaceGuardNavigation,
  workspaceGuardView,
  workspaceHref,
  workspaceLinkHref,
} from "@/lib/navigation/workspace-href";
import { inboxFocusOf, inboxKeepsEntry } from "@/lib/journal/review-scope";
import { accountPlanHref } from "@/lib/navigation/account-plan-href";
import { learnerInviteHref, workerInviteHref } from "@/lib/navigation/work-areas";
import { SPINE_SIGNALS, buildSpineNotifications, type SpineCounts } from "@/lib/notifications/spine-signals";
import { notificationEventHref } from "@/lib/notifications/events";
import { todayViewDecisions } from "@/lib/company/organization-today-view-model";
import { anyWorkspaceOpensCompanySpace, workspaceGovernsOrganization } from "@/lib/company/organization-authority";
import { ORG_LINK_RECOVERY_PATHS } from "@/lib/auth/role-gated-routes";
import { orgLinkRecoveryOrganization } from "@/lib/auth/org-link-recovery";

/**
 * A LINK KEEPS THE WORKSPACE IT WAS MADE IN (owner 2026-12-04, root cause of
 * "links lose their workspace").
 *
 * The active workspace is one pointer per account (D-20). A bare path made
 * while organization A was active opened B's list after a switch in another
 * tab, on a phone or through MCP. The fix is one idiom, not per-surface
 * patches: producers bind with `workspaceHref` (one param, `org`), and one
 * destination guard in the dashboard layout says "your workspace changed,
 * open A" — or a page that answers the param itself uses the same notice.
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

  it("reads one param, `org`, with the two older spellings as aliases only", () => {
    expect(WORKSPACE_PARAM).toBe("org");
    expect([...WORKSPACE_PARAM_ALIASES]).toEqual(["organization", "outside"]);
    expect(linkedWorkspaceOf(new URLSearchParams(`org=${ORG}&outside=${OTHER}`))).toBe(ORG);
    expect(linkedWorkspaceOf(new URLSearchParams(`outside=${OTHER}`))).toBe(OTHER);
    expect(dashboardPathOf("/lt/dashboard/absences")).toBe("/dashboard/absences");
  });

  it("the dashboard layout renders it once, with the memberships it already read", () => {
    const layout = read("app/[locale]/dashboard/layout.tsx");
    expect(layout.match(/<WorkspaceLinkGuard/g)).toHaveLength(1);
    expect(layout).toContain("activeWorkspaceId={workspace.activeWorkspaceId}");
    const guard = read("components/app/organization/workspace-link-guard.tsx");
    expect(guard).toContain('"use client"');
    expect(guard).toContain("workspaceGuardNavigation(pathname ?? \"\", params)");
    expect(code(join(WEB, "lib/navigation/workspace-href.ts"))).toContain("pageHandlesWorkspaceParam(path, params)");
    expect(guard).toContain("<WorkspaceChangedNotice");
  });

  it("another of the person's workspaces REPLACES the page; no `org` never hides it", () => {
    const at = (path: string, query: string) => workspaceGuardNavigation(path, new URLSearchParams(query));
    const nav = at("/lt/dashboard/absences", `org=${ORG}`);
    expect(nav).toBe(`/dashboard/absences?org=${ORG}`);
    // No `org`, a personal id, outside the dashboard, or a self-handled page: nothing to check.
    expect(at("/lt/dashboard/absences", "")).toBeNull();
    expect(at("/lt/dashboard/absences", "view=pending")).toBeNull();
    expect(at("/lt/dashboard/absences", "org=personal")).toBeNull();
    expect(at("/lt/jobs", `org=${ORG}`)).toBeNull();
    expect(at("/lt/dashboard/inbox", `org=${ORG}`)).toBeNull();
    // Round 3: EVERY navigation carrying a workspace is its own check — a
    // filter change on the same page re-reads the active workspace (it can
    // have moved in another tab between the two navigations).
    const filtered = at("/lt/dashboard/absences", `org=${ORG}&view=pending`);
    expect(filtered).toBe(`/dashboard/absences?org=${ORG}&view=pending`);
    expect(filtered).not.toBe(nav);
    expect(workspaceGuardView({ navigation: filtered, current: { navigation: nav!, active: ORG }, linked: ORG, workspaces }))
      .toEqual({ kind: "pending" });

    const view = (navigation: string | null, active: string | null | "unread", linked: string | null = ORG) =>
      workspaceGuardView({
        navigation,
        current: active === "unread" || !navigation ? null : { navigation, active },
        linked,
        workspaces,
      });
    expect(view(null, null, null)).toEqual({ kind: "page" });
    expect(view(null, OTHER)).toEqual({ kind: "page" });
    // The read has not answered for THIS navigation: nothing actionable.
    expect(view(nav, "unread")).toEqual({ kind: "pending" });
    expect(workspaceGuardView({ navigation: nav, current: { navigation: "/dashboard/x|y", active: ORG }, linked: ORG, workspaces }))
      .toEqual({ kind: "pending" });
    // The link's workspace is active → the page.
    expect(view(nav, ORG)).toEqual({ kind: "page" });
    // Another membership is active → the notice INSTEAD of the page.
    expect(view(nav, OTHER)).toEqual({ kind: "replace", organizationId: ORG });
    expect(view(nav, "personal")).toEqual({ kind: "replace", organizationId: ORG });
    // A stranger organization (or one no longer theirs) → the unavailable
    // notice INSTEAD of the active workspace's page (round 3).
    expect(view(nav, OTHER, "0a1b2c3d-0000-4000-8000-00000000ffff")).toEqual({ kind: "unavailable" });

    const guard = code(join(WEB, "components/app/organization/workspace-link-guard.tsx"));
    expect(guard).toContain('if (view.kind === "page") return <>{children}</>;');
    expect(guard).toContain('if (view.kind === "pending") return <>{pending}</>;');
    // The replace branch renders the notice and NOT the children.
    const replace = guard.slice(guard.indexOf('if (view.kind === "replace")'), guard.lastIndexOf("return ("));
    expect(replace).toContain('<WorkspaceChangedNotice state="changed"');
    expect(replace).not.toContain("children");
    // The unavailable branch also renders the notice and the way home, NOT the page.
    const unavailable = guard.slice(guard.lastIndexOf("return ("));
    expect(unavailable).toContain('<WorkspaceChangedNotice state="unavailable"');
    expect(unavailable).toContain('unavailableDestination={{ href: "/dashboard", label: labels.home }}');
    expect(unavailable).not.toContain("children");
    expect(read("lib/navigation/workspace-notice-labels.ts")).toContain('home: common("backHome")');
    const layout = read("app/[locale]/dashboard/layout.tsx");
    expect(layout).toMatch(/<WorkspaceLinkGuard[\s\S]*pending=\{<DashboardSectionLoading \/>\}[\s\S]*\{children\}[\s\S]*<\/WorkspaceLinkGuard>/);
  });

  it("compares with the active workspace read for THIS navigation, not the kept layout's copy", () => {
    const guard = code(join(WEB, "components/app/organization/workspace-link-guard.tsx"));
    // The layout survives client navigation: the guard re-reads per navigation.
    expect(guard).toContain("readActiveWorkspaceIdAction()");
    expect(guard).toContain("}, [navigation, activeWorkspaceId]);");
    expect(guard).toContain("workspaceGuardView({ navigation, current, linked, workspaces })");
    expect(guard).not.toContain("linkedWorkspaceState(linkedWorkspaceOf(params), workspaces, activeWorkspaceId)");
    // The read goes through the ONE resolver.
    expect(read("lib/company/active-workspace-read-action.ts")).toContain("await getWorkspaceContext()");
  });

  it("pages that answer the param themselves are skipped, so the notice never shows twice", () => {
    const none = new URLSearchParams();
    expect(pageHandlesWorkspaceParam("/dashboard/account", none)).toBe(true);
    expect(pageHandlesWorkspaceParam("/dashboard/inbox", none)).toBe(true);
    expect(pageHandlesWorkspaceParam("/dashboard/company/people/abc", none)).toBe(true);
    expect(pageHandlesWorkspaceParam("/dashboard/company/people", new URLSearchParams("review=off"))).toBe(true);
    expect(pageHandlesWorkspaceParam("/dashboard/company/people", new URLSearchParams("view=team"))).toBe(false);
    expect(pageHandlesWorkspaceParam("/dashboard/company/scouting", new URLSearchParams("offerNotice=team"))).toBe(true);
    expect(pageHandlesWorkspaceParam("/dashboard/absences", none)).toBe(false);
  });

  it("every page that reads `org` / `organization` / `outside` itself is on that list", () => {
    const pages = SOURCES.filter((f) => /app[\\/]\[locale\][\\/]dashboard[\\/].*page\.tsx$/.test(f));
    const reading = pages.filter((f) => /\b(sp|filters|params)\??\.(org|organization|outside)\b|\b(org|organization|outside)\?: string/.test(readFileSync(f, "utf8"))
      || /const \{[^}]*\b(org|outside)\b[^}]*\} = await searchParams/.test(readFileSync(f, "utf8")));
    const unhandled = reading
      .map((f) => "/" + rel(f).replace(/^app\/\[locale\]\//, "").replace(/\/page\.tsx$/, ""))
      .map((p) => p.replace(/\/\[[^\]]+\]/g, "/x"))
      .filter((p) => {
        const everyMode = new URLSearchParams("review=off&offerNotice=team&interestNotice=x&orgDocument=x");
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
    // The opening brief's review door opens THIS organization's inbox.
    expect(workspaceLinkHref("/dashboard/inbox", ORG)).toBe(`/dashboard/inbox?org=${ORG}`);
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
    const recovery = page.indexOf("workspaceGovernsOrganization(recoveryWorkspace, requestedOrg)");
    const gate = page.indexOf('await requireRoleOrRedirect(locale, "company")');
    expect(recovery).toBeGreaterThan(-1);
    expect(gate).toBeGreaterThan(recovery);
    expect(page).toContain("await linkedWorkspaceNotice(requestedOrg)");
  });

  it("the layout lets only the recovery paths through, for someone who governs some organization", () => {
    expect([...ORG_LINK_RECOVERY_PATHS]).toEqual(["/dashboard/company/scouting"]);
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
    expect(recover("/dashboard/company/history", `?org=${ORG}`)).toBeNull();
    expect(recover("/dashboard/company/people/abc", `?org=${ORG}`)).toBeNull();
    expect(recover("/dashboard/company/people", `?org=${ORG}&review=off`)).toBeNull();
    expect(recover("/dashboard/company/partners", `?org=${ORG}&offerNotice=team`)).toBeNull();
    // Scouting answers its notices itself, before its gate.
    expect(recover("/dashboard/company/scouting", `?org=${ORG}&offerNotice=team`)).toBe(ORG);
  });

  it("the middleware carries the query verbatim; the layout and every guarded page share the one rule", () => {
    const mw = code(join(WEB, "middleware.ts"));
    expect(mw).toContain("headers.set(DASHBOARD_SEARCH_HEADER, request.nextUrl.search);");
    expect(mw).not.toContain("orgLinkRecoveryOrganization");
    const helper = code(join(WEB, "lib/auth/org-link-recovery-request.ts"));
    expect(helper).toContain('import "server-only"');
    expect(helper).toContain("orgLinkRecoveryOrganization({ path, search, workspace: await getWorkspaceContext() }) !== null");
    // The page gate is unchanged: no recovery option reaches it (server actions call it too).
    expect(code(join(WEB, "lib/auth/require-role.ts"))).not.toContain("orgLinkRecovery");
  });

  it("every company page the guard covers renders NOTHING before its unchanged role gate", () => {
    const pages = SOURCES.filter((f) => /app[\\/]\[locale\][\\/]dashboard[\\/]company[\\/].*page\.tsx$|app[\\/]\[locale\][\\/]dashboard[\\/]company[\\/]page\.tsx$/.test(f));
    expect(pages.length).toBeGreaterThanOrEqual(10);
    for (const file of pages) {
      const src = code(file);
      const path = "/" + rel(file).replace(/^app\/\[locale\]\//, "").replace(/\/page\.tsx$/, "").replace(/\/\[[^\]]+\]/g, "/x");
      // Pages the guard never covers (they answer `org` themselves) and scouting (own pre-gate recovery).
      if (path === "/dashboard/company/scouting" || pageHandlesWorkspaceParam(path, new URLSearchParams())) {
        expect(src, path).not.toContain("companyLinkAwaitsWorkspaceSwitch()");
        continue;
      }
      const recovery = src.indexOf("if (await companyLinkAwaitsWorkspaceSwitch()) return null;");
      const gate = src.indexOf('requireRoleOrRedirect(locale, "company")');
      expect(recovery, path).toBeGreaterThan(-1);
      expect(gate, path).toBeGreaterThan(recovery);
      // Nothing is read before the recovery answer.
      expect(src.slice(0, recovery), path).not.toMatch(/await (resolveEmployerCompanyContext|getAccessibleCompanyById|createClient)\(/);
    }
  });
});

describe("producers bind the workspace their count was read in", () => {
  it("the employer opening brief: no bare link chip; the learner invite names its institution", () => {
    const src = read("lib/conversation/opening-brief.ts");
    const employer = src.slice(src.indexOf("export async function loadEmployerOpeningBrief"));
    // Bare doors: bookings (entity-bound), the review inbox and pending
    // absences — each counted across organizations, as the destination's
    // default view lists them (round 3).
    expect([...employer.matchAll(/addChip\("link:([^"]+)"/g)].map((m) => m[1]))
      .toEqual(["/dashboard/bookings", "/dashboard/inbox", "/dashboard/absences"]);
    expect(employer).not.toContain('addLink("link:/dashboard/inbox"');
    // The inbox default view keeps every reviewable entry, whichever organization.
    expect(inboxKeepsEntry({}, ORG)).toBe(true);
    expect(inboxKeepsEntry({}, OTHER)).toBe(true);
    expect(employer).toContain("addChip(`link:${workspaceLinkHref(chipId.slice(5), linkWorkspaceId)}`, label)");
    expect(employer).toContain("addChip(`link:${learnerInviteHref(ws.organizationId)}`");
  });

  it("a chat link chip binds only an organization destination", () => {
    const chat = read("components/app/conversation/chat/conversation-chat.tsx");
    expect(chat).toContain("router.push(workspaceLinkHref(chip.id.slice(5), expectedWorkspaceId)");
    expect(chat).not.toMatch(/router\.push\(chip\.id\.slice\(5\)/);
    expect(chat).not.toMatch(/router\.push\(workspaceHref\(/);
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
    ]) {
      expect(isOrganizationScopedDestination(personal), personal).toBe(false);
      expect(workspaceLinkHref(personal, ORG), personal).toBe(personal);
    }
    for (const scoped of [
      "/dashboard/absences",
      "/dashboard/inbox",
      "/dashboard/inbox/quick",
      "/dashboard/learning",
      "/dashboard/communication",
      "/dashboard/company/people#people-import-section",
      "/dashboard/company",
      "/dashboard/projects/abc",
      "/dashboard/planning?section=timesheets",
      "/dashboard/network?invite=1&type=join_as_employee",
    ]) {
      expect(isOrganizationScopedDestination(scoped), scoped).toBe(true);
      expect(workspaceLinkHref(scoped, ORG), scoped).toBe(workspaceHref(scoped, ORG));
    }
    expect(workspaceLinkHref("/dashboard/absences", "personal")).toBe("/dashboard/absences");
    // The opening brief uses the SAME binding, and every door it binds is the organization's.
    const brief = read("lib/conversation/opening-brief.ts");
    const doors = [...brief.matchAll(/addLink\("link:([^"]+)"/g)].map((m) => m[1]!);
    expect(doors.length).toBeGreaterThan(0);
    for (const door of doors) expect(isOrganizationScopedDestination(door), door).toBe(true);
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

  it("the organization's today decisions name it", () => {
    const zero = { absences: 2, clientReview: 0, reviewOff: 0, conflicts: 0, invitations: 0, claims: 0 };
    expect(todayViewDecisions(zero, ORG).items[0]?.href).toBe(`/dashboard/absences?view=pending&org=${ORG}#pending-absence-reviews`);
    expect(todayViewDecisions(zero).items[0]?.href).toBe("/dashboard/absences?view=pending#pending-absence-reviews");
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
    expect(scope).toContain('params.set("organization", organizationId)');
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
