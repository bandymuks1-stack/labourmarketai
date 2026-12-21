import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  getEmployerWorkerAvailability,
  type EmployerAvailabilityResult,
  type EmployerAvailabilityScope,
  type WorkerUnavailability,
} from "@/lib/planning/employer-availability";
import { getEmployerWorkerCommitments, type EmployerCommittedWorkResult } from "@/lib/planning/employer-committed-work";
import { effectiveEndDay } from "@/lib/planning/planning-model";
import {
  reserveCapacity,
  type HeldTime,
  type ReservationSource,
  type ReservationVerdict,
  type ReservationWindow,
} from "@/lib/workforce/commitment-reservation";

/**
 * IS THIS PERSON ALREADY SOMEWHERE ELSE ON THESE DAYS? — the server side of
 * CAL-7.
 *
 * NO NEW READ AND NO NEW AUTHORITY. Both sources already exist and are
 * already used by the capacity answer:
 *
 *   · `getEmployerWorkerCommitments` — accepted bookings + active project
 *     assignments, authorized by `pwa_select` and `booking_requests_select`.
 *   · `getEmployerWorkerAvailability` — APPROVED absences only, authorized by
 *     `caller_manages_worker`, and deliberately never fetching `note` or
 *     `absence_type` because why someone is away can be health information.
 *
 * This module composes them and asks the ONE reservation rule
 * (`lib/workforce/commitment-reservation.ts`) the question. It grants nothing:
 * a caller who cannot see a worker's commitments gets no rows from the
 * database and therefore an honest `unknown`, not a fabricated `clear`.
 *
 * WHY THE UNREADABLE LIST IS DERIVED HERE. The pure model can only be as
 * honest as the caller's report of which reads answered. Deriving that from
 * the read RESULTS — rather than from a boolean anyone can forget to pass —
 * is what makes "clear means every source answered" a property of the code
 * instead of a convention.
 */

export interface WorkerReservationInput {
  /** `workers.id` — not a profile id. */
  readonly workerId: string;
  readonly window: ReservationWindow;
  /**
   * Source ids to ignore — pass the project id when re-checking an assignment
   * you have just made, so the caller is not reported against itself.
   */
  readonly exclude?: readonly string[];
  /** OPTIONAL explicit caller (G4 bridge). Absent = the cookie session. */
  readonly caller?: { readonly supabase: SupabaseClient; readonly userId: string };
}

/** Project assignments, accepted bookings and approved trips all come from
 *  ONE read, so when that read fails ALL THREE are unknown, and saying so is
 *  the point. Missing one from this list would let an unread source be
 *  reported as an absence of commitments. */
const COMMITMENT_SOURCES: readonly ReservationSource[] = ["project", "booking", "trip", "plan"];

/**
 * The leave read for a window and a set of people. Leave that ended before
 * the window's first day, begins after its last day, or belongs to somebody
 * who was not asked about cannot collide, so the read asks only for the rest:
 * the same rows the rule would keep, and a row ceiling spent on them alone
 * (a long history, a large organization or a platform-wide reader no longer
 * fills it with rows the rule would drop). The read itself validates each
 * part and drops what it cannot use (an impossible day, too many people):
 * the question then stays the wider one.
 */
function availabilityScopeOf(window: ReservationWindow, workerIds: readonly string[]): EmployerAvailabilityScope {
  const lastDay = effectiveEndDay(window);
  return {
    ...(window.startDate ? { endingOnOrAfter: window.startDate } : {}),
    ...(lastDay ? { startingOnOrBefore: lastDay } : {}),
    workerIds,
  };
}

/**
 * SEP-7 for the BOUNDED commitment reads: the kinds whose read reached its
 * row ceiling (or did not cover everybody asked about) say nothing about a
 * person they hold no row for. Those sources are incomplete for everyone: a
 * found collision still stands, nobody is called clear.
 */
function commitmentSourcesIncomplete(
  committed: Extract<EmployerCommittedWorkResult, { status: "ok" }>,
): readonly ReservationSource[] {
  if (committed.mayBeCut !== true) return [];
  const cut: readonly ReservationSource[] = committed.cutSources ?? [];
  return cut.length > 0 ? COMMITMENT_SOURCES.filter((s) => cut.includes(s)) : COMMITMENT_SOURCES;
}

/**
 * Every approved absence the leave read holds, the caller's own included:
 * the employer list leaves the caller out of their own workforce, but "is
 * this person held on these days" is asked about the caller too.
 */
function absencesOf(
  availability: Extract<EmployerAvailabilityResult, { status: "ok" }>,
): readonly WorkerUnavailability[] {
  return [...availability.unavailability, ...(availability.ownUnavailability ?? [])];
}

/**
 * SEP-7 for a BOUNDED read: a leave read that answered its row ceiling says
 * nothing about a person it holds no row for. The absence source is then
 * incomplete for everyone: a found collision still stands, and nobody is
 * called clear on the strength of rows that were never read.
 */
function absenceSourceIncomplete(availability: Extract<EmployerAvailabilityResult, { status: "ok" }>): boolean {
  return availability.mayBeCut === true;
}

export async function checkWorkerReservation(
  input: WorkerReservationInput,
): Promise<ReservationVerdict> {
  const verdicts = await checkWorkersReservation({ ...input, workerIds: [input.workerId] });
  return verdicts.get(input.workerId)!;
}

/**
 * The same question for SEVERAL people on the same days (moving a team is
 * looked at as one scenario): the two reads are asked once for the whole set,
 * then the one rule answers per person. Every requested id gets a verdict.
 */
export async function checkWorkersReservation(
  input: Omit<WorkerReservationInput, "workerId"> & { readonly workerIds: readonly string[] },
): Promise<Map<string, ReservationVerdict>> {
  const [committed, availability] = await Promise.all([
    getEmployerWorkerCommitments(input.workerIds, input.caller),
    getEmployerWorkerAvailability(input.caller, availabilityScopeOf(input.window, input.workerIds)),
  ]);

  const heldOf = new Map<string, HeldTime[]>(input.workerIds.map((id) => [id, []]));
  const unreadableSources: ReservationSource[] = [];

  if (committed.status === "ok") {
    unreadableSources.push(...commitmentSourcesIncomplete(committed));
    for (const c of committed.commitments) {
      heldOf.get(c.workerId)?.push({
        source: c.kind,
        sourceId: c.sourceId,
        label: c.label,
        startDate: c.startDate,
        endDate: c.endDate,
      });
    }
    // An assignment to an undated project reaches the model as a commitment
    // with no dates, which the model reports as a named gap. It is not a
    // collision (nothing proves it covers these days) and it is not nothing.
    for (const u of committed.undatedProjects) {
      heldOf.get(u.workerId)?.push({
        source: "project",
        sourceId: u.projectId,
        label: u.label,
        startDate: null,
        endDate: null,
      });
    }
  } else {
    unreadableSources.push(...COMMITMENT_SOURCES);
  }

  if (availability.status === "ok") {
    if (absenceSourceIncomplete(availability)) unreadableSources.push("absence");
    for (const u of absencesOf(availability)) {
      heldOf.get(u.workerId)?.push({
        source: "absence",
        sourceId: u.item.id,
        // Stays null all the way through. The employer read never asked for
        // the reason and nothing downstream may add one back.
        label: null,
        startDate: u.item.startDate,
        endDate: u.item.endDate,
      });
    }
  } else {
    unreadableSources.push("absence");
  }

  return new Map(
    [...heldOf].map(([workerId, held]) => [
      workerId,
      reserveCapacity({
        window: input.window,
        held,
        unreadableSources,
        exclude: input.exclude,
      }),
    ]),
  );
}

/**
 * WHO ELSE IS CONFIRMED FREE ON THESE DAYS — the ALTERNATIVES step of the
 * conflict flow (detect, explain, alternatives, human decision).
 *
 * Same two reads as `checkWorkerReservation`, asked ONCE for the whole set
 * instead of once per person, and the same `reserveCapacity` rule. Only a
 * `clear` verdict qualifies: a worker whose commitments could not be read is
 * `unknown`, and an unknown is never offered as free (SEP-7). Returns [] when
 * either read failed — no alternatives is honest; a guessed one is not.
 */
export async function findWorkersFreeInWindow(input: {
  /** `workers.id` of each candidate. */
  readonly workerIds: readonly string[];
  readonly window: ReservationWindow;
  /** Ignore this project's own assignments (the one being staffed). */
  readonly exclude?: readonly string[];
}): Promise<string[]> {
  if (input.workerIds.length === 0) return [];
  const [committed, availability] = await Promise.all([
    getEmployerWorkerCommitments(input.workerIds),
    getEmployerWorkerAvailability(undefined, availabilityScopeOf(input.window, input.workerIds)),
  ]);
  if (committed.status !== "ok" || availability.status !== "ok") return [];
  const unreadableSources: readonly ReservationSource[] = [
    ...commitmentSourcesIncomplete(committed),
    ...(absenceSourceIncomplete(availability) ? (["absence"] as const) : []),
  ];

  const free: string[] = [];
  for (const workerId of input.workerIds) {
    const held: HeldTime[] = [];
    for (const c of committed.commitments) {
      if (c.workerId !== workerId) continue;
      held.push({
        source: c.kind,
        sourceId: c.sourceId,
        label: c.label,
        startDate: c.startDate,
        endDate: c.endDate,
      });
    }
    for (const u of committed.undatedProjects) {
      if (u.workerId !== workerId) continue;
      held.push({
        source: "project",
        sourceId: u.projectId,
        label: u.label,
        startDate: null,
        endDate: null,
      });
    }
    for (const u of absencesOf(availability)) {
      if (u.workerId !== workerId) continue;
      held.push({
        source: "absence",
        sourceId: u.item.id,
        label: null,
        startDate: u.item.startDate,
        endDate: u.item.endDate,
      });
    }
    const verdict = reserveCapacity({
      window: input.window,
      held,
      unreadableSources,
      exclude: input.exclude,
    });
    if (verdict.state === "clear") free.push(workerId);
  }
  return free;
}
