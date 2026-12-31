import { readFileSync } from "node:fs";
import { join } from "node:path";

import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * PR #4014 round 15:
 *  1. a person card read through another organization's history READ grant
 *     (`load.readOnly`) has the grant's scope: no profile link, no photos,
 *     documents or fit, and its period links keep `org`;
 *  2. review authority is the review RPC's rule: a governance MEMBER who also
 *     manages by engagement may review (`engagementManages`);
 *  3. `/dashboard/projects?org=A` lists and counts A's projects only;
 *  4. a page that reads `org` itself answers a repeated `org` with
 *     "unavailable" before any read (and the institution export refuses it);
 *  5. quick review's "Detailed review" keeps the organization;
 *  6. a scoped calendar keeps `org` on every in-calendar link;
 *  7. the assignment read is narrowed to the organization in the query, and
 *     a capped one says "may be incomplete";
 *  8. a failed company lookup / work-plan read marks its source error.
 */

vi.mock("server-only", () => ({}));

const A = "0a1b2c3d-0000-4000-8000-00000000000a";
const B = "0a1b2c3d-0000-4000-8000-00000000000b";

vi.mock("@/lib/navigation/workspace-notice-labels", () => ({
  workspaceNoticeLabels: async () => ({ changed: "changed", unavailable: "unavailable", open: "open", opening: "opening", error: "error", home: "home" }),
}));
vi.mock("@/components/app/organization/workspace-changed-notice", () => ({
  WorkspaceChangedNotice: (props: { state: string; organizationId?: string; testId?: string }) =>
    createElement("p", { "data-notice": props.state, "data-org": props.organizationId ?? "", "data-testid": props.testId ?? "" }),
}));
vi.mock("@/lib/company/active-organization", () => ({
  getWorkspaceContext: async () => ({ activeWorkspaceId: A, membershipsComplete: true, workspaces: [] }),
}));

import { reviewAuthorityForWorkspace } from "@/lib/company/organization-authority";
import { reviewOrganizationAccess } from "@/lib/journal/review-scope";
import { keepWorkspaceParam, pageWorkspaceParam, workspaceHref } from "@/lib/navigation/workspace-href";
import { repeatedWorkspaceParamNotice } from "@/lib/navigation/workspace-link-gate";
import { planningItemsKeepWorkspace, planningSourcesIncomplete } from "@/lib/planning/planning-model";

const WEB = join(__dirname, "..", "..");
const read = (...p: string[]) => readFileSync(join(WEB, ...p), "utf8");
const html = (el: unknown) => (el ? renderToStaticMarkup(el as ReactElement) : null);

describe("1. a grant-read person card stays inside the grant's scope", () => {
  const src = read("app", "[locale]", "dashboard", "company", "people", "[personId]", "page.tsx");
  it("a read-only load is grant-scoped whichever access opened the page", () => {
    expect(src).toMatch(/const grantScoped = readGrant \|\| \(load\.kind === "ready" && load\.readOnly === true\);/);
  });
  it("no profile link, photos or documents in grant scope", () => {
    expect(src).toMatch(/person\.linkedWorkerId && !grantScoped \?/);
    expect(src).toMatch(/\{grantScoped \? null : \(\s*<EvidenceMediaStrip/);
    expect(src).toMatch(/\{grantScoped \? null : person\.linkedWorkerId \?/);
    expect(src).not.toMatch(/linkedWorkerId && !readGrant/);
  });
  it("the way back is the granted organization's history", () => {
    expect(src).toMatch(/\(grantScoped\s*\?\s*`\/dashboard\/company\/history/);
  });
  it("the profile block hides the fit and keeps `org` on period links in grant scope", () => {
    expect(src).toMatch(/grantOrganizationId=\{grantScoped \? load\.organizationId : null\}/);
    const block = read("components", "app", "organization", "historical-person-profile.tsx");
    expect(block).toMatch(/\{grantOrganizationId \? null : \(\s*<Card compact className="flex flex-col gap-3" data-testid="company-person-fit">/);
    // Round 16: the card's organization for every reader, the grant's as fallback.
    expect(block).toMatch(/workspaceHref\(`\/dashboard\/company\/people\/\$\{personId\}\?period=\$\{key\}#work-intelligence`, organizationId \?\? grantOrganizationId\)/);
  });
});

describe("2. review authority follows the review RPC (governance OR managing engagement)", () => {
  const member = { id: A, kind: "organization" as const, relationship: "other" as const, governanceRole: "member" };
  it("a plain member is refused", () => {
    expect(reviewAuthorityForWorkspace(member)).toBe(false);
    expect(reviewOrganizationAccess(A, { workspaces: [member], activeWorkspaceId: A, membershipsComplete: true }))
      .toEqual({ kind: "no-review-access" });
  });
  it("a member who ALSO manages by engagement reviews", () => {
    const both = { ...member, engagementManages: true };
    expect(reviewAuthorityForWorkspace(both)).toBe(true);
    expect(reviewOrganizationAccess(A, { workspaces: [both], activeWorkspaceId: A, membershipsComplete: true }))
      .toEqual({ kind: "active" });
    expect(reviewOrganizationAccess(A, { workspaces: [both], activeWorkspaceId: B, membershipsComplete: true }))
      .toEqual({ kind: "changed", organizationId: A });
  });
  it("governance managers and engagement-only managers keep reviewing; an employee does not", () => {
    expect(reviewAuthorityForWorkspace({ kind: "organization", relationship: "manager", governanceRole: "manager" })).toBe(true);
    expect(reviewAuthorityForWorkspace({ kind: "organization", relationship: "manager" })).toBe(true);
    expect(reviewAuthorityForWorkspace({ kind: "organization", relationship: "employee" })).toBe(false);
    expect(reviewAuthorityForWorkspace({ kind: "personal", engagementManages: true })).toBe(false);
  });
  it("the resolver keeps a managing engagement on the deduplicated row", () => {
    const src = read("lib", "company", "active-organization.ts");
    expect(src).toMatch(/ENGAGEMENT_MANAGING_SLUGS: ReadonlySet<string> = new Set\(\["owner", "manager", "external_manager"\]\)/);
    expect(src).toMatch(/engagementManaged\.has\(w\.id\) && w\.engagementManages !== true \? \{ \.\.\.w, engagementManages: true \} : w/);
  });
});

describe("3. `/dashboard/projects?org=A` lists and counts A's projects only", () => {
  it("the page passes the named scope to the list and the count", () => {
    const src = read("app", "[locale]", "dashboard", "projects", "page.tsx");
    expect(src).toMatch(/const readScope = await linkedReadScopeOf\(searchParams\);/);
    expect(src).toMatch(/listProjectMap\(\{ activePage, finishedPage, organizationId: readScope \}\)/);
    expect(src).toMatch(/countManagedProjects\(\{ organizationId: readScope \}\)/);
    // A report figure's own list and count keep the same scope.
    expect(src).toMatch(/listProjectMap\(\{ view: statusFilter, activePage: pageIndex, organizationId: readScope \}\)/);
    expect(src).toMatch(/countManagedProjectView\(statusFilter, readScope\)/);
  });
  it("the switch and the pages open the set their counts read (round 17)", () => {
    const src = read("app", "[locale]", "dashboard", "projects", "page.tsx");
    // A bare (account-wide) list must not narrow to the active organization
    // on its archive switch or its pages: the scope is `readScope`, not `currentOrg`.
    expect(src).toContain('keepWorkspaceParam("/dashboard/projects", readScope)');
    expect(src).toContain('keepWorkspaceParam("/dashboard/projects?archived=1" as "/dashboard", readScope)');
    expect(src).toContain("const activePage = showArchived || statusFilter !== null ? 0 : pageIndex");
    expect(src).toContain("const finishedPage = showArchived ? pageIndex : 0");
    expect(src).toContain("const pageHref = (page: number) => projectListHref({ ...sp, page }, readScope)");
    const address = read("lib", "projects", "project-list-address.ts");
    expect(address).toMatch(/return keepWorkspaceParam\(`\/dashboard\/projects[^\n]+`, scope\);/);
    expect(src).toContain("href={pageHref(pageIndex)}");
    expect(src).toContain("href={pageHref(pageIndex + 2)}");
    expect(src).not.toMatch(/keepWorkspaceParam\([^)]*\/dashboard\/projects[?"`][^)]*currentOrg\)/);
    // Behaviour: no scope keeps the link bare; a named scope keeps it.
    expect(keepWorkspaceParam("/dashboard/projects?archived=1", null)).toBe("/dashboard/projects?archived=1");
    for (const path of ["/dashboard/projects?page=2", "/dashboard/projects?archived=1&page=2"]) {
      expect(keepWorkspaceParam(path, null)).toBe(path);
      expect(keepWorkspaceParam(path, A)).toBe(path + "&org=" + A);
    }
  });
  it("the project map's two links keep the explicitly selected organization (round 18)", () => {
    const page = read("app", "[locale]", "dashboard", "projects", "page.tsx");
    expect(page).toMatch(/<ProjectMap[\s\S]{0,200}workspace=\{readScope\}/);
    const map = read("components", "app", "arena", "project-map.tsx");
    expect(map).toContain("href={carryProjectListBack(keepWorkspaceParam(`/${locale}/dashboard/projects/${p.id}`, workspace), listBack)}");
    expect(map).toContain("href={keepWorkspaceParam(`/${locale}/dashboard/projects/${p.id}/operations`, workspace)}");
    expect(map).toMatch(/workspace = null,/);
    // Explicit A → both destinations name A, whatever is active later
    // (a switch to B in another tab cannot reopen A's project for B).
    const A = "11111111-1111-4111-8111-111111111111";
    const detail = new URL(keepWorkspaceParam("/lt/dashboard/projects/p1", A), "https://x.test");
    expect(detail.pathname).toBe("/lt/dashboard/projects/p1");
    expect(detail.searchParams.getAll("org")).toEqual([A]);
    const ops = new URL(keepWorkspaceParam("/lt/dashboard/projects/p1/operations", A), "https://x.test");
    expect(ops.pathname).toBe("/lt/dashboard/projects/p1/operations");
    expect(ops.searchParams.getAll("org")).toEqual([A]);
    // No selected organization (account-wide A+B list): both stay unbound.
    expect(keepWorkspaceParam("/lt/dashboard/projects/p1", null)).toBe("/lt/dashboard/projects/p1");
    expect(keepWorkspaceParam("/lt/dashboard/projects/p1/operations", null)).toBe("/lt/dashboard/projects/p1/operations");
  });
  it("both reads filter by organization in the query", () => {
    const src = read("lib", "projects", "projects.ts");
    expect(src).toMatch(/if \(opts\.organizationId\) q = q\.eq\("organization_id", opts\.organizationId\);/);
    expect(src).toMatch(/const q = opts\.organizationId \? all\.eq\("organization_id", opts\.organizationId\) : all;/);
  });
});

describe("4. a page that reads `org` itself refuses a repeated one", () => {
  it("the page parse: none / one / invalid (arrays from Next searchParams)", () => {
    expect(pageWorkspaceParam({})).toEqual({ kind: "none" });
    expect(pageWorkspaceParam({ org: A.toUpperCase() })).toEqual({ kind: "one", id: A });
    expect(pageWorkspaceParam({ org: [A] })).toEqual({ kind: "one", id: A });
    expect(pageWorkspaceParam({ org: [A, B] })).toEqual({ kind: "invalid" });
    expect(pageWorkspaceParam({ org: [A, ""] })).toEqual({ kind: "invalid" });
    expect(pageWorkspaceParam({ organization: [A, B] }, ["org", "organization"])).toEqual({ kind: "invalid" });
    expect(pageWorkspaceParam({ organization: A }, ["org", "organization"])).toEqual({ kind: "one", id: A });
    expect(pageWorkspaceParam({ outside: [A, B] })).toEqual({ kind: "none" });
  });
  it("renders \"unavailable\" for a repeated value, nothing otherwise", async () => {
    expect(html(await repeatedWorkspaceParamNotice(Promise.resolve({ org: [A, B] })))).toContain('data-notice="unavailable"');
    expect(await repeatedWorkspaceParamNotice(Promise.resolve({ org: A }))).toBeNull();
    expect(await repeatedWorkspaceParamNotice(undefined)).toBeNull();
  });
  const PAGES: readonly (readonly string[])[] = [
    ["account", "page.tsx"],
    ["network", "page.tsx"],
    ["learning", "page.tsx"],
    ["start", "company", "page.tsx"],
    ["inbox", "page.tsx"],
    ["inbox", "quick", "page.tsx"],
    ["inbox", "report", "page.tsx"],
    ["company", "history", "page.tsx"],
    ["company", "people", "page.tsx"],
    ["company", "people", "[personId]", "page.tsx"],
    ["company", "partners", "page.tsx"],
    ["company", "scouting", "page.tsx"],
    ["company", "education", "page.tsx"],
    ["documents", "page.tsx"],
  ];
  it.each(PAGES)("%s… answers a repeated `org` first", (...path) => {
    const src = read("app", "[locale]", "dashboard", ...path);
    const at = src.indexOf("await repeatedWorkspaceParamNotice(searchParams");
    expect(at).toBeGreaterThan(-1);
    expect(src).toMatch(/if \(repeatedOrg\) return repeatedOrg;/);
    // Before the page's own `org` read and any data read.
    const body = src.indexOf("export default");
    expect(at).toBeGreaterThan(body);
    const rest = src.slice(body);
    const firstRead = rest.search(/createClient\(\)|getWorkspaceContext\(\)|requireCompanyOrHistoryGrant\(|workspaceLinkGate\(/);
    if (firstRead !== -1) expect(at - body).toBeLessThan(firstRead);
  });
  it("every self-handled page is covered", () => {
    const href = read("lib", "navigation", "workspace-href.ts");
    const keys = [...href.matchAll(/^\s+"(\/dashboard[^"]*)":/gm)].map((m) => m[1]);
    for (const key of keys) {
      const segments = key.replace(/^\/dashboard\/?/, "").split("/").filter(Boolean);
      expect(PAGES.some((p) => p.slice(0, -1).join("/") === segments.join("/"))).toBe(true);
    }
  });
  it("the inbox reads `org` and `outside`; quick review and People also `organization`", () => {
    expect(read("app", "[locale]", "dashboard", "inbox", "page.tsx")).toMatch(/repeatedWorkspaceParamNotice\(searchParams, \["org", "outside"\]\)/);
    expect(read("app", "[locale]", "dashboard", "inbox", "quick", "page.tsx")).toMatch(/repeatedWorkspaceParamNotice\(searchParams, \["org", "organization"\]\)/);
    expect(read("app", "[locale]", "dashboard", "company", "people", "page.tsx")).toMatch(/repeatedWorkspaceParamNotice\(searchParams, \["org", "organization"\]\)/);
  });
  it("the institution report export takes `org` only when given once", () => {
    const src = read("app", "[locale]", "dashboard", "company", "institution-report", "export", "route.ts");
    expect(src).toMatch(/searchParams\.getAll\("org"\)/);
    expect(src).toMatch(/named\.length === 1 \? normalizeWorkspaceParam\(named\[0\]\) \?\? "" : ""/);
    expect(src).not.toMatch(/searchParams\.get\("org"\)/);
  });
});

describe("5. quick review's detailed link keeps the organization", () => {
  it("binds `/dashboard/inbox` to the named organization", () => {
    const src = read("app", "[locale]", "dashboard", "inbox", "quick", "page.tsx");
    expect(src).toMatch(/typeof named === "string" && named !== "" \? workspaceHref\("\/dashboard\/inbox", named\) : "\/dashboard\/inbox"/);
    expect(workspaceHref("/dashboard/inbox", A)).toBe(`/dashboard/inbox?org=${A}`);
  });
});

describe("6. a scoped calendar keeps `org` on every in-calendar link", () => {
  const items = [
    { id: "plan:1", href: "/dashboard/planning?view=day&date=2026-12-07&focus=plan:1" },
    { id: "project:1", href: "/dashboard/projects/p1" },
    { id: "plan:2", href: "/dashboard/company/planning#work-plan-2" },
    { id: "booking:1", href: "/dashboard/bookings" },
    { id: "journal:1", href: "/dashboard/journal?editing=j#journal-composer" },
  ];
  it("organization destinations carry `org`; personal ones stay bare", () => {
    const bound = planningItemsKeepWorkspace(items, A);
    expect(bound[0]!.href).toBe(`/dashboard/planning?view=day&date=2026-12-07&focus=plan%3A1&org=${A}`);
    expect(bound[1]!.href).toBe(`/dashboard/projects/p1?org=${A}`);
    expect(bound[2]!.href).toBe(`/dashboard/company/planning?org=${A}#work-plan-2`);
    expect(bound[3]!.href).toBe("/dashboard/bookings");
    expect(bound[4]!.href).toBe("/dashboard/journal?editing=j#journal-composer");
  });
  it("no `org` → items unchanged", () => {
    expect(planningItemsKeepWorkspace(items, null)).toBe(items);
  });
  it("the page binds the read items before any view uses them", () => {
    const src = read("app", "[locale]", "dashboard", "planning", "page.tsx");
    expect(src).toMatch(/items: planningItemsKeepWorkspace\(planningRead\.items, currentOrg\)/);
  });
});

describe("7. assignments are narrowed to the organization in the query", () => {
  const src = read("lib", "planning", "planning.ts");
  it("an inner join on the project's organization when scoped", () => {
    expect(src).toMatch(/scopedOrganizationId \? "project_id, status, projects!inner\(organization_id\)" : "project_id, status"/);
    expect(src).toMatch(/assignBase\.eq\("projects\.organization_id", scopedOrganizationId\)/);
  });
  it("a capped assignment read says \"may be incomplete\"", () => {
    expect(src).toMatch(/const assignmentsAtCap = \(\(assignRes\.data \?\? \[\]\) as unknown\[\]\)\.length >= PLANNING_PROJECT_READ_LIMIT;/);
    expect(src).toMatch(/assignmentsAtCap && state\.status === "ok" \? \{ status: "ok", count: items\.length, mayBeCut: true \} : state/);
  });
});

describe("8. a failed lookup or work-plan read is an error, never silence", () => {
  it("finance: an unknown company lookup marks the source error", () => {
    const src = read("lib", "planning", "planning.ts");
    expect(src).toMatch(/companyLookupFailed = employer\.kind === "unavailable" && COMPANY_LOOKUP_UNKNOWN\.has\(employer\.reason\);/);
    expect(src).toMatch(/result\.error \|\| companyLookupFailed\s*\? \{ status: "error"/);
    expect(src).toMatch(/new Set\(\["error", "needs-migration", "ambiguous-binding"\]\)/);
  });
  it("work plan: a failed read is flagged and the calendar source is error", () => {
    const src = read("lib", "planning", "work-plan.ts");
    expect(src).toMatch(/return \{ applied: true, entries: \[\], shiftPatterns, readFailed: true \};/);
    expect(src).toMatch(/if \(result\.readFailed\) return \{ state: \{ status: "error", count: 0 \}, items: \[\] \};/);
    const section = read("components", "app", "work-plan-section.tsx");
    expect(section).toMatch(/entries\.readFailed \?/);
  });
  it("an errored plan source suppresses the empty state and is said", () => {
    const ok = { status: "ok" as const, count: 0 };
    expect(planningSourcesIncomplete({ booking: ok, plan: { status: "error" as const, count: 0 } })).toBe(true);
    const page = read("app", "[locale]", "dashboard", "planning", "page.tsx");
    expect(page).toMatch(/sources\.plan\.status === "error"/);
    expect(page).toMatch(/sourceNotes\.planError/);
  });
  it("every locale carries the plan source note", () => {
    for (const locale of ["da", "de", "en", "et", "lt", "lv", "nl", "no", "pl", "ru", "sv", "uk"]) {
      const messages = JSON.parse(read("messages", `${locale}.json`)) as { planning: { sourceNotes: Record<string, string> } };
      expect(messages.planning.sourceNotes.planError, locale).toMatch(/\S/);
    }
  });
});

beforeEach(() => {
  vi.clearAllMocks();
});
