/**
 * A TEAM FROM ONE PROJECT TO ANOTHER (WRK-6, the project square): ONE call
 * of the ONE RPC `move_team_assignment_v1`. The database does the move in one
 * transaction — the source row locked, the end rule (source) and the assign
 * rule (target) checked before any write, the target row inserted and the
 * source ended with a link to it and to this request — so there is no second
 * write here, no compensation and no fallback to two calls.
 *
 * The members the preview showed travel with the call; the database compares
 * them as a set with the team's members now and refuses `member_set_changed`
 * before any write (a fresh preview is needed).
 *
 * The same `requestId` sent again (a retry after a lost answer) is a replay:
 * the database returns the recorded result and writes nothing; with another
 * target it is refused. A late replay never brings back an ended target.
 *
 *   moved          — the team is on the target, by this request;
 *   already_moved  — the source is no longer active (moved or ended by
 *                    anything else), or this request's target has ended since;
 *   not_authorized — the caller lacks either rule; nothing was written;
 *   refused        — a named refusal; nothing was written;
 *   unavailable    — the RPC is not in the database yet; nothing was written;
 *   stale_context  — the screen was rendered for another workspace than the
 *                    one active now (switched in another tab); the RPC was
 *                    not called, nothing was written;
 *   unknown        — no answer to read (network, timeout). One transaction:
 *                    either all of it committed or none; the same request
 *                    sent again tells which.
 *
 * No read or write of its own: the call arrives as a function.
 */

export type MoveTeamRefusal =
  | "move_input_required"
  | "request_reused"
  | "one_scope_only"
  | "same_project"
  | "not_a_team"
  | "project_completed"
  | "team_has_no_members"
  | "member_set_changed"
  | "already_on_target";

export type MoveTeamResult =
  | { readonly kind: "moved"; readonly assignmentId: string; readonly replayed: boolean }
  | { readonly kind: "already_moved" }
  | { readonly kind: "not_authorized" }
  | { readonly kind: "refused"; readonly code: MoveTeamRefusal }
  | { readonly kind: "unavailable" }
  | { readonly kind: "stale_context" }
  | { readonly kind: "unknown" };

export interface MoveTeamRpcAnswer {
  readonly data: unknown;
  readonly error: { readonly code?: string | null; readonly message?: string | null } | null;
}

export type MoveTeamCall = (input: {
  readonly sourceAssignmentId: string;
  readonly targetProjectId: string;
  readonly requestId: string;
  readonly expectedMemberIds: readonly string[];
}) => Promise<MoveTeamRpcAnswer>;

const REFUSALS: ReadonlySet<string> = new Set<MoveTeamRefusal>([
  "move_input_required",
  "request_reused",
  "one_scope_only",
  "same_project",
  "not_a_team",
  "project_completed",
  "team_has_no_members",
  "member_set_changed",
  "already_on_target",
]);

/** The function is not in the database (PostgreSQL / PostgREST). */
const MISSING_FUNCTION = new Set(["42883", "PGRST202"]);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Read one answer of `move_team_assignment_v1`. Anything not whole is `unknown`. */
export function moveTeamOutcome(answer: MoveTeamRpcAnswer): MoveTeamResult {
  const { data, error } = answer;
  if (error) {
    const code = error.code ?? "";
    if (MISSING_FUNCTION.has(code)) return { kind: "unavailable" };
    if (code === "42501") return { kind: "not_authorized" };
    // The one unique index a move can still meet: the request id, taken by a
    // concurrent move of another row. The transaction was rolled back.
    if (code === "23505") return { kind: "refused", code: "request_reused" };
    const word = (error.message ?? "").trim();
    if (code === "22023" && word === "source_not_active") return { kind: "already_moved" };
    if (code === "22023" && REFUSALS.has(word)) return { kind: "refused", code: word as MoveTeamRefusal };
    return { kind: "unknown" };
  }
  if (!data || typeof data !== "object") return { kind: "unknown" };
  const d = data as { outcome?: unknown; assignment_id?: unknown; target_active?: unknown };
  if (typeof d.assignment_id !== "string" || !UUID.test(d.assignment_id)) return { kind: "unknown" };
  if (d.outcome === "moved") return { kind: "moved", assignmentId: d.assignment_id, replayed: false };
  if (d.outcome === "replayed") {
    // This request's move, recorded earlier. Its target may have ended since:
    // then the team is not there, and nothing brings it back.
    if (d.target_active === true) return { kind: "moved", assignmentId: d.assignment_id, replayed: true };
    if (d.target_active === false) return { kind: "already_moved" };
  }
  return { kind: "unknown" };
}

export async function moveTeamCore(
  input: {
    readonly fromAssignmentId: string;
    readonly toProjectId: string;
    readonly requestId: string;
    /** The team's members the preview showed: the database moves only this
     *  exact set (member_set_changed otherwise, nothing written). */
    readonly expectedMemberIds: readonly string[];
  },
  call: MoveTeamCall,
  /** The workspace the screen was rendered for, and the workspace active
   *  now. A mismatch refuses before the call (`isStaleWorkspaceContext`). */
  workspace?: {
    readonly expected: string;
    readonly active: () => Promise<string>;
    readonly isStale: (expected: string, active: string) => boolean;
  },
): Promise<MoveTeamResult> {
  try {
    if (workspace && workspace.isStale(workspace.expected, await workspace.active())) {
      return { kind: "stale_context" };
    }
    return moveTeamOutcome(
      await call({
        sourceAssignmentId: input.fromAssignmentId,
        targetProjectId: input.toProjectId,
        requestId: input.requestId,
        expectedMemberIds: input.expectedMemberIds,
      }),
    );
  } catch {
    return { kind: "unknown" };
  }
}
