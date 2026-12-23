import type { MoveTeamResult } from "@/lib/projects/move-team-core";
import type { TeamAssignmentRow } from "@/lib/projects/team-assignment-model";

/**
 * THE PROJECT SQUARE, PURE (canonical architecture §1.15 X: people and team
 * avatars moved between projects). One column per unfinished project of the
 * server-resolved organization; one card per person assignment and per
 * project-level team assignment, read by the page from the existing rows
 * (`listProjectAssignmentsForProjects`, `getProjectTeamAssignments`).
 *
 * Nothing here reads, writes, scores or ranks. A move is never written from
 * the board: it opens the existing what-if, and only its Confirm reaches the
 * existing writes (`company.move-worker` for a person, the team assignment
 * actions for a team).
 */

export interface SquarePersonCard {
  readonly kind: "person";
  readonly key: string;
  readonly projectId: string;
  readonly workerProfileId: string;
  readonly name: string;
  readonly avatarUrl: string | null;
  /** The person's own page id, when the assignment row carries it. */
  readonly workerId?: string;
}

export interface SquareTeamMember {
  readonly profileId: string;
  readonly name: string | null;
  readonly avatarUrl: string | null;
}

export interface SquareTeamCard {
  readonly kind: "team";
  readonly key: string;
  readonly projectId: string;
  readonly assignmentId: string;
  readonly teamId: string;
  readonly name: string | null;
  readonly members: readonly SquareTeamMember[];
  /** A team assigned to one work object or task of the project, not to the
   *  project itself: it is not moved between projects from here. */
  readonly scoped: boolean;
}

export type SquareCard = SquarePersonCard | SquareTeamCard;

export interface SquareColumn {
  readonly projectId: string;
  readonly title: string;
  readonly city: string | null;
  readonly cards: readonly SquareCard[];
  /** Distinct people on the project (person and team assignments, each person
   *  once). null = the person or the team rows were not read: not known. */
  readonly headcount: number | null;
}

export interface SquareProjectInput {
  readonly id: string;
  readonly title: string | null;
  readonly city?: string | null;
  readonly status?: string | null;
}

export interface SquareAssignmentInput {
  readonly workerProfileId: string;
  readonly name: string;
  readonly avatarUrl?: string | null;
  readonly workerId?: string | null;
}

export function buildSquareColumns(input: {
  readonly projects: readonly SquareProjectInput[];
  readonly assignments: ReadonlyMap<string, readonly SquareAssignmentInput[]>;
  /** null = the team relation could not be read (never "no teams"). */
  readonly teams: ReadonlyMap<string, readonly TeamAssignmentRow[]> | null;
  /** Projects whose person assignments could not be read (their [] is not
   *  "nobody"). */
  readonly unreadAssignments?: ReadonlySet<string>;
  /** profile id → photo URL the one photo rule gave this viewer. */
  readonly memberAvatars?: ReadonlyMap<string, string | null>;
  readonly untitled: string;
}): SquareColumn[] {
  return input.projects
    .filter((p) => p.status !== "completed")
    .map((p) => {
      const people = input.assignments.get(p.id) ?? [];
      const teamRows = input.teams?.get(p.id) ?? [];
      const seen = new Set<string>();
      const personCards: SquarePersonCard[] = [];
      for (const a of people) {
        if (!a.workerProfileId || seen.has(a.workerProfileId)) continue;
        seen.add(a.workerProfileId);
        personCards.push({
          kind: "person",
          key: `p:${p.id}:${a.workerProfileId}`,
          projectId: p.id,
          workerProfileId: a.workerProfileId,
          name: a.name,
          avatarUrl: a.avatarUrl ?? null,
          ...(a.workerId ? { workerId: a.workerId } : {}),
        });
      }
      const counted = new Set(seen);
      const teamCards: SquareTeamCard[] = teamRows.map((row) => {
        for (const m of row.members) counted.add(m.profileId);
        return {
          kind: "team",
          key: `t:${p.id}:${row.id}`,
          projectId: p.id,
          assignmentId: row.id,
          teamId: row.teamOrgId,
          name: row.teamName,
          members: row.members.map((m) => ({
            profileId: m.profileId,
            name: m.name,
            avatarUrl: input.memberAvatars?.get(m.profileId) ?? null,
          })),
          scoped: row.workObjectId !== null || row.taskId !== null,
        };
      });
      return {
        projectId: p.id,
        title: p.title ?? input.untitled,
        city: p.city ?? null,
        cards: [...teamCards, ...personCards],
        headcount: input.teams === null || input.unreadAssignments?.has(p.id) ? null : counted.size,
      };
    });
}

/**
 * Who sees move controls: the same two gates the confirmed move passes — the
 * dispatcher's role gate (a held `company` role, or a governance membership
 * that opens the company space) and the roster write the assignment RPC admits
 * (`rosterAssignScope` not "none"). The database still decides every write.
 */
export function squareMayMove(input: { readonly holdsCompanyRole: boolean; readonly rosterAssignable: boolean }): boolean {
  return input.holdsCompanyRole && input.rosterAssignable;
}

export type SquareMoveRefusal = "read-only" | "scoped-team" | "same-column" | "already-there" | "unknown-column";

/** Whether `card` may be offered a move to `toProjectId` (the what-if then
 *  answers what the move changes; only its Confirm writes). */
export function squareMoveRefusal(
  card: SquareCard,
  toProjectId: string,
  columns: readonly SquareColumn[],
  mayMove: boolean,
): SquareMoveRefusal | null {
  if (!mayMove) return "read-only";
  if (card.kind === "team" && card.scoped) return "scoped-team";
  if (card.projectId === toProjectId) return "same-column";
  const target = columns.find((c) => c.projectId === toProjectId);
  if (!target) return "unknown-column";
  const there = target.cards.some((c) =>
    card.kind === "person"
      ? c.kind === "person" && c.workerProfileId === card.workerProfileId
      : c.kind === "team" && !c.scoped && c.teamId === card.teamId,
  );
  return there ? "already-there" : null;
}

/** The columns a card's Move menu lists, in board order. */
export function squareMoveTargets(
  card: SquareCard,
  columns: readonly SquareColumn[],
  mayMove: boolean,
): SquareColumn[] {
  return columns.filter((c) => squareMoveRefusal(card, c.projectId, columns, mayMove) === null);
}

/** Whether a card shows a Move control at all. */
export function squareCardMovable(card: SquareCard, columns: readonly SquareColumn[], mayMove: boolean): boolean {
  return squareMoveTargets(card, columns, mayMove).length > 0;
}

/**
 * What the square shows after a team Move (state words only):
 *   moved       — done;
 *   changed     — the source moved or ended meanwhile, or the team's members
 *                 are not the people previewed: preview again;
 *   failed      — refused before any write;
 *   unknown     — no answer: the board reads again, Move sends the same
 *                 request (a replay writes nothing);
 *   unavailable — the move is not in the database yet: Move stays off;
 *   stale       — the workspace changed in another tab since this screen was
 *                 rendered: nothing was sent to the database.
 */
export type SquareTeamMoveOutcome = "moved" | "changed" | "failed" | "unknown" | "unavailable" | "stale";

export function squareTeamMoveOutcome(result: MoveTeamResult): SquareTeamMoveOutcome {
  switch (result.kind) {
    case "moved":
      return "moved";
    case "already_moved":
      return "changed";
    case "refused":
      return result.code === "member_set_changed" ? "changed" : "failed";
    case "not_authorized":
      return "failed";
    case "unavailable":
      return "unavailable";
    case "stale_context":
      return "stale";
    case "unknown":
      return "unknown";
  }
}

/**
 * The same people, as SETS of profile ids (order and repeats ignored, empty
 * ids dropped). A team preview is shown only when the board's read and the
 * preview's read name exactly the same people; a count is not enough (one
 * member gone while another team keeps them on the project leaves the counts
 * equal and the people different).
 */
export function sameProfileSet(a: readonly (string | null | undefined)[], b: readonly (string | null | undefined)[]): boolean {
  const norm = (xs: readonly (string | null | undefined)[]) =>
    new Set(xs.map((x) => String(x ?? "").trim().toLowerCase()).filter(Boolean));
  const x = norm(a);
  const y = norm(b);
  if (x.size !== y.size) return false;
  for (const id of x) if (!y.has(id)) return false;
  return true;
}
