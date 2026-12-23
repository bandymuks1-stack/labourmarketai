import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * ROLES IN A TEAM AND ON A PROJECT (rows 3.37, 3.38, 3.40; RED migration
 * 20261223080000, applied by the owner's gate). What must hold:
 *  - a role is a label: no policy, helper or other function reads it;
 *  - a role never outlives its assignment (the trigger);
 *  - until the migration is applied no control is offered, and the teams,
 *    the project page and the person's own page read as before.
 * The behaviour of the SQL itself is proven on PostgreSQL by
 * scripts/db-proof/team-roles-project-role-v1.sh.
 */
const db = vi.hoisted(() => ({
  rpc: vi.fn(),
  tables: {} as Record<string, (columns: string) => { data: unknown; error: unknown }>,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }), redirect: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/i18n/navigation", () => ({
  Link: ({ href, children }: Record<string, unknown>) => createElement("a", { href: href as string }, children as never),
}));
vi.mock("@/lib/company/stale-workspace", () => ({ refuseStaleWorkspace: vi.fn(async () => {}), displayedWorkspaceOf: vi.fn(() => null) }));
vi.mock("@/lib/company/employer-company-context", () => ({
  resolveEmployerCompanyContext: vi.fn(async () => ({ kind: "none" })),
  requireEmployerCompany: vi.fn(),
}));
vi.mock("@/lib/operations/org-membership", () => ({ endOrgMembership: vi.fn() }));
vi.mock("@/lib/projects/team-work-context", () => ({ readMyTeamWorkContexts: vi.fn(async () => []) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u0" } }, error: null }) },
    rpc: db.rpc,
    from: (table: string) => {
      let columns = "";
      const answer = () => db.tables[table]?.(columns) ?? { data: [], error: null };
      const one = async () => {
        const a = answer();
        return { ...a, data: Array.isArray(a.data) ? (a.data[0] ?? null) : a.data };
      };
      const q: Record<string, unknown> = {
        select: (c: string) => ((columns = c), q),
        maybeSingle: one,
        then: (ok: (v: unknown) => unknown) => Promise.resolve(answer()).then(ok),
      };
      for (const f of ["eq", "in", "is", "not", "order", "limit"]) q[f] = () => q;
      return q;
    },
  })),
}));

import { TeamBrigadesPanel } from "@/components/app/team-brigades-panel";
import { setTeamMemberRoleAction } from "@/lib/company/team-brigade-actions";
import { getTeamBrigadesData, type TeamBrigade } from "@/lib/company/team-brigades";
import { listMyTeamLeadEngagements } from "@/lib/invitations/network";
import { refuseStaleWorkspace } from "@/lib/company/stale-workspace";
import { activeLocales } from "@/lib/i18n/config";
import { setProjectPersonRoleAction } from "@/lib/projects/actions";
import { getWorkerProjectView } from "@/lib/projects/worker-project-access";

const ROOT = resolve(__dirname, "../../../..");
const NAME = "20261223080000_team_roles_project_role_v1";
const code = (p: string) => readFileSync(resolve(ROOT, p), "utf8").replace(/--.*$/gm, "");
const up = code(`supabase/migrations/${NAME}.sql`);
const down = code(`supabase/rollbacks/${NAME}.down.sql`);
const E1 = "00000000-0000-4000-8000-0000000000e1";
const missingColumn = { data: null, error: { code: "42703" } };

beforeEach(() => {
  db.rpc.mockReset().mockResolvedValue({ data: [], error: null });
  db.tables = {};
});

describe("the migration", () => {
  it("adds two labels and their two writers, and touches no policy and no table grant", () => {
    expect(up).not.toMatch(/\b(create|alter|drop)\s+policy\b/i);
    expect(up).not.toMatch(/\bgrant\b[^;]*\bon\s+(table\s+)?public\.(engagement_contexts|project_worker_assignments)\b/i);
    expect(up.match(/create or replace function public\.\w+/g)).toEqual([
      "create or replace function public.project_role_starts_empty_trg",
      "create or replace function public.set_team_member_role_v1",
      "create or replace function public.set_project_person_role_v1",
    ]);
    for (const fn of ["set_team_member_role_v1", "set_project_person_role_v1"]) {
      expect(up).toContain(`revoke all on function public.${fn}(uuid, text) from public, anon;`);
      expect(up).toContain(`grant execute on function public.${fn}(uuid, text) to authenticated;`);
    }
  });
  it("empties the project role when the row is reopened or pointed elsewhere", () => {
    const trigger = up.slice(up.indexOf("create trigger project_role_starts_empty"));
    expect(trigger).toMatch(/new\.status = 'active' and old\.status is distinct from 'active'/);
    expect(trigger).toMatch(/new\.project_id is distinct from old\.project_id/);
    expect(trigger).toMatch(/new\.worker_id is distinct from old\.worker_id/);
  });
  it("the rollback refuses while a role is stored", () => {
    expect(down.indexOf("raise exception")).toBeGreaterThan(-1);
    expect(down.indexOf("raise exception")).toBeLessThan(down.search(/drop column/i));
  });
});

describe("a team member's role", () => {
  const teamTables = (roles: { data: unknown; error: unknown }) => {
    db.tables = {
      organizations: (c) => ({ data: c.includes("archived_at") ? [] : [{ id: "t1", display_name: "Virtuvės pamaina", legal_name: null, created_at: "2026-12-01" }], error: null }),
      engagement_contexts: (c) =>
        c.includes("team_role") ? roles : { data: [{ id: E1, organization_id: "t1", profile_id: "p1", profiles: { full_name: "Darbuotojas Nr. 1", email: null } }], error: null },
    };
  };
  it("is read beside the members", async () => {
    teamTables({ data: [{ id: E1, team_role: "lead" }], error: null });
    const r = await getTeamBrigadesData();
    expect(r).toMatchObject({ applied: true, error: null, rolesApplied: true });
    expect(r.applied && r.teams[0].members[0].teamRole).toBe("lead");
  });
  it("not in the database: the members stay, the roles are off", async () => {
    teamTables(missingColumn);
    const r = await getTeamBrigadesData();
    expect(r).toMatchObject({ applied: true, error: null, rolesApplied: false });
    expect(r.applied && r.teams[0].members).toHaveLength(1);
  });
  it("is written only through the gated function, from the displayed workspace", async () => {
    db.rpc.mockResolvedValue({ data: "set", error: null });
    expect(await setTeamMemberRoleAction(E1, "lead", "ws")).toEqual({ outcome: "set" });
    expect(refuseStaleWorkspace).toHaveBeenCalledWith("ws");
    expect(db.rpc).toHaveBeenCalledWith("set_team_member_role_v1", { p_engagement_id: E1, p_role: "lead" });
    db.rpc.mockResolvedValue({ data: null, error: { code: "PGRST202" } });
    expect(await setTeamMemberRoleAction(E1, "member")).toEqual({ outcome: "needs_migration" });
    db.rpc.mockClear();
    expect(await setTeamMemberRoleAction(E1, "owner" as "lead")).toEqual({ outcome: "invalid_role" });
    expect(await setTeamMemberRoleAction("x", "lead")).toEqual({ outcome: "not_found" });
    expect(db.rpc).not.toHaveBeenCalled();
  });
  it("the lead finds the label beside their own membership, and a database without it only hides it", async () => {
    db.tables = { engagement_contexts: () => ({ data: [{ id: E1 }], error: null }) };
    expect([...(await listMyTeamLeadEngagements())]).toEqual([E1]);
    db.tables = { engagement_contexts: () => missingColumn };
    expect((await listMyTeamLeadEngagements()).size).toBe(0);
    const read = code("apps/web/lib/invitations/network.ts").split("function listMyTeamLeadEngagements")[1].split("\n}\n")[0];
    for (const own of ['.eq("profile_id", user.id)', '.eq("status", "active")', '.eq("team_role", "lead")']) expect(read).toContain(own);
    expect(code("apps/web/app/[locale]/dashboard/network/page.tsx")).toMatch(
      /teamLeadEngagements\.has\(e\.engagementId\)[\s\S]{0,200}tTeams\("structure\.lead"\)/,
    );
  });
  it.each([...activeLocales])("the choice stands beside each member in %s, and only once applied", (locale) => {
    const messages = JSON.parse(readFileSync(resolve(ROOT, `apps/web/messages/${locale}.json`), "utf8"));
    const member = (n: number, teamRole?: "lead") => ({ engagementId: `e${n}`, profileId: `p${n}`, name: `Darbuotojas Nr. ${n}`, provenance: "invited" as const, ...(teamRole ? { teamRole } : {}) });
    const team: TeamBrigade = { id: "t1", name: "Virtuvės pamaina", createdAt: "2026-12-01", members: [member(1, "lead"), member(2)], capability: [], addable: [], details: null, enquiries: [] };
    const html = (rolesApplied?: boolean) =>
      renderToStaticMarkup(
        createElement(
          NextIntlClientProvider as unknown as React.ComponentType<Record<string, unknown>>,
          { locale, messages, timeZone: "UTC", onError: (e: Error) => { throw e; } },
          createElement(TeamBrigadesPanel, { teams: [team], locale, invitationsApplied: true, detailsApplied: false, enquiriesApplied: false, rolesApplied }),
        ),
      );
    const on = html(true);
    const choice = (n: number) => on.slice(on.indexOf(`team-member-role-e${n}`)).split("</select>")[0];
    expect(choice(1)).toMatch(/<option value="lead" selected="">/);
    expect(choice(2)).toMatch(/<option value="member" selected="">/);
    expect(on).toContain("Darbuotojas Nr. 1:");
    expect(html(false)).not.toContain("team-member-role-");
    expect(html()).not.toContain("team-member-role-");
  });
});

describe("a person's role on a project", () => {
  it("is written only through the gated function", async () => {
    db.rpc.mockResolvedValue({ data: "set", error: null });
    expect(await setProjectPersonRoleAction(E1, "Meistras", "ws")).toEqual({ ok: true });
    expect(db.rpc).toHaveBeenCalledWith("set_project_person_role_v1", { p_assignment_id: E1, p_role: "Meistras" });
    for (const [answer, expected] of [
      [{ data: "not_found", error: null }, "not_found"],
      [{ data: "invalid_role", error: null }, "invalid"],
      [{ data: null, error: null }, "error"],
      [{ data: null, error: { code: "PGRST202" } }, "needs_migration"],
    ] as const) {
      db.rpc.mockResolvedValue(answer);
      expect(await setProjectPersonRoleAction(E1, "Meistras")).toEqual({ ok: false, code: expected });
    }
  });

  const own = (status: string, role: { data: unknown; error: unknown }) => {
    db.tables = {
      workers: () => ({ data: [{ id: "w1" }], error: null }),
      projects: () => ({ data: [{ id: "p1", title: "Projektas" }], error: null }),
      project_worker_assignments: (c) => (c === "project_role" ? role : { data: [{ id: "a1", status, assigned_at: "2026-12-01", ended_at: null }], error: null }),
    };
  };
  it("the person sees their own role while the assignment is active", async () => {
    own("active", { data: [{ project_role: "Meistras" }], error: null });
    expect((await getWorkerProjectView("p1"))?.projectRole).toBe("Meistras");
    own("ended", { data: [{ project_role: "Meistras" }], error: null });
    expect(await getWorkerProjectView("p1")).not.toHaveProperty("projectRole");
  });
  it("not in the database: the person's page is what it was", async () => {
    own("active", missingColumn);
    const view = await getWorkerProjectView("p1");
    expect(view?.assignment.assignmentId).toBe("a1");
    expect(view).not.toHaveProperty("projectRole");
  });
});
