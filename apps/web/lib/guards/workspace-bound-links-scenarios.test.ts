import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * OWNER SCENARIOS (decision 2026-12-05) for PR #4014's workspace-bound links.
 *
 * Projects a worker reaches through ANOTHER organization (an agency, a team,
 * a client) stay UNBOUND — no forced workspace binding — while every read and
 * write is still authorized server-side per project + user + rights, and a
 * missing `org` is never a bypass. Walked here, with the same fakes as the
 * round tests, for: a worker, an agency, an employer, a multi-organization
 * person, access revoked mid-session, and a workspace switched in another
 * open tab.
 */

vi.mock("server-only", () => ({}));

const AGENCY = "0a1b2c3d-0000-4000-8000-0000000000a6";
const CLIENT = "0a1b2c3d-0000-4000-8000-0000000000c1";
const EMPLOYER = "0a1b2c3d-0000-4000-8000-0000000000e1";
const SECOND = "0a1b2c3d-0000-4000-8000-0000000000e2";

type Ws = { id: string; kind: string; name: string; accentIndex: number; relationship?: string; governanceRole?: string };

const state = vi.hoisted(() => ({
  active: "",
  complete: true as boolean | undefined,
  roles: [] as string[],
  workspaces: [] as Ws[],
  workspaceReads: 0,
  // The worker's own rows, as RLS would answer them.
  workerId: "w1" as string | null,
  assignments: new Set<string>(),
  teamProjects: [] as { project_id: string; assignment_id: string; project_org_id: string | null; team_name: string }[],
  projects: {} as Record<string, { id: string; title: string; organization_id: string | null }>,
}));

vi.mock("@/lib/company/active-organization", () => ({
  getWorkspaceContext: async () => {
    state.workspaceReads += 1;
    return { activeWorkspaceId: state.active, membershipsComplete: state.complete, workspaces: state.workspaces };
  },
}));
vi.mock("@/lib/auth/context", () => ({ useAuthOptional: () => ({ activeWorkspaceId: "shell-cached" }) }));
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
    auth: { getUser: async () => ({ data: { user: { id: "u1" } }, error: null }) },
    rpc: async () => ({ data: [], error: null }),
    from: (table: string) => {
      const eqs: Record<string, string> = {};
      const q = {
        select: () => q,
        eq: (column: string, value: string) => {
          eqs[column] = value;
          return q;
        },
        maybeSingle: async () => {
          if (table === "workers") return { data: state.workerId ? { id: state.workerId } : null, error: null };
          if (table === "project_worker_assignments") {
            const mine = eqs.worker_id === state.workerId && state.assignments.has(eqs.project_id ?? "");
            return { data: mine ? { id: `pwa-${eqs.project_id}`, status: "active", assigned_at: "2026-11-01", ended_at: null } : null, error: null };
          }
          if (table === "projects") return { data: state.projects[eqs.id ?? ""] ?? null, error: null };
          return { data: null, error: null };
        },
      };
      return q;
    },
  }),
}));
vi.mock("@/lib/projects/team-work-context", () => ({
  readMyTeamWorkContexts: async () =>
    state.teamProjects.map((t) => ({ ...t, assigned_at: "2026-11-02", team_org_id: AGENCY })),
}));
vi.mock("@/lib/documents/readiness", () => ({ listMyDocuments: async () => [] }));
vi.mock("@/lib/instructions/instructions", () => ({ listWorkerInstructions: async () => [] }));
vi.mock("@/lib/projects/worker-project-asks", () => ({ deriveWorkerProjectAsks: () => [] }));
vi.mock("@/lib/qualification/capability-evidence", () => ({
  UNKNOWN_RECORDED_WORK: {},
  getOwnRecognitionRows: async () => [],
  getOwnRecordedWorkEvidence: async () => ({}),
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

import CompanyHistoryPage from "@/app/[locale]/dashboard/company/history/page";
import NewProjectContextPage from "@/app/[locale]/dashboard/company/projects/new/page";
import { orgLinkRecoveryOrganization } from "@/lib/auth/org-link-recovery";
import { DISPLAYED_WORKSPACE_FIELD, STALE_CONTEXT_NOTICE } from "@/lib/company/organization-switch";
import { refuseStaleWorkspace } from "@/lib/company/stale-workspace";
import { linkedReadScopeOf, workspaceLinkGate } from "@/lib/navigation/workspace-link-gate";
import { rowWorkspaceOf, workspaceHref, workspaceLinkHref } from "@/lib/navigation/workspace-href";
import { buildSpineNotifications, type SpineCounts } from "@/lib/notifications/spine-signals";
import { scopePlanningToOrganization, type PlanningItem } from "@/lib/planning/planning-model";
import { getWorkerProjectView } from "@/lib/projects/worker-project-access";

const STALE = `NEXT_REDIRECT:/lt/dashboard?notice=${STALE_CONTEXT_NOTICE}`;
const PERSONAL: Ws = { id: "personal", kind: "personal", name: "", accentIndex: 0 };
const org = (id: string, name: string, relationship: string): Ws => ({ id, kind: "organization", name, accentIndex: 0, relationship });
const ctx = () => ({ activeWorkspaceId: state.active, workspaces: state.workspaces as never, membershipsComplete: state.complete });
const html = (el: unknown) => (el ? renderToStaticMarkup(el as ReactElement) : null);

beforeEach(() => {
  state.active = "personal";
  state.complete = true;
  state.roles = [];
  state.workspaces = [PERSONAL];
  state.workspaceReads = 0;
  state.workerId = "w1";
  state.assignments = new Set();
  state.teamProjects = [];
  state.projects = {
    "p-own": { id: "p-own", title: "Own", organization_id: EMPLOYER },
    "p-client": { id: "p-client", title: "Client site", organization_id: CLIENT },
    "p-team": { id: "p-team", title: "Team site", organization_id: CLIENT },
    "p-other": { id: "p-other", title: "Not theirs", organization_id: CLIENT },
  };
});

const renderHistory = async (search: Record<string, string>) =>
  renderToStaticMarkup((await CompanyHistoryPage({
    params: Promise.resolve({ locale: "lt" }),
    searchParams: Promise.resolve(search),
  })) as ReactElement);

const renderNewProject = async () =>
  renderToStaticMarkup((await NewProjectContextPage({
    params: Promise.resolve({ locale: "lt" }),
    searchParams: Promise.resolve({}),
  })) as ReactElement);

const fieldValueOf = (markup: string) =>
  markup.match(new RegExp(`name="${DISPLAYED_WORKSPACE_FIELD}" value="([^"]*)"`))?.[1] ?? null;

describe("worker — own employer, agency placement, team placement", () => {
  beforeEach(() => {
    // An employee of EMPLOYER; placed by the AGENCY on a CLIENT project; in a
    // team that works on another CLIENT project. Member of neither AGENCY nor
    // CLIENT as an organization workspace.
    state.workspaces = [PERSONAL, org(EMPLOYER, "Employer", "employee")];
    state.assignments = new Set(["p-own", "p-client"]);
    state.teamProjects = [{ project_id: "p-team", assignment_id: "ta1", project_org_id: CLIENT, team_name: "Crew" }];
  });

  it("the employer's project card names the employer; agency / team / client project cards stay UNBOUND", () => {
    const card = (projectId: string) =>
      workspaceHref(`/dashboard/projects/${projectId}`, rowWorkspaceOf(state.projects[projectId]!.organization_id, state.workspaces));
    expect(card("p-own")).toBe(`/dashboard/projects/p-own?org=${EMPLOYER}`);
    expect(card("p-client")).toBe("/dashboard/projects/p-client");
    expect(card("p-team")).toBe("/dashboard/projects/p-team");
  });

  it("an unbound link opens the project page (no gate, no workspace read) …", async () => {
    expect(await workspaceLinkGate("/dashboard/projects/p-client", {})).toBeNull();
    expect(await workspaceLinkGate("/dashboard/projects/p-team", Promise.resolve({}))).toBeNull();
    expect(state.workspaceReads).toBe(0);
  });

  it("… and the page's read is still authorized per project + user: assigned or team-reached → the view; anything else → nothing", async () => {
    expect((await getWorkerProjectView("p-client"))?.project?.id).toBe("p-client");
    const team = await getWorkerProjectView("p-team");
    expect(team?.project?.id).toBe("p-team");
    expect(team?.viaTeam).toContain("Crew");
    // The same unbound link shape, a project the worker has no right to.
    expect(await getWorkerProjectView("p-other")).toBeNull();
    // No worker row (a revoked / non-worker session) → nothing, whatever the link.
    state.workerId = null;
    expect(await getWorkerProjectView("p-client")).toBeNull();
  });

  it("a forged `?org=CLIENT` (not their workspace) is never a way in: unavailable INSTEAD of the page", async () => {
    const out = html(await workspaceLinkGate("/dashboard/projects/p-other", { org: CLIENT }));
    expect(out).toContain('data-notice="unavailable"');
    expect(out).toContain('data-testid="workspace-link-guard"');
  });

  it("a missing `org` is never a bypass: no read scope is invented, and the company pages keep their role gate", async () => {
    expect(await linkedReadScopeOf({})).toBeNull();
    await expect(renderHistory({})).rejects.toThrow("NEXT_REDIRECT:/lt/dashboard?notice=needs_company_role");
    await expect(renderNewProject()).rejects.toThrow("NEXT_REDIRECT:/lt/dashboard?notice=needs_company_role");
  });

  it("a write from a form without the displayed workspace is checked by membership alone — it never widens", async () => {
    // Nothing to compare → the stale check passes the write on to the
    // action's own membership-checked resolution (it can only refuse).
    await expect(refuseStaleWorkspace(undefined)).resolves.toBeUndefined();
    await expect(refuseStaleWorkspace("")).resolves.toBeUndefined();
  });
});

describe("agency — its own organization bound, the client's never", () => {
  beforeEach(() => {
    state.workspaces = [PERSONAL, org(AGENCY, "Agency", "manager")];
    state.active = "personal";
  });

  it("a link to its agency's partners page, opened from personal, reaches the switch (layout and page agree)", async () => {
    expect(orgLinkRecoveryOrganization({ path: "/dashboard/company/partners", search: `org=${AGENCY}`, workspace: ctx() })).toBe(AGENCY);
    const out = html(await workspaceLinkGate("/dashboard/company/partners", { org: AGENCY }));
    expect(out).toContain(`data-notice="changed" data-org="${AGENCY}"`);
  });

  it("the client organization is not the agency's workspace: no recovery, the gate answers unavailable", async () => {
    expect(orgLinkRecoveryOrganization({ path: "/dashboard/company/partners", search: `org=${CLIENT}`, workspace: ctx() })).toBeNull();
    expect(html(await workspaceLinkGate("/dashboard/company/needs", { org: CLIENT }))).toContain('data-notice="unavailable"');
  });

  it("the shared-request badge counts every agency the person acts for, so it names none", () => {
    const all = new Proxy({}, { get: () => 1 }) as SpineCounts;
    const row = buildSpineNotifications(all, "agency", AGENCY).find((r) => r.id === "shared-requests-awaiting-offer");
    expect(row?.href).not.toContain("org=");
  });
});

describe("employer — one organization, active", () => {
  beforeEach(() => {
    state.workspaces = [PERSONAL, org(EMPLOYER, "Employer", "owner")];
    state.active = EMPLOYER;
    state.roles = ["company"];
  });

  it("a link naming the employer (any case) renders the page; an organization destination binds it", async () => {
    expect(await workspaceLinkGate("/dashboard/company/needs", { org: EMPLOYER })).toBeNull();
    expect(await workspaceLinkGate("/dashboard/company/needs", { org: EMPLOYER.toUpperCase() })).toBeNull();
    expect(workspaceLinkHref("/dashboard/company/needs", EMPLOYER)).toBe(`/dashboard/company/needs?org=${EMPLOYER}`);
    expect(workspaceLinkHref("/dashboard/journal", EMPLOYER)).toBe("/dashboard/journal");
  });

  it("the create-project form carries the employer, and the write runs", async () => {
    const value = fieldValueOf(await renderNewProject());
    expect(value).toBe(EMPLOYER);
    await expect(refuseStaleWorkspace(value)).resolves.toBeUndefined();
  });
});

describe("multi-organization person — A and B", () => {
  beforeEach(() => {
    state.workspaces = [PERSONAL, org(EMPLOYER, "Alpha", "owner"), org(SECOND, "Beta", "manager")];
    state.active = SECOND;
    state.roles = ["company"];
  });

  it("standing in B, a link to A → `open A` instead of B's page; after the switch → A's page", async () => {
    expect(html(await workspaceLinkGate("/dashboard/company/people", { org: EMPLOYER })))
      .toContain(`data-notice="changed" data-org="${EMPLOYER}"`);
    state.active = EMPLOYER;
    expect(await workspaceLinkGate("/dashboard/company/people", { org: EMPLOYER })).toBeNull();
  });

  it("A's history from B: the notice with A's history read, none of B's import doors", async () => {
    const out = await renderHistory({ org: EMPLOYER });
    expect(out).toContain(`data-notice="changed" data-org="${EMPLOYER}"`);
    expect(out).toContain(`[stub:history:${EMPLOYER}]`);
    expect(out).not.toContain("[stub:import:");
  });

  it("A's calendar (`?org=A`) holds A's rows only — B's project, its tasks and bookings go", () => {
    const base = { label: null, detail: null, startDate: null, endDate: null, status: "open", statusKey: "s", href: "/x",
      roleContext: "managed", startTime: null, duration: null, workspace: null, project: null, place: null, counterpart: null, organization: null } as const;
    const items = [
      { ...base, id: "project:pa", sourceType: "project", sourceId: "pa", organizationId: EMPLOYER, projectId: "pa" },
      { ...base, id: "project:pb", sourceType: "project", sourceId: "pb", organizationId: SECOND, projectId: "pb" },
      { ...base, id: "task:tb", sourceType: "task", sourceId: "tb", projectId: "pb2" },
      { ...base, id: "booking:bb", sourceType: "booking", sourceId: "bb", organizationId: SECOND },
      { ...base, id: "journal:j", sourceType: "journal", sourceId: "j" },
    ] as unknown as PlanningItem[];
    const kept = scopePlanningToOrganization(items, EMPLOYER, new Map([["pb2", SECOND]])).map((i) => i.sourceId);
    expect(kept).toEqual(["pa", "j"]);
  });
});

describe("access revoked mid-session", () => {
  beforeEach(() => {
    state.roles = ["company"];
    state.active = SECOND;
    // A (EMPLOYER) was revoked: it is no longer in the person's own list.
    state.workspaces = [PERSONAL, org(SECOND, "Beta", "owner")];
  });

  it("a link to A answers unavailable — instead of the page, with no data", async () => {
    expect(html(await workspaceLinkGate("/dashboard/projects/p-own", { org: EMPLOYER }))).toContain('data-notice="unavailable"');
    expect(html(await workspaceLinkGate("/dashboard/company/people", { org: EMPLOYER }))).toContain('data-notice="unavailable"');
  });

  it("A's history link: unavailable and NO history read of A", async () => {
    const out = await renderHistory({ org: EMPLOYER });
    expect(out).toContain('data-notice="unavailable"');
    expect(out).not.toContain("[stub:history:");
    expect(out).not.toContain("[stub:place:");
    expect(out).not.toContain("[stub:import:");
  });

  it("no recovery is admitted for the lost organization", () => {
    expect(orgLinkRecoveryOrganization({ path: "/dashboard/company/history", search: `org=${EMPLOYER}`, workspace: ctx() })).toBeNull();
    expect(orgLinkRecoveryOrganization({ path: "/dashboard/company/scouting", search: `org=${EMPLOYER}`, workspace: ctx() })).toBeNull();
  });

  it("a form still open on A (its field names A) → refused, nothing written", async () => {
    await expect(refuseStaleWorkspace(EMPLOYER)).rejects.toThrow(STALE);
  });

  it("the membership list could not be read in full → `try again`, never the page or `unavailable`", async () => {
    state.complete = false;
    expect(html(await workspaceLinkGate("/dashboard/company/people", { org: EMPLOYER }))).toContain('data-notice="read-failed"');
  });
});

describe("workspace switched in another open tab", () => {
  beforeEach(() => {
    state.roles = ["company"];
    state.workspaces = [PERSONAL, org(EMPLOYER, "Alpha", "owner"), org(SECOND, "Beta", "owner")];
    state.active = EMPLOYER;
  });

  it("tab 1 renders A's form; tab 2 switches to B; tab 1's submit → refused (stale), nothing written", async () => {
    const value = fieldValueOf(await renderNewProject());
    expect(value).toBe(EMPLOYER);
    state.active = SECOND; // the switch in tab 2 moves the shared pointer
    await expect(refuseStaleWorkspace(value)).rejects.toThrow(STALE);
  });

  it("switch back to A in tab 2 → tab 1's A form is current again and runs", async () => {
    const value = fieldValueOf(await renderNewProject());
    state.active = SECOND;
    state.active = EMPLOYER;
    await expect(refuseStaleWorkspace(value)).resolves.toBeUndefined();
  });

  it("tab 1's bound links (`org=A`) now open as `your workspace changed, open A` — never B's data under A's link", async () => {
    state.active = SECOND;
    expect(html(await workspaceLinkGate("/dashboard/company/needs", { org: EMPLOYER })))
      .toContain(`data-notice="changed" data-org="${EMPLOYER}"`);
    expect(html(await workspaceLinkGate("/dashboard/planning", { org: EMPLOYER })))
      .toContain(`data-notice="changed" data-org="${EMPLOYER}"`);
    expect(await linkedReadScopeOf({ org: EMPLOYER })).toBeNull();
  });
});
