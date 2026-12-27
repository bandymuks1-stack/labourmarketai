import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * INSTRUCTIONS · ASSETS · LEAVE open their manager side for a person who
 * manages the ACTIVE organization, not only for one whose stored role is
 * `company`/`agency` (FN-3.26). An invited manager holds no `company` role
 * (`membership_accept_v1` grants none), so the stored role alone showed them
 * the worker view of the company they manage.
 *
 * Two contracts are pinned here:
 *   1. ONE predicate (`workToolsManagerSide`) decides the manager side on the
 *      three pages — its truth table lives in
 *      `lib/company/organization-authority.test.ts`;
 *   2. a manager of TWO organizations standing in one is shown that one's
 *      assets, projects and people only (decision 0024), with the scope in the
 *      QUERY, not in a filter applied after a bounded read.
 */

const WEB = join(__dirname, "..", "..");
const page = (name: string): string =>
  readFileSync(join(WEB, "app", "[locale]", "dashboard", name, "page.tsx"), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/[^\n]*/g, "");

type Row = Record<string, unknown>;
const state = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  managed: [] as string[],
  /** Every read, as `table: column=value, …` — the scope must be in the query. */
  reads: [] as string[],
  projectReads: [] as unknown[],
  /** The columns each read asked for, as `table: columns`. */
  selects: [] as string[],
}));

/** `a.b` reads the embedded row's column, as PostgREST does for `eq("a.b", v)`. */
function cell(row: Row, path: string): unknown {
  return path.split(".").reduce<unknown>((at, key) => (at as Row | null | undefined)?.[key], row);
}

vi.mock("server-only", () => ({}));
vi.mock("@/lib/projects/operations", () => ({ readActiveAssignmentRowsForProjects: vi.fn() }));
vi.mock("@/lib/communication/contact-permission", () => ({ readCounterpartIdentities: vi.fn() }));
vi.mock("@/lib/company/managed-organizations", () => ({
  getManagedOrganizationIds: async () => [...state.managed],
}));
vi.mock("@/lib/projects/projects", () => ({
  listManagedProjects: async (opts: { organizationId?: string | null } = {}) => {
    state.projectReads.push(opts);
    return (state.tables.projects ?? [])
      .filter((p) => !opts.organizationId || p.organization_id === opts.organizationId)
      .map((p) => ({ id: p.id, title: p.title }));
  },
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "me" } } }) },
    from(table: string) {
      const filters: Array<(r: Row) => boolean> = [];
      const named: string[] = [];
      const rows = () => (state.tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
      const q = {
        select: (columns?: string) => (state.selects.push(`${table}: ${columns ?? ""}`), q),
        order: () => q,
        limit: () => q,
        eq: (c: string, v: unknown) => (filters.push((r) => cell(r, c) === v), named.push(`${c}=${String(v)}`), q),
        in: (c: string, v: unknown[]) => (filters.push((r) => v.includes(cell(r, c))), named.push(`${c} in ${v.length}`), q),
        maybeSingle: async () => {
          state.reads.push(`${table}: ${named.join(", ")}`);
          return { data: rows()[0] ?? null, error: null };
        },
        then: (done: (r: unknown) => unknown) => {
          state.reads.push(`${table}: ${named.join(", ")}`);
          return Promise.resolve({ data: rows(), error: null }).then(done);
        },
      };
      return q;
    },
  }),
}));

import { getAssetsOverview, getProjectAssets } from "@/lib/assets/assets";
import { workToolsManagerSide } from "@/lib/company/organization-authority";
import {
  INSTRUCTION_ATTENTION_HREF,
  INSTRUCTION_RECEIVED_HREF,
  instructionRecordHref,
} from "@/lib/instructions/instruction-destinations";
import { listInstructionRoster } from "@/lib/instructions/instructions";
import { isOrganizationScopedDestination } from "@/lib/navigation/workspace-href";

const ORG_A = "org-a";
const ORG_B = "org-b";
const CO_A = "company-a";
const CO_B = "company-b";

const asset = (id: string, organization_id: string): Row => ({
  id, organization_id, asset_type: "tool", name: `Įrankis ${id}`, serial_or_reg: null, condition: "good", availability: "assigned",
});
const assignment = (id: string, asset_id: string, organization_id: string, worker: string): Row => ({
  id, asset_id, status: "issued", condition_at_issue: "good", condition_at_return: null, project_id: null, worker_id: worker,
  projects: null, workers: { display_name: worker }, assets: { organization_id },
});
const rosterLink = (company_id: string, worker_id: string, name: string): Row => ({
  company_id, worker_id, status: "active",
  workers: { id: worker_id, display_name: name },
  worker: { profile_id: `profile-${worker_id}`, display_name: name, profiles: null },
});

/** One person who manages BOTH organizations; each has its own asset, holder,
 *  project and roster. */
function twoOrganizations() {
  state.managed = [ORG_A, ORG_B];
  state.tables = {
    organizations: [
      { id: ORG_A, display_name: "Organizacija A", legal_name: null, legacy_company_id: CO_A },
      { id: ORG_B, display_name: "Organizacija B", legal_name: null, legacy_company_id: CO_B },
    ],
    assets: [asset("asset-a", ORG_A), asset("asset-b", ORG_B)],
    asset_assignments: [
      assignment("assign-a", "asset-a", ORG_A, "Darbuotojas Nr. 1"),
      assignment("assign-b", "asset-b", ORG_B, "Darbuotojas Nr. 2"),
    ],
    projects: [
      { id: "project-a", title: "Projektas A", organization_id: ORG_A },
      { id: "project-b", title: "Projektas B", organization_id: ORG_B },
    ],
    company_workers: [
      rosterLink(CO_A, "worker-1", "Darbuotojas Nr. 1"),
      rosterLink(CO_B, "worker-2", "Darbuotojas Nr. 2"),
    ],
  };
}

async function overview(organizationId?: string | null) {
  const r = await getAssetsOverview(organizationId === undefined ? undefined : { organizationId });
  if (!r.applied) throw new Error("not applied");
  return {
    orgs: r.orgs.map((o) => o.id),
    assets: r.assets.map((a) => a.id),
    holders: r.assets.map((a) => a.activeAssignment?.workerName ?? null),
    projects: r.projects.map((p) => p.id),
    workers: r.workers.map((w) => w.name),
  };
}

beforeEach(() => {
  state.tables = {};
  state.managed = [];
  state.reads = [];
  state.projectReads = [];
  state.selects = [];
});

describe("the asset registry is bound to the organization the manager stands in", () => {
  it("a manager of A and B standing in A is shown A's assets, holder, project, people and add form only", async () => {
    twoOrganizations();
    expect(await overview(ORG_A)).toEqual({
      orgs: [ORG_A],
      assets: ["asset-a"],
      holders: ["Darbuotojas Nr. 1"],
      projects: ["project-a"],
      workers: ["Darbuotojas Nr. 1"],
    });
  });

  it("the scope is in every query, so a bounded page cannot fill up with the other organization's rows", async () => {
    twoOrganizations();
    await overview(ORG_A);
    expect(state.reads).toContain(`assets: organization_id=${ORG_A}`);
    expect(state.reads).toContain(`asset_assignments: assets.organization_id=${ORG_A}, status in 2`);
    expect(state.reads).toContain(`company_workers: status=active, company_id=${CO_A}`);
    expect(state.projectReads).toEqual([{ organizationId: ORG_A }]);
  });

  it("standing in B shows B, never A", async () => {
    twoOrganizations();
    const b = await overview(ORG_B);
    expect(b.orgs).toEqual([ORG_B]);
    expect(b.assets).toEqual(["asset-b"]);
    expect(b.projects).toEqual(["project-b"]);
    expect(b.workers).toEqual(["Darbuotojas Nr. 2"]);
  });

  it("the personal workspace (no organization) keeps the whole managed set", async () => {
    twoOrganizations();
    for (const personal of [undefined, null]) {
      const all = await overview(personal);
      expect(all.orgs).toEqual([ORG_A, ORG_B]);
      expect(all.assets).toEqual(["asset-a", "asset-b"]);
      expect(all.projects).toEqual(["project-a", "project-b"]);
      expect(all.workers).toEqual(["Darbuotojas Nr. 1", "Darbuotojas Nr. 2"]);
    }
  });

  it("an organization the caller does not manage offers no add form, whatever else they manage", async () => {
    twoOrganizations();
    state.managed = [ORG_B];
    expect((await overview(ORG_A)).orgs).toEqual([]);
  });

  it("an organization with no company has no roster to offer — never another organization's", async () => {
    twoOrganizations();
    state.tables.organizations![0]!.legacy_company_id = null;
    expect((await overview(ORG_A)).workers).toEqual([]);
    expect(state.reads.some((r) => r.startsWith("company_workers"))).toBe(false);
  });

  it("a nameless organization is offered without a name, never by its id", async () => {
    state.managed = [ORG_A];
    state.tables = { organizations: [{ id: ORG_A, display_name: " ", legal_name: null, legacy_company_id: null }] };
    const r = await getAssetsOverview({ organizationId: ORG_A });
    expect(r.applied && r.orgs).toEqual([{ id: ORG_A, name: null }]);
  });

  it("the managed set comes from the one mirror of `manages_organization`, not a second copy of its reads", () => {
    const src = readFileSync(join(WEB, "lib", "assets", "assets.ts"), "utf8");
    expect(src).toContain("await getManagedOrganizationIds()");
    expect(src).not.toMatch(/from\("(engagement_contexts|company_memberships)"\)/);
  });
});

describe("the instruction composer's roster is bound to the organization the manager stands in", () => {
  const names = async (scope: Parameters<typeof listInstructionRoster>[0]) =>
    (await listInstructionRoster(scope)).map((w) => w.name);

  it("an owner of A and B standing in A instructs A's roster only", async () => {
    twoOrganizations();
    expect(await names({ organizationId: ORG_A, governsActiveOrganization: true })).toEqual(["Darbuotojas Nr. 1"]);
    expect(state.reads).toContain(`company_workers: company_id=${CO_A}, status=active`);
  });

  it("a manager who does not govern the organization is offered no team-level roster, and none is read", async () => {
    twoOrganizations();
    expect(await names({ organizationId: ORG_A, governsActiveOrganization: false })).toEqual([]);
    expect(state.reads).toEqual([]);
  });

  it("an organization with no company has no roster", async () => {
    twoOrganizations();
    state.tables.organizations![0]!.legacy_company_id = null;
    expect(await names({ organizationId: ORG_A, governsActiveOrganization: true })).toEqual([]);
  });

  it("the personal workspace keeps every roster the caller's access shows", async () => {
    twoOrganizations();
    expect(await names({ organizationId: null, governsActiveOrganization: false }))
      .toEqual(["Darbuotojas Nr. 1", "Darbuotojas Nr. 2"]);
  });
});

describe("the manager side is ONE predicate on all three pages", () => {
  it.each(["instructions", "assets", "absences"])("%s asks workToolsManagerSide for the active workspace", (name) => {
    const src = page(name);
    expect(src).toMatch(/workToolsManagerSide\(profile\?\.active_role, (await getWorkspaceContext\(\)|workspace)\)/);
    // No page keeps its own role set or its own reading of the authority:
    // `canOperate` misses a managing engagement, `canOpen` admits a plain member.
    expect(src).not.toMatch(/MANAGER_ROLES|canOperate|canOpen|workspaceOpensCompanySpace|activeOrganizationAuthority/);
  });

  it("instructions: the roster and the projects are read for the active organization", () => {
    const src = page("instructions");
    expect(src).toContain("listInstructionRoster(side)");
    expect(src).toContain("listManagedProjects({ organizationId: side.organizationId })");
    expect(src).not.toMatch(/listManagedWorkers\(|listManagedProjects\(\)/);
  });

  it("assets: the registry is read for the active organization and the add form starts there", () => {
    const src = page("assets");
    expect(src).toContain("getAssetsOverview({ organizationId: side.organizationId })");
    expect(src).toContain("activeOrganizationId={workspace.activeWorkspaceId}");
  });

  it("leave: the page and the bell ask the account-wide side of the predicate, like the queue they show", () => {
    expect(page("absences")).toContain("workToolsManagerSide(profile?.active_role, workspace).reviewsLeave");
    const bell = readFileSync(join(WEB, "lib", "leave", "absences.ts"), "utf8");
    expect(bell).toContain("workToolsManagerSide(profile?.active_role, workspace).reviewsLeave");
  });

  it("a project's asset names the organization that owns it, also when the project is another one's", async () => {
    twoOrganizations();
    state.tables.asset_assignments = [
      { ...assignment("own", "asset-b", ORG_B, "Darbuotojas Nr. 2"), project_id: "project-b", assets: { name: "B", asset_type: "tool", organization_id: ORG_B } },
      { ...assignment("lent", "asset-a", ORG_A, "Darbuotojas Nr. 2"), project_id: "project-b", assets: { name: "A", asset_type: "tool", organization_id: ORG_A } },
    ];
    const r = await getProjectAssets("project-b");
    expect(r.applied && r.assets.map((a) => [a.assetId, a.organizationId])).toEqual([["asset-b", ORG_B], ["asset-a", ORG_A]]);
    // The mock returns whole rows, so the column has to be asked for by name.
    expect(state.selects.find((s) => s.startsWith("asset_assignments: "))).toMatch(/\bassets\([^)]*\borganization_id\b[^)]*\)/);
  });

  it("a project's asset opens the registry that holds it, and the manage link the project's organization's", () => {
    // The registry shows one organization, so a bare link from a project of B
    // opened while standing in A would land on A's registry without the row.
    const src = page("projects/[id]/operations");
    expect(src).toContain("const { workspaces } = await getWorkspaceContext();");
    expect(src).toContain("const projectWorkspace = rowWorkspaceOf(projectOrgId, workspaces);");
    expect(src).toContain('keepWorkspaceParam(a.assetId ? `/dashboard/assets#asset-${a.assetId}` : "/dashboard/assets", rowWorkspaceOf(a.organizationId, workspaces))');
    expect(src).toContain('keepWorkspaceParam("/dashboard/assets", projectWorkspace)');
    expect(src.match(/\/dashboard\/assets"? as "\/dashboard"/g)).toBeNull();
    // Its three links to the composer are the board's, bound the same way.
    expect(src).toContain("workspaceId={projectWorkspace}");
  });
});

/**
 * EVERY LINK TO THE THREE PAGES, and why each opens the right side. A new link
 * fails here until it is listed, because a bare link to a page that shows one
 * organization opens the active one's, whichever organization it was made for.
 */
describe("every link to Instructions, Assets and Leave is known, and says whose page it opens", () => {
  const files = (dir: string): string[] =>
    readdirSync(join(WEB, dir), { withFileTypes: true }).flatMap((e) => {
      const at = `${dir}/${e.name}`;
      if (e.isDirectory()) return at === "lib/guards" ? [] : files(at);
      return /\.tsx?$/.test(e.name) && !/\.test\./.test(e.name) ? [at] : [];
    });
  const PATH = /(?<=["'`:}])\/dashboard\/(?:instructions|assets|absences)(?![\w-])[^"'`\s]*/g;
  const found = new Map(
    ["app", "components", "lib"].flatMap(files).flatMap((f) => {
      const src = readFileSync(join(WEB, f), "utf8");
      const links = [...src.matchAll(PATH)].filter(
        // A page naming itself to its title or to the gate, and the classifier's
        // own comparison, are not links.
        (m) => !/(?:dashboardPageMetadata\(|workspaceLinkGate\(|pathname === )$/.test(src.slice(0, m.index! - 1)),
      );
      return links.length ? [[f, links.map((m) => ({ href: m[0], before: src.slice(src.lastIndexOf("\n", m.index!) + 1, m.index!) }))] as const] : [];
    }),
  );
  const list = (names: readonly string[]) =>
    Object.fromEntries(names.map((f) => [f, (found.get(f) ?? []).map((l) => l.href)]));

  /** Shows one organization: named by the link, through the one helper. */
  const BOUND = {
    "app/[locale]/dashboard/instructions/page.tsx": ["/dashboard/instructions"],
    "app/[locale]/dashboard/projects/[id]/operations/page.tsx": ["/dashboard/assets#asset-${a.assetId}", "/dashboard/assets", "/dashboard/assets"],
    "components/app/project-operations-board.tsx": ["/dashboard/instructions", "/dashboard/instructions", "/dashboard/instructions"],
  };
  /** A menu address: it means the workspace the person stands in when they open it. */
  const MENU = {
    "lib/dashboard/dashboard-module-registry.ts": ["/dashboard/assets", "/dashboard/absences"],
    "lib/navigation/command-registry.ts": ["/dashboard/assets", "/dashboard/absences"],
  };
  /** Leave is account-wide on both sides (`reviewsLeave`), so its links name nothing. */
  const ACCOUNT_WIDE = {
    "app/[locale]/dashboard/absences/page.tsx": ["/dashboard/absences"],
    "components/app/conversation/chat/conversation-chat.tsx": Array(4).fill("/dashboard/absences"),
    "components/app/conversation/leave-request-action.tsx": ["/dashboard/absences"],
    "lib/company/organization-today-view-model.ts": ["/dashboard/absences?view=pending#pending-absence-reviews"],
    "lib/conversation/opening-brief.ts": ["/dashboard/absences", "/dashboard/absences"],
    "lib/notifications/events.ts": ["/dashboard/absences", "/dashboard/absences?absence=${id}"],
    "lib/notifications/spine-signals.ts": ["/dashboard/absences?view=pending#pending-absence-reviews"],
    "lib/planning/organization-today-links.ts": ["/dashboard/absences#pending-absence-reviews"],
    "lib/planning/planning-model.ts": ["/dashboard/absences"],
  };
  /** The one home of the personal instruction addresses. */
  const PERSONAL = { "lib/instructions/instruction-destinations.ts": ["/dashboard/instructions"] };

  it("there is no other link", () => {
    const known = { ...BOUND, ...MENU, ...ACCOUNT_WIDE, ...PERSONAL };
    expect([...found.keys()].sort()).toEqual(Object.keys(known).sort());
    expect(list(Object.keys(known))).toEqual(known);
  });

  it("a link to the composer or the registry goes through keepWorkspaceParam", () => {
    for (const file of Object.keys(BOUND)) {
      for (const link of found.get(file)!) expect(link.before, `${file} ${link.href}`).toContain("keepWorkspaceParam(");
    }
  });

  it("the personal instruction addresses are personal, the composer and the registry are the organization's, leave is neither", () => {
    for (const personal of [INSTRUCTION_RECEIVED_HREF, INSTRUCTION_ATTENTION_HREF, instructionRecordHref("abc")]) {
      expect(isOrganizationScopedDestination(personal), personal).toBe(false);
    }
    for (const links of Object.values(BOUND)) for (const href of links) expect(isOrganizationScopedDestination(href), href).toBe(true);
    for (const links of Object.values(ACCOUNT_WIDE)) for (const href of links) expect(isOrganizationScopedDestination(href), href).toBe(false);
  });
});

describe("the app's rule equals the newest `manages_organization` in the migrations", () => {
  const dir = join(WEB, "..", "..", "supabase", "migrations");
  const definitions = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .flatMap((f) => {
      const sql = readFileSync(join(dir, f), "utf8").replace(/--[^\n]*/g, "");
      return [...sql.matchAll(/create or replace function public\.manages_organization\([\s\S]*?as \$(\w*)\$([\s\S]*?)\$\1\$/gi)].map((m) => m[2]!);
    });
  const body = definitions.at(-1) ?? "";
  const list = (text: string | undefined): string[] => [...(text ?? "").matchAll(/['"]([a-z_]+)['"]/g)].map((m) => m[1]!).sort();
  const sqlSlugs = list(body.match(/relationship_slug in \(([^)]*)\)/i)?.[1]);
  const sqlRoles = list(body.match(/\brole in \(([^)]*)\)/i)?.[1]);

  it("has exactly two arms, both on an active row", () => {
    expect(definitions.length).toBeGreaterThan(1);
    expect(body.match(/\bexists \(/gi)).toHaveLength(2);
    expect(body.match(/status = 'active'/gi)).toHaveLength(2);
    expect(sqlSlugs).toEqual(["external_manager", "manager", "owner"]);
    expect(sqlRoles).toEqual(["admin", "external_manager", "manager", "owner"]);
  });

  it("the membership arm: every governance role is admitted exactly when SQL admits it", () => {
    for (const governanceRole of ["owner", "admin", "manager", "external_manager", "member"]) {
      const side = workToolsManagerSide("worker", {
        activeWorkspaceId: ORG_A,
        workspaces: [{ id: ORG_A, name: "A", kind: "organization", accentIndex: 0, governanceRole }],
      });
      expect(side.isManager, governanceRole).toBe(sqlRoles.includes(governanceRole));
    }
  });

  it("the engagement arm: the workspace list and the managed set read the same relationships", () => {
    const resolver = readFileSync(join(WEB, "lib", "company", "active-organization.ts"), "utf8");
    expect(list(resolver.match(/ENGAGEMENT_MANAGING_SLUGS[^=]*= new Set\(\[([^\]]*)\]/)?.[1])).toEqual(sqlSlugs);
    const managed = readFileSync(join(WEB, "lib", "company", "managed-organizations.ts"), "utf8");
    expect(list(managed.match(/\.in\("relationship_slug", \[([^\]]*)\]/)?.[1])).toEqual(sqlSlugs);
    expect(list(managed.match(/\.in\("role", \[([^\]]*)\]/)?.[1])).toEqual(sqlRoles);
  });
});
