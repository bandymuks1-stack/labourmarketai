import { readFileSync } from "node:fs";
import { join } from "node:path";

import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * PR #4014 round 10:
 *  1. every import form takes the displayed workspace from the PAGE render
 *     (no shell fallback), and every import action checks that the session /
 *     row / record / person it acts on belongs to that workspace;
 *  2. the agenda day chip binds only an organization that is one of the
 *     viewer's workspaces;
 *  3. a planning page opened with `org` scopes its project and booking reads;
 *  4. the shared-request badge (an account-wide count) names no workspace;
 *  5. the member-review decision names its organization as `org`;
 *  6. a legacy history bookmark that names the organization resolves by name
 *     among the viewer's own workspaces;
 *  7. the review inbox / report require review authority, not membership.
 */

vi.mock("server-only", () => ({}));

const ORG = "0a1b2c3d-0000-4000-8000-000000000001";
const OTHER = "0a1b2c3d-0000-4000-8000-000000000002";
const MEMBER_ONLY = "0a1b2c3d-0000-4000-8000-000000000003";
const SESSION_A = "0a1b2c3d-0000-4000-8000-0000000000aa";
const SESSION_B = "0a1b2c3d-0000-4000-8000-0000000000bb";
const ROW_B = "0a1b2c3d-0000-4000-8000-0000000000cb";

const state = vi.hoisted(() => ({
  active: "",
  owners: {} as Record<string, Record<string, string>>,
  readError: false,
  coreCalls: 0,
  reportCalls: 0,
}));

vi.mock("@/lib/company/active-organization", () => ({
  getWorkspaceContext: async () => ({
    activeWorkspaceId: state.active,
    membershipsComplete: true,
    workspaces: [
      { id: "personal", kind: "personal", name: "", accentIndex: 0 },
      { id: "0a1b2c3d-0000-4000-8000-000000000001", kind: "organization", name: "Alpha Statyba", accentIndex: 0, relationship: "manager" },
      { id: "0a1b2c3d-0000-4000-8000-000000000002", kind: "organization", name: "Beta", accentIndex: 0, relationship: "owner" },
      { id: "0a1b2c3d-0000-4000-8000-000000000003", kind: "organization", name: "Gamma", accentIndex: 0, relationship: "employee", governanceRole: "member" },
    ],
  }),
  listWorkspaceMemberships: async () => [],
  // The cookie transport's caller, with a client whose reads answer the
  // organization each target belongs to.
  withSessionWorkspacePointer: async () => ({
    userId: "u1",
    supabase: {
      from: (table: string) => {
        let id = "";
        const q = {
          select: () => q,
          eq: (_column: string, value: string) => {
            id = value;
            return q;
          },
          maybeSingle: async () =>
            state.readError
              ? { data: null, error: { code: "XX000" } }
              : { data: state.owners[table]?.[id] ? { organization_id: state.owners[table]![id] } : null, error: null },
        };
        return q;
      },
    },
  }),
}));
vi.mock("@/lib/organization-evidence/import-core", () => {
  const ok = async () => {
    state.coreCalls += 1;
    return { kind: "ok", updated: 1, attested: 0, skipped: 0 };
  };
  return {
    ATTESTATION_ROLES: ["employer"],
    SOURCE_KINDS: ["csv"],
    SUPPLIER_ROLES: ["employer"],
    attestRecord: ok,
    attestSessionRecords: ok,
    attributeRecordsToPerformingOrganization: ok,
    listEvidenceRecords: ok,
    buildPreview: ok,
    committableRows: () => [],
    commitImport: ok,
    createRosterPerson: ok,
    defaultSupplierRole: () => "employer",
    resolveTimeSemantics: ok,
    resolveContextLabel: ok,
    resolveRow: ok,
    stageImportSource: ok,
    withdrawImport: async () => {
      state.coreCalls += 1;
      return { kind: "ok", outcome: "withdrawn", affected: 1 };
    },
  };
});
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
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) } }),
}));
vi.mock("@/lib/navigation/workspace-notice-labels", () => ({
  workspaceNoticeLabels: async () => ({ changed: "changed", unavailable: "unavailable", open: "open", opening: "opening", error: "error", home: "home" }),
}));
vi.mock("@/components/app/organization/workspace-changed-notice", () => ({
  WorkspaceChangedNotice: (props: { state: string; organizationId?: string; testId?: string }) =>
    createElement("p", { "data-notice": props.state, "data-org": props.organizationId ?? "", "data-testid": props.testId ?? "" }),
}));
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
vi.mock("@/components/ui/Notice", () => ({
  Notice: (p: { testId?: string; children?: unknown; destination?: { href: string } }) =>
    createElement("div", { "data-testid": p.testId ?? "", "data-back": p.destination?.href ?? "" }, p.children as never),
}));
vi.mock("@/lib/journal/review-report", () => ({
  getReviewReport: async () => {
    state.reportCalls += 1;
    return { loadFailed: false, mayBeIncomplete: false, workers: [], totals: { pendingEntries: 0, workers: 0, confirmations: 0, correctionsRequested: 0 } };
  },
}));
vi.mock("@/components/app/print-button", () => ({ PrintButton: () => null }));

import CompanyHistoryPage from "@/app/[locale]/dashboard/company/history/page";
import ReviewReportPage from "@/app/[locale]/dashboard/inbox/report/page";
import {
  attestEvidenceRecordAction,
  attributePersonToPerformingCompanyAction,
  resolveEvidenceRowAction,
  startEvidenceImportAction,
  withdrawEvidenceImportAction,
} from "@/lib/organization-evidence/import-actions";
import { importTargetVerdict } from "@/lib/organization-evidence/import-target-workspace";
import { DISPLAYED_WORKSPACE_FIELD, STALE_CONTEXT_NOTICE } from "@/lib/company/organization-switch";
import { dayWorkspaceOf } from "@/lib/conversation/context-intelligence";
import { scopePlanningToOrganization, type PlanningItem } from "@/lib/planning/planning-model";
import { buildSpineNotifications, type SpineCounts } from "@/lib/notifications/spine-signals";
import { todayViewDecisions } from "@/lib/company/organization-today-view-model";
import { orgLinkRecoveryOrganization } from "@/lib/auth/org-link-recovery";
import { workspaceIdByLegacyName } from "@/lib/navigation/workspace-href";
import { reviewOrganizationAccess } from "@/lib/journal/review-scope";

const WEB = join(__dirname, "..", "..");
const read = (...p: string[]) => readFileSync(join(WEB, ...p), "utf8");
const STALE = `NEXT_REDIRECT:/lt/dashboard?notice=${STALE_CONTEXT_NOTICE}`;

beforeEach(() => {
  state.active = ORG;
  state.owners = {
    evidence_import_sessions: { [SESSION_A]: ORG, [SESSION_B]: OTHER },
    evidence_import_rows: { [ROW_B]: OTHER },
    organization_evidence_records: {},
    organization_people: {},
  };
  state.readError = false;
  state.coreCalls = 0;
  state.reportCalls = 0;
});

const formOf = (fields: Record<string, string | null>) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) if (v !== null) form.set(k, v);
  return form;
};

describe("1. import forms: the page render's workspace, and a target of that workspace", () => {
  it("every import form REQUIRES the workspace as a prop and never falls back to the shell", () => {
    const forms = read("components/app/evidence-import-forms.tsx");
    expect(forms).not.toContain("DisplayedWorkspaceField");
    const components = forms.match(/^export function Evidence\w+\(\{[\s\S]*?\n\}\) \{/gm) ?? [];
    expect(components.length).toBe(7);
    for (const c of components) expect(c, c.slice(0, 40)).toMatch(/\n {2}workspaceId: string;/);
    expect(forms.match(/<form\b/g)?.length).toBe(forms.match(/<RenderedWorkspaceField workspaceId=\{workspaceId\} \/>/g)?.length);
    const field = read("components/app/workspace/displayed-workspace-field.tsx");
    expect(field).toContain("export function RenderedWorkspaceField({ workspaceId }: { readonly workspaceId: string }) {");
    // The section passes the organization ITS render resolved, to every form.
    const section = read("components/app/evidence-import-section.tsx");
    expect(section.match(/workspaceId=\{org\.organizationId\}/g)).toHaveLength(7);
    for (const [file, n] of [
      ["components/app/evidence-import-reconstruction.tsx", 1],
      ["components/app/historical/historical-workspace.tsx", 1],
      ["components/app/historical/historical-attention.tsx", 2],
    ] as const) {
      expect(read(file).match(/workspaceId=\{workspaceId\}/g), file).toHaveLength(n);
    }
    expect(read("components/app/organization/performing-company-panel.tsx")).toContain("workspaceId={org.organizationId}");
  });

  it("every action checks its target's organization after the caller is known", () => {
    const actions = read("lib/organization-evidence/import-actions.ts");
    expect(actions.match(/^ {2}const foreign = await refuseForeignTarget\(c, form, /gm)).toHaveLength(10);
    expect(actions.match(/^ {2}if \(foreign\) return foreign;$/gm)).toHaveLength(10);
  });

  it("the verdict: no workspace or another organization's target refuses; an unseen target is left to the core", () => {
    expect(importTargetVerdict(ORG, [ORG, ORG])).toBe("ok");
    expect(importTargetVerdict(ORG, [])).toBe("ok");
    // Round 13: an unreadable owner is never a pass.
    expect(importTargetVerdict(ORG, [null])).toBe("unreadable");
    expect(importTargetVerdict(ORG, [ORG, OTHER])).toBe("foreign");
    expect(importTargetVerdict(null, [ORG])).toBe("no-workspace");
    expect(importTargetVerdict(null, [])).toBe("no-workspace");
  });

  it("switch and back: A displayed and active again, but the session is B's → refused, nothing written", async () => {
    await expect(
      withdrawEvidenceImportAction({ kind: "idle" }, formOf({ [DISPLAYED_WORKSPACE_FIELD]: ORG, session_id: SESSION_B })),
    ).rejects.toThrow(STALE);
    expect(state.coreCalls).toBe(0);
  });

  it("the row is B's while the form displayed A (session A) → refused", async () => {
    await expect(
      resolveEvidenceRowAction({ kind: "idle" }, formOf({ [DISPLAYED_WORKSPACE_FIELD]: ORG, session_id: SESSION_A, row_id: ROW_B })),
    ).rejects.toThrow(STALE);
    expect(state.coreCalls).toBe(0);
  });

  it("a record or a person of another organization → refused", async () => {
    state.owners.organization_evidence_records = { r1: OTHER };
    state.owners.organization_people = { p1: OTHER };
    await expect(
      attestEvidenceRecordAction({ kind: "idle" }, formOf({ [DISPLAYED_WORKSPACE_FIELD]: ORG, session_id: SESSION_A, record_id: "r1" })),
    ).rejects.toThrow(STALE);
    await expect(
      attributePersonToPerformingCompanyAction({ kind: "idle" }, formOf({ [DISPLAYED_WORKSPACE_FIELD]: ORG, person_id: "p1" })),
    ).rejects.toThrow(STALE);
    expect(state.coreCalls).toBe(0);
  });

  it("a form without the displayed workspace → refused, even with nothing to compare", async () => {
    await expect(startEvidenceImportAction({ kind: "idle" }, formOf({ pasted: "a,b" }))).rejects.toThrow(STALE);
    await expect(withdrawEvidenceImportAction({ kind: "idle" }, formOf({ session_id: SESSION_A }))).rejects.toThrow(STALE);
    expect(state.coreCalls).toBe(0);
  });

  it("an unreadable owner is an outage, never a pass", async () => {
    state.readError = true;
    expect(
      await withdrawEvidenceImportAction({ kind: "idle" }, formOf({ [DISPLAYED_WORKSPACE_FIELD]: ORG, session_id: SESSION_A })),
    ).toEqual({ kind: "refused", reason: "unavailable" });
    expect(state.coreCalls).toBe(0);
  });

  it("A displayed, A active, A's session → the write runs", async () => {
    const res = await withdrawEvidenceImportAction({ kind: "idle" }, formOf({ [DISPLAYED_WORKSPACE_FIELD]: ORG, session_id: SESSION_A }));
    expect(res.kind).toBe("ok");
    expect(state.coreCalls).toBe(1);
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

describe("2. the agenda chip binds only one of the viewer's own workspaces", () => {
  const DAY = "2026-12-06";
  const workspaces = [
    { id: "personal", kind: "personal" },
    { id: ORG, kind: "organization" },
  ];
  it("a client organization the worker is not a member of → unbound", () => {
    const CLIENT = "0a1b2c3d-0000-4000-8000-00000000c11e";
    const clientProject = item({ sourceType: "project", sourceId: "pc", organizationId: CLIENT, projectId: "pc", roleContext: "assigned" });
    const ownProject = item({ sourceType: "project", sourceId: "pa", organizationId: ORG, projectId: "pa", roleContext: "assigned" });
    expect(dayWorkspaceOf([clientProject, item({ sourceId: "t1", startDate: DAY, projectId: "pc" })], DAY, workspaces)).toBeNull();
    expect(dayWorkspaceOf([ownProject, item({ sourceId: "t2", startDate: DAY, projectId: "pa" })], DAY, workspaces)).toBe(ORG);
    expect(read("lib/conversation/agenda-summary.ts")).toContain("const workspace = await getWorkspaceContext();");
  });
});

describe("3. a planning page opened with `org` is that organization's calendar", () => {
  it("drops another organization's projects, their stages and tasks, and its bookings; keeps the person's own rows", () => {
    const items = [
      item({ sourceType: "project", sourceId: "pa", organizationId: ORG, projectId: "pa", roleContext: "managed" }),
      item({ sourceType: "project", sourceId: "pb", organizationId: OTHER, projectId: "pb", roleContext: "managed" }),
      item({ sourceType: "stage", sourceId: "sa", projectId: "pa" }),
      item({ sourceType: "stage", sourceId: "sb", projectId: "pb" }),
      item({ sourceType: "task", sourceId: "ta", projectId: "pa" }),
      item({ sourceType: "task", sourceId: "tb", projectId: "pb" }),
      item({ sourceType: "task", sourceId: "t-unknown-project", projectId: "p-closed" }),
      item({ sourceType: "booking", sourceId: "ba", organizationId: ORG.toUpperCase(), roleContext: "outgoing" }),
      item({ sourceType: "booking", sourceId: "bb", organizationId: OTHER, roleContext: "outgoing" }),
      item({ sourceType: "booking", sourceId: "bn", organizationId: null, roleContext: "incoming" }),
      item({ sourceType: "journal", sourceId: "j1" }),
      item({ sourceType: "absence", sourceId: "a1" }),
    ];
    // Round 11: a task whose project's organization is unknown (no band, no
    // project read) is not claimed for the organization.
    expect(scopePlanningToOrganization(items, ORG).map((i) => i.sourceId)).toEqual([
      "pa", "sa", "ta", "ba", "j1", "a1",
    ]);
  });

  it("the page scopes only when `org` is present; the reads carry the organization", () => {
    const page = read("app/[locale]/dashboard/planning/page.tsx");
    expect(page).toContain("const calendarOrganization = await linkedReadScopeOf(searchParams);");
    const gate = read("lib/navigation/workspace-link-gate.tsx");
    expect(gate).toContain("return active && active.toLowerCase() === fromUrl.toLowerCase() ? active : null;");
    expect(page).toContain("getPlanning({ rangeStart: range.start, rangeEnd: range.end, organizationId: calendarOrganization }),");
    const planning = read("lib/planning/planning.ts");
    expect(planning).toContain("readBookingOrganizations(booking.items.map((i) => i.sourceId)),");
    expect(planning).toContain('.from("booking_requests").select("id, organization_id").in("id", chunk);');
    expect(planning).toMatch(/scopePlanningToOrganization\(\s*allItems\.map\(/);
    expect(planning).toContain("if (item) items.push({ ...item, projectId: row.project_id });");
  });
});

describe("4. the shared-request badge counts every agency, so it names none", () => {
  it("is unbound", () => {
    const all = new Proxy({}, { get: () => 1 }) as SpineCounts;
    const row = buildSpineNotifications(all, "agency", ORG).find((r) => r.id === "shared-requests-awaiting-offer");
    expect(row?.href).toBe("/dashboard/company/partners?view=awaiting-offer#shared-requests-awaiting-offer");
  });
});

describe("5. the member-review decision names its organization as `org`", () => {
  it("the layout recovery reads it", () => {
    const counts = new Proxy({}, { get: () => 1 }) as never;
    const href = todayViewDecisions(counts, ORG).items.find((i) => i.key === "reviewOff")!.href;
    expect(href).toBe(`/dashboard/company/people?view=members&review=recorded&org=${ORG}#org-members`);
    const managerOfA = {
      activeWorkspaceId: "personal",
      workspaces: [
        { id: "personal", kind: "personal", name: "", accentIndex: 0 },
        { id: ORG, kind: "organization", name: "A", accentIndex: 0, relationship: "manager" },
      ],
    };
    const search = href.slice(href.indexOf("?"), href.indexOf("#"));
    expect(orgLinkRecoveryOrganization({ path: "/dashboard/company/people", search, workspace: managerOfA as never })).toBe(ORG);
  });
});

describe("6. a legacy history bookmark that names the organization", () => {
  const ws = [
    { id: ORG, kind: "organization", name: "Alpha Statyba" },
    { id: OTHER, kind: "organization", name: "Beta" },
    { id: "x1", kind: "organization", name: "Twin" },
    { id: "x2", kind: "organization", name: "twin" },
    { id: "personal", kind: "personal", name: "" },
  ];
  it("resolves by exact name among the viewer's own workspaces only", () => {
    expect(workspaceIdByLegacyName("Alpha Statyba", ws)).toBe(ORG);
    expect(workspaceIdByLegacyName("  alpha statyba ", ws)).toBe(ORG);
    expect(workspaceIdByLegacyName("Alpha", ws)).toBeNull();
    expect(workspaceIdByLegacyName("Twin", ws)).toBeNull();
    expect(workspaceIdByLegacyName(ORG, ws)).toBeNull();
    expect(workspaceIdByLegacyName("", ws)).toBeNull();
  });

  const renderHistory = async (org: string) =>
    renderToStaticMarkup((await CompanyHistoryPage({
      params: Promise.resolve({ locale: "lt" }),
      searchParams: Promise.resolve({ org }),
    })) as ReactElement);

  it("the active organization's name → the full page, never `unavailable`", async () => {
    const html = await renderHistory("Alpha Statyba");
    expect(html).not.toContain("data-notice=");
    expect(html).toContain(`[stub:history:${ORG}]`);
    expect(html).toContain("[stub:import:");
  });

  it("another of their organizations by name → the switch to it; an unknown name → unavailable", async () => {
    const other = await renderHistory("Beta");
    expect(other).toContain(`data-notice="changed" data-org="${OTHER}"`);
    expect(other).not.toContain("[stub:import:");
    expect(await renderHistory("Nobody Ltd")).toContain('data-notice="unavailable"');
  });
});

describe("7. the review inbox and report require review authority", () => {
  it("a member without review authority → no-review-access, also for a non-active organization", () => {
    const ws = {
      activeWorkspaceId: MEMBER_ONLY,
      workspaces: [
        { id: ORG, kind: "organization" as const, relationship: "manager" as const },
        { id: MEMBER_ONLY, kind: "organization" as const, relationship: "employee" as const, governanceRole: "member" },
        { id: OTHER, kind: "organization" as const, relationship: "employee" as const },
      ],
    };
    expect(reviewOrganizationAccess(MEMBER_ONLY, ws)).toEqual({ kind: "no-review-access" });
    expect(reviewOrganizationAccess(OTHER, ws)).toEqual({ kind: "no-review-access" });
    expect(reviewOrganizationAccess(ORG, ws)).toEqual({ kind: "changed", organizationId: ORG });
    expect(reviewOrganizationAccess(ORG, { ...ws, activeWorkspaceId: ORG })).toEqual({ kind: "active" });
    // A governance role (not only the relationship) grants it.
    const admin = { ...ws, workspaces: [{ id: MEMBER_ONLY, kind: "organization" as const, governanceRole: "admin" }] };
    expect(reviewOrganizationAccess(MEMBER_ONLY, admin)).toEqual({ kind: "active" });
  });

  it("the report says so instead of an empty report", async () => {
    state.active = MEMBER_ONLY;
    const html = renderToStaticMarkup((await ReviewReportPage({
      params: Promise.resolve({ locale: "lt" }),
      searchParams: Promise.resolve({ org: MEMBER_ONLY }),
    })) as ReactElement);
    expect(html).toContain('data-testid="review-report-no-review-access"');
    expect(html).toContain("notReviewer");
    expect(html).toContain('data-back="/dashboard/communication?support=work-review"');
    expect(state.reportCalls).toBe(0);
  });

  it("the inbox says so too", () => {
    const inbox = read("app/[locale]/dashboard/inbox/page.tsx");
    expect(inbox).toMatch(/if \(access\.kind === "no-review-access"\) \{\s*return <Notice title=\{title\} testId="inbox-no-review-access"/);
    expect(inbox).toContain('{review("notReviewer")}</Notice>;');
  });
});
