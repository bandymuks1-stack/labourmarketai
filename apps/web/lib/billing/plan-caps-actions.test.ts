import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

import type { PlanCapGate, PlanCapKey } from "@/lib/billing/plan-caps-core";

/**
 * FN-7.15 — every server write path that ADDS a user, a person or a project
 * asks the plan-cap gate FIRST, and on a refusal returns the named refusal
 * (figure + next plan) and writes NOTHING. The gate itself is unit-tested in
 * plan-caps-gate.test.ts; here it is a switch.
 */

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

// ── the gate, as a switch ────────────────────────────────────────────────────
const gateCalls: { subject: { userId: string; organizationId: string }; cap: PlanCapKey; opts: unknown }[] = [];
let gateAnswer: (cap: PlanCapKey) => PlanCapGate = (cap) => ({ allowed: true, enforced: true, cap, limit: null, used: 0 });
vi.mock("@/lib/billing/plan-caps-gate", () => ({
  gatePlanCap: async (subject: { userId: string; organizationId: string }, cap: PlanCapKey, opts: unknown) => {
    gateCalls.push({ subject, cap, opts });
    return gateAnswer(cap);
  },
}));
const refuse = (cap: PlanCapKey, limit: number, used: number): PlanCapGate => ({
  allowed: false,
  reason: "over_plan_cap",
  cap,
  limit,
  used,
  next: "business",
  planKey: "company_pilot",
});

// ── a client that records every write ────────────────────────────────────────
const writes: string[] = [];
function recordingClient() {
  const chain = (table: string): unknown => {
    const b: Record<string, unknown> = {};
    const self = () => b;
    for (const m of ["select", "eq", "neq", "in", "or", "is", "order", "limit"]) b[m] = self;
    b.insert = () => {
      writes.push(`insert:${table}`);
      return { select: () => ({ single: async () => ({ data: { id: "new" }, error: null }) }) };
    };
    b.maybeSingle = async () => ({ data: null, error: null });
    b.then = (r: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(r);
    return b;
  };
  return {
    auth: { getUser: async () => ({ data: { user: { id: "u-1" } } }) },
    from: (t: string) => chain(t),
    rpc: async (fn: string) => {
      writes.push(`rpc:${fn}`);
      return { data: "invited", error: null };
    },
  };
}
const client = recordingClient();
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => client }));
vi.mock("@/lib/company/stale-workspace", () => ({
  refuseStaleWorkspace: async () => undefined,
  displayedWorkspaceOf: () => null,
}));

// ── membership doors ─────────────────────────────────────────────────────────
vi.mock("@/lib/company/active-organization", () => ({
  getWorkspaceContext: async () => ({
    activeWorkspaceId: "o-1",
    workspaces: [{ kind: "organization", id: "o-1" }],
  }),
}));
const memberCommands: string[] = [];
vi.mock("@/lib/company/memberships", () => ({
  MEMBERSHIP_ROLES: ["owner", "admin", "manager", "external_manager", "member"],
  inviteMembership: async () => (memberCommands.push("invite"), { kind: "ok", outcome: "invited" }),
  acceptMembership: async () => (memberCommands.push("accept"), { kind: "ok", outcome: "accepted" }),
  declineMembership: async () => ({ kind: "ok", outcome: "declined" }),
  cancelMembershipInvite: async () => ({ kind: "ok", outcome: "cancelled" }),
  changeMembershipRole: async () => ({ kind: "ok", outcome: "role_changed" }),
  revokeMembership: async () => ({ kind: "ok", outcome: "revoked" }),
  leaveOrganization: async () => ({ kind: "ok", outcome: "left" }),
  setMembershipInvitationManager: async () => ({ kind: "ok", outcome: "granted" }),
  listMyMembershipInvitations: async () => ({
    kind: "ok",
    invitations: [{ membershipId: "m-9", organizationId: "o-inviter", organizationName: "X", role: "member", inviterName: null, invitedAt: null }],
  }),
}));

// ── roster invite door ───────────────────────────────────────────────────────
// The REAL roster core (lib/company/company-workers): the cap is checked
// inside `inviteCompanyWorker`, before its `invite_company_worker` RPC.
vi.mock("@/lib/company/employer-company-context", () => ({
  requireEmployerCompany: async () => ({ ok: true, companyId: "c-1", organizationId: "o-1", organizationName: "X", role: "owner", isCreator: true }),
  isEmployerContextFailure: () => false,
}));
vi.mock("@/lib/telemetry/server-funnel", () => ({ emitServerFunnelEvent: vi.fn() }));

// ── project + roster person + import doors ───────────────────────────────────
vi.mock("@/lib/company/resolve-organization-id", () => ({ resolveOrganizationIdForCompany: async () => "o-1" }));
vi.mock("@/lib/organization-evidence/evidence-org-context", () => ({
  resolveEvidenceOrganization: async () => ({ ok: true, organizationId: "o-1", organizationName: "X" }),
}));

import { acceptMembershipAction, inviteMembershipAction } from "@/lib/company/membership-actions";
import { inviteCompanyWorkerAction } from "@/lib/company/actions";
import { insertProjectForCompany } from "@/lib/projects/create-project-core";
import { commitPeopleIngest } from "@/lib/organization-people/ingest-service";
import { createRosterPerson } from "@/lib/organization-evidence/import-core";
import { COMPANY_EXECUTORS } from "@/lib/conversation/company-executors";

const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};
const domainCaller = { supabase: client as never, userId: "u-1" };

beforeEach(() => {
  gateCalls.length = 0;
  writes.length = 0;
  memberCommands.length = 0;
  gateAnswer = (cap) => ({ allowed: true, enforced: true, cap, limit: null, used: 0 });
});

describe("users: member invite and accept", () => {
  it("invite: refused at the cap, nothing sent", async () => {
    gateAnswer = (cap) => refuse(cap, 5, 5);
    const r = await inviteMembershipAction(null, form({ email: "a@example.test", role: "member" }));
    expect(r).toEqual({ ok: false, code: "over_plan_cap", cap: "organization_users", limit: 5, used: 5, next: "business" });
    expect(memberCommands).toEqual([]);
    expect(gateCalls[0]).toMatchObject({ subject: { userId: "u-1", organizationId: "o-1" }, cap: "organization_users", opts: { memberStage: "invite" } });
  });

  it("invite: with room, the command runs", async () => {
    const r = await inviteMembershipAction(null, form({ email: "a@example.test", role: "member" }));
    expect(r).toEqual({ ok: true, outcome: "invited" });
    expect(memberCommands).toEqual(["invite"]);
  });

  it("accept: gated against the INVITING organization (active seats only), nothing activated on refusal", async () => {
    gateAnswer = (cap) => refuse(cap, 5, 7); // a downgraded organization already above 5
    const r = await acceptMembershipAction(null, form({ membershipId: "m-9" }));
    expect(r).toMatchObject({ ok: false, code: "over_plan_cap", limit: 5, used: 7 });
    expect(memberCommands).toEqual([]);
    expect(gateCalls[0]).toMatchObject({
      subject: { organizationId: "o-inviter" },
      opts: { memberStage: "accept", countWithServiceRole: true },
    });
  });

  it("accept: an id that is not the caller's own invitation is left to the command (no plan read)", async () => {
    const r = await acceptMembershipAction(null, form({ membershipId: "someone-else" }));
    expect(r).toEqual({ ok: true, outcome: "accepted" });
    expect(gateCalls).toHaveLength(0);
  });
});

describe("people: roster invite, roster add, roster import", () => {
  it("roster invite: refused at the cap, the invite RPC is not called", async () => {
    gateAnswer = (cap) => refuse(cap, 50, 50);
    const r = await inviteCompanyWorkerAction(null, form({ email: "w@example.test" }));
    expect(r).toEqual({ ok: false, code: "over_plan_cap", cap: "organization_people", limit: 50, used: 50, next: "business" });
    expect(writes).toEqual([]);
    expect(gateCalls[0]).toMatchObject({ subject: { userId: "u-1", organizationId: "o-1" }, cap: "organization_people" });
  });

  it("roster invite through chat / MCP (company.invite-worker): refused at the cap, no RPC", async () => {
    // The MCP tool company_invite-worker dispatches through the capability
    // bridge to THIS executor, which calls the same roster action and core.
    gateAnswer = (cap) => refuse(cap, 50, 50);
    const exec = COMPANY_EXECUTORS["company.invite-worker"] as (i: unknown, c: unknown) => Promise<unknown>;
    const r = await exec({ email: "w@example.test" }, { locale: "en", userId: "u-1" });
    expect(r).toMatchObject({ ok: false, code: "over_plan_cap" });
    expect((r as { message: string }).message).toMatch(/50/);
    expect((r as { message: string }).message).toMatch(/nothing already here was removed/i);
    expect(writes).toEqual([]);
    expect(gateCalls[0]).toMatchObject({ cap: "organization_people", subject: { organizationId: "o-1" } });
  });

  it("roster invite: with room, the invite RPC runs once", async () => {
    const r = await inviteCompanyWorkerAction(null, form({ email: "w@example.test" }));
    expect(r).toEqual({ ok: true, outcome: "invited" });
    expect(writes).toEqual(["rpc:invite_company_worker"]);
  });

  it("roster add (one person): refused, nothing inserted", async () => {
    gateAnswer = (cap) => refuse(cap, 50, 50);
    const r = await createRosterPerson(domainCaller, { displayName: "Jonas Jonaitis" });
    expect(r).toMatchObject({ kind: "over-plan-cap", limit: 50, used: 50 });
    expect(writes).toEqual([]);
  });

  it("roster add (one person): with room, the person is inserted", async () => {
    const r = await createRosterPerson(domainCaller, { displayName: "Jonas Jonaitis" });
    expect(r).toMatchObject({ kind: "ok" });
    expect(writes).toEqual(["insert:organization_people"]);
  });

  it("professional history is never capped: a former worker, and a person named by imported work", async () => {
    gateAnswer = (cap) => refuse(cap, 50, 50);
    expect(await createRosterPerson(domainCaller, { displayName: "Jonas Jonaitis", relationshipKind: "former_employee" })).toMatchObject({ kind: "ok" });
    expect(await createRosterPerson(domainCaller, { displayName: "Ona Onaitė" }, { namedByImportedWork: true })).toMatchObject({ kind: "ok" });
    expect(gateCalls).toEqual([]);
    // Adding someone the organization manages NOW still meets the cap.
    expect(await createRosterPerson(domainCaller, { displayName: "Petras Petraitis", relationshipKind: "employee" })).toMatchObject({ kind: "over-plan-cap" });
  });

  it("the evidence import commit and one staged row are the only places that name imported work; no transport forwards it", () => {
    const core = readFileSync("lib/organization-evidence/import-core.ts", "utf8");
    const plan = core.slice(core.indexOf("async function applyPlan("));
    expect(plan).toContain("{ namedByImportedWork: true }");
    const actions = readFileSync("lib/organization-evidence/import-actions.ts", "utf8");
    const door = actions.slice(actions.indexOf("export async function createEvidencePersonAction"));
    expect(door.indexOf("refuseForeignTarget(")).toBeLessThan(door.indexOf("namedByImportedWork"));
    expect(door).toContain('rowId !== "" ? { namedByImportedWork: true } : undefined');
    expect(readFileSync("lib/capabilities/evidence-import-capabilities.ts", "utf8")).not.toContain("namedByImportedWork");
  });

  it("roster import of FORMER people asks for no room", async () => {
    gateAnswer = (cap) => refuse(cap, 50, 50);
    const r = await commitPeopleIngest(domainCaller, {
      sources: [{ name: "Ona Onaitė" }, { name: "Petras Petraitis" }] as never,
      relationship: "former_employee",
    });
    expect(r.kind).not.toBe("over-plan-cap");
    expect(gateCalls).toEqual([]);
    expect(writes).toContain("insert:organization_people");
  });

  it("roster import: the whole batch is checked once, refused as a whole, nothing inserted", async () => {
    gateAnswer = (cap) => refuse(cap, 50, 48);
    const r = await commitPeopleIngest(domainCaller, {
      sources: [{ name: "Ona Onaitė" }, { name: "Petras Petraitis" }, { name: "Rūta Rūtaitė" }] as never,
      relationship: "employee",
    });
    expect(r).toMatchObject({ kind: "over-plan-cap", cap: "organization_people", limit: 50, used: 48 });
    expect(writes).toEqual([]);
    expect(gateCalls).toHaveLength(1);
    expect(gateCalls[0].opts).toEqual({ adding: 3 });
  });
});

describe("projects: every create door goes through the one core", () => {
  it("refused at the cap, nothing inserted", async () => {
    gateAnswer = (cap) => refuse(cap, 10, 10);
    const r = await insertProjectForCompany(client as never, "c-1", { title: "Harbour site", city: null }, { userId: "u-1" });
    expect(r).toEqual({ ok: false, reason: "over_plan_cap", code: "over_plan_cap", cap: "organization_projects", limit: 10, used: 10, next: "business" });
    expect(writes).toEqual([]);
  });

  it("with room, the project is inserted", async () => {
    const r = await insertProjectForCompany(client as never, "c-1", { title: "Harbour site", city: null }, { userId: "u-1" });
    expect(r).toEqual({ ok: true, id: "new" });
    expect(writes).toEqual(["insert:projects"]);
    expect(gateCalls[0]).toMatchObject({ subject: { userId: "u-1", organizationId: "o-1" }, cap: "organization_projects" });
  });
});
