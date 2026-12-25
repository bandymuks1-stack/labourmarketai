import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** WHO GETS THE TEAM VIEW: the project's manager, and nobody else. A worker on
 *  the project keeps exactly their own panel; another organization gets the
 *  no-access page. For both, not one of the team reads is started. */
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/projects/project-manage-authority", () => ({ callerManagesProject: vi.fn() }));
vi.mock("@/lib/projects/project-hours", () => ({ getProjectHoursSideBySide: vi.fn(async () => null) }));
vi.mock("@/lib/planning/work-plan", () => ({ listWorkPlanEntries: vi.fn(async () => ({ applied: true, entries: [] })) }));
vi.mock("@/lib/planning/employer-availability", () => ({ getEmployerWorkerAvailability: vi.fn(async () => ({ status: "ok", unavailability: [] })) }));
vi.mock("@/lib/profile/avatar", () => ({ getAvatarForVisibleWorker: vi.fn(async () => null) }));
vi.mock("@/lib/company/org-employee-engagements", () => ({
  ORG_EMPLOYEE_ENGAGEMENTS_LIMIT: 50,
  listOrgEmployeeEngagements: vi.fn(async () => ({ kind: "ok", rows: [{ engagementId: "g1", profileId: "u1", name: "Darbuotojas Nr. 1" }] })),
}));

import { listOrgEmployeeEngagements } from "@/lib/company/org-employee-engagements";
import { getEmployerWorkerAvailability } from "@/lib/planning/employer-availability";
import { listWorkPlanEntries } from "@/lib/planning/work-plan";
import { getAvatarForVisibleWorker } from "@/lib/profile/avatar";
import { getProjectHoursSideBySide } from "@/lib/projects/project-hours";
import { callerManagesProject } from "@/lib/projects/project-manage-authority";
import type { ProjectStagesData } from "@/lib/projects/stages-model";
import { createClient } from "@/lib/supabase/server";
import { TEAM_VIEW_PHOTO_LIMIT, loadProjectTeamFacts, loadProjectTeamPeople } from "./team-view-read";

const P = "00000000-0000-4000-8000-000000000001";
const TODAY = "2026-12-10";
const READS = [getProjectHoursSideBySide, listWorkPlanEntries, getEmployerWorkerAvailability, getAvatarForVisibleWorker, listOrgEmployeeEngagements, createClient];
const stages = Promise.resolve({ applied: true, error: null, stages: [{ id: "s1", responsibleEngagementId: "g1" }] } as unknown as ProjectStagesData);

beforeEach(() => {
  vi.clearAllMocks();
  const from = () => ({ select: () => ({ in: async () => ({ data: [{ id: "w1" }], error: null }) }) });
  vi.mocked(createClient).mockResolvedValue({ from } as never);
});

describe("the team view's reads", () => {
  it("manager of this project: the existing readers, for this project only", async () => {
    vi.mocked(callerManagesProject).mockResolvedValue(true);
    expect(await loadProjectTeamFacts(P, Promise.resolve(TODAY))).not.toBeNull();
    expect(getProjectHoursSideBySide).toHaveBeenCalledWith(P);
    expect(listWorkPlanEntries).toHaveBeenCalledWith(expect.objectContaining({ projectId: P }));
    // Leave that is not over yet, under the session: finished leave cannot
    // push today's out of the bounded read.
    expect(getEmployerWorkerAvailability).toHaveBeenCalledWith(undefined, { endingOnOrAfter: TODAY });
    const people = await loadProjectTeamPeople(P, "o1", ["w1", "w2"], stages);
    // Only the person the database lets this viewer read is openable.
    expect([...(people?.openable ?? [])]).toEqual(["w1"]);
    expect(people?.responsible?.get("g1")).toBe("u1");
  });

  it.each(["worker on the project", "person from another organization"])("%s: null, and no row is requested", async () => {
    vi.mocked(callerManagesProject).mockResolvedValue(false);
    expect(await loadProjectTeamFacts(P, TODAY)).toBeNull();
    expect(await loadProjectTeamPeople(P, "o1", ["w1"], stages)).toBeNull();
    for (const read of READS) expect(read).not.toHaveBeenCalled();
  });
});

describe("the role on the project", () => {
  const database = (roles: { data: unknown; error: unknown }) =>
    vi.mocked(createClient).mockResolvedValue({
      from: (table: string) =>
        table === "project_worker_assignments"
          ? { select: () => ({ eq: () => ({ eq: async () => roles }) }) }
          : { select: () => ({ in: async () => ({ data: [{ id: "w1" }], error: null }) }) },
    } as never);
  beforeEach(() => vi.mocked(callerManagesProject).mockResolvedValue(true));

  it("comes with the person's own assignment", async () => {
    database({ data: [{ id: "a1", worker_id: "w1", project_role: "Meistras" }, { id: "a2", worker_id: "w2", project_role: null }], error: null });
    const people = await loadProjectTeamPeople(P, "o1", ["w1", "w2"], stages);
    expect(people?.roles?.get("w1")).toEqual({ assignmentId: "a1", role: "Meistras" });
    expect(people?.roles?.get("w2")).toEqual({ assignmentId: "a2", role: null });
  });
  it("a database without the column hides the roles and nothing else", async () => {
    database({ data: null, error: { code: "42703" } });
    const people = await loadProjectTeamPeople(P, "o1", ["w1"], stages);
    expect(people?.roles).toBeNull();
    expect([...(people?.openable ?? [])]).toEqual(["w1"]);
  });
});

describe("bounded reads behind the view", () => {
  beforeEach(() => vi.mocked(callerManagesProject).mockResolvedValue(true));

  it("a full engagement page that lacks a stage's responsible person is not readable, never 'nobody'", async () => {
    const page = (ids: readonly string[]) =>
      vi.mocked(listOrgEmployeeEngagements).mockResolvedValueOnce({
        kind: "ok",
        rows: ids.map((id, i) => ({ engagementId: id, profileId: `u${i}`, name: `Darbuotojas Nr. ${i}`, journalReviewEnabled: false })),
      });
    const others = Array.from({ length: 50 }, (_, i) => `x${i}`);
    page(others);
    const cut = await loadProjectTeamPeople(P, "o1", [], stages);
    expect(cut).not.toBeNull();
    expect(cut?.responsible).toBeNull();
    expect(listOrgEmployeeEngagements).toHaveBeenCalledTimes(1);
    // The same full page WITH the responsible person answers the question.
    page(["g1", ...others.slice(1)]);
    expect((await loadProjectTeamPeople(P, "o1", [], stages))?.responsible?.get("g1")).toBe("u0");
    // A page that is not full is complete: the engagement is simply not there.
    page(others.slice(0, 10));
    expect((await loadProjectTeamPeople(P, "o1", [], stages))?.responsible?.size).toBe(10);
  });

  it("photos are asked for one screenful of people, each once", async () => {
    const ids = Array.from({ length: 70 }, (_, i) => `w${i}`);
    const people = await loadProjectTeamPeople(P, "o1", [...ids, "w0"], stages);
    expect(getAvatarForVisibleWorker).toHaveBeenCalledTimes(TEAM_VIEW_PHOTO_LIMIT);
    expect(people?.photos.size).toBe(TEAM_VIEW_PHOTO_LIMIT);
    expect(TEAM_VIEW_PHOTO_LIMIT).toBeLessThanOrEqual(24);
  });
});

describe("the page keeps the view in the manager branch", () => {
  const page = readFileSync("app/[locale]/dashboard/projects/[id]/page.tsx", "utf8");
  it("a worker's panel and the no-access page are returned before the view is built", () => {
    const worker = page.indexOf("<WorkerProjectPanel");
    const none = page.indexOf('data-testid="stadium-not-authorized"');
    const built = page.indexOf("buildProjectTeamView({");
    expect(worker).toBeGreaterThan(0);
    expect(none).toBeGreaterThan(worker);
    expect(built).toBeGreaterThan(none);
    expect(page.indexOf("<ProjectTeamView")).toBeGreaterThan(built);
    expect(page).toMatch(/const early = managesProject \? startManagerReads\(supabase, id\) : null;/);
  });
  it("the worker's own panel does not use the view or its reads", () => {
    for (const f of ["components/app/worker-project-panel.tsx", "lib/projects/worker-project-access.ts"]) {
      expect(readFileSync(f, "utf8"), f).not.toMatch(/team-view/);
    }
  });
});
