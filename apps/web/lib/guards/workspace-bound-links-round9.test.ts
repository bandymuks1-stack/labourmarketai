import { readFileSync } from "node:fs";
import { join } from "node:path";

import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * PR #4014 round 9 — a link that names organization A while B is active:
 *  1. the history page reads A but renders no write control (they act on B),
 *     and every import action refuses a screen that displayed another
 *     workspace;
 *  2. the invite form never falls back silently from a revoked A;
 *  3. the worker's project list binds each card to ITS project's organization;
 *  4. the review report checks review access for `org`, like the inbox;
 *  5. the chat's agenda day chip is bound by the server to its deadlines'
 *     organization.
 */

vi.mock("server-only", () => ({}));

const ORG = "0a1b2c3d-0000-4000-8000-000000000001";
const OTHER = "0a1b2c3d-0000-4000-8000-000000000002";
const STRANGER = "0a1b2c3d-0000-4000-8000-00000000ffff";

const state = vi.hoisted(() => ({ active: "", complete: undefined as boolean | undefined, supabaseCalls: 0, reportCalls: 0 }));

vi.mock("@/lib/company/active-organization", () => ({
  getWorkspaceContext: async () => ({
    activeWorkspaceId: state.active,
    membershipsComplete: state.complete,
    workspaces: [
      { id: "personal", kind: "personal", name: "", accentIndex: 0 },
      { id: "0a1b2c3d-0000-4000-8000-000000000001", kind: "organization", name: "A", accentIndex: 0, relationship: "manager" },
      { id: "0a1b2c3d-0000-4000-8000-000000000002", kind: "organization", name: "B", accentIndex: 0, relationship: "manager" },
    ],
  }),
  listWorkspaceMemberships: async () => [],
  withSessionWorkspacePointer: async () => null,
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
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    state.supabaseCalls += 1;
    return { auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) } };
  },
}));
vi.mock("@/lib/navigation/workspace-notice-labels", () => ({
  workspaceNoticeLabels: async () => ({ changed: "changed", unavailable: "unavailable", open: "open", opening: "opening", error: "error", home: "home" }),
}));
vi.mock("@/components/app/organization/workspace-changed-notice", () => ({
  WorkspaceChangedNotice: (props: { state: string; organizationId?: string; testId?: string; unavailableDestination?: { href: string } }) =>
    createElement("p", {
      "data-notice": props.state,
      "data-org": props.organizationId ?? "",
      "data-testid": props.testId ?? "",
      "data-back": props.unavailableDestination?.href ?? "",
    }),
}));
// A stub renders as plain text: `[stub:<name>:<organizationId>]`.
const stub = vi.hoisted(() => (name: string) => (props: Record<string, unknown>) =>
  `[stub:${name}:${typeof props.organizationId === "string" ? props.organizationId : ""}]`);
vi.mock("@/lib/i18n/navigation", () => ({ Link: (p: { href: string; children?: unknown }) => createElement("a", { href: p.href }, p.children as never) }));
vi.mock("@/lib/organization-evidence/history-read-access", () => ({ requireCompanyOrHistoryGrant: async () => "company" }));
vi.mock("@/components/app/evidence-import-section", () => ({ EvidenceImportSection: stub("import") }));
vi.mock("@/components/app/organization/company-work-history", () => ({
  CompanyWorkHistory: stub("history"),
  CompanyPlaceHistory: stub("place"),
}));
vi.mock("@/components/app/organization/performing-company-panel", () => ({ PerformingCompanyPanel: stub("performing") }));
vi.mock("@/components/app/organization/evidence-import-sessions", () => ({ EvidenceImportSessions: stub("sessions") }));
vi.mock("@/components/app/organization/historical-photo-import", () => ({ HistoricalPhotoImport: stub("photos") }));
vi.mock("@/components/app/premium/page-title", () => ({ PageTitle: stub("title") }));
vi.mock("@/components/app/premium/grammar", () => ({ Fold: (p: { children?: unknown }) => createElement("section", null, p.children as never) }));
vi.mock("@/components/app/details-hash-opener", () => ({ DetailsHashOpener: () => null }));
vi.mock("@/components/app/organization/history-quality-section", () => ({ HistoryQualitySection: stub("quality") }));
vi.mock("@/components/app/organization/history-duplicate-review", () => ({ HistoryDuplicateReview: stub("duplicates") }));
vi.mock("@/lib/navigation/dashboard-metadata", () => ({ dashboardPageMetadata: () => async () => ({}) }));
vi.mock("@/lib/journal/review-report", () => ({
  getReviewReport: async () => {
    state.reportCalls += 1;
    return { loadFailed: false, mayBeIncomplete: false, workers: [], totals: { pendingEntries: 0, workers: 0, confirmations: 0, correctionsRequested: 0 } };
  },
}));
vi.mock("@/components/app/print-button", () => ({ PrintButton: () => null }));

import CompanyHistoryPage from "@/app/[locale]/dashboard/company/history/page";
import ReviewReportPage from "@/app/[locale]/dashboard/inbox/report/page";
import { commitEvidenceImportAction, resolveEvidenceRowAction } from "@/lib/organization-evidence/import-actions";
import { DISPLAYED_WORKSPACE_FIELD, STALE_CONTEXT_NOTICE } from "@/lib/company/organization-switch";
import { allowedInvitationOrganization, invitationOrganizationUnavailable } from "@/lib/invitations/model";
import { rowWorkspaceOf, workspaceHref } from "@/lib/navigation/workspace-href";
import { reviewOrganizationAccess } from "@/lib/journal/review-scope";
import { dayOrganizationOf } from "@/lib/conversation/context-intelligence";
import type { PlanningItem } from "@/lib/planning/planning-model";

const WEB = join(__dirname, "..", "..");
const read = (...p: string[]) => readFileSync(join(WEB, ...p), "utf8");

beforeEach(() => {
  state.active = OTHER;
  state.complete = undefined;
  state.supabaseCalls = 0;
  state.reportCalls = 0;
});

async function renderHistory(org?: string): Promise<string> {
  const element = (await CompanyHistoryPage({
    params: Promise.resolve({ locale: "lt" }),
    searchParams: Promise.resolve(org ? { org } : {}),
  })) as ReactElement;
  return renderToStaticMarkup(element);
}

describe("1. history opened for A while B is active", () => {
  it("reads A's history under the workspace notice and renders NO write control", async () => {
    const html = await renderHistory(ORG);
    expect(html).toContain('data-access="other-workspace"');
    expect(html).toContain(`data-notice="changed" data-org="${ORG}" data-testid="company-history-workspace-notice"`);
    expect(html).toContain(`[stub:history:${ORG}]`);
    for (const write of ["import", "sessions", "photos", "quality", "duplicates", "performing"]) {
      expect(html, write).not.toContain(`[stub:${write}:`);
    }
    // The notice sits ABOVE the read.
    expect(html.indexOf("data-notice=")).toBeLessThan(html.indexOf("[stub:history:"));
  });

  it("an organization that is not theirs: the unavailable notice, still no write control", async () => {
    const html = await renderHistory(STRANGER);
    expect(html).toContain('data-notice="unavailable"');
    expect(html).not.toContain("[stub:import:");
  });

  it("A is the active workspace (or no `org`): the full page with its import controls", async () => {
    state.active = ORG;
    for (const html of [await renderHistory(ORG), await renderHistory()]) {
      expect(html).not.toContain("data-notice=");
      expect(html).toContain("[stub:import:");
      expect(html).toContain("[stub:sessions:");
    }
  });

  it("the history read does not repeat the notice the page already shows", () => {
    const history = read("components/app/organization/company-work-history.tsx");
    expect(history).toContain("{organizationId && workspaceNotice ? <WorkspaceNotice");
    expect(read("app/[locale]/dashboard/company/history/page.tsx"))
      .toContain("<CompanyWorkHistory locale={locale} organizationId={org} workspaceNotice={false} />");
  });
});

describe("1b. every import action refuses a screen that displayed another workspace", () => {
  const formFor = (displayed: string) => {
    const form = new FormData();
    form.set(DISPLAYED_WORKSPACE_FIELD, displayed);
    form.set("session_id", "0a1b2c3d-0000-4000-8000-0000000000aa");
    return form;
  };

  it("A displayed, B active: refused before any read", async () => {
    await expect(commitEvidenceImportAction({ kind: "idle" }, formFor(ORG))).rejects.toThrow(
      `NEXT_REDIRECT:/lt/dashboard?notice=${STALE_CONTEXT_NOTICE}`,
    );
    await expect(resolveEvidenceRowAction({ kind: "idle" }, formFor(ORG))).rejects.toThrow("NEXT_REDIRECT");
    expect(state.supabaseCalls).toBe(0);
  });

  it("every exported action is bound, and every import form carries the displayed workspace", () => {
    const actions = read("lib/organization-evidence/import-actions.ts");
    const exported = actions.match(/^export async function \w+Action\(/gm) ?? [];
    expect(exported.length).toBe(10);
    expect(actions.match(/^ {2}await refuseStaleWorkspace\(displayedWorkspaceOf\(form\)\);$/gm)).toHaveLength(exported.length);
    const forms = read("components/app/evidence-import-forms.tsx");
    // Round 10: the page render's workspace, never the shell's.
    expect(forms.match(/<form\b/g)?.length).toBe(forms.match(/<RenderedWorkspaceField workspaceId=\{workspaceId\} \/>/g)?.length);
    expect(read("components/app/organization/performing-company-form.tsx")).toContain("<RenderedWorkspaceField workspaceId={workspaceId} />");
  });
});

describe("2. the invite form never falls back silently from a revoked organization", () => {
  it("a choice no longer allowed sends nothing until the person chooses", () => {
    const A = { id: ORG }, B = { id: OTHER };
    expect(allowedInvitationOrganization(ORG, [A, B])).toBe(ORG);
    expect(allowedInvitationOrganization(ORG, [B])).toBe("");
    expect(allowedInvitationOrganization("", [B])).toBe("");
    expect(allowedInvitationOrganization(OTHER, [B])).toBe(OTHER);
    expect(invitationOrganizationUnavailable(ORG, [B])).toBe(true);
    expect(invitationOrganizationUnavailable(ORG, [A, B])).toBe(false);
    expect(invitationOrganizationUnavailable(undefined, [B])).toBe(false);
    expect(invitationOrganizationUnavailable("", [B])).toBe(false);
  });

  it("the panel shows the unavailable notice, no default selection, and a disabled submit", () => {
    const panel = read("components/app/invite-panel.tsx");
    expect(panel).toContain("const namedOrganizationUnavailable = invitationOrganizationUnavailable(defaultOrganizationId, organizations);");
    expect(panel).toMatch(/data-testid="invite-organization-unavailable">\s*\{tWorkspace\("workspaceUnavailable"\)\}/);
    expect(panel).toContain('{organizationId === "" && <option value="" disabled />}');
    expect(panel).toContain('|| (needsOrg && organizationId === "")}');
    expect(panel).toContain('if (needsOrg && organizationId === "") return;');
  });
});

describe("3. the worker's projects: each card names ITS project's organization", () => {
  const workspaces = [
    { id: "personal", kind: "personal" },
    { id: ORG, kind: "organization" },
    { id: OTHER, kind: "organization" },
  ];

  it("binds the row's organization, never the active one; none or a foreign one stays bare", () => {
    expect(workspaceHref("/dashboard/projects/p1", rowWorkspaceOf(ORG, workspaces))).toBe(`/dashboard/projects/p1?org=${ORG}`);
    expect(workspaceHref("/dashboard/projects/p2", rowWorkspaceOf(OTHER, workspaces))).toBe(`/dashboard/projects/p2?org=${OTHER}`);
    expect(rowWorkspaceOf(ORG.toUpperCase(), workspaces)).toBe(ORG);
    expect(workspaceHref("/dashboard/projects/p3", rowWorkspaceOf(null, workspaces))).toBe("/dashboard/projects/p3");
    expect(rowWorkspaceOf(STRANGER, workspaces)).toBeNull();
    expect(rowWorkspaceOf("personal", workspaces)).toBeNull();
  });

  it("the page reads the row's organization, not the page's workspace", () => {
    const page = read("app/[locale]/dashboard/projects/page.tsx");
    expect(page).toContain("href={carryProjectListBack(workspaceHref(`/dashboard/projects/${p.projectId}`, rowWorkspaceOf(p.organizationId, workspace.workspaces)), p.responsible ? listBack : null) as \"/dashboard\"}");
    expect(page).not.toContain("keepWorkspaceParam(`/dashboard/projects/${p.projectId}`, currentOrg)");
    const access = read("lib/projects/worker-project-access.ts");
    // The same read also carries the project's own dates (the map's time layer).
    expect(access).toContain('.select("id, title, status, city, country, start_date, end_date, organization_id")');
    // A team assignment already carries the project organization when the project row is not visible.
    expect(access.match(/organizationId: \(p\?\.organization_id as string \| null\) \?\? null,/g)).toHaveLength(1);
    expect(access.match(/organizationId: \(p\?\.organization_id as string \| null\) \?\? t\.projectOrgId,/g)).toHaveLength(1);
  });
});

describe("4. the review report checks review access for `org`, like the inbox", () => {
  const renderReport = async (org?: string) =>
    renderToStaticMarkup((await ReviewReportPage({
      params: Promise.resolve({ locale: "lt" }),
      searchParams: Promise.resolve(org === undefined ? {} : { org }),
    })) as ReactElement);

  it("the shared check: active / changed / read-failed / unavailable", () => {
    const ws = {
      activeWorkspaceId: OTHER,
      workspaces: [
        { id: ORG, kind: "organization" as const, relationship: "manager" as const },
        { id: OTHER, kind: "organization" as const, relationship: "manager" as const },
      ],
    };
    expect(reviewOrganizationAccess(OTHER, ws)).toEqual({ kind: "active" });
    expect(reviewOrganizationAccess(ORG, ws)).toEqual({ kind: "changed", organizationId: ORG });
    expect(reviewOrganizationAccess(STRANGER, ws)).toEqual({ kind: "unavailable" });
    expect(reviewOrganizationAccess(STRANGER, { ...ws, membershipsComplete: false })).toEqual({ kind: "read-failed" });
    expect(reviewOrganizationAccess(null, ws)).toEqual({ kind: "unavailable" });
    expect(read("app/[locale]/dashboard/inbox/page.tsx")).toContain("const access = reviewOrganizationAccess(bound, workspace);");
  });

  it("a valid UUID the caller cannot review for: the notice with the way back, never an empty report", async () => {
    const html = await renderReport(STRANGER);
    expect(html).toContain('data-testid="review-report-organization-notice"');
    expect(html).toContain('data-notice="unavailable"');
    expect(html).toContain('data-back="/dashboard/inbox"');
    expect(state.reportCalls).toBe(0);
  });

  it("another of their organizations: the switch; a malformed value: unavailable", async () => {
    expect(await renderReport(ORG)).toContain(`data-notice="changed" data-org="${ORG}"`);
    expect(await renderReport("not-a-uuid")).toContain('data-notice="unavailable"');
    expect(state.reportCalls).toBe(0);
  });

  it("the active organization, or no `org`: the report", async () => {
    expect(await renderReport(OTHER)).not.toContain("data-notice=");
    expect(await renderReport()).not.toContain("data-notice=");
    expect(state.reportCalls).toBe(2);
  });
});

describe("5. the agenda day chip is bound by the server to its deadlines' organization", () => {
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
  const DAY = "2026-12-06";
  const projectA = item({ sourceType: "project", sourceId: "pa", organizationId: ORG, projectId: "pa", roleContext: "assigned" });
  const projectB = item({ sourceType: "project", sourceId: "pb", organizationId: OTHER, projectId: "pb", roleContext: "assigned" });

  it("one organization → bound; several or none → bare", () => {
    const taskA = item({ sourceId: "t1", startDate: DAY, projectId: "pa" });
    const taskB = item({ sourceId: "t2", startDate: DAY, projectId: "pb" });
    const personal = item({ sourceId: "t3", startDate: DAY });
    expect(dayOrganizationOf([projectA, projectB, taskA], DAY)).toBe(ORG);
    expect(dayOrganizationOf([projectA, projectB, taskA, personal], DAY)).toBe(ORG);
    expect(dayOrganizationOf([projectA, projectB, taskA, taskB], DAY)).toBeNull();
    expect(dayOrganizationOf([projectA, personal], DAY)).toBeNull();
    // A deadline on another day does not bind this one.
    expect(dayOrganizationOf([projectA, item({ sourceId: "t4", startDate: "2026-12-07", projectId: "pa" })], DAY)).toBeNull();
  });

  it("the server writes the chip's href; the chat opens it as written", () => {
    const agenda = read("lib/conversation/agenda-summary.ts");
    expect(agenda).toContain("href: workspaceLinkHref(`/dashboard/planning?view=day&date=${s.day}`, dayWorkspaceOf(planning.items, s.day, workspace.workspaces))");
    const chat = read("components/app/conversation/chat/conversation-chat.tsx");
    expect(chat).toContain("id: `link:${s.href}`,");
    expect(chat).not.toContain("id: `link:/dashboard/planning?view=day&date=${s.day}`");
    const planning = read("lib/planning/planning.ts");
    expect(planning.match(/organizationId: p\.organization_id \?\? null,/g)).toHaveLength(2);
    expect(planning).toContain("projectId: task.projectId,");
  });
});
