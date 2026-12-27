import { hasWorkerRecord } from "@/lib/conversation/project-group-move-model";

/**
 * WHEN A NAME ON A PROJECT MAY OPEN AS A PERSON — the one rule every surface
 * that draws crew asks, so a click never leads to a panel that cannot answer.
 *
 * The person resolver (`person-context-server.ts`) answers for the viewer's
 * own organization roster. A project's crew is wider than that:
 *  - people on it only through a TEAM (`viaTeam`), possibly another
 *    organization's team;
 *  - people without a worker record (their profile id stands in as the row
 *    key — `hasWorkerRecord`, the operations roster's own test);
 *  - people individually assigned WITHOUT a roster link: the assignment RPC
 *    also admits a booked candidate (`caller_has_booking_engagement_for_project`),
 *    so an individual assignment does not by itself mean "on our roster".
 * So a crew member opens only when all three hold: an individual assignment,
 * a worker record with a row id, and a row on the viewer's roster. Everyone
 * else stays a plain name, as before. Pure.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface CrewMember {
  readonly workerId: string;
  readonly workerProfileId: string;
  readonly viaTeam?: boolean;
}

/** Could this crew member open at all (before the roster is asked)? */
export function mayOpenAsPerson(p: CrewMember): boolean {
  return p.viaTeam === false && hasWorkerRecord(p) && UUID.test(p.workerId);
}

/** The worker ids of the crew that open as a person. `rosterIds === null`
 *  (not read, or unreadable) opens nobody. */
export function openablePersonCrew(
  crew: readonly CrewMember[],
  rosterIds: ReadonlySet<string> | null,
): ReadonlySet<string> {
  if (!rosterIds) return new Set();
  return new Set(crew.filter((p) => mayOpenAsPerson(p) && rosterIds.has(p.workerId)).map((p) => p.workerId));
}
