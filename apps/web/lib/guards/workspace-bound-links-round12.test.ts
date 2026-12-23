import { readFileSync } from "node:fs";
import { join } from "node:path";

import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * PR #4014 round 12:
 *  1. a staged import's resume URL names its organization, and the import
 *     section shows a session only when it belongs to the ACTIVE organization;
 *  2. a scoped calendar keeps only that organization's work plans;
 *  3. a scoped calendar never shows days as free when the account-wide
 *     booking read hit its cap;
 *  4. a manager of B holding a live read grant to A opens A's history
 *     read-only (the grant is resolved before the membership notice);
 *  5. the historical person card recovers a `?org=` link like the history page;
 *  6. place links bind to the organization the history read resolved;
 *  7. the place a row or label is settled to must belong to the displayed
 *     organization.
 */

vi.mock("server-only", () => ({}));

const A = "0a1b2c3d-0000-4000-8000-00000000000a";
const B = "0a1b2c3d-0000-4000-8000-00000000000b";
const GRANTED = "0a1b2c3d-0000-4000-8000-00000000000c";
const EMPLOYEE_ONLY = "0a1b2c3d-0000-4000-8000-00000000000e";
const STRANGER = "0a1b2c3d-0000-4000-8000-00000000ffff";

const state = vi.hoisted(() => ({
  active: "",
  roles: [] as string[],
  complete: true as boolean | undefined,
  grants: [] as { organization_id: string; organization_name: string | null; expires_at: string }[],
  personLoads: 0,
  workspaces: [] as { id: string; kind: string; name: string; accentIndex: number; relationship?: string }[],
}));

vi.mock("@/lib/company/active-organization", () => ({
  getWorkspaceContext: async () => ({
    activeWorkspaceId: state.active,
    membershipsComplete: state.complete,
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
const stub = vi.hoisted(() => (name: string) => (props: Record<string, unknown>) =>
  `[stub:${name}:${typeof props.organizationId === "string" ? props.organizationId : ""}]`);
vi.mock("@/lib/i18n/navigation", () => ({ Link: (p: { href: string; children?: unknown }) => createElement("a", { href: p.href }, p.children as never) }));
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
// The person card's own blocks: never reached in recovery.
vi.mock("@/components/ui/Card", () => ({ Card: (p: { children?: unknown }) => createElement("div", null, p.children as never) }));
vi.mock("@/components/app/semantic-icon", () => ({ SemanticIcon: () => null }));
vi.mock("@/components/app/people/person-imported-history", () => ({ PersonImportedHistory: stub("records") }));
vi.mock("@/components/app/organization/cv-comparison", () => ({ CvComparison: stub("cv") }));
vi.mock("@/components/app/organization/person-history-summary", () => ({ PersonHistorySummaryBlock: stub("summary") }));
vi.mock("@/components/app/evidence-media-strip", () => ({ EvidenceMediaStrip: stub("media") }));
vi.mock("@/components/app/linked-documents", () => ({ LinkedDocuments: stub("documents") }));
vi.mock("@/components/app/organization/historical-person-profile", () => ({ HistoricalPersonProfileBlock: stub("profile") }));
vi.mock("@/lib/organization-evidence/company-person-read", () => ({
  loadCompanyPerson: async () => {
    state.personLoads += 1;
    return { kind: "not-found" };
  },
}));

import CompanyHistoryPage from "@/app/[locale]/dashboard/company/history/page";
import CompanyPersonHistoryPage from "@/app/[locale]/dashboard/company/people/[personId]/page";
import { orgLinkRecoveryOrganization } from "@/lib/auth/org-link-recovery";
import { scopePlanningToOrganization, type PlanningItem } from "@/lib/planning/planning-model";
import { projectWorkPlanItem, type WorkPlanEntry } from "@/lib/planning/work-plan-model";
import { importTargetVerdict, readImportTargetOwners } from "@/lib/organization-evidence/import-target-workspace";
import { workspaceHref } from "@/lib/navigation/workspace-href";

const WEB = join(__dirname, "..", "..");
const read = (...p: string[]) => readFileSync(join(WEB, ...p), "utf8");

const ws = (id: string, name: string, relationship: string) =>
  ({ id, kind: "organization", name, accentIndex: 0, relationship });

beforeEach(() => {
  state.active = A;
  state.roles = ["company"];
  state.complete = true;
  state.grants = [];
  state.personLoads = 0;
  state.workspaces = [
    { id: "personal", kind: "personal", name: "", accentIndex: 0 },
    ws(A, "Alpha", "owner"),
    ws(B, "Beta", "manager"),
    ws(EMPLOYEE_ONLY, "Epsilon", "employee"),
  ];
});

describe("1. a staged import resumes in the organization it was staged in", () => {
  it("the resume URL names the staging organization, before the hash", () => {
    expect(workspaceHref("/dashboard/company/history?evidenceSession=s1#evidence-import", A))
      .toBe(`/dashboard/company/history?evidenceSession=s1&org=${A}#evidence-import`);
  });

  it("source: the form and the sessions list bind the URL; the section gates on the session's own organization", () => {
    const form = read("components/app/evidence-import-forms.tsx");
    expect(form).toContain("workspaceHref(`/dashboard/company/history?evidenceSession=${state.sessionId}#evidence-import`, workspaceId)");
    const sessions = read("components/app/organization/evidence-import-sessions.tsx");
    expect(sessions).toContain("workspaceHref(`/dashboard/company/history?evidenceSession=${s.id}#evidence-import-zone`, res.organizationId)");
    const section = read("components/app/evidence-import-section.tsx");
    expect(section).toContain("const sessionOwners = await readImportTargetOwners(caller, { sessionId });");
    expect(section).toContain('if (sessionOwners === null) return notice("unavailable");');
    expect(section).toContain("sessionOrg.toLowerCase() !== org.organizationId.toLowerCase()");
    // The gate runs BEFORE any read of the session's preview, roster or records.
    expect(section.indexOf("readImportTargetOwners(caller, { sessionId })")).toBeLessThan(section.indexOf("buildPreview(caller, sessionId)"));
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

const entry = (over: Partial<WorkPlanEntry>): WorkPlanEntry => ({
  id: "p1",
  organizationId: A,
  workerId: "w1",
  workerName: "W",
  projectId: null,
  projectTitle: null,
  workObjectId: null,
  workObjectName: null,
  organizationName: "Alpha",
  startDate: "2026-12-07",
  endDate: "2026-12-08",
  startTime: null,
  endTime: null,
  note: null,
  status: "planned",
  createdAt: "2026-12-01T00:00:00Z",
  recurrence: null,
  ...over,
} as WorkPlanEntry);

describe("2. a scoped calendar keeps only its organization's work plans", () => {
  it("a projected plan carries its organization and project", () => {
    const p = projectWorkPlanItem(entry({ organizationId: B, projectId: "pb" }), "managed");
    expect(p?.organizationId).toBe(B);
    expect(p?.projectId).toBe("pb");
  });

  it("A's calendar drops B's plans and a plan without an organization; keeps A's", () => {
    const items = [
      projectWorkPlanItem(entry({ id: "pa", organizationId: A }), "managed")!,
      projectWorkPlanItem(entry({ id: "pb", organizationId: B }), "managed")!,
      projectWorkPlanItem(entry({ id: "pmine-b", organizationId: B }), "assigned")!,
      item({ sourceType: "plan", sourceId: "unknown", organizationId: null }),
      item({ sourceType: "journal", sourceId: "j1" }),
    ];
    expect(scopePlanningToOrganization(items, A.toUpperCase()).map((i) => i.sourceId)).toEqual(["pa", "j1"]);
  });

  it("source: the scoped loader reads the plans of that organization in the query", () => {
    const planning = read("lib/planning/planning.ts");
    expect(planning).toContain("readWorkPlanItems(rangeStart, rangeEnd, range?.organizationId ?? null),");
    const plans = read("lib/planning/work-plan.ts");
    expect(plans).toContain("await listWorkPlanEntries({ rangeStart, rangeEnd, organizationId });");
  });
});

describe("3. a capped account-wide booking read is said on a scoped calendar", () => {
  it("source: a cut read (or a failed organization read) is the booking source's error note", () => {
    const planning = read("lib/planning/planning.ts");
    expect(planning).toMatch(
      /booking:\s*scoped && \(bookingOrganizations === null \|\| booking\.state\.mayBeCut === true\)\s*\? \{ status: "error", count: 0 \}\s*: booking\.state,/,
    );
    expect(planning).toContain("? { status: \"ok\", count: items.length, mayBeCut: true }");
  });
});

const renderHistory = async (org: string) =>
  renderToStaticMarkup((await CompanyHistoryPage({
    params: Promise.resolve({ locale: "lt" }),
    searchParams: Promise.resolve({ org }),
  })) as ReactElement);

describe("4. a read grant to another organization opens its history read-only", () => {
  it("a manager in B with a live grant to C, `?org=C` → C's history, read-only, no write control", async () => {
    state.active = B;
    state.grants = [{ organization_id: GRANTED, organization_name: "Gamma", expires_at: "2099-01-01T00:00:00Z" }];
    const html = await renderHistory(GRANTED);
    expect(html).toContain('data-access="read-grant"');
    expect(html).toContain(`[stub:history:${GRANTED}]`);
    for (const write of ["import", "sessions", "photos", "quality", "duplicates", "performing"]) {
      expect(html, write).not.toContain(`[stub:${write}:`);
    }
    expect(html).not.toContain('data-notice="unavailable"');
  });

  it("SECURITY: without a grant to C the answer stays `unavailable` and no history renders", async () => {
    state.active = B;
    state.grants = [{ organization_id: STRANGER, organization_name: "Other", expires_at: "2099-01-01T00:00:00Z" }];
    const html = await renderHistory(GRANTED);
    expect(html).toContain('data-notice="unavailable"');
    expect(html).not.toContain("[stub:history:");
  });

  it("a workspace of their own is never read through a grant: the switch notice, as before", async () => {
    state.active = B;
    state.grants = [{ organization_id: A, organization_name: "Alpha", expires_at: "2099-01-01T00:00:00Z" }];
    const html = await renderHistory(A);
    expect(html).toContain('data-access="other-workspace"');
    expect(html).toContain(`data-notice="changed" data-org="${A}"`);
  });

  it("the grant view shows no `open the workspace` switch inside the history", () => {
    const page = read("app/[locale]/dashboard/company/history/page.tsx");
    expect(page).toContain("<CompanyWorkHistory locale={locale} organizationId={org} workspaceNotice={false} />");
    const access = read("lib/organization-evidence/history-read-access.ts");
    expect(access).toContain("return chooseGrant(data as Parameters<typeof chooseGrant>[0], organizationId) !== null;");
  });
});

describe("5. the historical person card recovers a `?org=` link", () => {
  const w = (active: string) => ({ activeWorkspaceId: active, workspaces: state.workspaces as never, membershipsComplete: true });

  it("the layout admits it for a governed organization only", () => {
    expect(orgLinkRecoveryOrganization({ path: "/dashboard/company/people/p1", search: `org=${A}`, workspace: w("personal") })).toBe(A);
    expect(orgLinkRecoveryOrganization({ path: "/dashboard/company/people/p1", search: `org=${EMPLOYEE_ONLY}`, workspace: w("personal") })).toBeNull();
    expect(orgLinkRecoveryOrganization({ path: "/dashboard/company/people/p1", search: `org=${STRANGER}`, workspace: w("personal") })).toBeNull();
    expect(orgLinkRecoveryOrganization({ path: "/dashboard/company/people/p1", search: `org=${A}`, workspace: w(A) })).toBeNull();
    expect(orgLinkRecoveryOrganization({ path: "/dashboard/company/people/p1", search: "", workspace: w("personal") })).toBeNull();
  });

  const renderCard = async (org: string) =>
    renderToStaticMarkup((await CompanyPersonHistoryPage({
      params: Promise.resolve({ locale: "lt", personId: "p1" }),
      searchParams: Promise.resolve({ org }),
    })) as ReactElement);

  it("an invited manager without the company role, in Personal → ONLY the switch to A; the card is never read", async () => {
    state.roles = [];
    state.active = "personal";
    const html = await renderCard(A);
    expect(html).toContain('data-state="workspace-recovery"');
    expect(html).toContain(`data-notice="changed" data-org="${A}"`);
    expect(state.personLoads).toBe(0);
  });

  it("SECURITY: an employee-only membership or a stranger → the unchanged role refusal, nothing read", async () => {
    state.roles = [];
    state.active = "personal";
    await expect(renderCard(EMPLOYEE_ONLY)).rejects.toThrow("NEXT_REDIRECT:/lt/dashboard?notice=needs_company_role");
    await expect(renderCard(STRANGER)).rejects.toThrow("NEXT_REDIRECT:/lt/dashboard?notice=needs_company_role");
    expect(state.personLoads).toBe(0);
  });

  it("SECURITY: an incomplete membership list → `try again`, never the card", async () => {
    state.roles = [];
    state.active = "personal";
    state.complete = false;
    const html = await renderCard(STRANGER);
    expect(html).toContain('data-notice="read-failed"');
    expect(state.personLoads).toBe(0);
  });
});

describe("6. place links bind to the organization the history read resolved", () => {
  it("source: the tiles and the person links use the read's organization, not the URL's", () => {
    const history = read("components/app/organization/company-work-history.tsx");
    expect(history).toContain("<PlaceTile p={p} t={t} locale={locale} maxHours={maxHours} organizationId={load.organizationId} />");
    expect(history).toContain("href={`/dashboard/company/people/${pp.id}?org=${encodeURIComponent(load.organizationId)}` as \"/dashboard\"}");
  });
});

describe("7. the place a row or label is settled to belongs to the displayed organization", () => {
  const fakeCaller = (owners: Record<string, string | null>) => {
    const tables: string[] = [];
    const supabase = {
      from: (table: string) => {
        tables.push(table);
        return {
          select: () => ({
            eq: (_c: string, id: string) => ({
              maybeSingle: async () => ({ data: id in owners ? { organization_id: owners[id] } : null, error: null }),
            }),
          }),
        };
      },
    };
    return { caller: { supabase } as never, tables };
  };

  it("a work object of another organization is foreign", async () => {
    const { caller, tables } = fakeCaller({ s1: A, wo: B });
    const owners = await readImportTargetOwners(caller, { sessionId: "s1", workObjectId: "wo" });
    expect(tables).toContain("work_objects");
    expect(importTargetVerdict(A, owners!)).toBe("foreign");
  });

  it("a work object of the displayed organization passes", async () => {
    const { caller } = fakeCaller({ s1: A, wo: A });
    expect(importTargetVerdict(A, (await readImportTargetOwners(caller, { sessionId: "s1", workObjectId: "wo" }))!)).toBe("ok");
  });

  it("source: both settling actions name the chosen object", () => {
    const actions = read("lib/organization-evidence/import-actions.ts");
    expect(actions).toContain('workObjectId: text(form, "work_object_id"),');
    expect(actions).toContain('workObjectId: decision.kind === "object" ? decision.workObjectId : null,');
    // The label check runs before the write.
    expect(actions.indexOf('workObjectId: decision.kind === "object"')).toBeLessThan(actions.indexOf("const res = await resolveContextLabel("));
  });
});
