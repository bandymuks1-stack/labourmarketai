import type { TeamAssignmentRow } from "@/lib/projects/team-assignment-model";

/**
 * WHO IS ON A PROJECT, for the map (canonical architecture §1.15 V, VI): the
 * people and teams assigned to it, drawn at the PROJECT'S place. A person's own
 * location is never part of this shape. Nothing here reads, scores or ranks.
 */

export interface CrewPerson {
  readonly profileId: string;
  /** null = no worker record, so no person page to open. */
  readonly workerId: string | null;
  readonly name: string | null;
  readonly avatarUrl: string | null;
}

export interface CrewTeam {
  readonly id: string;
  readonly name: string | null;
  readonly members: readonly CrewPerson[];
}

export interface ProjectCrew {
  readonly projectId: string;
  readonly teams: readonly CrewTeam[];
  readonly people: readonly CrewPerson[];
}

/** One project's crew. Someone who is there with a team and also on their own
 *  is one person: they are shown with the team. */
export function crewOf(input: {
  readonly projectId: string;
  readonly assignments: readonly { readonly workerProfileId: string; readonly workerId?: string | null; readonly name: string }[];
  readonly teams: readonly TeamAssignmentRow[];
  readonly avatarOf: (workerId: string) => string | null;
}): ProjectCrew {
  const seen = new Set<string>();
  const person = (profileId: string, workerId: string | null, name: string | null): CrewPerson[] => {
    if (!profileId || seen.has(profileId)) return [];
    seen.add(profileId);
    return [{ profileId, workerId, name, avatarUrl: workerId ? input.avatarOf(workerId) : null }];
  };
  const teams = input.teams.map((row) => ({
    id: row.id,
    name: row.teamName,
    members: row.members.flatMap((m) => person(m.profileId, m.workerId, m.name)),
  }));
  return {
    projectId: input.projectId,
    // The same team on the project and on one of its tasks is listed once.
    teams: teams.filter((team) => team.members.length > 0),
    people: input.assignments.flatMap((a) => person(a.workerProfileId, a.workerId ?? null, a.name)),
  };
}

/** Each person once across the given projects (a place can hold several). */
export function crewFaces(crews: readonly ProjectCrew[]): CrewPerson[] {
  const byId = new Map<string, CrewPerson>();
  for (const crew of crews) {
    for (const p of [...crew.teams.flatMap((team) => team.members), ...crew.people]) {
      if (!byId.has(p.profileId)) byId.set(p.profileId, p);
    }
  }
  return [...byId.values()];
}
