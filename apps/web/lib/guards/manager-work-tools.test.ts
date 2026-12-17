import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * INSTRUCTIONS · ASSETS · LEAVE open their manager side for a person who
 * manages the ACTIVE organization by membership, not only for one whose
 * stored role is `company`/`agency`. An invited manager holds no `company`
 * role (`membership_accept_v1` grants none), so the stored role alone showed
 * them the worker view of the company they manage.
 */

const WEB = join(__dirname, "..", "..");
const page = (name: string): string =>
  readFileSync(join(WEB, "app", "[locale]", "dashboard", name, "page.tsx"), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/[^\n]*/g, "");

type Row = Record<string, unknown>;
const state = vi.hoisted(() => ({ tables: {} as Record<string, Row[] | "error"> }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/projects/projects", () => ({ listManagedProjects: async () => [] }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "me" } } }) },
    from(table: string) {
      const filters: Array<(r: Row) => boolean> = [];
      const q = {
        select: () => q,
        order: () => q,
        limit: () => q,
        eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
        in: (c: string, v: unknown[]) => (filters.push((r) => v.includes(r[c])), q),
        then: (done: (r: unknown) => unknown) => {
          const rows = state.tables[table] ?? [];
          return Promise.resolve(
            rows === "error"
              ? { data: null, error: { code: "57014" } }
              : { data: rows.filter((r) => filters.every((f) => f(r))), error: null },
          ).then(done);
        },
      };
      return q;
    },
  }),
}));

import { getAssetsOverview } from "@/lib/assets/assets";

const org = (name: string, archived_at: string | null = null) => ({ display_name: name, legal_name: null, archived_at });
const member = (organization_id: string, role: string, extra: Row = {}): Row => ({
  profile_id: "me", status: "active", role, organization_id, organizations: org(organization_id), ...extra,
});

async function orgIds(): Promise<string[]> {
  const r = await getAssetsOverview();
  return r.applied ? r.orgs.map((o) => o.id) : ["not-applied"];
}

describe("the asset registry names every organization the caller manages", () => {
  beforeEach(() => {
    state.tables = {};
  });

  it("a manager by membership alone can add an asset for that organization", async () => {
    state.tables.company_memberships = [member("org-a", "manager")];
    expect(await orgIds()).toEqual(["org-a"]);
  });

  it("a plain member, a former manager and another person's membership add nothing", async () => {
    state.tables.company_memberships = [
      member("org-a", "member"),
      member("org-b", "manager", { status: "ended" }),
      member("org-c", "owner", { profile_id: "someone-else" }),
    ];
    expect(await orgIds()).toEqual([]);
  });

  it("an organization held through both arms is offered once; an archived one never", async () => {
    state.tables.engagement_contexts = [
      { profile_id: "me", status: "active", relationship_slug: "owner", organization_id: "org-a", organizations: org("A") },
    ];
    state.tables.company_memberships = [
      member("org-a", "owner"),
      member("org-z", "owner", { organizations: org("Z", "2026-11-01") }),
    ];
    expect(await orgIds()).toEqual(["org-a"]);
  });

  it("one failed read does not hide what the other one answered", async () => {
    state.tables.engagement_contexts = "error";
    state.tables.company_memberships = [member("org-a", "admin")];
    expect(await orgIds()).toEqual(["org-a"]);
  });
});

describe("the manager side follows the active workspace on all three pages", () => {
  it.each(["instructions", "assets", "absences"])("%s admits an operating membership", (name) => {
    const src = page(name);
    expect(src).toMatch(/MANAGER_ROLES\.has\(role\)\s*\|\|[\s\S]{0,90}authority\.canOperate/);
    // `canOpen` includes a plain member, who must stay on the worker view.
    expect(src).not.toMatch(/canOpen|workspaceOpensCompanySpace/);
  });

  it("a manager without owner/admin rights is offered project instructions only", () => {
    const src = page("instructions");
    expect(src).toMatch(/const teamLevel = organizationId === null \|\| !authority\.canOperate \|\| authority\.canGovern;/);
    expect(src).toMatch(/teamLevel \? listManagedWorkers\(\) : Promise\.resolve\(\[\]\)/);
  });
});
