import { createElement, type ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * FN-3.26 — a person on the manager side is still a person who is instructed.
 *
 * The manager side of `/dashboard/instructions` is the composer. An invited
 * manager is often also told what to do, by the owner or on a project, and the
 * bare page used to show them those instructions. It keeps them one tab away
 * (decision 0034: each block has its own address), and the opening brief's
 * chip opens that address. The pages are RENDERED here, for the person who
 * manages one organization and works for another.
 *
 * The composer lists one organization's projects and people, so a project's
 * links to it name the project's organization, and the page offers the switch
 * when another workspace is active. The personal addresses name none.
 */

const state = vi.hoisted(() => ({
  activeRole: "worker" as string,
  workspace: {} as Record<string, unknown>,
  received: [] as Record<string, unknown>[],
  readFails: false,
  registryReads: [] as unknown[],
}));

vi.mock("next/navigation", () => ({
  redirect: (to: string) => { throw new Error(`redirect ${to}`); },
  useRouter: () => ({ refresh: () => undefined }),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => createElement("a", { href, ...rest }, children),
}));
vi.mock("next-intl/server", () => ({
  setRequestLocale: () => undefined,
  getTranslations: async (ns?: string) => (key: string) => (ns ? `${ns}.${key}` : key),
}));
vi.mock("@/lib/i18n/navigation", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode }) => createElement("a", { href, ...rest }, children),
}));
vi.mock("@/lib/navigation/dashboard-metadata", () => ({ dashboardPageMetadata: () => async () => ({}) }));
// The destination gate is the real one; only its words and its button are not.
vi.mock("@/lib/navigation/workspace-notice-labels", () => ({ workspaceNoticeLabels: async () => ({}) }));
vi.mock("@/components/app/organization/workspace-changed-notice", () => ({
  WorkspaceChangedNotice: ({ state: said, organizationId }: { state: string; organizationId?: string }) =>
    createElement("section", { "data-testid": `workspace-${said}`, "data-org": organizationId }),
}));
vi.mock("@/lib/projects/operations-actions", () => ({}));
vi.mock("@/lib/auth/session-profile", () => ({
  getSessionProfile: async () => ({ profile: { active_role: state.activeRole }, profileRead: "ok" }),
}));
vi.mock("@/lib/company/active-organization", () => ({ getWorkspaceContext: async () => state.workspace }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "me" } } }) } }),
}));
vi.mock("@/lib/communication/translation-read", () => ({ resolveViewerTexts: async () => new Map() }));
vi.mock("@/lib/i18n/communication-locale", () => ({ readCommunicationLocale: async () => null, viewerLocaleFor: () => "lt" }));
vi.mock("@/lib/instructions/instructions", () => {
  const list = async () => {
    if (state.readFails) throw new Error("instructions_unavailable");
    return { kind: "ok", instructions: state.received };
  };
  return {
    listWorkerInstructions: list,
    listAttentionInstructions: async () => (await list()).instructions,
    listInstructionRoster: async () => [],
    listProjectAssignedWorkers: async () => [],
    mergeInstructionRecipients: () => [],
  };
});
vi.mock("@/lib/projects/projects", () => ({ listManagedProjects: async () => [] }));
vi.mock("@/lib/projects/worker-project-access", () => ({ loadOwnProjectAsks: async () => new Map() }));
vi.mock("@/lib/player-card/requirement-ledger-server", () => ({ loadOwnProjectLedgers: async () => new Map() }));
vi.mock("@/lib/player-card/requirement-ledger-labels", () => ({ buildRequirementLedgerLabels: async () => ({}) }));
vi.mock("@/components/app/instruction-project-asks", () => ({ InstructionProjectAsks: () => null }));
vi.mock("@/components/app/worker-instruction-card", () => ({
  WorkerInstructionCard: ({ instruction }: { instruction: { originalText: string } }) => createElement("article", null, instruction.originalText),
}));
vi.mock("@/components/app/manager-instruction-composer", () => ({
  ManagerInstructionComposer: () => createElement("form", { "data-testid": "manager-instruction-composer" }),
}));
vi.mock("@/components/app/home/home-retry", () => ({ HomeRetry: () => createElement("button", { "data-testid": "instructions-retry" }) }));
vi.mock("@/lib/assets/assets", () => ({
  getAssetsOverview: async (scope: unknown) => (state.registryReads.push(scope), { applied: true, orgs: [], assets: [], projects: [], workers: [] }),
  getMyAssignedAssets: async () => ({ applied: true, assignments: [] }),
}));
vi.mock("@/components/app/assets-panel", () => ({
  AssetsRegistry: () => createElement("section", { "data-testid": "assets-registry" }),
  MyAssignedAssetsPanel: () => createElement("section", { "data-testid": "my-assets" }),
}));

import { rowWorkspaceOf } from "@/lib/navigation/workspace-href";

const ORG_A = "org-a";
const ORG_B = "org-b";
const PERSONAL = { id: "personal", name: "", kind: "personal", accentIndex: 0 };
const manages = (id: string) => ({ id, name: id, kind: "organization", accentIndex: 0, governanceRole: "manager" });
const worksFor = (id: string) => ({ id, name: id, kind: "organization", accentIndex: 0, relationship: "employee" });
const standingIn = (activeWorkspaceId: string, ...orgs: unknown[]) => ({
  workspaces: [PERSONAL, ...orgs], activeWorkspaceId, pointerAvailable: true, membershipsComplete: true,
});
const instruction = {
  id: "i1", conversationId: "c1", originalText: "Atvežkite pjaustyklę", originalLanguage: "lt", translatedText: null,
  translationStatus: "unavailable", createdAt: "2031-05-01T08:00:00Z", authorName: "Vadovas Nr. 1", projectId: null,
};

async function html(node: ReactNode): Promise<string> {
  const stream = await renderToReadableStream(node);
  await stream.allReady;
  return new Response(stream).text();
}
async function instructions(search: Record<string, string> = {}): Promise<string> {
  const { default: Page } = await import("@/app/[locale]/dashboard/instructions/page");
  return html(await Page({ params: Promise.resolve({ locale: "lt" }), searchParams: Promise.resolve(search) }));
}
async function assets(): Promise<string> {
  const { default: Page } = await import("@/app/[locale]/dashboard/assets/page");
  return html(await Page({ params: Promise.resolve({ locale: "lt" }), searchParams: Promise.resolve({}) }));
}

beforeAll(async () => {
  await import("@/app/[locale]/dashboard/instructions/page");
}, 60_000);
beforeEach(() => {
  Object.assign(state, { activeRole: "worker", workspace: standingIn(ORG_A, manages(ORG_A)), received: [], readFails: false, registryReads: [] });
});

describe("instructions — an invited manager keeps what they were asked to do", () => {
  it("the bare page is the composer and offers their received instructions beside it", async () => {
    state.received = [instruction];
    const page = await instructions();
    expect(page).toContain('data-testid="manager-instruction-composer"');
    expect(page).toMatch(/<a href="\/dashboard\/instructions\?view=received"[^>]*>instructions\.workerTitle<\/a>/);
  });

  it("that address shows the instruction itself, with the way back to the composer", async () => {
    state.received = [instruction];
    const page = await instructions({ view: "received" });
    expect(page).toContain(instruction.originalText);
    expect(page).not.toContain('data-testid="manager-instruction-composer"');
    // The way back names the organization this page rendered for.
    expect(page).toMatch(/<a href="\/dashboard\/instructions\?org=org-a"[^>]*>instructions\.managerTitle<\/a>/);
  });

  it("a manager who received nothing sees the composer alone", async () => {
    const page = await instructions();
    expect(page).toContain('data-testid="manager-instruction-composer"');
    expect(page).not.toContain('data-testid="instructions-tabs"');
  });

  it("a failed read is not \"none\": the tab stays, and opens the retry", async () => {
    state.readFails = true;
    expect(await instructions()).toContain("/dashboard/instructions?view=received");
    expect(await instructions({ view: "received" })).toContain('data-testid="instructions-retry"');
  });

  it("a worker's page is their instructions, with or without the address, and has no tabs", async () => {
    state.workspace = standingIn(ORG_A, worksFor(ORG_A));
    state.received = [instruction];
    for (const search of [{}, { view: "received" }]) {
      const page = await instructions(search as Record<string, string>);
      expect(page).toContain(instruction.originalText);
      expect(page).not.toContain('data-testid="instructions-tabs"');
    }
  });

  it("a company role standing in an organization they only work for reads their instructions there", async () => {
    Object.assign(state, { activeRole: "company", workspace: standingIn(ORG_A, worksFor(ORG_A), manages(ORG_B)), received: [instruction] });
    const page = await instructions();
    expect(page).toContain(instruction.originalText);
    expect(page).not.toContain('data-testid="manager-instruction-composer"');
  });
});

describe("instructions — a project's link opens the composer of the project's own organization", () => {
  /** The project operations board of `organizationId`, as the page renders it. */
  async function boardLinks(organizationId: string, workspaces: { id: string; kind: string }[]): Promise<string[]> {
    const words: unknown = new Proxy({}, { get: (_t, key) => (key === "statusLabels" || typeof key === "symbol" ? {} : nested(String(key))) });
    const worker = {
      workerId: "w1", workerProfileId: "p1", name: "Darbuotojas Nr. 1", assignedAt: "2031-05-01", journalEntries: 0, declaredSkills: 0,
      confirmedSkills: 0, openReviewItems: 0, lastActivity: null, ready: false, missing: [], needsFollowUp: false, readinessUnknown: false,
      operationalStatus: null, readinessItems: [], docsMissing: 0, docsToAgree: 0, docsReceived: 0, docsChecked: 0, docsBlocked: 0,
    };
    const { ProjectOperationsBoard } = await import("@/components/app/project-operations-board");
    const page = await html(createElement(ProjectOperationsBoard, {
      ops: {
        project: { id: "project-b", title: "Projektas B", city: null, country: null, startDate: null, endDate: null, status: "live" },
        workers: [worker],
        counters: { totalAssigned: 1, instructionsSent: 2, byOperationalStatus: {} },
      },
      labels: words,
      locale: "lt",
      csvHref: "#",
      projectId: "project-b",
      workspaceId: rowWorkspaceOf(organizationId, workspaces),
    } as never));
    return [...page.matchAll(/href="([^"]*\/dashboard\/instructions[^"]*)"/g)].map((m) => m[1]!);
  }
  /** A label group: every member reads as its own name. */
  const nested = (key: string): unknown =>
    ["checklist", "counters2", "filters", "readinessLabels"].includes(key)
      ? new Proxy({}, { get: (_t, inner) => (typeof inner === "symbol" ? undefined : String(inner)) })
      : key;

  it("all three links of B's project name B while the person stands in A, and the page offers the switch", async () => {
    Object.assign(state, { activeRole: "company", workspace: standingIn(ORG_A, manages(ORG_A), manages(ORG_B)), received: [instruction] });
    const links = await boardLinks(ORG_B, [PERSONAL, manages(ORG_A), manages(ORG_B)]);
    expect(links).toEqual(Array(3).fill(`/lt/dashboard/instructions?org=${ORG_B}`));
    const page = await instructions({ org: ORG_B });
    expect(page).toContain(`data-testid="workspace-changed" data-org="${ORG_B}"`);
    expect(page).not.toContain('data-testid="manager-instruction-composer"');
  });

  it("the same for a person who only works for A, and from the personal workspace: the switch, never the worker page", async () => {
    for (const workspace of [standingIn(ORG_A, worksFor(ORG_A), manages(ORG_B)), standingIn("personal", manages(ORG_B))]) {
      Object.assign(state, { workspace });
      const page = await instructions({ org: ORG_B });
      expect(page).toContain(`data-testid="workspace-changed" data-org="${ORG_B}"`);
      expect(page).not.toContain("instructions.worker.empty");
    }
  });

  it("standing in B, the same link is B's composer", async () => {
    state.workspace = standingIn(ORG_B, worksFor(ORG_A), manages(ORG_B));
    expect(await instructions({ org: ORG_B })).toContain('data-testid="manager-instruction-composer"');
  });

  it("a project of an organization that is not one of the person's workspaces keeps its links bare", async () => {
    expect(await boardLinks("org-elsewhere", [PERSONAL, manages(ORG_A)])).toEqual(Array(3).fill("/lt/dashboard/instructions"));
  });

  it("the person's own instructions never ask for a switch, even at an address that names an organization", async () => {
    state.workspace = standingIn(ORG_A, manages(ORG_A), manages(ORG_B));
    state.received = [instruction];
    const addresses: Record<string, string>[] = [{ view: "received" }, { view: "attention" }, { instruction: "0a1b2c3d-0000-4000-8000-00000000ffff" }];
    for (const search of addresses) {
      const page = await instructions({ ...search, org: ORG_B });
      expect(page).toContain(instruction.originalText);
      expect(page).not.toContain('data-testid="workspace-changed"');
    }
  });
});

describe("assets — no registry, and no \"you manage no organization\", where the person does not manage", () => {
  it("a company role who manages B, standing in A as an employee, sees the assets issued to them only", async () => {
    Object.assign(state, { activeRole: "company", workspace: standingIn(ORG_A, worksFor(ORG_A), manages(ORG_B)) });
    const page = await assets();
    expect(page).toContain('data-testid="my-assets"');
    expect(page).not.toContain('data-testid="assets-registry"');
    expect(state.registryReads).toEqual([]);
  });

  it("standing in B they get B's registry", async () => {
    Object.assign(state, { activeRole: "company", workspace: standingIn(ORG_B, worksFor(ORG_A), manages(ORG_B)) });
    expect(await assets()).toContain('data-testid="assets-registry"');
    expect(state.registryReads).toEqual([{ organizationId: ORG_B }]);
  });
});
