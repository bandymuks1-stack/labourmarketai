import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/auth/session-profile", () => ({ getSessionProfile: vi.fn() }));
vi.mock("@/lib/auth/profile-roles", () => ({ readActiveRoleRows: vi.fn() }));
vi.mock("@/lib/projects/projects", () => ({ callerCompanyId: vi.fn() }));
vi.mock("@/lib/company/team-brigades", () => ({ getTeamBrigadesData: vi.fn() }));
vi.mock("@/lib/projects/assigned-people", () => ({
  mergeAssignedPeople: vi.fn(),
  readTeamAssignedPeople: vi.fn(),
}));

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  ownerOnlySourceVisible,
  readConfirmedClaims,
  readWorkerSkillReadings,
  readWorkerSkills,
  skillsComplete,
  sourceComplete,
  workerSkillReading,
  type WorkforceSourceState,
} from "@/lib/workforce/workforce";

/**
 * A worker detail source is complete only when the database returned FEWER
 * raw rows than the read bound. The reader's `count` leaves out rows it drops
 * (no slug, no worker id), so judging on `count` would let a cut-off read with
 * dropped rows look complete and turn missing rows into proven misses (SEP-7).
 */
function clientReturning(
  rows: unknown[] | null,
  error: { code?: string; message: string } | null = null,
): SupabaseClient {
  const q = {
    select: () => q,
    in: () => q,
    eq: () => q,
    limit: async () => ({ data: rows, error }),
  };
  return { from: () => q } as unknown as SupabaseClient;
}

describe("worker detail completeness is judged on raw rows", () => {
  it("1000 raw rows with some null slugs: count < 1000 but the read is truncated", async () => {
    const rows = Array.from({ length: 1000 }, (_, i) => ({
      worker_id: "w1",
      skills: i % 10 === 0 ? { slug: null } : { slug: `s${i}` },
    }));
    const read = await readWorkerSkills(clientReturning(rows), ["w1"]);
    expect(read.state.count).toBe(900);
    expect(read.state.truncated).toBe(true);
    expect(sourceComplete(read.state)).toBe(false);
  });

  it("fewer raw rows than the bound is complete", async () => {
    const rows = [
      { worker_id: "w1", skills: { slug: "formwork" } },
      { worker_id: "w1", skills: { slug: null } },
    ];
    const read = await readWorkerSkills(clientReturning(rows), ["w1"]);
    expect(read.state.truncated).toBe(false);
    expect(sourceComplete(read.state)).toBe(true);
  });

  it("an errored or unprovisioned source is never complete", () => {
    expect(sourceComplete({ status: "error", count: 0 })).toBe(false);
    expect(sourceComplete({ status: "needs-migration", count: 0 })).toBe(false);
  });
});

/**
 * Confirmed Living-CV claims are the second skill source. A worker whose only
 * matching skill is a confirmed claim must read as UNKNOWN when the claims
 * read did not answer or was cut off — never as a proven miss (SEP-7,
 * decision 0022).
 */
describe("skills are known only when the claims read is complete too", () => {
  const OK: WorkforceSourceState = { status: "ok", count: 3, truncated: false };

  it("a claims read error leaves skills unknown", async () => {
    const read = await readConfirmedClaims(
      clientReturning(null, { code: "XX000", message: "boom" }),
      ["p1"],
    );
    expect(read.state.status).toBe("error");
    expect(read.byProfile.size).toBe(0);
    expect(skillsComplete(OK, read.state)).toBe(false);
  });

  it("a missing claims table is not a complete answer either", async () => {
    const read = await readConfirmedClaims(
      clientReturning(null, { code: "42P01", message: "relation does not exist" }),
      ["p1"],
    );
    expect(read.state.status).toBe("needs-migration");
    expect(skillsComplete(OK, read.state)).toBe(false);
  });

  it("a claims read cut off at its bound leaves skills unknown", async () => {
    const rows = Array.from({ length: 1000 }, (_, i) => ({
      profile_id: "p1",
      normalized_label: i % 2 === 0 ? `claim-${i}` : null,
    }));
    const read = await readConfirmedClaims(clientReturning(rows), ["p1"]);
    expect(read.state.truncated).toBe(true);
    expect(skillsComplete(OK, read.state)).toBe(false);
  });

  it("a clean claims read keeps the skill answer unchanged", async () => {
    const read = await readConfirmedClaims(
      clientReturning([
        { profile_id: "p1", normalized_label: "formwork" },
        { profile_id: "p1", normalized_label: null },
      ]),
      ["p1"],
    );
    expect(read.state).toEqual({ status: "ok", count: 1, truncated: false });
    expect(read.byProfile.get("p1")).toEqual(["formwork"]);
    expect(read.counts.get("p1")).toBe(2);
    expect(skillsComplete(OK, read.state)).toBe(true);
    // The skills read still decides on its own.
    expect(skillsComplete({ status: "error", count: 0 }, read.state)).toBe(false);
  });

  it("no profiles to read is a complete (empty) answer", async () => {
    const read = await readConfirmedClaims(clientReturning([]), []);
    expect(sourceComplete(read.state)).toBe(true);
  });
});

/**
 * Certificates and skill claims the caller cannot see read as nothing —
 * that must be unknown, never a certificate miss.
 */
describe("owner-only sources are unknown for someone else's worker", () => {
  it("a manager cannot see an employee's documents or claims", () => {
    expect(
      ownerOnlySourceVisible({ callerId: "manager", callerIsAdmin: false, workerProfileId: "employee" }),
    ).toBe(false);
  });
  it("a worker without a profile is not visible to a non-admin", () => {
    expect(
      ownerOnlySourceVisible({ callerId: "manager", callerIsAdmin: false, workerProfileId: null }),
    ).toBe(false);
  });
  it("the worker themself and a platform admin see them", () => {
    expect(ownerOnlySourceVisible({ callerId: "p1", callerIsAdmin: false, workerProfileId: "p1" })).toBe(true);
    expect(ownerOnlySourceVisible({ callerId: "admin", callerIsAdmin: true, workerProfileId: "p1" })).toBe(true);
  });
});

/**
 * ONE skill reading, shared by the workforce view and by a surface that holds
 * a project's roster (the move simulation): recorded skills and confirmed
 * claims together, and an answer only where the caller can see both.
 */
describe("one skill reading: recorded skills and confirmed claims together", () => {
  const OK: WorkforceSourceState = { status: "ok", count: 1, truncated: false };

  it("a confirmed claim is a skill like a recorded one, each once", () => {
    expect(
      workerSkillReading({ recorded: ["welding", "tiling"], claimed: ["tiling", "formwork"], skillsState: OK, claimsState: OK, ownerOnlyVisible: true }),
    ).toEqual({ skills: ["welding", "tiling", "formwork"], known: true });
  });

  it("claims the caller cannot see, or a read that did not answer, leave the skills not known", () => {
    const base = { recorded: ["welding"], claimed: [], skillsState: OK, claimsState: OK, ownerOnlyVisible: true };
    expect(workerSkillReading({ ...base, ownerOnlyVisible: false }).known).toBe(false);
    expect(workerSkillReading({ ...base, claimsState: { status: "error", count: 0 } }).known).toBe(false);
    expect(workerSkillReading({ ...base, skillsState: { status: "ok", count: 1, truncated: true } }).known).toBe(false);
  });

  function rosterClient(userId: string | null): SupabaseClient {
    const rows: Record<string, unknown[]> = {
      worker_skills: [
        { worker_id: "w-me", skills: { slug: "welding" } },
        { worker_id: "w-other", skills: { slug: "painting" } },
      ],
      profile_skill_claims: [{ profile_id: "me", normalized_label: "tiling" }],
    };
    const query = (table: string) => {
      const q = { select: () => q, in: () => q, eq: () => q, limit: async () => ({ data: rows[table] ?? [], error: null }) };
      return q;
    };
    return {
      auth: { getUser: async () => ({ data: { user: userId ? { id: userId } : null } }) },
      from: query,
    } as unknown as SupabaseClient;
  }
  const roster = [
    { workerId: "w-me", profileId: "me" },
    { workerId: "w-other", profileId: "other" },
  ];

  it("a roster reads the same way: what is seen, and whether that is the whole answer", async () => {
    const read = await readWorkerSkillReadings(rosterClient("me"), roster);
    // Own skills: both sources, whole. Someone else's claims are not visible
    // to a manager: "painting" is seen, and the list is not the whole answer.
    expect(read.get("w-me")).toEqual({ skills: ["welding", "tiling"], known: true });
    expect(read.get("w-other")).toEqual({ skills: ["painting"], known: false });
  });

  it("nobody signed in sees nobody's skills", async () => {
    const read = await readWorkerSkillReadings(rosterClient(null), roster);
    expect([...read.values()]).toEqual([{ skills: [], known: false }, { skills: [], known: false }]);
  });
});
