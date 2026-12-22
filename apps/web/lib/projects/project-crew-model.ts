import type { TeamAssignmentRow } from "@/lib/projects/team-assignment-model";

/**
 * WHO IS ON A PROJECT, for the map (canonical architecture §1.15 V, VI): the
 * people and teams assigned to it, drawn at the PROJECT'S place. A person's own
 * location is never part of this shape. Nothing here reads, scores or ranks.
 */

export interface CrewPerson {
  readonly profileId: string;
  /** null = no person page this viewer can open. */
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

/** The crews one read returned, and the projects whose crew it could not read. */
export interface ProjectCrewsRead {
  readonly crews: readonly ProjectCrew[];
  readonly unread: readonly string[];
}

/** One project's crew: every team with all its members, and beside them the
 *  people who are there on their own. Someone in a team is not repeated alone. */
export function crewOf(input: {
  readonly projectId: string;
  readonly assignments: readonly { readonly workerProfileId: string; readonly workerId?: string | null; readonly name: string }[];
  readonly teams: readonly TeamAssignmentRow[];
  readonly avatarOf: (workerId: string) => string | null;
  readonly opens: (workerId: string) => boolean;
}): ProjectCrew {
  const person = (profileId: string, workerId: string | null, name: string | null): CrewPerson => ({
    profileId,
    workerId: workerId && input.opens(workerId) ? workerId : null,
    name,
    avatarUrl: workerId ? input.avatarOf(workerId) : null,
  });
  // The same team on the project and on one of its tasks is one team.
  const teams = new Map(
    input.teams.map((row) => [
      row.teamOrgId,
      { id: row.teamOrgId, name: row.teamName, members: row.members.map((m) => person(m.profileId, m.workerId, m.name)) },
    ]),
  );
  const listed = new Set([...teams.values()].flatMap((team) => team.members.map((m) => m.profileId)));
  const people = input.assignments.flatMap((a) => {
    if (!a.workerProfileId || listed.has(a.workerProfileId)) return [];
    listed.add(a.workerProfileId);
    return [person(a.workerProfileId, a.workerId ?? null, a.name)];
  });
  return { projectId: input.projectId, teams: [...teams.values()], people };
}

/** The people at one place, each once. `complete` is false when some project
 *  there has no crew reading, so the faces are not everyone. */
export interface CrewAtPlace {
  readonly faces: readonly CrewPerson[];
  readonly complete: boolean;
}

export function crewAtPlace(crews: readonly (ProjectCrew | undefined)[], complete: boolean): CrewAtPlace {
  const byId = new Map<string, CrewPerson>();
  for (const crew of crews) {
    for (const p of crew ? [...crew.teams.flatMap((team) => team.members), ...crew.people] : []) {
      if (!byId.has(p.profileId)) byId.set(p.profileId, p);
    }
  }
  return { faces: [...byId.values()], complete: complete && crews.every((crew) => crew !== undefined) };
}
