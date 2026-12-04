import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { eligibleLearners, isMissingSchemaCode } from "./programs";

/**
 * WHAT THIS PROTECTS.
 *
 * `set_education_cohort_member_v1` refuses any profile without an ACTIVE
 * `student` engagement context on the institution's organisation
 * (`not_a_linked_learner`, 42501). The assignable list was built from
 * accepted INVITATIONS alone, and an invitation row never expires — so a
 * learner whose student relationship had ended stayed in the dropdown and
 * the institution got a permission error for a name the product had just
 * offered it.
 *
 * Eligibility must therefore be the same predicate the RPC enforces, while
 * the LABEL stays the institution's own invitation text (least-privilege
 * ruling 2026-08-27).
 */
describe("assignable learners — eligibility is the live relationship (pure)", () => {
  const labels = new Map([
    ["p-active", "Ona Onaitė"],
    ["p-ended", "Jonas Jonaitis"],
  ]);

  it("offers a learner whose student relationship is active", () => {
    expect(eligibleLearners(labels, new Set(["p-active", "p-ended"]))).toEqual([
      { profileId: "p-active", label: "Ona Onaitė" },
      { profileId: "p-ended", label: "Jonas Jonaitis" },
    ]);
  });

  it("DROPS a learner whose invitation is still accepted but whose relationship ended", () => {
    // The regression this exists for: `p-ended` has a permanent accepted
    // invitation and no active context. Offering it produced a 42501.
    expect(eligibleLearners(labels, new Set(["p-active"]))).toEqual([
      { profileId: "p-active", label: "Ona Onaitė" },
    ]);
  });

  it("offers nobody when no relationship is active, rather than everybody", () => {
    expect(eligibleLearners(labels, new Set())).toEqual([]);
  });

  it("never invents a label for an active learner the institution cannot name", () => {
    // A live student context with no invitation the institution can read is
    // deliberately NOT offered — naming that person would disclose more than
    // the least-privilege ruling allows.
    expect(eligibleLearners(labels, new Set(["p-active", "stranger"]))).toEqual([
      { profileId: "p-active", label: "Ona Onaitė" },
    ]);
  });

  it("holds no state between calls", () => {
    const ids = new Set(["p-active"]);
    expect(eligibleLearners(labels, ids)).toEqual(eligibleLearners(labels, ids));
  });
});

describe("institution programmes read — shape guarantees", () => {
  const src = readFileSync(resolve(__dirname, "programs.ts"), "utf8");
  const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");

  it("reads the eligibility set from the canonical relationship, scoped and active", () => {
    expect(code).toMatch(/\.from\("engagement_contexts"\)/);
    expect(code).toMatch(/\.eq\("relationship_slug", "student"\)/);
    expect(code).toMatch(/\.eq\("status", "active"\)/);
    expect(code).toMatch(/\.eq\("organization_id", organizationId\)/);
  });

  it("composes the offered list ONLY through the intersection", () => {
    expect(code).toMatch(/const assignable = eligibleLearners\(/);
    // Negative control: the old unconditional mapping must not come back.
    expect(code).not.toMatch(/\[\.\.\.labelByProfile\.entries\(\)\]\.map/);
  });

  it("degrades a failed eligibility read to unavailable, never to an empty list", () => {
    expect(code).toMatch(/ctxRes\.error/);
    expect(code).toMatch(/if \([^)]*ctxRes\.error\) return \{ status: "unavailable" \}/);
  });

  it("still reads labels only from the institution's own invitations", () => {
    expect(code).toMatch(/\.from\("invitations"\)/);
    expect(code).not.toMatch(/\.from\("workers"\)/);
    expect(code).not.toMatch(/\.from\("profiles"\)/);
    expect(code).not.toMatch(/\.from\("worker_skills"\)/);
  });

  it("keeps the missing-schema classifier", () => {
    expect(isMissingSchemaCode("42P01")).toBe(true);
    expect(isMissingSchemaCode("PGRST116")).toBe(false);
    expect(isMissingSchemaCode(undefined)).toBe(false);
  });
});

describe("open join requests for the institution's brief (J-12 attention)", () => {
  it("counts only requested rows; members, declined and withdrawn rows are not requests", async () => {
    const { summarizeJoinRequests } = await import("@/lib/education/programs");
    expect(
      summarizeJoinRequests([
        { id: "c0", education_cohort_members: [{ status: "active" }] },
        {
          id: "c1",
          education_cohort_members: [
            { status: "requested" },
            { status: "active" },
            { status: "declined" },
            { status: "requested" },
          ],
        },
        { id: "c2", education_cohort_members: [{ status: "withdrawn" }, { status: "left" }] },
        { id: "c3", education_cohort_members: null },
      ]),
    ).toEqual({ count: 2, cohortId: "c1" });
    expect(summarizeJoinRequests([{ id: "c1", education_cohort_members: [{ status: "active" }] }])).toEqual({
      count: 0,
      cohortId: null,
    });
  });

  it("a group whose membership list reached the 1,000-row API cap makes the count unknown", async () => {
    const { membershipReadMayBeCut } = await import("@/lib/education/programs");
    const rows = (n: number) => Array.from({ length: n }, () => ({ status: "requested" }));
    expect(membershipReadMayBeCut([{ id: "c1", education_cohort_members: rows(999) }])).toBe(false);
    expect(membershipReadMayBeCut([{ id: "c1", education_cohort_members: rows(1000) }])).toBe(true);
    expect(membershipReadMayBeCut([{ id: "c1", education_cohort_members: null }])).toBe(false);
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(__dirname, "programs.ts"), "utf8");
    const fn = src.slice(src.indexOf("export async function readOpenCohortJoinRequests"));
    expect(fn).toMatch(/if \(membershipReadMayBeCut\(cohorts\)\) return null;\s*return summarizeJoinRequests\(cohorts\)/);
  });

  it("requests in several groups open the programmes filtered to the groups holding them", async () => {
    const { summarizeJoinRequests, joinRequestsHref } = await import("@/lib/education/programs");
    const spread = summarizeJoinRequests([
      { id: "c1", education_cohort_members: [{ status: "requested" }] },
      { id: "c2", education_cohort_members: [{ status: "requested" }, { status: "requested" }] },
    ]);
    expect(spread).toEqual({ count: 3, cohortId: null });
    expect(joinRequestsHref(spread.cohortId, "org-1")).toBe(
      "/dashboard/company/education?view=programs&pending=1&org=org-1#institution-programs-title",
    );
  });

  it("the door opens the group holding the waiting requests, by the id the page renders", async () => {
    const { joinRequestsHref, cohortJoinRequestsAnchorId } = await import("@/lib/education/programs");
    expect(joinRequestsHref("c1", "org-1")).toBe(
      "/dashboard/company/education?view=programs&org=org-1#cohort-join-requests-c1",
    );
    // the institution id is encoded like every other `org=` link
    expect(joinRequestsHref("c1", "a b")).toContain("org=a%20b#");
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const section = readFileSync(join(__dirname, "..", "..", "components", "app", "institution-programs-section.tsx"), "utf8");
    // on the group's own row, rendered whether or not a request still waits
    const row = section.slice(section.indexOf("key={c.id}"), section.indexOf("data-testid={`cohort-${c.id}`}"));
    expect(row).toContain("id={cohortJoinRequestsAnchorId(c.id)}");
    expect(section.match(/id=\{cohortJoinRequestsAnchorId\(c\.id\)\}/g)).toHaveLength(1);
    expect(cohortJoinRequestsAnchorId("c1")).toBe("cohort-join-requests-c1");
  });

  it("a read that reached its bound is not a count (unknown, never a partial number shown as exact)", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(__dirname, "programs.ts"), "utf8");
    const fn = src.slice(src.indexOf("export async function readOpenCohortJoinRequests"));
    expect(fn).toMatch(/programIds\.length >= PROGRAMS_READ_LIMIT\) return null/);
    expect(fn).toMatch(/cohorts\.length >= COHORTS_READ_LIMIT\) return null/);
    expect(src).toContain(".limit(PROGRAMS_READ_LIMIT)");
    expect(src).toContain(".limit(COHORTS_READ_LIMIT)");
  });

  it("the brief says it only for a known count above zero, with the programmes door", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const brief = readFileSync(join(__dirname, "..", "conversation", "opening-brief.ts"), "utf8");
    expect(brief).toContain("readOpenCohortJoinRequests(ws.organizationId)");
    expect(brief).toMatch(/requests !== null && requests\.count > 0/);
    expect(brief).toContain(
      'addChip(`link:${joinRequestsHref(requests.cohortId, ws.organizationId)}`, t("chipProgrammes"), lines.length - 1)',
    );
  });

  it("the count shares the decider gate of the programmes read (unknown is null, never 0)", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(__dirname, "programs.ts"), "utf8");
    const fn = src.slice(src.indexOf("export async function readOpenCohortJoinRequests"));
    expect(fn).toContain('rpc("is_education_cohort_internal_decider_v1"');
    expect(fn).toMatch(/deciderRes\.data !== true\) return null/);
  });

  it("the count reads exactly the programmes and cohorts the page shows (shared queries, same order and limits)", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(__dirname, "programs.ts"), "utf8");
    const page = src.slice(src.indexOf("export async function readInstitutionPrograms"), src.indexOf("export async function readOpenCohortJoinRequests"));
    const fn = src.slice(src.indexOf("export async function readOpenCohortJoinRequests"));
    for (const body of [page, fn]) {
      expect(body).toContain("readActivePrograms(");
      expect(body).toContain("readCohorts(supabase, programIds)");
      expect(body).not.toContain('.from("education_programs")');
      expect(body).not.toContain('.from("education_cohorts")');
    }
  });

  it("pending=1 narrows the page's own read to the groups holding waiting requests", async () => {
    const { programsWithPendingRequests } = await import("@/lib/education/programs");
    const req = [{ profileId: "p1" }];
    const programs = [
      { id: "a", cohorts: [{ id: "a1", requests: [] }, { id: "a2", requests: req }] },
      { id: "b", cohorts: [{ id: "b1", requests: [] }] },
      { id: "c", cohorts: [{ id: "c1", requests: req }] },
    ];
    expect(programsWithPendingRequests(programs)).toEqual([
      { id: "a", cohorts: [{ id: "a2", requests: req }] },
      { id: "c", cohorts: [{ id: "c1", requests: req }] },
    ]);
    // every request answered since the link was made: the whole list, never an empty page
    const answered = [{ id: "b", cohorts: [{ id: "b1", requests: [] }] }];
    expect(programsWithPendingRequests(answered)).toBe(answered);
  });

  it("the programmes view applies pending=1 to its own read (no second query)", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const root = join(__dirname, "..", "..");
    const page = readFileSync(join(root, "app", "[locale]", "dashboard", "company", "education", "page.tsx"), "utf8");
    expect(page).toContain('pendingOnly={pending === "1"}');
    const section = readFileSync(join(root, "components", "app", "institution-programs-section.tsx"), "utf8");
    expect(section).toContain("(pendingOnly ? programsWithPendingRequests(read.programs) : read.programs).map(");
    expect(section.match(/readInstitutionPrograms\(/g)).toHaveLength(1);
  });

  it("the chat makes the count line itself the door, through the same line-to-chip mapping", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const root = join(__dirname, "..", "..");
    const messages = readFileSync(join(root, "components", "app", "conversation", "chat", "messages.tsx"), "utf8");
    expect(messages).toContain('import { lineDoorHref } from "@/lib/company/company-home-field-model"');
    expect(messages).toContain('(chips ?? []).filter((c) => c.id.startsWith("link:"))');
    expect(messages).toContain("<TextWithLineDoors text={m.text} chips={m.chips} onChip={h.onChip} />");
    const types = readFileSync(join(root, "components", "app", "conversation", "chat", "types.ts"), "utf8");
    expect(types).toMatch(/line\?: number;/);
  });
});

describe("the programmes view answers for the institution the link named (?org=)", () => {
  const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const workspaces = [
    { kind: "personal", id: "me" },
    { kind: "organization", id: A },
    { kind: "organization", id: B },
  ];

  it("renders without org, with a malformed org, or for the same institution", async () => {
    const { educationWorkspaceGate } = await import("@/lib/education/programs");
    expect(educationWorkspaceGate(undefined, A, workspaces)).toEqual({ kind: "render" });
    expect(educationWorkspaceGate("not-a-uuid", A, workspaces)).toEqual({ kind: "render" });
    expect(educationWorkspaceGate(A.toUpperCase(), A, workspaces, A)).toEqual({ kind: "render" });
  });

  it("a link for B while A is active offers the switch to B instead of A's programmes", async () => {
    const { educationWorkspaceGate } = await import("@/lib/education/programs");
    expect(educationWorkspaceGate(B, A, workspaces, A)).toEqual({ kind: "changed", organizationId: B });
    expect(educationWorkspaceGate([B, A], A, workspaces, A)).toEqual({ kind: "changed", organizationId: B });
    // nothing rendered here at all (active workspace not an institution): still B's switch
    expect(educationWorkspaceGate(B, undefined, workspaces, "me")).toEqual({ kind: "changed", organizationId: B });
  });

  it("an institution the person is not in, or already active without rendering, is unavailable", async () => {
    const { educationWorkspaceGate } = await import("@/lib/education/programs");
    const C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    expect(educationWorkspaceGate(C, A, workspaces, A)).toEqual({ kind: "unavailable" });
    expect(educationWorkspaceGate(B, A, workspaces, B)).toEqual({ kind: "unavailable" });
  });

  it("the page checks org BEFORE it renders or redirects, with the existing notices", async () => {
    const { join } = await import("node:path");
    const root = join(__dirname, "..", "..");
    const page = readFileSync(join(root, "app", "[locale]", "dashboard", "company", "education", "page.tsx"), "utf8");
    const gateAt = page.indexOf("educationWorkspaceGate(org, capabilityOrgId");
    expect(gateAt).toBeGreaterThan(-1);
    expect(gateAt).toBeLessThan(page.indexOf('declaredCapabilities.includes("training_provider")'));
    expect(page).toContain('testId="education-workspace-changed"');
    expect(page).toContain("<OpenWorkspaceButton");
    expect(page).toContain('review("workspaceChanged")');
    expect(page).toContain('review("workspaceUnavailable")');
  });
});

describe("the pending filter never hides connected learners from the empty-state", () => {
  it("active members are read from every group of the programme", async () => {
    const { programActiveMemberIds, programsWithPendingRequests } = await import("@/lib/education/programs");
    const program = {
      id: "p",
      cohorts: [
        { id: "c1", requests: [], members: [{ profileId: "m1", status: "active" }] },
        { id: "c2", requests: [{ profileId: "r1" }], members: [{ profileId: "r1", status: "requested" }] },
      ],
    };
    const [shown] = programsWithPendingRequests([program]);
    expect(shown.cohorts.map((c) => c.id)).toEqual(["c2"]);
    // the narrowed programme alone would say "no connected learners"
    expect(programActiveMemberIds(shown).size).toBe(0);
    expect([...programActiveMemberIds(program)]).toEqual(["m1"]);
  });

  it("the section computes the prompt from the whole programme, then filters for display", () => {
    const section = readFileSync(resolve(__dirname, "../../components/app/institution-programs-section.tsx"), "utf8");
    expect(section).toContain("programActiveMemberIds(read.programs.find((full) => full.id === p.id) ?? p)");
    expect(section).not.toMatch(/const memberIds = new Set\(p\.cohorts/);
  });
});
