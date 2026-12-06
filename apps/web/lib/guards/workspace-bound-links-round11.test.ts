import { readFileSync } from "node:fs";
import { join } from "node:path";

import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * PR #4014 round 11:
 *  2. the create-project form carries the workspace its PAGE render resolved,
 *     never the (possibly cached) shell's — the A/B switch-back case;
 *  3. the calendar's own links keep `org` only when its URL had one;
 *  4. a scoped calendar filters stages and tasks by THEIR project's
 *     organization, read from the project — not by whether a band is shown;
 *  5. a failed booking (or project-organization) read is said in the
 *     calendar and the calendar is never shown as free;
 *  6. a history `?org=` link to an organization the person governs reaches
 *     the switch through the same recovery rule as the layout;
 *  7. the binding guard accepts RenderedWorkspaceField.
 */

vi.mock("server-only", () => ({}));

const A = "0a1b2c3d-0000-4000-8000-00000000000a";
const B = "0a1b2c3d-0000-4000-8000-00000000000b";
const EMPLOYEE_ONLY = "0a1b2c3d-0000-4000-8000-00000000000e";
const STRANGER = "0a1b2c3d-0000-4000-8000-00000000ffff";

const state = vi.hoisted(() => ({
  active: "",
  shell: "",
  roles: [] as string[],
  complete: true as boolean | undefined,
  workspaces: [] as { id: string; kind: string; name: string; accentIndex: number; relationship?: string; governanceRole?: string }[],
}));

vi.mock("@/lib/company/active-organization", () => ({
  getWorkspaceContext: async () => ({
    activeWorkspaceId: state.active,
    membershipsComplete: state.complete,
    workspaces: state.workspaces,
  }),
}));
vi.mock("@/lib/auth/context", () => ({ useAuthOptional: () => ({ activeWorkspaceId: state.shell }) }));
vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key, useLocale: () => "lt" }));
vi.mock("next-intl/server", () => ({
  setRequestLocale: () => undefined,
  getLocale: async () => "lt",
  getTranslations: async () => (key: string) => key,
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
    rpc: async () => ({ data: [], error: null }),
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
vi.mock("@/lib/company/project-context-actions", () => ({ createProjectContextAction: async () => null }));
vi.mock("@/lib/navigation/workspace-notice-labels", () => ({
  workspaceNoticeLabels: async () => ({ changed: "changed", unavailable: "unavailable", open: "open", opening: "opening", error: "error", home: "home" }),
}));
vi.mock("@/components/app/organization/workspace-changed-notice", () => ({
  WorkspaceChangedNotice: (props: { state: string; organizationId?: string }) =>
    createElement("p", { "data-notice": props.state, "data-org": props.organizationId ?? "" }),
}));
const stub = vi.hoisted(() => (name: string) => (props: Record<string, unknown>) =>
  `[stub:${name}:${typeof props.organizationId === "string" ? props.organizationId : ""}]`);
vi.mock("@/lib/i18n/navigation", () => ({ Link: (p: { href: string; children?: unknown }) => createElement("a", { href: p.href }, p.children as never) }));
vi.mock("@/components/app/premium/page-back", () => ({ PageBack: stub("back") }));
vi.mock("@/components/app/premium/page-title", () => ({ PageTitle: stub("title") }));
vi.mock("@/lib/navigation/dashboard-metadata", () => ({ dashboardPageMetadata: () => async () => ({}) }));
vi.mock("@/components/app/evidence-import-section", () => ({ EvidenceImportSection: stub("import") }));
vi.mock("@/components/app/organization/company-work-history", () => ({
  CompanyWorkHistory: stub("history"),
  CompanyPlaceHistory: stub("place"),
}));
vi.mock("@/components/app/organization/performing-company-panel", () => ({ PerformingCompanyPanel: stub("performing") }));
vi.mock("@/components/app/organization/evidence-import-sessions", () => ({ EvidenceImportSessions: stub("sessions") }));
vi.mock("@/components/app/organization/historical-photo-import", () => ({ HistoricalPhotoImport: stub("photos") }));
vi.mock("@/components/app/premium/grammar", () => ({ Fold: (p: { children?: unknown }) => createElement("section", null, p.children as never) }));
vi.mock("@/components/app/details-hash-opener", () => ({ DetailsHashOpener: () => null }));
vi.mock("@/components/app/organization/history-quality-section", () => ({ HistoryQualitySection: stub("quality") }));
vi.mock("@/components/app/organization/history-duplicate-review", () => ({ HistoryDuplicateReview: stub("duplicates") }));

import NewProjectContextPage from "@/app/[locale]/dashboard/company/projects/new/page";
import CompanyHistoryPage from "@/app/[locale]/dashboard/company/history/page";
import { DISPLAYED_WORKSPACE_FIELD } from "@/lib/company/organization-switch";
import { isStaleWorkspaceContext } from "@/lib/conversation/dispatch-core";
import { orgLinkRecoveryOrganization } from "@/lib/auth/org-link-recovery";
import {
  projectIdsWithoutOrganization,
  scopePlanningToOrganization,
  type PlanningItem,
} from "@/lib/planning/planning-model";
import { keepWorkspaceParam, workspaceParamOf } from "@/lib/navigation/workspace-href";

const WEB = join(__dirname, "..", "..");
const read = (...p: string[]) => readFileSync(join(WEB, ...p), "utf8");

const ws = (id: string, name: string, relationship: string, governanceRole?: string) =>
  ({ id, kind: "organization", name, accentIndex: 0, relationship, ...(governanceRole ? { governanceRole } : {}) });

beforeEach(() => {
  state.active = A;
  state.shell = A;
  state.roles = ["company"];
  state.complete = true;
  state.workspaces = [
    { id: "personal", kind: "personal", name: "", accentIndex: 0 },
    ws(A, "Alpha", "owner"),
    ws(B, "Beta", "manager"),
    ws(EMPLOYEE_ONLY, "Epsilon", "employee"),
  ];
});

const fieldValueOf = (html: string) =>
  html.match(new RegExp(`name="${DISPLAYED_WORKSPACE_FIELD}" value="([^"]*)"`))?.[1] ?? null;

describe("2. the create-project form carries the PAGE render's workspace", () => {
  const renderNew = async (search: Record<string, string> = {}) =>
    renderToStaticMarkup((await NewProjectContextPage({
      params: Promise.resolve({ locale: "lt" }),
      searchParams: Promise.resolve(search),
    })) as ReactElement);

  it("A rendered, A active: the field names A", async () => {
    expect(fieldValueOf(await renderNew())).toBe(A);
  });

  it("switch-back: the shell is a cached render from B, the page renders in A → the field names A, not B", async () => {
    state.shell = B;
    state.active = A;
    const html = await renderNew();
    expect(fieldValueOf(html)).toBe(A);
    expect(html).not.toContain(`value="${B}"`);
    // The server compares the submitted field with the active workspace.
    expect(isStaleWorkspaceContext(A, A)).toBe(false);
  });

  it("the form rendered in A, submitted after a switch to B in another tab → the action refuses it", async () => {
    const value = fieldValueOf(await renderNew());
    state.active = B;
    expect(isStaleWorkspaceContext(value, state.active)).toBe(true);
  });

  it("a personal render binds the personal workspace, so a later switch to an organization refuses", async () => {
    state.active = "personal";
    const value = fieldValueOf(await renderNew());
    expect(value).toBe("personal");
    expect(isStaleWorkspaceContext(value, A)).toBe(true);
  });

  it("source: the page passes its own render's workspace; the form has no shell fallback", () => {
    const page = read("app/[locale]/dashboard/company/projects/new/page.tsx");
    expect(page).toContain("const renderedWorkspaceId = (await getWorkspaceContext()).activeWorkspaceId;");
    expect(page).toContain("workspaceId={renderedWorkspaceId} />");
    const form = read("components/app/project-context-create-form.tsx");
    expect(form).toContain("<RenderedWorkspaceField workspaceId={workspaceId} />");
    expect(form).not.toContain("DisplayedWorkspaceField");
    const action = read("lib/company/project-context-actions.ts");
    expect(action).toContain("await refuseStaleWorkspace(displayedWorkspaceOf(formData));");
  });
});

describe("3. the calendar's links keep `org` only when its URL had it", () => {
  it("an unscoped calendar stays unscoped; a scoped one stays scoped", () => {
    expect(keepWorkspaceParam("/dashboard/planning?view=week&date=2026-12-12", workspaceParamOf({ view: "week" })))
      .toBe("/dashboard/planning?view=week&date=2026-12-12");
    expect(keepWorkspaceParam("/dashboard/planning?view=week", workspaceParamOf({ view: "week", org: A })))
      .toBe(`/dashboard/planning?view=week&org=${A}`);
  });

  it("source: the page reads its own `org` only — never the active workspace", () => {
    const page = read("app/[locale]/dashboard/planning/page.tsx");
    expect(page).toContain("const currentOrg = workspaceParamOf(await searchParams);");
    expect(page).not.toContain("pageWorkspaceOf");
    expect(page).toContain("href={planningHref({ view, date: prev, source: sourceFilter, today, workspace: currentOrg }) as \"/dashboard\"}");
    expect(page).toContain("href={planningHref({ view, date: next, source: sourceFilter, today, workspace: currentOrg }) as \"/dashboard\"}");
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

describe("4. a scoped calendar filters stages and tasks by their project's own organization", () => {
  it("a task of another organization's project with NO band on the calendar is dropped", () => {
    const items = [
      item({ sourceType: "project", sourceId: "pa", organizationId: A, projectId: "pa", roleContext: "managed" }),
      item({ sourceType: "task", sourceId: "ta", projectId: "pa" }),
      item({ sourceType: "task", sourceId: "tb-no-band", projectId: "pb" }),
      item({ sourceType: "task", sourceId: "ta-no-band", projectId: "pa2" }),
      item({ sourceType: "task", sourceId: "t-unreadable", projectId: "px" }),
      item({ sourceType: "stage", sourceId: "sb", projectId: "pb" }),
      item({ sourceType: "journal", sourceId: "j1" }),
    ];
    expect(projectIdsWithoutOrganization(items).sort()).toEqual(["pa2", "pb", "px"]);
    const projectOrgs = new Map<string, string | null>([["pb", B], ["pa2", A.toUpperCase()]]);
    expect(scopePlanningToOrganization(items, A, projectOrgs).map((i) => i.sourceId)).toEqual([
      "pa", "ta", "ta-no-band", "j1",
    ]);
  });

  it("without the project read (it failed) no project-linked row is claimed for the organization", () => {
    const items = [
      item({ sourceType: "task", sourceId: "t1", projectId: "pb" }),
      item({ sourceType: "absence", sourceId: "a1" }),
    ];
    expect(scopePlanningToOrganization(items, A).map((i) => i.sourceId)).toEqual(["a1"]);
  });

  it("source: the loader reads each named project's organization for the scope and reports a failed read", () => {
    const planning = read("lib/planning/planning.ts");
    expect(planning).toContain('.from("projects").select("id, organization_id").in("id", chunk);');
    expect(planning).toContain("readProjectOrganizations(projectIdsWithoutOrganization(allItems)),");
    expect(planning).toContain('task: projectOrganizationsFailed ? { status: "error", count: 0 } : task.state,');
    expect(planning).toContain('stage: projectOrganizationsFailed ? { status: "error", count: 0 } : stage.state,');
  });
});

describe("5. a failed booking read is said, and the calendar is never shown as free", () => {
  it("source: the booking source note and no `nothing planned` line under it", () => {
    const page = read("app/[locale]/dashboard/planning/page.tsx");
    expect(page).toMatch(/if \(sources\.booking\.status === "error" \|\| sources\.booking\.mayBeCut === true\) \{\s*notes\.push\(\{\s*key: "sourceNotes\.bookingError",\s*testid: "planning-source-note-booking-error",/);
    // Round 14: ANY failed or capped source (`planningSourcesIncomplete`).
    expect(page).toContain("const bookingsUnread = planningSourcesIncomplete(result.sources);");
    expect(page).toContain(") : bookingsUnread ? null : (");
    expect(page).toMatch(/\{bookingsUnread \? null : \(\s*<p className="text-sm text-text-secondary">\s*\{sourceFilter \? t\("emptyFiltered"\) : t\("empty"\)\}/);
    expect(page.match(/bookingsUnread=\{bookingsUnread\}/g)).toHaveLength(2);
    const planning = read("lib/planning/planning.ts");
    expect(planning).toContain('scoped && (bookingOrganizations === null || booking.state.mayBeCut === true)');
  });

  it("every locale that has the calendar's source notes says it", () => {
    // Round 14: the partial locales (et, lv, no) carry it too.
    for (const locale of ["da", "de", "en", "et", "lt", "lv", "nl", "no", "pl", "ru", "sv", "uk"]) {
      const messages = JSON.parse(read("messages", `${locale}.json`)) as { planning: { sourceNotes: Record<string, string> } };
      expect(messages.planning.sourceNotes.bookingError, locale).toMatch(/\S/);
    }
  });
});

describe("6. a history `?org=` link reaches the switch through the one recovery rule", () => {
  const managerOfA = (active: string) => ({ activeWorkspaceId: active, workspaces: state.workspaces as never, membershipsComplete: true });

  it("the layout admits it for a governed organization — by id or by its legacy name", () => {
    expect(orgLinkRecoveryOrganization({ path: "/dashboard/company/history", search: `org=${B}`, workspace: managerOfA("personal") })).toBe(B);
    expect(orgLinkRecoveryOrganization({ path: "/dashboard/company/history", search: "org=Beta", workspace: managerOfA("personal") })).toBe(B);
  });

  it("never for an employee-only membership, a stranger, the active workspace, or a link without `org`", () => {
    const w = managerOfA("personal");
    expect(orgLinkRecoveryOrganization({ path: "/dashboard/company/history", search: `org=${EMPLOYEE_ONLY}`, workspace: w })).toBeNull();
    expect(orgLinkRecoveryOrganization({ path: "/dashboard/company/history", search: "org=Epsilon", workspace: w })).toBeNull();
    expect(orgLinkRecoveryOrganization({ path: "/dashboard/company/history", search: `org=${STRANGER}`, workspace: w })).toBeNull();
    expect(orgLinkRecoveryOrganization({ path: "/dashboard/company/history", search: `org=${B}`, workspace: managerOfA(B) })).toBeNull();
    expect(orgLinkRecoveryOrganization({ path: "/dashboard/company/history", search: "view=x", workspace: w })).toBeNull();
    // A name is resolved only on the history page.
    expect(orgLinkRecoveryOrganization({ path: "/dashboard/company/needs", search: "org=Beta", workspace: w })).toBeNull();
  });

  const renderHistory = async (org: string) =>
    renderToStaticMarkup((await CompanyHistoryPage({
      params: Promise.resolve({ locale: "lt" }),
      searchParams: Promise.resolve({ org }),
    })) as ReactElement);

  it("no company space here, a governed organization named → ONLY the switch; no history of any organization", async () => {
    state.roles = [];
    state.active = EMPLOYEE_ONLY;
    const html = await renderHistory(B);
    expect(html).toContain('data-access="workspace-recovery"');
    expect(html).toContain(`data-notice="changed" data-org="${B}"`);
    expect(html).not.toContain("[stub:history:");
    expect(html).not.toContain("[stub:import:");
  });

  it("an employee-only membership or a stranger → the unchanged role refusal", async () => {
    state.roles = [];
    state.active = "personal";
    await expect(renderHistory(EMPLOYEE_ONLY)).rejects.toThrow("NEXT_REDIRECT:/lt/dashboard?notice=needs_company_role");
    await expect(renderHistory(STRANGER)).rejects.toThrow("NEXT_REDIRECT:/lt/dashboard?notice=needs_company_role");
  });

  it("a membership list that could not be read in full → `try again`, never the page", async () => {
    state.roles = [];
    state.active = "personal";
    state.complete = false;
    const html = await renderHistory(STRANGER);
    expect(html).toContain('data-notice="read-failed"');
    expect(html).not.toContain("[stub:history:");
  });

  it("source: the layout and the page share the rule", () => {
    const routes = read("lib/auth/role-gated-routes.ts");
    expect(routes).toContain('export const ORG_LINK_RECOVERY_PATHS: readonly string[] = ["/dashboard/company/scouting", "/dashboard/company/history", "/dashboard/company/education"];');
    const access = read("lib/organization-evidence/history-read-access.ts");
    // Round 13: inside `if (linked)`, after the grant to THAT organization.
    expect(access).toContain('if (orgLinkRecoveryApplies(await getWorkspaceContext(), linked)) return "recovery";');
    expect(access.indexOf('return "recovery";')).toBeLessThan(access.indexOf('await requireRoleOrRedirect(locale, "company");'));
  });
});

describe("7. the binding guard accepts the page render's field", () => {
  it("displayed-workspace-binding requires one of the two fields", () => {
    const guard = read("lib/guards/displayed-workspace-binding.test.ts");
    expect(guard).toContain('return line === "<DisplayedWorkspaceField />" || /^<RenderedWorkspaceField workspaceId=\\{[\\w.]+\\} \\/>$/.test(line);');
    expect(guard).toContain("const bound = firsts.filter(isWorkspaceField);");
  });
});
