import type { EndTeamAssignmentResult, TeamAssignResult } from "@/lib/projects/team-assignment";
import type { TeamAssignRefusal, TeamAssignmentState } from "@/lib/projects/team-assignment-model";

/**
 * A TEAM FROM ONE PROJECT TO ANOTHER, as a composition of the two existing
 * team assignment writes (WRK-6): `end_team_assignment_v1` on the source, then
 * `assign_team_to_work_v1` on the destination. The replace path of the assign
 * RPC is same-project only, so a move between projects is these two steps.
 *
 * What the database guarantees, and what this relies on:
 *   - the end locks the source row (`FOR UPDATE`): of any number of
 *     concurrent ends exactly one turns it from active to ended and stores its
 *     reason, once; every other caller gets `already_ended`;
 *   - the destination row is unique per (team, project) while active and is
 *     SHARED: `already_assigned` cannot tell whose row it is, so a destination
 *     row is never ended by a move — not as an undo, not on a guess;
 *   - a named refusal is raised before any write, in one transaction: nothing
 *     was committed. Only `error` (network, timeout) is ambiguous.
 *
 * So the order is: END THE SOURCE FIRST with this request's own token
 * (`moved:<requestId>`) as the end reason. The request whose token the source
 * row carries is the ONE winner, proven by the row, not by timing; only the
 * winner assigns the destination. A loser writes nothing more. An outcome
 * that cannot be proven is `unknown`: never reported as moved, never
 * compensated. The same requestId sent again (a retry after a lost answer)
 * resumes the same move and cannot make a second destination.
 *
 *   moved    — the source ended by THIS request (its token on the row) and the
 *              team active on the destination;
 *   refused  — not moved: the source untouched, or (`restored`) assigned to the
 *              source project again after the destination refused;
 *   unknown  — not provable from here; the screen reads the truth again.
 *
 * No read or write of its own: the steps arrive as functions.
 */

export type MoveTeamResult =
  | { readonly kind: "moved"; readonly assignmentId: string }
  | { readonly kind: "refused"; readonly code: TeamAssignRefusal | "changed"; readonly restored: boolean }
  | { readonly kind: "unknown" };

export interface MoveTeamSteps {
  readonly end: (assignmentId: string, reason: string) => Promise<EndTeamAssignmentResult>;
  readonly assign: (teamId: string, projectId: string) => Promise<TeamAssignResult>;
  readonly read: (assignmentId: string) => Promise<TeamAssignmentState>;
}

/** A write that failed without a named refusal may still have committed. */
const ATTEMPTS = 3;

export const moveToken = (requestId: string) => `moved:${requestId}`;

const UNKNOWN: MoveTeamResult = { kind: "unknown" };
const refused = (code: TeamAssignRefusal | "changed", restored = false): MoveTeamResult => ({
  kind: "refused",
  code,
  restored,
});

type Proof =
  | { readonly won: true; readonly projectId: string }
  | { readonly won: false; readonly result: MoveTeamResult };

export async function moveTeamCore(
  input: {
    readonly teamId: string;
    readonly fromAssignmentId: string;
    readonly toProjectId: string;
    readonly requestId: string;
  },
  steps: MoveTeamSteps,
): Promise<MoveTeamResult> {
  const token = moveToken(input.requestId);

  // The source as it stands, before any write.
  const before = await steps.read(input.fromAssignmentId);
  if (before.state === "unread") return refused("error");
  if (before.teamId !== input.teamId) return refused("changed");
  let proof: Proof;
  if (before.state === "ended") {
    // A replay of this request after a lost answer resumes it; any other end
    // is someone else's.
    if (before.reason !== token) return refused("changed");
    proof = { won: true, projectId: before.projectId };
  } else {
    if (before.scoped) return refused("one_scope_only");
    if (before.projectId === input.toProjectId) return refused("team_and_project_required");
    proof = await endSource(input.fromAssignmentId, token, before.projectId, steps);
  }
  if (!proof.won) return proof.result;

  // Only the proven winner reaches the destination.
  let refusal: TeamAssignRefusal | null = null;
  for (let i = 0; i < ATTEMPTS && refusal === null; i++) {
    const r = await steps.assign(input.teamId, input.toProjectId);
    // created or already_assigned: the team is active on the destination.
    if (r.status === "ok") return { kind: "moved", assignmentId: r.assignmentId };
    if (r.status !== "error") refusal = r.status;
  }
  if (refusal === null) return UNKNOWN;

  // The destination refused before writing anything: the team goes back on
  // the source project. Nobody else holds the source — every other request
  // lost to this one's token.
  for (let i = 0; i < ATTEMPTS; i++) {
    const r = await steps.assign(input.teamId, proof.projectId);
    if (r.status === "ok") return refused(refusal, true);
    if (r.status !== "error") return UNKNOWN;
  }
  return UNKNOWN;
}

/**
 * End the source with this request's token and prove who ended it. The row
 * decides: our token = won; any other end = lost (nothing more is written);
 * still active after an ambiguous failure = the end is tried again (a write
 * still in flight is serialized by the row lock, so the retry either ends it
 * or answers `already_ended`, and the token is read again).
 */
async function endSource(assignmentId: string, token: string, projectId: string, steps: MoveTeamSteps): Promise<Proof> {
  let ambiguous = false;
  for (let i = 0; i < ATTEMPTS; i++) {
    const r = await steps.end(assignmentId, token);
    if (r.status === "ok" && r.outcome === "ended") return { won: true, projectId };
    const named = r.status !== "ok" && r.status !== "error" ? r.status : null;
    // A named refusal with no earlier ambiguous attempt: nothing committed.
    if (named && !ambiguous) return { won: false, result: refused(named) };
    if (r.status === "error") ambiguous = true;
    const row = await steps.read(assignmentId);
    if (row.state === "unread") return { won: false, result: UNKNOWN };
    if (row.state === "ended") {
      return row.reason === token
        ? { won: true, projectId: row.projectId }
        : { won: false, result: refused("changed") };
    }
    // Still active: nothing of ours committed, so a named refusal is final.
    if (named) return { won: false, result: refused(named) };
  }
  return { won: false, result: UNKNOWN };
}
