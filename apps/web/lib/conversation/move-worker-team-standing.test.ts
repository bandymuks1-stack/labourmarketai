import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The one-person move and team assignments (defect 2026-12-18). A person on
 * the source project ONLY through a team has no individual assignment: the
 * old move added the destination, ended nothing, and left them on both
 * projects. The move now refuses that at the what-if, at prepare and again at
 * confirm, and never leaves a half-done move when ending the source fails.
 *
 * The move itself is ONE canonical action (`moveWorkerAction` over
 * `moveWorkerCore`); the chat executor only maps its answer.
 */

vi.mock("@/lib/demand/demand-request-actions", () => ({ submitDemandRequestAction: vi.fn() }));
vi.mock("@/lib/demand/demand-drafts-actions", () => ({ saveDemandDraftAction: vi.fn() }));
vi.mock("@/lib/demand/demand-lifecycle-actions", () => ({
  confirmRecognizedNeedAction: vi.fn(),
  closeDemandAction: vi.fn(),
  reopenDemandAction: vi.fn(),
}));
vi.mock("@/lib/scouting/scouting-actions", () => ({ setShortlistAction: vi.fn() }));
vi.mock("@/lib/communication/request-worker-conversation", () => ({ requestWorkerConversationAction: vi.fn() }));
vi.mock("@/lib/booking/booking-actions", () => ({ proposeBookingAction: vi.fn() }));
vi.mock("@/lib/projects/actions", () => ({
  assignWorkerToProjectAction: vi.fn(),
  moveWorkerAction: vi.fn(),
  keepAssignmentAction: vi.fn(),
  createProjectAction: vi.fn(),
}));
vi.mock("@/lib/agency/bridge-actions", () => ({ inviteClientAction: vi.fn(), submitOfferAction: vi.fn() }));
vi.mock("@/lib/company/organization-rename", () => ({ renameActiveOrganization: vi.fn() }));

import { COMPANY_EXECUTORS } from "@/lib/conversation/company-executors";
import { moveWorkerAction } from "@/lib/projects/actions";
import type { MoveSourceStanding } from "@/lib/projects/move-source-standing-model";
import { moveWorkerCore } from "@/lib/projects/move-worker-core";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const asMock = (f: unknown) => f as any;
const FROM = "6f1d1a2e-9c1b-4f6e-8e2a-0a1b2c3d4e5f";
const TO = "0f9e8d7c-6b5a-4f3e-9d1c-2b3a4c5d6e7f";
const PERSON = "1a2b3c4d-5e6f-4a1b-8c2d-3e4f5a6b7c8d";
const input = { workerProfileId: PERSON, fromProjectId: FROM, toProjectId: TO };
const ctx = { locale: "lt", workspace: { organizationId: null } };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const move = (COMPANY_EXECUTORS as any)["company.move-worker"] as (i: typeof input, c: typeof ctx) => Promise<{
  ok: boolean;
  code?: string;
  message?: string;
  data?: Record<string, unknown>;
}>;

/** The destination assignment's own answer. */
const assignedOk = { ok: true as const, assigned: { projectId: TO, workerProfileId: PERSON } };

describe("moveWorkerCore — the one move, re-checking the source standing at the write", () => {
  const steps = {
    standing: vi.fn<(projectId: string, workerProfileId: string) => Promise<MoveSourceStanding>>(),
    hasIndividual: vi.fn<(projectId: string, workerProfileId: string) => Promise<boolean | null>>(),
    assign: vi.fn(),
    end: vi.fn(),
  };
  const run = () => moveWorkerCore(input, steps);

  beforeEach(() => {
    vi.clearAllMocks();
    steps.hasIndividual.mockResolvedValue(false);
    steps.assign.mockResolvedValue(assignedOk);
    steps.end.mockResolvedValue({ ok: true });
  });

  it("team only: refused, nothing written", async () => {
    steps.standing.mockResolvedValue({ kind: "team-only", teams: ["Brigada Nr. 1"] });
    expect(await run()).toEqual({ ok: false, code: "via_team_only" });
    expect(steps.standing.mock.calls).toEqual([[FROM, PERSON]]);
    expect(steps.assign).not.toHaveBeenCalled();
    expect(steps.end).not.toHaveBeenCalled();
  });

  it("re-check at the write: the what-if saw an individual assignment, it is team-only now → refused", async () => {
    // The what-if (prepare) answered "individual"; by confirm the individual
    // row was ended elsewhere and only the team remains.
    steps.standing
      .mockResolvedValueOnce({ kind: "individual" })
      .mockResolvedValueOnce({ kind: "team-only", teams: ["Brigada Nr. 1"] });
    expect(await steps.standing(FROM, PERSON)).toEqual({ kind: "individual" });
    expect(await run()).toMatchObject({ ok: false, code: "via_team_only" });
    expect(steps.assign).not.toHaveBeenCalled();
  });

  it("not on the source any more, or unreadable: refused, nothing written", async () => {
    steps.standing.mockResolvedValue({ kind: "absent" });
    expect(await run()).toEqual({ ok: false, code: "not_found" });
    steps.standing.mockResolvedValue({ kind: "unavailable" });
    expect(await run()).toEqual({ ok: false, code: "unavailable" });
    expect(steps.assign).not.toHaveBeenCalled();
  });

  it("individual only: assigned to the destination, then the source ended", async () => {
    steps.standing.mockResolvedValue({ kind: "individual" });
    expect(await run()).toEqual({ ...assignedOk, ended: true });
    expect(steps.assign.mock.calls).toEqual([[TO, PERSON]]);
    expect(steps.end.mock.calls).toEqual([[FROM, PERSON]]);
    expect(steps.assign.mock.invocationCallOrder[0]).toBeLessThan(steps.end.mock.invocationCallOrder[0]);
  });

  it("both: the individual assignment ends and the answer says they stay through the team", async () => {
    steps.standing.mockResolvedValue({ kind: "both", teams: ["Brigada Nr. 1"] });
    expect(await run()).toEqual({ ...assignedOk, ended: true, stillViaTeams: ["Brigada Nr. 1"] });
    expect(steps.end.mock.calls).toEqual([[FROM, PERSON]]);
  });

  it("team rows unread: the individual assignment still moves, and the answer says the team side is not known", async () => {
    steps.standing.mockResolvedValue({ kind: "individual-teams-unread" });
    expect(await run()).toEqual({ ...assignedOk, ended: true, stillViaTeams: null });
    expect(steps.end.mock.calls).toEqual([[FROM, PERSON]]);
  });

  it("the destination refuses: its own answer, the source is not touched", async () => {
    steps.standing.mockResolvedValue({ kind: "individual" });
    steps.assign.mockResolvedValue({ ok: false, code: "not_authorized" });
    expect(await run()).toEqual({ ok: false, code: "not_authorized" });
    expect(steps.end).not.toHaveBeenCalled();
  });

  it("ending the source fails: the destination this move added is ended again — nothing changed", async () => {
    steps.standing.mockResolvedValue({ kind: "individual" });
    steps.end.mockResolvedValueOnce({ ok: false, code: "error" }).mockResolvedValueOnce({ ok: true });
    expect(await run()).toMatchObject({ ok: false, code: "error" });
    expect(steps.end.mock.calls).toEqual([[FROM, PERSON], [TO, PERSON]]);
  });

  it("ending the source fails and the person was already on the destination: the destination is not touched", async () => {
    steps.standing.mockResolvedValue({ kind: "individual" });
    steps.hasIndividual.mockResolvedValue(true);
    steps.end.mockResolvedValueOnce({ ok: false, code: "error" });
    expect(await run()).toEqual({ ...assignedOk, ended: false });
    expect(steps.hasIndividual.mock.calls).toEqual([[TO, PERSON]]);
    expect(steps.end.mock.calls).toEqual([[FROM, PERSON]]);
  });

  it("the undo also fails: the half-done move is reported, never 'moved'", async () => {
    steps.standing.mockResolvedValue({ kind: "individual" });
    steps.end.mockResolvedValue({ ok: false, code: "error" });
    expect(await run()).toEqual({ ...assignedOk, ended: false });
  });
});

describe("company.move-worker — the executor only maps the canonical move's answer", () => {
  beforeEach(() => vi.clearAllMocks());

  it("a team-only refusal keeps its code and names the project page for MCP callers", async () => {
    asMock(moveWorkerAction).mockResolvedValue({ ok: false, code: "via_team_only" });
    const r = await move(input, ctx);
    expect(r).toMatchObject({ ok: false, code: "via_team_only" });
    expect(r.message).toContain(`/dashboard/projects/${FROM}`);
    expect(asMock(moveWorkerAction).mock.calls).toEqual([[input]]);
  });

  it("every other refusal passes through with the action's own words", async () => {
    asMock(moveWorkerAction).mockResolvedValue({ ok: false, code: "not_found" });
    expect(await move(input, ctx)).toMatchObject({ ok: false, code: "not_found", message: expect.stringContaining("Nothing was changed") });
    asMock(moveWorkerAction).mockResolvedValue({ ok: false, code: "error", message: "The move could not be completed. Nothing changed." });
    expect(await move(input, ctx)).toEqual({ ok: false, code: "error", message: "The move could not be completed. Nothing changed." });
    asMock(moveWorkerAction).mockResolvedValue({ ok: false, code: "not_authorized" });
    expect(await move(input, ctx)).toEqual({ ok: false, code: "not_authorized", message: undefined });
  });

  it("a move carries what happened to the source, and the team side only when there is one to say", async () => {
    asMock(moveWorkerAction).mockResolvedValue({ ...assignedOk, ended: true });
    expect(await move(input, ctx)).toEqual({ ok: true, data: { assigned: true, ended: true } });
    asMock(moveWorkerAction).mockResolvedValue({ ...assignedOk, ended: true, stillViaTeams: ["Brigada Nr. 1"] });
    expect(await move(input, ctx)).toEqual({ ok: true, data: { assigned: true, ended: true, stillViaTeams: ["Brigada Nr. 1"] } });
    asMock(moveWorkerAction).mockResolvedValue({ ...assignedOk, ended: true, stillViaTeams: null });
    expect(await move(input, ctx)).toEqual({ ok: true, data: { assigned: true, ended: true, stillViaTeams: null } });
    asMock(moveWorkerAction).mockResolvedValue({ ...assignedOk, ended: false });
    expect(await move(input, ctx)).toEqual({ ok: true, data: { assigned: true, ended: false } });
  });

  it("the destination's calendar verdict is carried, as for a plain assignment", async () => {
    const reservation = { state: "collides", collisions: [] };
    asMock(moveWorkerAction).mockResolvedValue({ ...assignedOk, ended: true, reservation });
    expect(await move(input, ctx)).toEqual({ ok: true, data: { assigned: true, ended: true, reservation } });
  });
});

describe("one canonical move behind the executor", () => {
  const ROOT = join(__dirname, "..", "..");
  const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

  it("the executor holds no step of the move: no standing read, no assign, no end", () => {
    const exec = read("lib/conversation/company-executors.ts");
    const at = exec.indexOf('"company.move-worker": async');
    const body = exec.slice(at, exec.indexOf('"company.invite-worker"', at));
    expect(body).toContain("const r = await moveWorkerAction(input);");
    expect(body).not.toMatch(/assignWorkerToProjectAction\(|endAssignmentAction\(|readMoveSourceStanding|moveSourceRefusalCode|hasIndividualAssignment/);
    expect(exec).not.toMatch(/move-source-standing|move-worker-core/);
  });

  it("the canonical action binds the core to the canonical reads and the two existing actions, behind its gates", () => {
    const actions = read("lib/projects/actions.ts");
    const fn = actions.slice(actions.indexOf("export async function moveWorkerAction("), actions.indexOf("async function activeEngagementsOf("));
    expect(fn).toContain("standing: readMoveSourceStanding,");
    expect(fn).toContain("hasIndividual: hasIndividualAssignment,");
    expect(fn).toContain("return assignWorkerToProjectAction(null, form);");
    expect(fn).toContain("end: endAssignmentAction,");
    // Signed in, well-formed, acting for a company — before anything is read.
    const core = fn.indexOf("return moveWorkerCore(");
    for (const gate of ['code: "auth"', 'code: "invalid"', 'code: "no_company"']) {
      expect(fn.indexOf(gate), gate).toBeGreaterThan(-1);
      expect(fn.indexOf(gate), gate).toBeLessThan(core);
    }
    // The core itself reads and writes nothing.
    const coreSrc = read("lib/projects/move-worker-core.ts");
    expect(coreSrc).not.toMatch(/supabase|\.rpc\(|\.from\(|createClient/);
    expect(coreSrc).toMatch(/const refusal = moveSourceRefusalCode\(source\);\s*if \(refusal\) return \{ ok: false, code: refusal \};/);
  });
});

describe("the prepare step and the chat use the same check", () => {
  const ROOT = join(__dirname, "..", "..");
  const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

  it("prepare refuses before a token is minted", () => {
    const d = read("lib/conversation/dispatch.ts");
    const prep = d.slice(d.indexOf("export async function prepareConfirmationAction"), d.indexOf("export async function dispatchWorkerAction"));
    const check = prep.indexOf('actionId === "company.move-worker"');
    expect(check).toBeGreaterThan(-1);
    expect(prep.slice(check)).toMatch(/moveSourceRefusalCode\(await readMoveSourceStanding\(/);
    expect(check).toBeLessThan(prep.indexOf("issueConfirmationToken("));
  });

  const CHAT = read("components/app/conversation/chat/conversation-chat.tsx");
  const commit = CHAT.slice(CHAT.indexOf("const runMoveCommit = useCallback("), CHAT.indexOf("const startMoveWorker = useCallback("));

  it("the what-if refuses team-only with a door to the source project page", () => {
    expect(read("lib/conversation/project-move.ts")).toMatch(/readMoveSourceStanding\(fromProjectId, workerProfileId\)/);
    expect(CHAT).toMatch(/res\.kind === "via-team-only"[\s\S]{0,400}moveSourceChip\(res\.fromProjectId, res\.fromTitle\)/);
    expect(CHAT).toContain('t("moveStillViaTeam"');
  });

  it("the door is the project's own page and names the project", () => {
    const chip = CHAT.slice(CHAT.indexOf("const moveSourceChip = useCallback("), CHAT.indexOf("const runMoveWhatIf = useCallback("));
    expect(chip).toMatch(/id: `link:\/dashboard\/projects\/\$\{projectId\}`/);
    expect(chip).toMatch(/label: `\$\{labels\.chipOpenProjectPrefix\}: \$\{title\}`/);
    // Never the bare "Open": every move door goes through the named chip.
    expect(CHAT).not.toMatch(/label: labels\.chipOpenProjectPrefix\s*[},]/);
    expect(commit).not.toContain("link:/dashboard/projects/");
  });

  it("the chat says the team-only refusal at prepare as it does at confirm", () => {
    // Prepare refuses before a token exists, so this is the branch a person
    // actually reaches; the confirm keeps the same answer for a late change.
    expect(commit).toMatch(/if \(!prep\.ok && prep\.code !== "no_confirmation_needed"\) \{\s*refused\(prep\.code\);/);
    expect(commit).toMatch(/if \(!res\.ok\) \{\s*refused\(res\.code\);/);
    const refused = commit.slice(commit.indexOf("const refused = "), commit.indexOf("prepareConfirmationAction("));
    expect(refused).toContain('code === "via_team_only"');
    expect(refused).toContain('assistant(t("moveViaTeamOnlyNow"), [moveSourceChip(fromProjectId, title)])');
    expect(refused).toContain("assistant(labels.moveFailed)");
    // One place decides the sentence: the generic failure is not said beside it.
    expect(commit.split("labels.moveFailed").length - 1).toBe(3);
  });

  it("team rows unread are said as not known, before and after the move", () => {
    expect(CHAT).toMatch(/w\.from\.staysViaTeams === null\) out\.push\(t\("moveTeamUnknownLine", \{ from: w\.from\.title \}\)\)/);
    expect(CHAT).toContain('after: w.from.headcountAfter ?? "—"');
    expect(commit).toMatch(/teams === null\s*\? `\\n\$\{t\("moveStillViaTeamUnknown"\)\}`/);
  });

  it("the simulation says the same sentence, at prepare and at confirm, and asks its scenario again", () => {
    const sim = read("components/app/move-simulation.tsx");
    expect(sim).toContain("if (!prep.ok) return failed(prep.code);");
    expect(sim).toContain("if (!res.ok) return failed(res.code);");
    expect(sim).toContain('if (code === "via_team_only") onFailed(tChat("moveViaTeamOnlyNow"), true);');
    // The scenario that offered the move is withdrawn and read again.
    expect(sim).toMatch(/if \(changed\) \{\s*setResult\(null\);\s*void compare\(selectedNow\.current\);/);
    // Whether a team keeps the moved person is the move's own answer.
    expect(sim).toContain("staysThroughTeam: staysAfterMove(data)");
  });

  it("one classifier: the simulation's model and every move step read it, and nothing classifies beside it", () => {
    const model = read("lib/conversation/project-group-move-model.ts");
    expect(model).toContain('from "@/lib/projects/move-source-standing-model"');
    expect(model).toMatch(/through: moveSourceRefusalCode\(sourceStandingOf\(w, teamSide\)\) === null \? "person" : "team"/);
    expect(model).not.toMatch(/viaTeam \? "team"/);
    expect(model).not.toContain("teamMemberIds");
    // The prepare step and the canonical move's core: the two places a move is refused.
    for (const rel of ["lib/conversation/dispatch.ts", "lib/projects/move-worker-core.ts"]) {
      expect(read(rel), rel).toMatch(/import \{ moveSourceRefusalCode(, type MoveSourceStanding)? \} from "@\/lib\/projects\/move-source-standing-model"/);
    }
    const reader = read("lib/projects/move-source-standing.ts");
    expect(reader).toMatch(/return classifyMoveSource\(\{ individual, teams: teamsOf\(sourceTeamSide\(teams, projectId\), workerProfileId\) \}\)/);
    expect(reader).not.toMatch(/export function classifyMoveSource|kind: "(both|team-only|individual)"/);
    // Both what-ifs take the team rows through the one reading.
    const loader = read("lib/conversation/project-move.ts");
    expect(loader).toContain("const teamSide = sourceTeamSide(teams, fromProjectId);");
    expect(loader).toContain("const stays = staysOnSourceThroughTeam(standing);");
  });

  it("every catalogue says it", () => {
    for (const loc of ["da", "de", "en", "et", "lt", "lv", "nl", "no", "pl", "ru", "sv", "uk"]) {
      const chat = (JSON.parse(read(`messages/${loc}.json`)) as { conversation: { chat: Record<string, string> } }).conversation.chat;
      expect(chat.moveViaTeamOnly, loc).toMatch(/\{name\}[\s\S]*\{from\}|\{from\}[\s\S]*\{name\}/);
      expect(chat.moveViaTeamOnly, loc).toContain("{team}");
      expect(chat.moveStaysViaTeamLine, loc).toContain("{team}");
      expect(chat.moveStillViaTeam, loc).toContain("{team}");
      expect(chat.moveViaTeamOnlyNow, loc).toBeTruthy();
      expect(chat.moveTeamUnknownLine, loc).toContain("{from}");
      expect(chat.moveStillViaTeamUnknown, loc).toBeTruthy();
      expect(chat.moveTeamUnnamed, loc).toBeTruthy();
    }
  });
});
