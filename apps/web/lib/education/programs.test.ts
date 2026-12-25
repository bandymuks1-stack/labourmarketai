import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { eligibleLearners, isMissingSchemaCode } from "./programs";

/**
 * A database that honours the limits it is asked for, as PostgREST does: the
 * programmes and groups reads return at most their `.limit(n)`, each group's
 * membership list at most its `referencedTable` limit.
 */
const db = vi.hoisted(() => ({
  programs: 0,
  cohorts: 0,
  membersInFirstGroup: 1,
  /**
   * When set, the first group's membership rows, honestly filtered by the
   * embedded status filter the read asks for and cut at the server's
   * 1,000-row embedded cap (PostgREST max-rows), as production does.
   */
  firstGroupRows: null as null | Array<{ profile_id: string; status: string }>,
  /** An error for the page's own waiting-request read. */
  requestsError: null as null | { code: string },
  limits: [] as Array<{ table: string; n: number; referencedTable?: string }>,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: async (name: string) => ({ data: name === "is_education_cohort_internal_decider_v1" ? true : [], error: null }),
    from: (table: string) => {
      let top = Infinity;
      let embedded = Infinity;
      let columns = "";
      let statusFilter: ((status: string) => boolean) | null = null;
      const builder: Record<string, unknown> = {};
      for (const m of ["is", "order", "not"]) builder[m] = () => builder;
      builder.select = (c: string) => {
        columns = c;
        return builder;
      };
      builder.eq = (col: string, v: string) => {
        if (col === "education_cohort_members.status") statusFilter = (s) => s === v;
        return builder;
      };
      builder.in = (col: string, v: string[]) => {
        if (col === "education_cohort_members.status") statusFilter = (s) => v.includes(s);
        return builder;
      };
      builder.limit = (n: number, opts?: { referencedTable?: string }) => {
        db.limits.push({ table, n, referencedTable: opts?.referencedTable });
        if (opts?.referencedTable) embedded = n;
        else top = n;
        return builder;
      };
      builder.then = (resolve: (v: unknown) => void) => {
        if (table === "education_programs") {
          resolve({ data: Array.from({ length: Math.min(db.programs, top) }, (_, i) => ({ id: `p${i}`, name: `P${i}` })), error: null });
          return;
        }
        if (table !== "education_cohorts") {
          resolve({ data: [], error: null });
          return;
        }
        if (db.requestsError && columns.includes("request_label") && statusFilter?.("requested") && !statusFilter("active")) {
          resolve({ data: null, error: db.requestsError });
          return;
        }
        const firstGroup = () =>
          db.firstGroupRows
            ? db.firstGroupRows.filter((r) => !statusFilter || statusFilter(r.status)).slice(0, Math.min(embedded, 1000))
            : Array.from({ length: Math.min(db.membersInFirstGroup, embedded) }, (_, j) => ({
                status: j === 0 ? "requested" : "active",
              }));
        const groups = Array.from({ length: Math.min(db.cohorts, top) }, (_, i) => ({
          id: `c${i}`,
          program_id: "p0",
          name: `C${i}`,
          join_requests_open: true,
          education_cohort_members: i === 0 ? firstGroup() : [],
        }));
        resolve({ data: groups, error: null });
      };
      return builder;
    },
  }),
}));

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

  it("a group whose request list came back with the WHOLE 1,000-row server cap makes the count unknown", async () => {
    const { membershipReadMayBeCut } = await import("@/lib/education/programs");
    const rows = (n: number) => Array.from({ length: n }, () => ({ status: "requested" }));
    expect(membershipReadMayBeCut([{ id: "c1", education_cohort_members: rows(999) }])).toBe(false);
    // PostgREST never returns more than 1,000 embedded rows, so a full cap
    // cannot be told apart from a cut list: unknown, never a partial count.
    expect(membershipReadMayBeCut([{ id: "c1", education_cohort_members: rows(1000) }])).toBe(true);
    expect(membershipReadMayBeCut([{ id: "c1", education_cohort_members: rows(1001) }])).toBe(true);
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
    // on the group's REQUEST list (not its header: a long roster would hide the
    // queue on a phone), rendered whether or not a request still waits
    const anchorAt = section.indexOf("<div id={cohortJoinRequestsAnchorId(c.id)}");
    const listAt = section.indexOf("{c.requests.length > 0 ? (");
    expect(anchorAt).toBeGreaterThan(section.indexOf("key={c.id}"));
    expect(listAt).toBeGreaterThan(anchorAt);
    expect(section.slice(anchorAt, listAt)).not.toContain("? (");
    expect(section.match(/id=\{cohortJoinRequestsAnchorId\(c\.id\)\}/g)).toHaveLength(1);
    expect(cohortJoinRequestsAnchorId("c1")).toBe("cohort-join-requests-c1");
  });

  it("a read that came back with MORE than its bound is not a count (unknown, never a partial number shown as exact)", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(__dirname, "programs.ts"), "utf8");
    const fn = src.slice(src.indexOf("export async function readOpenCohortJoinRequests"));
    expect(fn).toMatch(/programIds\.length > PROGRAMS_READ_LIMIT\) return null/);
    expect(fn).toMatch(/cohorts\.length > COHORTS_READ_LIMIT\) return null/);
    expect(fn).not.toMatch(/>= (PROGRAMS|COHORTS)_READ_LIMIT/);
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
      expect(body).toContain("readCohorts(supabase, programIds");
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
    // every request answered since the link was made: empty, never silently the whole list
    const answered = [{ id: "b", cohorts: [{ id: "b1", requests: [] }] }];
    expect(programsWithPendingRequests(answered)).toEqual([]);
  });

  it("the programmes view applies pending=1 to its own read (no second query)", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const root = join(__dirname, "..", "..");
    const page = readFileSync(join(root, "app", "[locale]", "dashboard", "company", "education", "page.tsx"), "utf8");
    expect(page).toContain('pendingOnly={pending === "1"}');
    const section = readFileSync(join(root, "components", "app", "institution-programs-section.tsx"), "utf8");
    expect(section).toContain("(pendingOnly ? programsWithPendingRequests(read.programs) : read.programs)");
    expect(section).toContain("{shown.map((p) => {");
    // nothing waits any more: the explicit empty state, not the full list
    expect(section).toMatch(/shown\.length === 0 \? \([\s\S]*?data-testid="institution-programs-no-pending">\{t\("noPendingRequests"\)\}/);
    expect(section.match(/readInstitutionPrograms\(/g)).toHaveLength(1);
  });

  it("the chat makes the count line itself the door, through the same line-to-chip mapping", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const root = join(__dirname, "..", "..");
    const messages = readFileSync(join(root, "components", "app", "conversation", "chat", "messages.tsx"), "utf8");
    expect(messages).toContain('import { lineDoorHref } from "@/lib/company/company-home-field-model"');
    expect(messages).toContain('(chips ?? []).filter((c) => c.id.startsWith("link:"))');
    expect(messages).toContain("<TextWithLineDoors text={m.text} chips={m.chips} />");
    // navigation renders as a link with a real href, not a button
    const doors = messages.slice(messages.indexOf("function TextWithLineDoors"), messages.indexOf("Profile growth"));
    expect(doors).toContain("<Link");
    expect(doors).toContain("const href = lineDoorHref(linkChips, i);");
    expect(doors).not.toContain("<button");
    const types = readFileSync(join(root, "components", "app", "conversation", "chat", "types.ts"), "utf8");
    expect(types).toMatch(/line\?: number;/);
  });
});

describe("the programmes view answers for the institution the link named (?org=)", () => {
  const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const workspaces = [
    { kind: "personal" as const, id: "me" },
    { kind: "organization" as const, id: A, governanceRole: "manager" as const },
    { kind: "organization" as const, id: B, relationship: "owner" as const },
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

  it("a revoked governance role with an employee engagement left is unavailable, never a switch (dead end)", async () => {
    const { educationWorkspaceGate } = await import("@/lib/education/programs");
    const D = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const employeeOnly = [...workspaces, { kind: "organization" as const, id: D, relationship: "employee" as const }];
    expect(educationWorkspaceGate(D, A, employeeOnly, A)).toEqual({ kind: "unavailable" });
    expect(educationWorkspaceGate(D, null, employeeOnly)).toEqual({ kind: "unavailable" });
    // a governance role that is no longer a governance role (revoked → null) governs nothing either
    const revoked = [{ kind: "organization" as const, id: D, relationship: "employee" as const, governanceRole: null }];
    expect(educationWorkspaceGate(D, null, revoked)).toEqual({ kind: "unavailable" });
    // negative control: the same organization still governed is the switch
    const governed = [{ kind: "organization" as const, id: D, relationship: "employee" as const, governanceRole: "admin" as const }];
    expect(educationWorkspaceGate(D, A, governed, A)).toEqual({ kind: "changed", organizationId: D });
  });

  it("the gate's 'governs' is the shared projection (authorityForWorkspace), not a second rule", () => {
    const src = readFileSync(resolve(__dirname, "programs.ts"), "utf8");
    const fn = src.slice(src.indexOf("export function educationWorkspaceGate"), src.indexOf("/** The open join requests the brief points to"));
    expect(fn).toContain('if (!target || !authorityForWorkspace(target).canOpen) return { kind: "unavailable" };');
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

describe("the brief's count reads no learner data", () => {
  it("only the group id and each membership row's status are selected", () => {
    const src = readFileSync(resolve(__dirname, "programs.ts"), "utf8");
    expect(src).toContain('const JOIN_REQUEST_COUNT_COLUMNS = "id, education_cohort_members(status)";');
    const fn = src.slice(src.indexOf("export async function readOpenCohortJoinRequests"));
    expect(fn).toContain("readCohorts(supabase, programIds, JOIN_REQUEST_COUNT_COLUMNS)");
    expect(src).toContain("return query(narrowColumns, COHORTS_READ_LIMIT + 1)");
    // negative control: the page's own read still selects the names it shows
    const page = src.slice(src.indexOf("export async function readInstitutionPrograms"), src.indexOf("export async function readOpenCohortJoinRequests"));
    expect(page).toMatch(/readCohorts\(supabase, programIds\)/);
    expect(src.slice(src.indexOf("const JOIN_REQUEST_COUNT_COLUMNS"), src.indexOf("const JOIN_REQUEST_COUNT_COLUMNS") + 80)).not.toMatch(/profile_id|request_label|request_note/);
  });
});

describe("an invited manager's ?org= link reaches the workspace gate", () => {
  it("the page asks whether the person governs the named org BEFORE the role gate", () => {
    const page = readFileSync(resolve(__dirname, "../../app/[locale]/dashboard/company/education/page.tsx"), "utf8");
    const govern = page.indexOf("if (org !== undefined && !workspaceGovernsOrganization(workspace, requestedOrg)) {");
    const role = page.indexOf('await requireRoleOrRedirect(locale, "company");', govern);
    expect(govern).toBeGreaterThan(-1);
    expect(role).toBeGreaterThan(govern);
    expect(page.indexOf("educationWorkspaceGate(org, capabilityOrgId")).toBeGreaterThan(role);
  });

  it("a plain education URL meets the role gate FIRST, before any read or render", () => {
    const page = readFileSync(resolve(__dirname, "../../app/[locale]/dashboard/company/education/page.tsx"), "utf8");
    const body = page.slice(page.indexOf("export default async function CompanyEducationPage"));
    const plain = body.indexOf('if (org === undefined) await requireRoleOrRedirect(locale, "company");');
    expect(plain).toBeGreaterThan(-1);
    // only the locale, the request locale and the query come before it
    const before = body.slice(0, plain);
    expect(before).toContain("await searchParams;");
    expect(before).not.toMatch(/getTranslations|getWorkspaceContext|resolveEmployerCompanyContext|readOrganizationCapabilities|return\s*\(/);
  });

  it("the shell refuses a plain education URL itself; only a ?org= link is left to the page", () => {
    const layout = readFileSync(resolve(__dirname, "../../app/[locale]/dashboard/layout.tsx"), "utf8");
    expect(layout).toMatch(
      /const educationOrgLinkPage =\s*companyMembershipArm && gatedPath === EDUCATION_DOOR_PATH && gateHeaders\.get\(DASHBOARD_ORG_LINK_HEADER\) === "1";/,
    );
    expect(layout).toContain("&& !historyGrantPage && !orgLinkRecoveryPage && !educationOrgLinkPage)");
    // the middleware writes the fact on every dashboard request, so an inbound value never survives
    const mw = readFileSync(resolve(__dirname, "../../middleware.ts"), "utf8");
    expect(mw).toMatch(/headers\.set\(DASHBOARD_ORG_LINK_HEADER, request\.nextUrl\.searchParams\.has\("org"\) \? "1" : "0"\)/);
  });

  it("after the switch the page keeps its #anchor (the brief's door to one group)", () => {
    const page = readFileSync(resolve(__dirname, "../../app/[locale]/dashboard/company/education/page.tsx"), "utf8");
    const changed = page.slice(page.indexOf('testId="education-workspace-changed"'));
    expect(changed).toMatch(/<OpenWorkspaceButton[\s\S]*?keepAnchor[\s\S]*?\/>/);
    const button = readFileSync(resolve(__dirname, "../../components/app/organization/open-workspace-button.tsx"), "utf8");
    expect(button).toContain("const target = keepAnchor ? switchReturnTarget(window.location) : null;");
    expect(button).toContain("if (target) router.replace(target, { scroll: true });");
    // a failed switch never navigates
    expect(button.indexOf("setFailed(true);\n              return;")).toBeGreaterThan(-1);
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

describe("the brief's count at exactly its bounds (one row past each bound is read)", () => {
  beforeEach(() => {
    db.programs = 1;
    db.cohorts = 1;
    db.membersInFirstGroup = 1;
    db.limits.length = 0;
  });
  const count = async () => (await import("@/lib/education/programs")).readOpenCohortJoinRequests("org-1");

  it("the 100th programme still gives the count; the 101st makes it unknown", async () => {
    db.programs = 100;
    expect(await count()).toEqual({ count: 1, cohortId: "c0" });
    expect(db.limits).toContainEqual({ table: "education_programs", n: 101, referencedTable: undefined });
    db.programs = 101;
    expect(await count()).toBeNull();
  });

  it("the 300th group still gives the count; the 301st makes it unknown", async () => {
    db.cohorts = 300;
    expect(await count()).toEqual({ count: 1, cohortId: "c0" });
    expect(db.limits).toContainEqual({ table: "education_cohorts", n: 301, referencedTable: undefined });
    db.cohorts = 301;
    expect(await count()).toBeNull();
  });

  it("a group with 999 request rows still gives the count; the whole 1,000-row cap makes it unknown", async () => {
    db.membersInFirstGroup = 999;
    expect(await count()).toEqual({ count: 1, cohortId: "c0" });
    // never asks past the server cap: a 1,001st embedded row would not come back anyway
    expect(db.limits).toContainEqual({ table: "education_cohorts", n: 1000, referencedTable: "education_cohort_members" });
    expect(db.limits.some((l) => l.referencedTable !== undefined && l.n > 1000)).toBe(false);
    db.membersInFirstGroup = 1000;
    expect(await count()).toBeNull();
    // more wait than the server returns: still unknown
    db.membersInFirstGroup = 5000;
    expect(await count()).toBeNull();
  });

  it("the count reads only waiting requests, so members do not use up the cap", () => {
    const src = readFileSync(resolve(__dirname, "programs.ts"), "utf8");
    const fn = src.slice(src.indexOf("async function readCohorts"), src.indexOf("const full = await query("));
    expect(fn).toContain('.eq("education_cohort_members.status", "requested")');
    expect(fn).toContain('.limit(MEMBERSHIP_ROWS_CAP, { referencedTable: "education_cohort_members" })');
  });

  it("the page's own read keeps its bounds (100 programmes, 300 groups)", () => {
    const src = readFileSync(resolve(__dirname, "programs.ts"), "utf8");
    expect(src).toContain("limit: number = PROGRAMS_READ_LIMIT,");
    expect(src).toContain("const query = (columns: string, limit = COHORTS_READ_LIMIT) =>");
    const page = src.slice(src.indexOf("export async function readInstitutionPrograms"), src.indexOf("export async function readOpenCohortJoinRequests"));
    expect(page).not.toContain("_READ_LIMIT + 1");
  });
});

describe("the request queue never reads denied access as empty (decision 0022)", () => {
  const section = readFileSync(resolve(__dirname, "../../components/app/institution-programs-section.tsx"), "utf8");

  it("?pending=1 for someone who cannot read the queue shows the access state before any empty state", () => {
    const denied = section.indexOf(") : pendingOnly && !read.membersVisible ? (");
    const empty = section.indexOf(") : shown.length === 0 ? (");
    expect(denied).toBeGreaterThan(-1);
    expect(empty).toBeGreaterThan(denied);
    expect(section.slice(denied, empty)).toContain('data-testid="institution-programs-pending-not-for-role">{t("membersNotForRole")}');
    expect(section.slice(denied, empty)).not.toContain("noPendingRequests");
  });

  it("a group's empty request list says nothing waits, only to the decider who can read it", () => {
    const anchor = section.indexOf("<div id={cohortJoinRequestsAnchorId(c.id)}");
    const close = section.indexOf("</div>", anchor);
    const wrapper = section.slice(anchor, close);
    expect(wrapper).toMatch(/\) : read\.membersVisible \? \([\s\S]*?<TargetedCohortNote[\s\S]*?text=\{t\("noPendingRequests"\)\}/);
  });
});

describe("the empty-group line only where the link pointed (decision 0032)", () => {
  const section = readFileSync(resolve(__dirname, "../../components/app/institution-programs-section.tsx"), "utf8");

  it("shows 'nothing waits' only on the group the fragment names", async () => {
    const { hashTargets } = await import("@/components/app/cohort-anchor-notes");
    expect(hashTargets("#cohort-join-requests-c1", "cohort-join-requests-c1")).toBe(true);
    // every other empty group, and the ordinary view without a fragment, stays silent
    expect(hashTargets("#cohort-join-requests-c2", "cohort-join-requests-c1")).toBe(false);
    expect(hashTargets("", "cohort-join-requests-c1")).toBe(false);
    expect(hashTargets("#", "cohort-join-requests-c1")).toBe(false);
    expect(hashTargets("#institution-programs-title", "cohort-join-requests-c1")).toBe(false);
    expect(hashTargets("#%E0%A4%A", "cohort-join-requests-c1")).toBe(false);
  });

  it("the section never renders the line unconditionally per group", () => {
    expect(section).not.toMatch(/<p[^>]*cohort-join-requests-none-[\s\S]*?noPendingRequests/);
    expect(section.match(/t\("noPendingRequests"\)/g)).toHaveLength(2);
    // the pending-only view keeps its own one line for "every request answered"
    expect(section).toContain('data-testid="institution-programs-no-pending">{t("noPendingRequests")}');
  });

  it("a link to a group this view no longer shows says so once (archived since the brief)", async () => {
    const { hashTargetsMissingCohort } = await import("@/components/app/cohort-anchor-notes");
    const rendered = ["cohort-join-requests-c1"];
    expect(hashTargetsMissingCohort("#cohort-join-requests-gone", rendered)).toBe(true);
    expect(hashTargetsMissingCohort("#cohort-join-requests-gone", [])).toBe(true);
    // a rendered group, another anchor, or no fragment: nothing
    expect(hashTargetsMissingCohort("#cohort-join-requests-c1", rendered)).toBe(false);
    expect(hashTargetsMissingCohort("#institution-programs-title", rendered)).toBe(false);
    expect(hashTargetsMissingCohort("", rendered)).toBe(false);
    expect(section).toContain("<MissingCohortNote");
    expect(section).toContain("renderedAnchorIds={shown.flatMap((p) => p.cohorts.map((c) => cohortJoinRequestsAnchorId(c.id)))}");
    expect(section).toContain('text={t("groupUnavailable")}');
  });
});

describe("the page lists every request the brief counted (own read, not cut by older members)", () => {
  beforeEach(() => {
    db.programs = 1;
    db.cohorts = 1;
    db.firstGroupRows = null;
    db.requestsError = null;
    db.limits.length = 0;
  });
  const read = async () => (await import("@/lib/education/programs")).readInstitutionPrograms("org-1");
  const firstCohort = (r: Awaited<ReturnType<typeof read>>) => {
    if (r.status !== "ok") throw new Error("unavailable");
    return r.programs[0].cohorts[0];
  };

  it("1,000 older member rows and one new request: the request is listed", async () => {
    db.firstGroupRows = [
      ...Array.from({ length: 1000 }, (_, i) => ({ profile_id: `m${i}`, status: i % 2 ? "left" : "active" })),
      { profile_id: "new", status: "requested" },
    ];
    const c = firstCohort(await read());
    expect(c.requests.map((r) => r.profileId)).toEqual(["new"]);
    expect(c.requestsMayBeIncomplete).toBe(false);
    expect(c.members).toHaveLength(1000);
    // both reads ask for at most the server cap of waiting rows (the brief's bound)
    expect(db.limits).toContainEqual({ table: "education_cohorts", n: 1000, referencedTable: "education_cohort_members" });
  });

  it("declined and withdrawn rows are in neither read", async () => {
    db.firstGroupRows = [
      { profile_id: "a", status: "declined" },
      { profile_id: "b", status: "withdrawn" },
      { profile_id: "c", status: "active" },
      { profile_id: "d", status: "requested" },
    ];
    const c = firstCohort(await read());
    expect(c.members.map((m) => m.profileId)).toEqual(["c"]);
    expect(c.requests.map((r) => r.profileId)).toEqual(["d"]);
  });

  it("a request list at the whole cap is said to be possibly incomplete", async () => {
    db.firstGroupRows = Array.from({ length: 1200 }, (_, i) => ({ profile_id: `r${i}`, status: "requested" }));
    const c = firstCohort(await read());
    expect(c.requests).toHaveLength(1000);
    expect(c.requestsMayBeIncomplete).toBe(true);
    db.firstGroupRows = Array.from({ length: 999 }, (_, i) => ({ profile_id: `r${i}`, status: "requested" }));
    expect(firstCohort(await read()).requestsMayBeIncomplete).toBe(false);
    const section = readFileSync(resolve(__dirname, "../../components/app/institution-programs-section.tsx"), "utf8");
    expect(section).toMatch(/\{c\.requestsMayBeIncomplete \? \([\s\S]*?tRoot\("evidenceMedia\.import\.truncated"\)/);
  });

  it("a learner accepted between the two reads is shown once, as a member, not also as waiting", async () => {
    db.firstGroupRows = [
      { profile_id: "x", status: "active" },
      { profile_id: "x", status: "requested" },
      { profile_id: "y", status: "requested" },
    ];
    const c = firstCohort(await read());
    expect(c.members.map((m) => m.profileId)).toEqual(["x"]);
    expect(c.requests.map((r) => r.profileId)).toEqual(["y"]);
  });

  it("a read at its programmes or groups bound never lets the pending view say none wait", async () => {
    const r = async () => {
      const res = await read();
      if (res.status !== "ok") throw new Error("unavailable");
      return res.listMayBeIncomplete;
    };
    db.cohorts = 299;
    expect(await r()).toBe(false);
    db.cohorts = 300;
    expect(await r()).toBe(true);
    db.cohorts = 1;
    db.programs = 100;
    expect(await r()).toBe(true);
    const section = readFileSync(resolve(__dirname, "../../components/app/institution-programs-section.tsx"), "utf8");
    const cut = section.indexOf(") : shown.length === 0 && read.listMayBeIncomplete ? (");
    const none = section.indexOf(") : shown.length === 0 ? (");
    expect(cut).toBeGreaterThan(-1);
    expect(none).toBeGreaterThan(cut);
    expect(section.slice(cut, none)).toContain('tRoot("evidenceMedia.import.truncated")');
    expect(section.slice(cut, none)).not.toContain("noPendingRequests");
    // a NON-empty pending list at the bound still says it may be incomplete
    const partial = section.indexOf("{pendingOnly && read.listMayBeIncomplete ? (");
    expect(partial).toBeGreaterThan(none);
    expect(section.slice(partial, partial + 400)).toContain('tRoot("evidenceMedia.import.truncated")');
    // a link to a group past the bound is not called "no longer available"
    expect(section).toMatch(/\{read\.listMayBeIncomplete \? null : \(\s*<MissingCohortNote/);
  });

  it("a failed request read is unavailable, never 'no requests'; missing columns mean none can exist", async () => {
    db.firstGroupRows = [{ profile_id: "d", status: "requested" }];
    db.requestsError = { code: "XX000" };
    expect((await read()).status).toBe("unavailable");
    db.requestsError = { code: "42703" };
    expect(firstCohort(await read()).requests).toEqual([]);
  });
});

describe("a ?org= link to an institution that is no longer the person's (revoked membership)", () => {
  const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

  it("the gate, asked before anything renders, calls it unavailable", async () => {
    const { educationWorkspaceGate } = await import("@/lib/education/programs");
    expect(educationWorkspaceGate(A, null, [{ kind: "personal", id: "me" }])).toEqual({ kind: "unavailable" });
    // still theirs to govern: not this branch (the role gate and the later gate decide)
    expect(educationWorkspaceGate(A, null, [{ kind: "organization", id: A, governanceRole: "manager" }])).toEqual({ kind: "changed", organizationId: A });
    // in the list without governing it: unavailable too
    expect(educationWorkspaceGate(A, null, [{ kind: "organization", id: A }])).toEqual({ kind: "unavailable" });
  });

  it("the page shows the unavailable message with the way home BEFORE the role redirect", () => {
    const page = readFileSync(resolve(__dirname, "../../app/[locale]/dashboard/company/education/page.tsx"), "utf8");
    const govern = page.indexOf("if (org !== undefined && !workspaceGovernsOrganization(workspace, requestedOrg)) {");
    const unavailable = page.indexOf('if (educationWorkspaceGate(org, null, workspace.workspaces).kind === "unavailable") {', govern);
    const role = page.indexOf('await requireRoleOrRedirect(locale, "company");', govern);
    expect(govern).toBeGreaterThan(-1);
    expect(unavailable).toBeGreaterThan(govern);
    expect(role).toBeGreaterThan(unavailable);
    expect(page.slice(unavailable, role)).toContain("return workspaceUnavailable();");
    expect(page).toContain('destination={{ href: "/dashboard", label: tRoot("common.backHome"), testId: "education-workspace-home" }}');
  });

  it("the layout leaves a ?org= education link to the page, so it cannot redirect first", () => {
    const layout = readFileSync(resolve(__dirname, "../../app/[locale]/dashboard/layout.tsx"), "utf8");
    expect(layout).toMatch(/gatedPath === EDUCATION_DOOR_PATH && gateHeaders\.get\(DASHBOARD_ORG_LINK_HEADER\) === "1"/);
  });
});
