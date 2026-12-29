import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * PR #4014 round 16:
 *  1. Quick Review decides review authority with the detailed inbox's ONE
 *     check (`reviewOrganizationAccess` → `reviewAuthorityForWorkspace`), so
 *     an authorized governance reviewer is not refused;
 *  2. a worker's `/dashboard/projects?org=A` lists A's projects only;
 *  3. a work-plan read that hit its row cap is `mayBeCut`, never "every plan";
 *  4. a person card's period links keep the card's `org` for every reader.
 */

import { reviewOrganizationAccess } from "@/lib/journal/review-scope";
import { rowsInLinkedWorkspace, workspaceHref } from "@/lib/navigation/workspace-href";
import { planningSourcesIncomplete } from "@/lib/planning/planning-model";

const A = "0a1b2c3d-0000-4000-8000-00000000000a";
const B = "0a1b2c3d-0000-4000-8000-00000000000b";
const WEB = join(__dirname, "..", "..");
const read = (...p: string[]) => readFileSync(join(WEB, ...p), "utf8");

describe("1. Quick Review uses the detailed inbox's review authority", () => {
  const src = read("app", "[locale]", "dashboard", "inbox", "quick", "page.tsx");
  it("runs reviewOrganizationAccess on the workspace context, not an engagement-only read", () => {
    expect(src).toMatch(/const access = reviewOrganizationAccess\(named, await getWorkspaceContext\(\)\);/);
    expect(src).toMatch(/if \(access\.kind === "no-review-access"\)/);
    expect(src).not.toMatch(/readerReviewsOrganization/);
  });
  it("a governance admin with no engagement reviews; a plain member does not", () => {
    const admin = { id: A, kind: "organization" as const, relationship: "other" as const, governanceRole: "admin" };
    expect(reviewOrganizationAccess(A, { workspaces: [admin], activeWorkspaceId: A, membershipsComplete: true }))
      .toEqual({ kind: "active" });
    const member = { ...admin, governanceRole: "member" };
    expect(reviewOrganizationAccess(A, { workspaces: [member], activeWorkspaceId: A, membershipsComplete: true }))
      .toEqual({ kind: "no-review-access" });
  });
});

describe("2. an org-scoped worker project list shows that organization only", () => {
  const rows = [
    { projectId: "p1", organizationId: A },
    { projectId: "p2", organizationId: B },
    { projectId: "p3", organizationId: null },
    { projectId: "p4" },
  ];
  it("`org=A` keeps A's projects (case-insensitive), never another's or an unattributed one", () => {
    expect(rowsInLinkedWorkspace(rows, A).map((r) => r.projectId)).toEqual(["p1"]);
    expect(rowsInLinkedWorkspace(rows, A.toUpperCase()).map((r) => r.projectId)).toEqual(["p1"]);
  });
  it("a bare link keeps every project", () => {
    expect(rowsInLinkedWorkspace(rows, null)).toHaveLength(4);
    expect(rowsInLinkedWorkspace(rows, "")).toHaveLength(4);
  });
  it("the worker branch filters by the page's linked read scope", () => {
    const src = read("app", "[locale]", "dashboard", "projects", "page.tsx");
    expect(src).toContain("const enriched = await workerResponsibilityCards(myProjectsRead.rows, readScope, responsibilities);");
    expect(src).toContain("const myProjects = rowsInLinkedWorkspace(enriched.rows, readScope);");
  });
});

describe("3. a capped work-plan read is not complete", () => {
  const src = read("lib", "planning", "work-plan.ts");
  it("reads one past the cap and marks the result mayBeCut", () => {
    expect(src).toMatch(/\.limit\(WORK_PLAN_READ_LIMIT \+ 1\)/);
    expect(src).toMatch(/const mayBeCut = rows\.length > WORK_PLAN_READ_LIMIT;/);
    expect(src).toMatch(/rows\.slice\(0, WORK_PLAN_READ_LIMIT\)/);
  });
  it("the calendar's plan source carries mayBeCut", () => {
    expect(src).toMatch(/result\.mayBeCut \? \{ status: "ok", count: items\.length, mayBeCut: true \}/);
  });
  it("a cut plan source makes the calendar incomplete (note shown, empty state suppressed)", () => {
    const ok = { status: "ok", count: 0 };
    expect(planningSourcesIncomplete({ booking: ok, plan: { status: "ok", count: 500, mayBeCut: true } })).toBe(true);
    expect(planningSourcesIncomplete({ booking: ok, plan: { status: "ok", count: 3 } })).toBe(false);
  });
});

describe("4. period links keep the card's organization for every reader", () => {
  it("the page passes the card's organization whatever the access", () => {
    const src = read("app", "[locale]", "dashboard", "company", "people", "[personId]", "page.tsx");
    expect(src).toMatch(/organizationId=\{load\.organizationId\} \/>/);
  });
  it("the block binds the period link with workspaceHref", () => {
    const block = read("components", "app", "organization", "historical-person-profile.tsx");
    expect(block).toMatch(/workspaceHref\(`\/dashboard\/company\/people\/\$\{personId\}\?period=\$\{key\}#work-intelligence`, organizationId \?\? grantOrganizationId\)/);
  });
  it("the bound link keeps the period and the anchor", () => {
    expect(workspaceHref("/dashboard/company/people/x?period=2026-11#work-intelligence", A))
      .toBe(`/dashboard/company/people/x?period=2026-11&org=${A}#work-intelligence`);
  });
});
