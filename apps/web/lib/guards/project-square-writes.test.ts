import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * THE PROJECT SQUARE writes only through the existing moves (§1.15 X;
 * AGENT_CHANGE_RULES one owner per capability):
 *   - a person: the confirmed `company.move-worker` through the ONE dispatcher
 *     (fresh token from `prepareConfirmationAction`, role gate, #4134 refusal);
 *   - a team: `moveTeamAssignmentAction`, ONE call of the ONE atomic RPC
 *     `move_team_assignment_v1` (no two-write composition, no fallback).
 * The board owns no database access, and a drop or a menu pick only opens the
 * what-if, inline in the target column: no write runs outside its Move button.
 * One workspace, no popups (A-01/A-09): the square renders no dialog or modal.
 */

const APP = join(__dirname, "..", "..");
const read = (rel: string) => readFileSync(join(APP, rel), "utf8");

const BOARD = read("components/app/projects/project-square.tsx");
const MODEL = read("lib/projects/project-square-model.ts");
const ACTIONS = read("lib/projects/team-assignment-actions.ts");
const CORE = read("lib/projects/move-team-core.ts");
const SERVER = read("lib/projects/team-assignment.ts");
const PAGE = read("app/[locale]/dashboard/projects/page.tsx");
const WHAT_IF = read("lib/conversation/project-move.ts");
const WALK = read("tests/e2e/prod-brigade-formation.spec.ts");

const fnBody = (src: string, name: string) => {
  const at = src.indexOf(name);
  expect(at).toBeGreaterThan(-1);
  return src.slice(at);
};

describe("project square writes", () => {
  it("the board has no database access of its own", () => {
    for (const src of [BOARD, MODEL]) {
      expect(src).not.toMatch(/@\/lib\/supabase|\.from\(|\.rpc\(|createClient/);
    }
  });

  it("the person move is the confirmed company.move-worker through the one dispatcher", () => {
    const actions = [...BOARD.matchAll(/(?:prepareConfirmationAction|dispatchWorkerAction)\("([^"]+)"/g)].map((m) => m[1]);
    expect(actions.length).toBe(2);
    expect(new Set(actions)).toEqual(new Set(["company.move-worker"]));
    expect(BOARD).toContain("confirmationToken: prep.token");
  });

  it("the only other write is the team assignment move", () => {
    const imports = [...BOARD.matchAll(/from "(@\/lib\/[^"]+)"/g)].map((m) => m[1]);
    const writeModules = imports.filter((m) => /actions|dispatch/.test(m!));
    expect(new Set(writeModules)).toEqual(
      new Set(["@/lib/conversation/dispatch", "@/lib/projects/team-assignment-actions"]),
    );
    expect(BOARD).toMatch(/import \{ moveTeamAssignmentAction \} from "@\/lib\/projects\/team-assignment-actions"/);
  });

  it("writes run only from the inline what-if's Move, never from a drop or a menu pick", () => {
    const confirm = fnBody(BOARD, "async function confirm()");
    const beforeConfirm = BOARD.slice(0, BOARD.indexOf("async function confirm()"));
    expect(beforeConfirm).not.toMatch(/dispatchWorkerAction\(|prepareConfirmationAction\(|moveTeamAssignmentAction\(/);
    expect(confirm).toMatch(/dispatchWorkerAction\(/);
    expect(confirm).toMatch(/moveTeamAssignmentAction\(/);
    // A drop or a pick opens the what-if.
    expect(BOARD).toMatch(/loadProjectGroupMoveWhatIf\(/);
  });

  it("the what-if is inline in the board: no dialog, modal or portal", () => {
    expect(BOARD).not.toMatch(/role=["']dialog["']|aria-modal|<Dialog\b|<Modal\b|showModal\(|createPortal|useDialogFocus/);
    expect(BOARD).toMatch(/<MovePanel\b/);
    expect(BOARD).toMatch(/role="region"/);
    expect(BOARD).toMatch(/aria-live="polite"/);
    // Escape cancels the what-if and closes the card's Move menu.
    expect(BOARD.match(/e\.key !== "Escape"/g)?.length).toBe(2);
    // Focus goes back to the card's Move button.
    expect(BOARD).toMatch(/data-move-key=\{card\.key\}/);
  });

  it("the team move is one call of the one atomic RPC, with no two-write fallback", () => {
    const action = fnBody(ACTIONS, "export async function moveTeamAssignmentAction");
    expect(action).toMatch(/moveTeamCore\(/);
    expect(action).toMatch(/\(args\) => callMoveTeamAssignment\(args\)/);
    expect(action).not.toMatch(/assignTeamToWork\(|endTeamAssignment\(|\.rpc\(|\.from\(/);
    expect(CORE).not.toMatch(/@\/lib\/supabase|\.rpc\(|\.from\(|assign_team_to_work_v1|end_team_assignment_v1/);
    expect(CORE.match(/await call\(/g)).toHaveLength(1);
    const rpc = fnBody(SERVER, "export async function callMoveTeamAssignment");
    const calls = [...rpc.slice(0, rpc.indexOf("\n}\n")).matchAll(/\.rpc\("([^"]+)"/g)].map((m) => m[1]);
    expect(calls).toEqual(["move_team_assignment_v1"]);
    // A function not in the database is "unavailable", not a guess.
    expect(CORE).toMatch(/"42883", "PGRST202"/);
  });

  it("the screen sends one request id per what-if and turns Move off when the move is unavailable", () => {
    expect(BOARD).toMatch(/const \[requestId\] = useState\(\(\) => crypto\.randomUUID\(\)\)/);
    expect(BOARD).toMatch(/moveTeamAssignmentAction\(\{[\s\S]*?requestId,[\s\S]*?\}\)/);
    // The previewed people travel with the move; a changed team closes the
    // preview (a fresh one is read on the next drag).
    expect(BOARD).toMatch(/expectedMemberIds: read\.memberIds/);
    expect(BOARD).toMatch(/sameProfileSet\(ids, card\.members\.map\(\(m\) => m\.profileId\)\)/);
    expect(BOARD).toMatch(/if \(outcome === "changed"\) return setRead\(\{ kind: "notice", notice: "changed" \}\)/);
    expect(BOARD).toMatch(/squareTeamMoveOutcome\(res\)/);
    expect(BOARD).toMatch(/setTeamMoveOff\(true\)/);
    expect(BOARD).toMatch(/card\.kind === "team" && !teamMoveOff/);
  });

  it("the team move carries the displayed workspace and is refused before the RPC when it is stale", () => {
    expect(BOARD).toMatch(/moveTeamAssignmentAction\(\{[\s\S]*?expectedWorkspaceId: expectedWorkspaceId \?\? "",[\s\S]*?\}\)/);
    expect(BOARD).toMatch(/if \(outcome === "stale"\) \{\s+setBusy\(false\);\s+return setRead\(\{ kind: "notice", notice: "stale" \}\);/);
    const action = fnBody(ACTIONS, "export async function moveTeamAssignmentAction");
    expect(ACTIONS).toMatch(/import \{ getWorkspaceContext \} from "@\/lib\/company\/active-organization"/);
    expect(ACTIONS).toMatch(/import \{ isStaleWorkspaceContext \} from "@\/lib\/conversation\/dispatch-core"/);
    expect(action).toMatch(/expectedWorkspaceId\.length === 0 \|\|/);
    expect(action).toMatch(/active: async \(\) => \(await getWorkspaceContext\(\)\)\.activeWorkspaceId,\s+isStale: isStaleWorkspaceContext,/);
    // The core compares before its one call.
    expect(CORE.indexOf("workspace.isStale(")).toBeGreaterThan(-1);
    expect(CORE.indexOf("workspace.isStale(")).toBeLessThan(CORE.indexOf("await call("));
  });

  it("a team preview is the moving row's people as a SET, not a count", () => {
    const loader = fnBody(WHAT_IF, "export async function loadProjectGroupMoveWhatIf");
    expect(loader).toMatch(/if \(!sameProfileSet\(\[\.\.\.selected\], row\.members\.map\(\(m\) => m\.profileId\)\)\) return \{ kind: "not-found" \};/);
    const action = fnBody(ACTIONS, "export async function moveTeamAssignmentAction");
    expect(action).toMatch(/expectedMemberIds: \[\.\.\.new Set\(members\.map/);
    const rpc = fnBody(SERVER, "export async function callMoveTeamAssignment");
    expect(rpc).toMatch(/p_expected_member_ids: input\.expectedMemberIds/);
  });

  it("the page puts only the acting organization's projects on the board", () => {
    expect(PAGE).toMatch(/p\.organizationId === squareOrgId/);
    expect(PAGE).toMatch(/squareMayMove\(/);
  });

  it("the production square walk picks Alfa, its projects and the brigade by id, and cleans up what it made", () => {
    const step = WALK.slice(WALK.indexOf('test("14b.'), WALK.indexOf("test.afterAll(async () => {\n  if (!ENABLED || !square.armed"));
    expect(step.length).toBeGreaterThan(0);
    // Alfa by id (owner's own, exactly one), projects of that organization only.
    expect(step).toMatch(/const alfaId = await alfaOrganizationId\(token\);/);
    expect(step).toMatch(/useWorkspaceId\(page, alfaId, /);
    expect(WALK).toMatch(/organization_id=eq\.\$\{alfaId\}&title=eq\./);
    // The brigade by its team id, the blocks, cards, targets and rows by their ids; never by display name.
    expect(step).toMatch(/selectOption\(\{ value: teamId \}\)/);
    expect(step).not.toMatch(/hasText: (TEAM|SQUARE_TO|SQUARE_FROM|new RegExp)/);
    expect(step).not.toMatch(/selectOption\(\{ label:/);
    expect(step).toMatch(/\[data-project-id="\$\{to\.id\}"\]/);
    expect(step).toMatch(/squareTeamCard\(page, from\.id, teamId\)/);
    expect(BOARD).toMatch(/data-team-id=\{card\.kind === "team" \? card\.teamId : undefined\}/);
    // Before the first write, the brigade has no row on A or B; only then is the cleanup armed with that identity.
    const armAt = step.indexOf("square.armed = true;");
    expect(armAt).toBeGreaterThan(0);
    expect(step.slice(0, armAt)).toMatch(/const before = await teamRows\(teamId, \[from\.id, to\.id\]\);\s*expect\(before, [^)]*\)\.toHaveLength\(0\);/);
    expect(armAt).toBeLessThan(step.indexOf('selectOption({ value: teamId })'));
    // The cleanup traces B from A's own replaced_by_id, ends only this run's rows, reads back and fails loudly.
    const after = WALK.slice(WALK.indexOf("test.afterAll(async () => {\n  if (!ENABLED || !square.armed"));
    const cleanup = after.slice(0, after.indexOf("\n});\n"));
    expect(cleanup).toMatch(/sourcesAfter\.map\(\(r\) => r\.replaced_by_id\)/);
    expect(cleanup).toMatch(/if \(!ENABLED \|\| !square\.armed\) return;/);
    expect(cleanup).toMatch(/teamRows\(teamId, \[fromId\]\)/);
    // A is re-read after its end (end may have waited for a move and answered already_ended).
    expect(cleanup).toMatch(/const sourcesAfter = \(await rowsById\(\[\.\.\.square\.sources\]\)\)/);
    expect(cleanup).toMatch(/row\.team_org_id !== teamId \|\| row\.project_id !== toId/);
    expect(cleanup).toMatch(/already_ended/);
    expect(cleanup).toMatch(/teamRows\(teamId, \[fromId, toId\]\)\)\.filter\(\(r\) => r\.ended_at === null\)/);
    expect(cleanup).toMatch(/still active after cleanup/);
    expect(cleanup).toMatch(/throw new Error\(`square walk cleanup failed/);
    expect(cleanup).not.toMatch(/catch/);
  });
});
