/**
 * HOW A PERSON STANDS ON THE SOURCE OF A MOVE — THE ONE CLASSIFIER, PURE
 * (§11 move; defect 2026-12-18; one contract with the move simulation).
 *
 * A one-person move ends the person's INDIVIDUAL assignment on the source
 * (`end_worker_project_assignment`). A person who reaches the source only
 * through a team has no such row: the end would change nothing and the move
 * would leave them on both projects. Every surface that offers, describes or
 * runs a move asks THIS function — the simulation (`project-group-move-model`),
 * the one-person what-if, the prepare step and the confirm — so none of them
 * can offer a move another refuses.
 *
 * Two facts decide it, each from the roster's own reads: is there an active
 * person assignment, and which actively assigned teams bring the person
 * (`lib/projects/assigned-people.ts`, one meaning of "assigned").
 *
 *   individual              — an individual assignment, no team: moved, gone
 *                             from the source;
 *   both                    — individual AND through team(s): the individual
 *                             assignment ends, the person stays through the team;
 *   individual-teams-unread — an individual assignment, team rows not read:
 *                             moved; whether a team keeps them is NOT KNOWN;
 *   team-only               — only through team(s): refused; the team assignment
 *                             is changed on the project page;
 *   absent                  — not on the source at all;
 *   unavailable             — whether an individual assignment exists is not
 *                             known: never read as "no assignment".
 *
 * Client-safe: no read, no write. The server reads are
 * `lib/projects/move-source-standing.ts`.
 */
export type MoveSourceStanding =
  | { readonly kind: "individual" }
  | { readonly kind: "both"; readonly teams: readonly (string | null)[] }
  | { readonly kind: "individual-teams-unread" }
  | { readonly kind: "team-only"; readonly teams: readonly (string | null)[] }
  | { readonly kind: "absent" }
  | { readonly kind: "unavailable" };

/** The standing from the two facts. `null` = that fact could not be read.
 *  A null entry of `teams` is a team whose name is not known. */
export function classifyMoveSource(input: {
  readonly individual: boolean | null;
  readonly teams: readonly (string | null)[] | null;
}): MoveSourceStanding {
  const { individual, teams } = input;
  if (individual === null) return { kind: "unavailable" };
  if (individual) {
    if (teams === null) return { kind: "individual-teams-unread" };
    return teams.length > 0 ? { kind: "both", teams } : { kind: "individual" };
  }
  // Without an individual assignment the team rows decide between "only
  // through a team" and "not there": unread, neither can be said.
  if (teams === null) return { kind: "unavailable" };
  return teams.length > 0 ? { kind: "team-only", teams } : { kind: "absent" };
}

/** The refusal code a move answers for a standing it cannot move, or null. */
export function moveSourceRefusalCode(s: MoveSourceStanding): "via_team_only" | "not_found" | "unavailable" | null {
  if (s.kind === "individual" || s.kind === "both" || s.kind === "individual-teams-unread") return null;
  if (s.kind === "team-only") return "via_team_only";
  return s.kind === "absent" ? "not_found" : "unavailable";
}

/**
 * Is the person still on the source through a team once the individual
 * assignment ends? Only an individually assigned person can be; a person there
 * solely through a team has no individual assignment to end. null = the team
 * rows could not be read.
 */
export function staysOnSourceThroughTeam(s: MoveSourceStanding): boolean | null {
  if (s.kind === "both") return true;
  return s.kind === "individual-teams-unread" ? null : false;
}

/** The team side of one project as the classifier takes it: profile id → the
 *  names of the actively assigned teams that bring the person. null = unread. */
export type SourceTeamSide = ReadonlyMap<string, readonly (string | null)[]> | null;

type TeamRead =
  | {
      readonly status: "ok";
      readonly byProject: ReadonlyMap<
        string,
        readonly {
          readonly id?: string;
          readonly teamName: string | null;
          readonly members: readonly { readonly profileId: string | null }[];
        }[]
      >;
    }
  | { readonly status: "needs_migration" | "unavailable" };

/**
 * The ONE reading of `getProjectTeamAssignments` for a move. Unread team rows
 * (a failed read, or a store that is not there) are not "no teams": the team
 * side is then unknown.
 *
 * `exceptAssignmentId`: the side as it stands once THAT team assignment row
 * ends (a team move). Only that row is left out, never the team as a whole:
 * the same team may also hold a task-scoped row that keeps the person, and a
 * person another team brings stays. Keyed by person, so each counts once.
 */
export function sourceTeamSide(read: TeamRead, projectId: string, exceptAssignmentId?: string | null): SourceTeamSide {
  if (read.status !== "ok") return null;
  const side = new Map<string, (string | null)[]>();
  for (const team of read.byProject.get(projectId) ?? []) {
    if (exceptAssignmentId && team.id === exceptAssignmentId) continue;
    const name = team.teamName?.trim() || null;
    for (const member of team.members) {
      if (!member.profileId) continue;
      side.set(member.profileId, [...(side.get(member.profileId) ?? []), name]);
    }
  }
  return side;
}

/** The team names of one person on that side; null = unread. */
export function teamsOf(side: SourceTeamSide, workerProfileId: string): readonly (string | null)[] | null {
  return side === null ? null : (side.get(workerProfileId) ?? []);
}

/**
 * Does a person stay on the source once one TEAM assignment row ends (a team
 * move)? An individual assignment is not ended by it; a person the team side
 * (read without that row) still lists stays through another team or row.
 * null = the team rows were not read.
 */
export function staysAfterTeamMove(
  person: { readonly workerProfileId: string; readonly viaTeam: boolean },
  sideWithoutMovingRow: SourceTeamSide,
): boolean | null {
  if (!person.viaTeam) return true;
  const teams = teamsOf(sideWithoutMovingRow, person.workerProfileId);
  return teams === null ? null : teams.length > 0;
}
