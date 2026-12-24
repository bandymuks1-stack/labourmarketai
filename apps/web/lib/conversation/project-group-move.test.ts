import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * SEVERAL PEOPLE BETWEEN TWO PROJECTS (owner vision, chapter X): both projects
 * before and after, from rows; unknown stays unknown; nothing is written; no
 * project outside the acting organization. Synthetic people only.
 */
const h = vi.hoisted(() => ({
  projects: { kind: "projects", projects: [] } as unknown,
  ops: {} as Record<string, unknown>,
  tasks: {} as Record<string, unknown>,
  teams: { status: "ok", byProject: new Map() } as unknown,
  brigades: { applied: false } as unknown,
  skills: new Map<string, { skills: string[]; known: boolean }>(),
  activeWorkspace: "org-a",
  listScopes: [] as unknown[],
  commitments: { status: "ok", commitments: [], undatedProjects: [] } as unknown,
  availability: { status: "ok", unavailability: [], managedWorkerCount: 0 } as unknown,
  opsReads: [] as string[],
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
vi.mock("@/lib/company/active-organization", () => ({
  getWorkspaceContext: async () => ({ activeWorkspaceId: h.activeWorkspace }),
}));
vi.mock("@/lib/projects/project-workspace", () => ({
  loadProjectsForResult: async (scope?: unknown) => {
    h.listScopes.push(scope);
    return h.projects;
  },
}));
vi.mock("@/lib/projects/operations", () => ({
  getProjectOperations: async (id: string) => {
    h.opsReads.push(id);
    return h.ops[id] ?? null;
  },
}));
vi.mock("@/lib/tasks/tasks", () => ({ listProjectTasks: async (id: string) => h.tasks[id] }));
vi.mock("@/lib/projects/team-assignment", () => ({ getProjectTeamAssignments: async () => h.teams }));
vi.mock("@/lib/company/team-brigades", () => ({ getTeamBrigadesData: async () => h.brigades }));
// The skill reading itself (worker_skills + confirmed claims + visibility) is
// `workforce.ts`'s and is tested there; here it arrives as its answer.
vi.mock("@/lib/workforce/workforce", () => ({ readWorkerSkillReadings: async () => h.skills }));
vi.mock("@/lib/planning/employer-committed-work", () => ({ getEmployerWorkerCommitments: async () => h.commitments }));
vi.mock("@/lib/planning/employer-availability", () => ({
  getEmployerWorkerAvailability: async () => h.availability,
  unavailabilityOverlaps: () => false,
}));

const { loadGroupMovePeople, loadGroupMoveProjects, loadProjectGroupMoveWhatIf } = await import("./project-move");
const { clashAfterMove, selectionAfterMove } = await import("./project-group-move-model");

const person = (n: number, over: Record<string, unknown> = {}) => ({
  workerId: `w${n}`,
  workerProfileId: `p${n}`,
  name: `Darbuotojas Nr. ${n}`,
  viaTeam: false,
  readinessItems: [],
  ...over,
});
const project = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  title: `Projektas ${id}`,
  city: null,
  country: "LT",
  startDate: "2027-03-01",
  endDate: "2027-03-31",
  status: "live",
  ...over,
});
/** A whole skill answer, and one that is only what the caller can see. */
const whole = (...skills: string[]) => ({ skills, known: true });
const seen = (...skills: string[]) => ({ skills, known: false });
const task = (title: string, assigneeProfileId: string | null, status = "todo") => ({ title, assigneeProfileId, status });
const ok = (tasks: unknown[]) => ({ status: "ok", tasks, error: null });
const run = (ids: string[], to = "B") =>
  loadProjectGroupMoveWhatIf({ workerProfileIds: ids, fromProjectId: "A", toProjectId: to });
const scenario = async (ids: string[]) => {
  const r = await run(ids);
  if (r.kind !== "ok") throw new Error(r.kind);
  return r.whatIf;
};

beforeEach(() => {
  h.opsReads.length = 0;
  h.listScopes.length = 0;
  h.activeWorkspace = "org-a";
  h.projects = {
    kind: "projects",
    projects: ["A", "B"]
      .map((projectId) => ({ projectId, title: projectId, status: "live", city: null, orgName: null }))
      .concat([{ projectId: "DONE", title: "DONE", status: "completed", city: null, orgName: null }]),
  };
  h.ops = {
    A: {
      project: project("A"),
      workers: [
        person(1, { readinessItems: [{ itemKey: "x", label: "x", status: "checked", note: null }] }),
        person(2, { viaTeam: true }),
        person(3),
      ],
    },
    B: { project: project("B"), workers: [person(4)] },
    FOREIGN: { project: project("FOREIGN"), workers: [] },
  };
  h.tasks = {
    A: ok([task("Klijuoti", "p1"), task("Baigta", "p1", "done"), task("Kita", "p3")]),
    B: ok([task("Laukia", null), task("Paskirta", "p4")]),
  };
  h.teams = { status: "ok", byProject: new Map([["A", [{ teamOrgId: "T", teamName: "Pirma", members: [{ profileId: "p2" }] }]]]) };
  h.brigades = { applied: true, teams: [{ id: "S", name: "Antra", members: [{ profileId: "p1" }, { profileId: "p3" }, { profileId: "p9" }] }, { id: "N", name: "Kitur", members: [{ profileId: "p9" }] }] };
  h.skills = new Map([["w1", whole("tiling", "welding")], ["w2", whole()], ["w3", whole("welding")], ["w4", whole("painting")]]);
  h.commitments = { status: "ok", commitments: [], undatedProjects: [] };
  h.availability = { status: "ok", unavailability: [], managedWorkerCount: 3 };
});

describe("what can be picked", () => {
  it("offers the acting organization's projects that are not completed", async () => {
    const r = await loadGroupMoveProjects();
    expect(r.kind === "ok" && r.projects.map((p) => p.projectId)).toEqual(["A", "B"]);
  });

  it("leaves completed projects out before the read's bound, not after it", async () => {
    await loadGroupMoveProjects();
    expect(h.listScopes).toEqual(["unfinished"]);
    const read = readFileSync(join(__dirname, "..", "projects", "project-workspace.ts"), "utf8");
    expect(read).toContain('read.or("status.is.null,status.neq.completed").limit(PROJECT_PICK_LIMIT)');
  });

  it("a screen rendered for another workspace reads nothing", async () => {
    const stale = { expectedWorkspaceId: "org-b" };
    expect((await loadGroupMoveProjects(stale)).kind).toBe("stale-context");
    expect((await loadGroupMovePeople({ fromProjectId: "A", ...stale })).kind).toBe("stale-context");
    expect((await loadProjectGroupMoveWhatIf({ workerProfileIds: ["p1"], fromProjectId: "A", toProjectId: "B", ...stale })).kind).toBe("stale-context");
    expect(h.listScopes).toEqual([]);
    expect(h.opsReads).toEqual([]);
    // The same workspace (ids compare case-insensitively) and a caller that
    // displays none are read as before.
    expect((await loadGroupMoveProjects({ expectedWorkspaceId: "ORG-A" })).kind).toBe("ok");
    expect((await loadGroupMoveProjects({ expectedWorkspaceId: null })).kind).toBe("ok");
  });

  it("without an organization workspace there is nothing to read: 'no company', not a failure", async () => {
    // The list is the employer resolver's (the ACTIVE workspace): in the
    // personal workspace it names no company, whatever the person manages
    // elsewhere and whatever the page around the simulation lists (FN-3.14).
    const list = readFileSync(join(__dirname, "..", "projects", "project-workspace.ts"), "utf8");
    expect(list).toMatch(/const ctx = await resolveEmployerCompanyContext\(\);\s+if \(ctx\.kind !== "ok"\) return \{ kind: "no-company-context" \};/);
    const resolver = readFileSync(join(__dirname, "..", "company", "employer-company-context.ts"), "utf8");
    expect(resolver).toContain('if (activeId === PERSONAL_WORKSPACE_ID) return unavailable("personal-workspace");');

    h.projects = { kind: "no-company-context" };
    const personal = { expectedWorkspaceId: null };
    expect((await loadGroupMoveProjects(personal)).kind).toBe("no-company");
    expect((await loadGroupMovePeople({ fromProjectId: "A", ...personal })).kind).toBe("no-company");
    expect((await loadProjectGroupMoveWhatIf({ workerProfileIds: ["p1"], fromProjectId: "A", toProjectId: "B", ...personal })).kind).toBe("no-company");
    expect(h.opsReads).toEqual([]);
  });

  it("offers assigned teams and own teams, each with the members who are there", async () => {
    const r = await loadGroupMovePeople({ fromProjectId: "A" });
    if (r.kind !== "ok") throw new Error(r.kind);
    expect(r.people).toHaveLength(3);
    expect(r.teams).toEqual([
      { teamId: "T", name: "Pirma", memberIds: ["p2"] },
      { teamId: "S", name: "Antra", memberIds: ["p1", "p3"] },
    ]);
  });

  it("a project outside the acting organization is refused before it is read", async () => {
    expect((await loadGroupMovePeople({ fromProjectId: "FOREIGN" })).kind).toBe("not-found");
    expect((await run(["p1"], "FOREIGN")).kind).toBe("not-found");
    expect((await run(["p1"], "DONE")).kind).toBe("not-found");
    expect(h.opsReads).toEqual([]);
  });
});

describe("both projects before and after", () => {
  it("counts people, tasks, checklist rows and recorded skills from rows", async () => {
    const w = await scenario(["p1", "p2"]);
    expect(w.from).toMatchObject({
      headcountBefore: 3,
      headcountAfter: 1,
      openTasksLeft: 1,
      readinessChecked: 1,
      readinessTotal: 1,
      skillsLost: ["tiling"],
    });
    expect(w.to).toMatchObject({
      headcountBefore: 1,
      headcountAfter: 3,
      unassignedTasks: 1,
      skillsGained: ["tiling", "welding"],
    });
    expect(w.movingSkills).toEqual(["tiling", "welding"]);
    expect(w.people.map((p) => [p.name, p.through, p.staysThroughTeam, p.dates])).toEqual([
      ["Darbuotojas Nr. 1", "person", false, "clear"],
      ["Darbuotojas Nr. 2", "team", false, "clear"],
    ]);
    expect(w.people[0].openTasks).toEqual(["Klijuoti"]);
  });

  it("a person already on the destination is not counted as arriving twice", async () => {
    (h.ops.B as { workers: unknown[] }).workers.push(person(1));
    const w = await scenario(["p1", "p3"]);
    expect(w.to).toMatchObject({ headcountBefore: 2, headcountAfter: 3 });
    expect(w.people[0].alreadyThere).toBe(true);
  });

  it("names a clash on the destination's dates, and ignores the two projects themselves", async () => {
    const c = { kind: "project", startDate: "2027-03-10", endDate: "2027-04-10" };
    h.commitments = {
      status: "ok",
      undatedProjects: [],
      commitments: [
        { ...c, workerId: "w1", sourceId: "C", label: "Projektas C" },
        { ...c, workerId: "w3", sourceId: "A", label: "Projektas A" },
      ],
    };
    const w = await scenario(["p1", "p3"]);
    expect(w.people[0]).toMatchObject({
      dates: "clash",
      clashes: [{ source: "project", label: "Projektas C", start: "2027-03-10", end: "2027-03-31" }],
    });
    expect(w.people[1].dates).toBe("clear");
  });

  it("refuses a scenario whose people are no longer all on the source", async () => {
    expect((await run(["p1", "p4"])).kind).toBe("not-found");
    expect((await run([])).kind).toBe("not-found");
    expect((await run(["p1"], "A")).kind).toBe("not-found");
  });
});

describe("unknown is never shown as none", () => {
  it("failed or cut reads answer null, and unread calendars answer unknown", async () => {
    h.tasks = { A: { status: "ok", tasks: [], error: "x" }, B: ok(Array.from({ length: 200 }, () => task("t", null))) };
    h.skills = new Map();
    h.availability = { status: "error" };
    h.teams = { status: "unavailable" };
    const w = await scenario(["p1"]);
    expect(w.from).toMatchObject({ headcountAfter: null, openTasksLeft: null, skillsLost: null });
    expect(w.to).toMatchObject({ unassignedTasks: null, skillsGained: null });
    expect(w.movingSkills).toEqual([]);
    // Unread team rows do not take the individual assignment away: the person
    // is still movable; what is not known is whether a team keeps them.
    expect(w.people[0]).toMatchObject({ openTasks: null, through: "person", staysThroughTeam: null, dates: "unknown" });
  });

  it("a team store that is not there is unknown too, never 'nobody is movable'", async () => {
    h.teams = { status: "needs_migration" };
    const w = await scenario(["p1", "p2"]);
    expect(w.people.map((p) => [p.through, p.staysThroughTeam])).toEqual([["person", null], ["team", false]]);
    expect(w.from.headcountAfter).toBeNull();
  });

  it("a destination with a start and no end date is never 'clear'", async () => {
    h.ops.B = { project: project("B", { endDate: null }), workers: [] };
    // Away 10–20 March; the project starts 1 March and has no recorded end.
    h.availability = { status: "ok", managedWorkerCount: 3, unavailability: [{ workerId: "w1", item: { id: "abs", startDate: "2027-03-10", endDate: "2027-03-20" } }] };
    const w = await scenario(["p1", "p3"]);
    expect(w.people.map((p) => p.dates)).toEqual(["unknown", "unknown"]);
    expect(w.people[0].clashes).toEqual([]);
    // A commitment that holds the start day itself is a real clash and stays one.
    h.availability = { status: "ok", managedWorkerCount: 3, unavailability: [{ workerId: "w1", item: { id: "abs", startDate: "2027-02-20", endDate: "2027-03-05" } }] };
    const onStart = await scenario(["p1"]);
    expect(onStart.people[0]).toMatchObject({ dates: "clash", clashes: [{ source: "absence", label: null, start: "2027-03-01", end: "2027-03-01" }] });
  });

  it("a destination without dates, a missing country and a person without a worker record", async () => {
    h.ops.B = { project: project("B", { startDate: null, endDate: null, country: null }), workers: [] };
    const undated = await scenario(["p1"]);
    expect(undated.people[0].dates).toBe("unknown");
    expect(undated.countryChanges).toBeNull();
    h.ops.B = { project: project("B"), workers: [] };
    h.ops.A = { project: project("A"), workers: [person(5, { workerId: "p5", viaTeam: true })] };
    expect((await scenario(["p5"])).people[0].dates).toBe("unknown");
  });
});

describe("skills as the workforce view reads them", () => {
  it("a skill someone who stays has is not lost, whichever source recorded it", async () => {
    // Darbuotojas Nr. 3 stays and holds "tiling" as a confirmed claim.
    h.skills.set("w3", whole("welding", "tiling"));
    expect((await scenario(["p1"])).from.skillsLost).toEqual([]);
  });

  it("a whole reading says what is no longer at the source and what is new at the destination", async () => {
    const w = await scenario(["p1"]);
    expect(w.from.skillsLost).toEqual(["tiling"]);
    expect(w.to.skillsGained).toEqual(["tiling", "welding"]);
  });

  it("a reading that is not whole claims nothing lost or new, and states what the moving people are seen to hold", async () => {
    // A manager sees everyone's recorded skills, but not their confirmed claims.
    h.skills = new Map([["w1", seen("welding", "tiling")], ["w2", seen("plastering", "tiling")], ["w3", seen("welding")], ["w4", seen("painting")]]);
    const w = await scenario(["p1", "p2"]);
    expect(w.from.skillsLost).toBeNull();
    expect(w.to.skillsGained).toBeNull();
    // Only the selected people's, each once, in a stable order; nobody else's.
    expect(w.movingSkills).toEqual(["plastering", "tiling", "welding"]);
  });

  it("one person whose answer is not whole is enough to withhold the claim on that side only", async () => {
    h.skills.set("w3", seen("welding"));
    h.skills.delete("w2");
    const w = await scenario(["p1"]);
    expect(w.from.skillsLost).toBeNull();
    expect(w.to.skillsGained).toEqual(["tiling", "welding"]);
    expect(w.movingSkills).toEqual(["tiling", "welding"]);
  });

  it("nothing visible for the selected people is not known, never an empty list of skills", async () => {
    h.skills = new Map([["w1", seen()], ["w3", seen("welding")], ["w4", seen("painting")]]);
    const w = await scenario(["p1", "p2"]);
    expect(w).toMatchObject({ movingSkills: [], from: { skillsLost: null }, to: { skillsGained: null } });
  });

  it("the screen states the visible skills once, and says 'not known' only when none is seen", () => {
    const UI = readFileSync(join(__dirname, "..", "..", "components", "app", "move-simulation.tsx"), "utf8");
    expect(UI).toContain("from.skillsLost === null || to.skillsGained === null ? (");
    expect(UI).toMatch(/whatIf\.movingSkills\.length > 0\s*\? t\("skillsMoving", \{ skills: skillNames\(whatIf\.movingSkills\) \}\)\s*: t\("skillsUnknown"\)/);
    expect(UI.split('t("skillsUnknown")').length - 1).toBe(1);
    // A claim of lost or new is shown only from a list, never from null.
    expect(UI).toContain("from.skillsLost?.length ? <Row>");
    expect(UI).toContain("to.skillsGained?.length ? <Row>");
  });

  it("the texts use the app's own 'declared skills' wording", () => {
    const en = JSON.parse(readFileSync(join(__dirname, "..", "..", "messages", "en.json"), "utf8"));
    const sim = en.workforcePlanning.moveSim;
    expect([sim.skillsLost, sim.skillsGained, sim.skillsUnknown].every((text: string) => /declared skills/i.test(text))).toBe(true);
    expect(JSON.stringify(sim)).not.toMatch(/recorded skills/i);
    // The visible-skills row states the skills and nothing else: no count, no "of N".
    const dir = join(__dirname, "..", "..", "messages");
    for (const locale of ["da", "de", "en", "et", "lt", "lv", "nl", "no", "pl", "ru", "sv", "uk"]) {
      const row = JSON.parse(readFileSync(join(dir, `${locale}.json`), "utf8")).workforcePlanning.moveSim.skillsMoving;
      expect(row, locale).toMatch(/^[^{}\d]+: \{skills\}$/);
    }
  });
});

describe("a person on the source both individually and through a team", () => {
  beforeEach(() => {
    h.teams = { status: "ok", byProject: new Map([["A", [{ teamOrgId: "T", teamName: "Pirma", members: [{ profileId: "p1" }, { profileId: "p2" }] }]]]) };
  });

  it("is movable individually and stays counted on the source through the team", async () => {
    const w = await scenario(["p1", "p3"]);
    expect(w.people.map((p) => [p.through, p.staysThroughTeam])).toEqual([["person", true], ["person", false]]);
    // Three before; only Darbuotojas Nr. 3 is gone afterwards.
    expect(w.from).toMatchObject({ headcountBefore: 3, headcountAfter: 2 });
    expect(w.to).toMatchObject({ headcountBefore: 1, headcountAfter: 3 });
    // "tiling" is held only by Nr. 1, who is still there: nothing is lost.
    expect(w.from.skillsLost).toEqual([]);
  });

  it("only a person there solely through a team is not movable individually", async () => {
    const w = await scenario(["p1", "p2"]);
    expect(w.people.map((p) => p.through)).toEqual(["person", "team"]);
  });

  it("is asked about with the source counted: it still holds their days", async () => {
    const onSource = { kind: "project", sourceId: "A", label: "Projektas A", startDate: "2027-03-10", endDate: "2027-04-10" };
    h.commitments = { status: "ok", undatedProjects: [], commitments: [{ ...onSource, workerId: "w1" }, { ...onSource, workerId: "w3" }] };
    const w = await scenario(["p1", "p3"]);
    expect(w.people[0]).toMatchObject({ dates: "clash", clashes: [{ source: "project", label: "Projektas A" }] });
    expect(w.people[1].dates).toBe("clear");
  });

  it("where the team rows are unread, 'clear' needs the dates clear with the source counted", async () => {
    h.teams = { status: "unavailable" };
    h.commitments = { status: "ok", undatedProjects: [], commitments: [{ kind: "project", sourceId: "A", label: "Projektas A", startDate: "2027-03-10", endDate: "2027-04-10", workerId: "w1" }] };
    const w = await scenario(["p1", "p3"]);
    expect(w.people.map((p) => [p.dates, p.clashes.length])).toEqual([["unknown", 0], ["clear", 0]]);
  });
});

describe("a team move marks 'stays through a team' only for another team", () => {
  const teamRun = async () => {
    const r = await loadProjectGroupMoveWhatIf({
      workerProfileIds: ["p1", "p2"],
      fromProjectId: "A",
      toProjectId: "B",
      teamAssignmentId: "RA",
    });
    if (r.kind !== "ok") throw new Error(r.kind);
    return r.whatIf;
  };

  it("a person who stays by their own assignment is not marked; one another team keeps is", async () => {
    h.teams = {
      status: "ok",
      byProject: new Map([
        [
          "A",
          [
            { id: "RA", teamOrgId: "T", teamName: "Pirma", members: [{ profileId: "p1" }, { profileId: "p2" }] },
            { id: "RB", teamOrgId: "U", teamName: "Antra", members: [{ profileId: "p2" }] },
          ],
        ],
      ]),
    };
    const w = await teamRun();
    // Nr. 1 stays (individual assignment) but their last team leaves; Nr. 2
    // stays through the other team.
    expect(w.people.map((p) => [p.workerProfileId, p.staysThroughTeam])).toEqual([["p1", false], ["p2", true]]);
    expect(w.from).toMatchObject({ headcountBefore: 3, headcountAfter: 3 });
  });

  it("when the moving team is the last one, nobody is marked", async () => {
    h.teams = {
      status: "ok",
      byProject: new Map([["A", [{ id: "RA", teamOrgId: "T", teamName: "Pirma", members: [{ profileId: "p1" }, { profileId: "p2" }] }]]]),
    };
    const w = await teamRun();
    expect(w.people.map((p) => [p.workerProfileId, p.staysThroughTeam])).toEqual([["p1", false], ["p2", false]]);
    // Nr. 1 stays individually, Nr. 2 leaves with the team.
    expect(w.from).toMatchObject({ headcountBefore: 3, headcountAfter: 2 });
  });
});

describe("after a real move", () => {
  // A: 1–31 March, B: 15 March – 15 April. The move's verdict is computed while
  // the person is still on A, so it names A as a clash with B.
  const source = { source: "project", sourceId: "A", overlapStart: "2027-03-15", overlapEnd: "2027-03-31" };
  const other = { source: "booking", sourceId: "K", overlapStart: "2027-04-01", overlapEnd: "2027-04-03" };
  const left = { fromProjectId: "A", ended: true, staysThroughTeam: false } as const;
  const after = (over: { ended?: boolean; staysThroughTeam?: boolean | null }, collisions: readonly unknown[]) =>
    clashAfterMove({ ...left, ...over, reservation: { state: "collides", collisions } });

  it("the source the person has just left is not reported as a clash", () => {
    expect(after({}, [source])).toBe(false);
  });

  it("every other collision still is", () => {
    expect(after({}, [source, other])).toBe(true);
    expect(after({}, [{ ...source, sourceId: "C" }])).toBe(true);
    // An id is a project only as a project: a booking that happens to share it stands.
    expect(after({}, [{ ...other, sourceId: "A" }])).toBe(true);
  });

  it("the source stands while the person is, or may be, still on it", () => {
    expect(after({ ended: false }, [source])).toBe(true);
    expect(after({ staysThroughTeam: true }, [source])).toBe(true);
    expect(after({ staysThroughTeam: null }, [source])).toBe(true);
  });

  it("no collision is no clash, and an unreadable verdict is not narrowed", () => {
    expect(clashAfterMove({ ...left, reservation: { state: "clear", collisions: [] } })).toBe(false);
    expect(clashAfterMove({ ...left, reservation: undefined })).toBe(false);
    expect(clashAfterMove({ ...left, reservation: { state: "collides" } })).toBe(true);
    expect(after({}, [])).toBe(true);
  });

  it("the selection keeps only people the source still lists, never the moved one", () => {
    const selected = new Set(["p1", "p2", "p3"]);
    // p2's move returns after p1 has already left the source.
    expect([...selectionAfterMove(selected, ["p3", "p4"], "p2")]).toEqual(["p3"]);
    // Moved individually but kept on the source by a team: still out of the selection.
    expect([...selectionAfterMove(selected, ["p1", "p2", "p3"], "p2")]).toEqual(["p1", "p3"]);
    // The source could not be read again: only the moved person is taken out.
    expect([...selectionAfterMove(selected, null, "p2")]).toEqual(["p1", "p3"]);
    expect([...selected]).toEqual(["p1", "p2", "p3"]);
  });
});

describe("the screen", () => {
  const read = (rel: string) => readFileSync(join(__dirname, "..", "..", rel), "utf8");
  const UI = read("components/app/move-simulation.tsx");

  it("is on the workforce planning page in both of its states", () => {
    expect(read("app/[locale]/dashboard/company/planning/page.tsx").split("<MoveSimulation ").length - 1).toBe(2);
  });

  it("writes only through the existing confirmed one-person move", () => {
    expect(UI.match(/dispatchWorkerAction\("([^"]+)"/g)).toEqual(['dispatchWorkerAction("company.move-worker"']);
    expect(UI.indexOf('prepareConfirmationAction("company.move-worker"')).toBeLessThan(UI.indexOf('dispatchWorkerAction("company.move-worker"'));
    expect(UI).toContain("expectedWorkspaceId: workspaceId ?? undefined");
    // The one predicate, shared with the project square.
    expect(UI).toContain("const canMove = confirmedMoveApplies;");
    expect(read("lib/conversation/project-group-move-model.ts")).toContain(
      'person.through === "person" && !person.alreadyThere && person.dates !== "clash"',
    );
  });

  it("keeps the real move outside the simulation's frame", () => {
    const frame = UI.slice(UI.indexOf("function Scenario("), UI.indexOf("function Side("));
    expect(frame).toContain("border-dashed");
    expect(frame).toContain('t("badge")');
    expect(frame).not.toMatch(/<Button|dispatchWorkerAction|prepareConfirmationAction|onMoved|onClick/);
    // The dashed frame is the simulation's only; the write is a sibling after it.
    expect(UI.split("border-dashed").length - 1).toBe(1);
    const screen = UI.slice(0, UI.indexOf("function ProjectSelect("));
    expect(screen.indexOf("<Scenario ")).toBeGreaterThan(-1);
    expect(screen.indexOf("<RealMoves")).toBeGreaterThan(screen.indexOf("<Scenario "));
  });

  it("reports a clash after a move through the one rule, and cuts the selection to the re-read people", () => {
    expect(UI).toContain("clashAfterMove({");
    expect(UI).not.toContain('reservation?.state === "collides"');
    expect(UI).toMatch(/selectionAfterMove\(\s*selectedNow\.current,/);
    expect(UI).not.toMatch(/\[\.\.\.selected\]\.filter/);
  });

  it("holds every other control while a move runs", () => {
    // Project pickers, every selection chip, the compare button, the other rows.
    expect(UI.split("disabled={locked}").length - 1).toBe(5);
    expect(UI).toContain("disabled={busy || locked || selected.size === 0 || tooMany || !toId}");
    expect(UI.split("disabled={movingId !== null}").length - 1).toBe(3);
  });

  it("opens each project on its own page and shows a stale workspace as such", () => {
    expect(UI).toMatch(/keepWorkspaceParam\(`\/dashboard\/projects\/\$\{projectId\}` as "\/dashboard", workspaceId\)/);
    expect(UI).not.toContain('"/dashboard/projects" as');
    // Every read names the workspace the screen was rendered for.
    expect((UI.match(/load\w+\(\{[^}]*expectedWorkspaceId/g) ?? []).length).toBe(4);
    expect(UI).toContain('notice === "stale" ? tChat("staleContext")');
  });

  it("counts people in the unit's plural in every locale", () => {
    const dir = join(__dirname, "..", "..", "messages");
    for (const locale of ["da", "de", "en", "et", "lt", "lv", "nl", "no", "pl", "ru", "sv", "uk"]) {
      const unit = JSON.parse(readFileSync(join(dir, `${locale}.json`), "utf8")).workforcePlanning.moveSim.peopleUnit;
      expect(unit, locale).toMatch(/^\{count, plural, .*one \{.+\} .*other \{.+\}\}$/);
    }
    expect(UI).toContain('t("peopleUnit", { count: after ?? before })');
  });
});
