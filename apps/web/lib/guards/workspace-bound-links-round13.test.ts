import { readFileSync } from "node:fs";
import { join } from "node:path";

import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * PR #4014 round 13:
 *  1. an import target whose organization the caller cannot read is refused
 *     (a place hidden by RLS is never attached);
 *  2. finance items keep their company and project, and a scoped calendar
 *     drops another organization's;
 *  3. a scoped calendar narrows the project reads IN the query and says so
 *     when the row cap was hit;
 *  4. the timesheets link is never bound to the calendar's `org` (timesheets
 *     are the person's, across organizations);
 *  5. a workspace id from a URL or a form is parsed once — an uppercase UUID
 *     is the same organization everywhere it is compared;
 *  6. a read grant counts for a linked organization only when it is a grant
 *     to THAT organization; otherwise the recovery switch;
 *  7. the person card of another governed organization renders only the
 *     "workspace changed" notice;
 *  8. account-wide answers (connection invites, the agency chat hub) name no
 *     workspace.
 */

vi.mock("server-only", () => ({}));

const A = "0a1b2c3d-0000-4000-8000-00000000000a";
const B = "0a1b2c3d-0000-4000-8000-00000000000b";
const C = "0a1b2c3d-0000-4000-8000-00000000000c";

const state = vi.hoisted(() => ({
  active: "",
  roles: [] as string[],
  grants: [] as { organization_id: string; organization_name: string | null; expires_at: string }[],
  workspaces: [] as { id: string; kind: string; name: string; accentIndex: number; relationship?: string }[],
  personLoad: { kind: "not-found" } as Record<string, unknown>,
}));

vi.mock("@/lib/company/active-organization", () => ({
  getWorkspaceContext: async () => ({
    activeWorkspaceId: state.active,
    membershipsComplete: true,
    workspaces: state.workspaces,
  }),
}));
vi.mock("next-intl/server", () => ({
  setRequestLocale: () => undefined,
  getLocale: async () => "lt",
  getTranslations: async () => (key: string) => key,
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
    rpc: async () => ({ data: state.grants, error: null }),
  }),
}));
vi.mock("@/lib/organization-evidence/evidence-store", () => ({ untypedClient: (c: unknown) => c }));
vi.mock("@/lib/auth/profile-roles", () => ({ readActiveRoleRows: async () => state.roles.map((role) => ({ role })) }));
vi.mock("@/lib/auth/require-role", () => ({
  requireRoleOrRedirect: async (locale: string, role: string) => {
    if (state.roles.includes(role)) return "u1";
    throw new Error(`NEXT_REDIRECT:/${locale}/dashboard?notice=needs_${role}_role`);
  },
}));
vi.mock("@/lib/navigation/workspace-notice-labels", () => ({
  workspaceNoticeLabels: async () => ({ changed: "changed", unavailable: "unavailable", open: "open", opening: "opening", error: "error", home: "home" }),
}));
vi.mock("@/components/app/organization/workspace-changed-notice", () => ({
  WorkspaceChangedNotice: (props: { state: string; organizationId?: string }) =>
    createElement("p", { "data-notice": props.state, "data-org": props.organizationId ?? "" }),
}));
const stub = vi.hoisted(() => (name: string) => () => `[stub:${name}]`);
vi.mock("@/lib/i18n/navigation", () => ({ Link: (p: { href: string; children?: unknown }) => createElement("a", { href: p.href }, p.children as never) }));
vi.mock("@/components/app/premium/page-title", () => ({ PageTitle: stub("title") }));
vi.mock("@/lib/navigation/dashboard-metadata", () => ({ dashboardPageMetadata: () => async () => ({}) }));
vi.mock("@/components/ui/Card", () => ({ Card: (p: { children?: unknown }) => createElement("div", null, p.children as never) }));
vi.mock("@/components/app/semantic-icon", () => ({ SemanticIcon: () => null }));
vi.mock("@/components/app/people/person-imported-history", () => ({ PersonImportedHistory: stub("records") }));
vi.mock("@/components/app/organization/cv-comparison", () => ({ CvComparison: stub("cv") }));
vi.mock("@/components/app/organization/person-history-summary", () => ({ PersonHistorySummaryBlock: stub("summary") }));
vi.mock("@/components/app/evidence-media-strip", () => ({ EvidenceMediaStrip: stub("media") }));
vi.mock("@/components/app/linked-documents", () => ({ LinkedDocuments: stub("documents") }));
vi.mock("@/components/app/organization/historical-person-profile", () => ({ HistoricalPersonProfileBlock: stub("profile") }));
vi.mock("@/lib/organization-evidence/company-person-read", () => ({
  loadCompanyPerson: async () => state.personLoad,
}));

import CompanyPersonHistoryPage from "@/app/[locale]/dashboard/company/people/[personId]/page";
import { importTargetVerdict, readImportTargetOwners } from "@/lib/organization-evidence/import-target-workspace";
import {
  projectFinanceItem,
  scopePlanningToOrganization,
  projectIdsWithoutOrganization,
  type PlanningItem,
} from "@/lib/planning/planning-model";
import { normalizeWorkspaceParam, workspaceParamOf } from "@/lib/navigation/workspace-href";
import { displayedWorkspaceOf } from "@/lib/company/stale-workspace";
import { isStaleWorkspaceContext } from "@/lib/conversation/dispatch-core";
import { inboxKeepsEntry, reviewOrganizationAccess } from "@/lib/journal/review-scope";
import { requireCompanyOrHistoryGrant } from "@/lib/organization-evidence/history-read-access";
import { SPINE_SIGNALS, buildSpineNotifications, type SpineCounts } from "@/lib/notifications/spine-signals";

const WEB = join(__dirname, "..", "..");
const read = (...p: string[]) => readFileSync(join(WEB, ...p), "utf8");

const ws = (id: string, name: string, relationship: string) =>
  ({ id, kind: "organization", name, accentIndex: 0, relationship });

beforeEach(() => {
  state.active = A;
  state.roles = ["company"];
  state.grants = [];
  state.personLoad = { kind: "not-found" };
  state.workspaces = [
    { id: "personal", kind: "personal", name: "", accentIndex: 0 },
    ws(A, "Alpha", "owner"),
    ws(B, "Beta", "manager"),
  ];
});

describe("1. an unreadable import target is refused", () => {
  const fakeCaller = (owners: Record<string, string | null>) => ({
    supabase: {
      from: () => ({
        select: () => ({
          eq: (_c: string, id: string) => ({
            maybeSingle: async () => ({ data: id in owners ? { organization_id: owners[id] } : null, error: null }),
          }),
        }),
      }),
    },
  }) as never;

  it("a place hidden by RLS (no owner read) is `unreadable`, never `ok`", async () => {
    const owners = await readImportTargetOwners(fakeCaller({ s1: A }), { sessionId: "s1", workObjectId: "hidden" });
    expect(owners).toEqual([A, null]);
    expect(importTargetVerdict(A, owners!)).toBe("unreadable");
    expect(importTargetVerdict(A, [null])).toBe("unreadable");
  });

  it("the displayed organization in another case still matches; another organization stays foreign", () => {
    expect(importTargetVerdict(A.toUpperCase(), [A])).toBe("ok");
    expect(importTargetVerdict(A, [A, B])).toBe("foreign");
    expect(importTargetVerdict(null, [null])).toBe("no-workspace");
  });

  it("source: the action refuses an unreadable target before the core runs", () => {
    const actions = read("lib/organization-evidence/import-actions.ts");
    expect(actions).toContain('if (verdict === "unreadable") return { kind: "refused", reason: "not_found" };');
  });
});

const item = (over: Partial<PlanningItem>): PlanningItem => ({
  id: `${over.sourceType}:${over.sourceId}`,
  sourceType: "task",
  sourceId: "x",
  label: null,
  detail: null,
  startDate: null,
  endDate: null,
  status: "open",
  statusKey: "s",
  href: "/dashboard/tasks",
  roleContext: "mine",
  startTime: null,
  duration: null,
  workspace: null,
  project: null,
  place: null,
  counterpart: null,
  organization: null,
  ...over,
});

describe("2. finance items keep their company and project", () => {
  const fin = (id: string, over: Record<string, string | null>) =>
    projectFinanceItem({ id, title: id, status: "issued", dueDate: "2026-12-10", paidAt: null, ...over }, "2026-12-05")!;

  it("the projection carries the ids it was given", () => {
    const f = fin("f1", { projectId: "pa", companyId: "ca", organizationId: A });
    expect(f.projectId).toBe("pa");
    expect(f.companyId).toBe("ca");
    expect(f.organizationId).toBe(A);
    const personal = fin("f2", {});
    expect(personal.projectId).toBeUndefined();
    expect(personal.companyId).toBeUndefined();
  });

  it("A's calendar drops B's company record and a record of B's project; keeps A's and the personal one", () => {
    const items = [
      item({ sourceType: "project", sourceId: "pa", projectId: "pa", organizationId: A }),
      fin("a-company", { companyId: "ca", organizationId: A }),
      fin("b-company", { companyId: "cb", organizationId: null }),
      fin("b-project", { projectId: "pb" }),
      fin("a-project", { projectId: "pa" }),
      fin("personal", {}),
    ];
    expect(projectIdsWithoutOrganization(items)).toEqual(["pb"]);
    const kept = scopePlanningToOrganization(items, A, new Map([["pb", B]])).map((i) => i.sourceId);
    expect(kept).toEqual(["pa", "a-company", "a-project", "personal"]);
  });

  it("the unscoped calendar keeps every record (no filter runs)", () => {
    const planning = read("lib/planning/planning.ts");
    expect(planning).toContain("readFinanceItems(today, scopedOrganization),");
    expect(planning).toContain("listMyFinanceRecords(scopedOrganizationId ? { companyId: scopeCompanyId } : undefined)");
  });
});

describe("3. a scoped calendar narrows its project reads in the query", () => {
  it("source: both project reads filter by the organization before the row cap; a hit cap is said", () => {
    const planning = read("lib/planning/planning.ts");
    expect(planning).toContain('if (scopedOrganizationId) managedQuery = managedQuery.eq("organization_id", scopedOrganizationId);');
    expect(planning).toContain('if (scopedOrganizationId) assignedQuery = assignedQuery.eq("organization_id", scopedOrganizationId);');
    expect(planning).toContain("const managedPromise = readProjectItems(scopedOrganization);");
    expect(planning).toContain("const assignedPromise = readAssignedProjectItems(scopedOrganization);");
    expect(planning).toContain('project: scoped && projectState.mayBeCut === true ? { status: "error", count: 0 } : projectState,');
    // The filter runs before `.limit` in the managed read.
    expect(planning.indexOf("managedQuery = managedQuery.eq")).toBeLessThan(planning.indexOf("const res = await managedQuery"));
  });
});

describe("4. timesheets are the person's: the link names no organization", () => {
  it("source: the calendar's timesheets link is not bound to `org`", () => {
    const page = read("app/[locale]/dashboard/planning/page.tsx");
    expect(page).toContain('href={calendarOrigin ? TIMESHEETS_PATH + "&" + calendarOrigin : TIMESHEETS_PATH}');
    expect(page).not.toContain("keepWorkspaceParam(calendarOrigin ? TIMESHEETS_PATH");
  });
});

describe("5. a workspace id is parsed once (case)", () => {
  const UP = A.toUpperCase();

  it("a UUID is lowercased; a legacy name is only trimmed; empty or repeated is null", () => {
    expect(normalizeWorkspaceParam(` ${UP} `)).toBe(A);
    expect(normalizeWorkspaceParam(" Alpha UAB ")).toBe("Alpha UAB");
    expect(normalizeWorkspaceParam("")).toBeNull();
    expect(normalizeWorkspaceParam([A, B])).toBeNull();
    expect(workspaceParamOf({ org: UP })).toBe(A);
    const form = new FormData();
    form.set("expectedWorkspaceId", UP);
    expect(displayedWorkspaceOf(form)).toBe(A);
  });

  it("an uppercase `?org=` passes the access check AND keeps the organization's entries", () => {
    const workspace = { workspaces: state.workspaces as never, activeWorkspaceId: A, membershipsComplete: true };
    expect(reviewOrganizationAccess(UP, workspace)).toEqual({ kind: "active" });
    expect(inboxKeepsEntry({ org: UP }, A)).toBe(true);
    expect(inboxKeepsEntry({ org: UP }, B)).toBe(false);
    expect(inboxKeepsEntry({ org: UP }, null)).toBe(false);
    expect(inboxKeepsEntry({ outside: UP }, A)).toBe(false);
    expect(inboxKeepsEntry({ outside: UP }, B)).toBe(true);
  });

  it("the stale-screen check compares ids case-insensitively", () => {
    expect(isStaleWorkspaceContext(UP, A)).toBe(false);
    expect(isStaleWorkspaceContext(B, A)).toBe(true);
  });

  it("source: the pages that read `org` themselves use the one parse", () => {
    for (const page of [
      "app/[locale]/dashboard/company/history/page.tsx",
      "app/[locale]/dashboard/company/people/[personId]/page.tsx",
      "app/[locale]/dashboard/start/company/page.tsx",
      "app/[locale]/dashboard/company/institution-report/export/route.ts",
      "app/[locale]/dashboard/inbox/quick/page.tsx",
    ]) expect(read(page), page).toContain("normalizeWorkspaceParam(");
  });
});

describe("6. a grant counts for a linked organization only when it is a grant to it", () => {
  beforeEach(() => {
    state.roles = [];
    state.active = "personal";
  });

  it("an unrelated grant (to C) never outranks the recovery switch for A", async () => {
    state.grants = [{ organization_id: C, organization_name: "Gamma", expires_at: "2099-01-01T00:00:00Z" }];
    expect(await requireCompanyOrHistoryGrant("lt", { linkedOrganization: A })).toBe("recovery");
  });

  it("a grant to the linked organization is the read-only grant", async () => {
    state.grants = [{ organization_id: C, organization_name: "Gamma", expires_at: "2099-01-01T00:00:00Z" }];
    expect(await requireCompanyOrHistoryGrant("lt", { linkedOrganization: C })).toBe("grant");
  });

  it("no link: any live grant opens the read-only pages, as before", async () => {
    state.grants = [{ organization_id: C, organization_name: "Gamma", expires_at: "2099-01-01T00:00:00Z" }];
    expect(await requireCompanyOrHistoryGrant("lt")).toBe("grant");
  });

  it("SECURITY: no grant and no governed link → the unchanged role refusal", async () => {
    await expect(requireCompanyOrHistoryGrant("lt", { linkedOrganization: C })).rejects.toThrow("needs_company_role");
  });
});

describe("7. another governed organization's person card renders only the notice", () => {
  const ready = (organizationId: string, readOnly: boolean) => ({
    kind: "ready",
    organizationId,
    organizationName: "Alpha",
    person: { id: "p1", name: "Jonas", relationshipKind: null, linkState: "unlinked", linkedWorkerId: null },
    records: [],
    truncated: false,
    summary: {},
    signals: {},
    readOnly,
  });
  const renderCard = async (org?: string) =>
    renderToStaticMarkup((await CompanyPersonHistoryPage({
      params: Promise.resolve({ locale: "lt", personId: "p1" }),
      searchParams: Promise.resolve(org ? { org } : {}),
    })) as ReactElement);

  it("A's card reopened while B is active → `open A`, nothing of the record", async () => {
    state.active = B;
    state.personLoad = ready(A, false);
    const html = await renderCard(A);
    expect(html).toContain('data-state="workspace-changed"');
    expect(html).toContain(`data-notice="changed" data-org="${A}"`);
    expect(html).not.toContain("[stub:");
    expect(html).not.toContain("Jonas");
  });

  it("the active organization's card renders", async () => {
    state.active = A;
    state.personLoad = ready(A, false);
    const html = await renderCard(A.toUpperCase());
    expect(html).toContain('data-state="ready"');
  });

  it("a read-grant card is not compared with the active workspace", async () => {
    state.active = B;
    state.personLoad = ready(C, true);
    const html = await renderCard(C);
    expect(html).toContain('data-state="ready"');
  });
});

describe("8. account-wide answers name no workspace", () => {
  it("the connection-invite count is not bound to the active organization", () => {
    expect(SPINE_SIGNALS.find((s) => s.id === "pending-connection-invites")?.orgScoped).toBeUndefined();
    const all = new Proxy({}, { get: () => 1 }) as SpineCounts;
    const row = buildSpineNotifications(all, "company", A).find((r) => r.id === "pending-connection-invites");
    expect(row?.href).toBe("/dashboard/company/partners#pending-connection-invites");
  });

  it("source: the agency chat hub chip is the bare hub path", () => {
    const agency = read("lib/conversation/agency-workspace.ts");
    expect(agency).toContain("const hubHref = AGENCY_CHAT_HUB_PATH;");
    expect(agency).not.toContain("workspaceHref(");
  });
});
