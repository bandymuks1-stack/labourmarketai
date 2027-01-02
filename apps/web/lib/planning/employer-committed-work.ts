import "server-only";
import { cache } from "react";

import type { SupabaseClient } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";
import { readAssignmentMembers } from "@/lib/projects/assigned-people";
import { PLANNED_TRIP_STATUSES } from "@/lib/planning/planning-model";
import { expandShiftRuns, parseShiftPattern } from "@/lib/planning/shift-pattern";

/**
 * WHAT THE ROSTER IS ALREADY COMMITTED TO — the other half of "who is free?".
 *
 * ── THE DEFECT THIS FIXES, MEASURED ────────────────────────────────────────
 * `loadWhoIsAvailableForChat` answered "who is available this week?" from ONE
 * signal: approved absences. Read from production on 2026-09-07:
 *
 *   worker_absences            0 rows   ← the only signal capacity read
 *   booking_requests accepted  1 row    ← ignored
 *   project_worker_assignments 3 active ← ignored
 *
 * So the one input was empty and the only real commitments that exist were
 * invisible. Every worker read as FREE, always — including the one with an
 * accepted booking. An employer planning next week was being told the exact
 * opposite of what the calendar showed them on the same screen, which is how
 * `/dashboard/company/planning` came to contradict itself.
 *
 * ── THREE STATES, NOT TWO ──────────────────────────────────────────────────
 * "Not free" is not one thing. A person on approved leave and a person already
 * working on your project are both unavailable and are not the same fact: one
 * you cannot plan around, the other you may reprioritise. Collapsing them
 * would replace a false "free" with a vague "busy", which is a smaller lie
 * rather than none.
 *
 * ── PRIVACY ────────────────────────────────────────────────────────────────
 * `employer-availability.ts` deliberately never fetches an absence's `note` or
 * `absence_type`, because WHY someone is away can be health information. That
 * reasoning does NOT extend here: a project assignment and an accepted booking
 * are the employer's own commitments, made with them, and a manager who cannot
 * see them cannot plan at all. This read still asks for nothing beyond the
 * dates and a title the caller already has access to.
 *
 * ── AUTHORIZATION IS THE DATABASE'S ────────────────────────────────────────
 * No check here. `pwa_select` is `owns_worker(worker_id) OR
 * can_manage_project(project_id)`, and `booking_requests_select` is the owner,
 * the worker themselves, an admin, or `has_org_demand_access(organization_id)`.
 * A manager therefore sees exactly their own organization's commitments and a
 * stranger's read returns nothing — this module never widens that.
 */

/** One dated commitment, reduced to what a capacity answer needs. */
export interface WorkerCommitment {
  readonly workerId: string;
  /** The canonical committed-work sources. `trip` joined them on 2026-09-14:
   *  an APPROVED business trip is a person working somewhere else, which is a
   *  commitment by any reading, and it was the one dated commitment nothing
   *  on the employer side counted. */
  readonly kind: "project" | "booking" | "trip" | "plan";
  /** The source row, so a caller can link to the real object. */
  readonly sourceId: string;
  /** Real title from the source; null renders an i18n noun, never invented
   *  copy. */
  readonly label: string | null;
  readonly startDate: string | null;
  /** Null means open-ended — `effectiveEndDay` resolves that, not this. */
  readonly endDate: string | null;
}

/**
 * An active assignment to a project NOBODY DATED. It is a real commitment
 * whose window is unknown, so it is reported SEPARATELY rather than folded
 * into `commitments` — a capacity view must not invent a band for it, and a
 * reservation verdict must not call the person clear while it exists
 * (SEP-7, `lib/workforce/commitment-reservation.ts`).
 */
export interface UndatedProjectCommitment {
  readonly workerId: string;
  readonly projectId: string;
  readonly label: string | null;
}

export type EmployerCommittedWorkResult =
  | {
      readonly status: "ok";
      readonly commitments: readonly WorkerCommitment[];
      readonly undatedProjects: readonly UndatedProjectCommitment[];
      /** A read answered its row ceiling, or more people were asked about
       *  than one read covers: a person with no row here may still be
       *  committed (unknown, never "nothing held"). The rows that WERE read
       *  stand. */
      readonly mayBeCut?: true;
      /** With `mayBeCut`: the kinds whose rows may be missing. */
      readonly cutSources?: readonly WorkerCommitment["kind"][];
    }
  /** A store is not provisioned here. NOT "nobody is committed to anything". */
  | { readonly status: "needs-migration" }
  /** A real read failure. NEVER rendered as an empty schedule. */
  | { readonly status: "unavailable" };

const MISSING_OBJECT_CODES = new Set(["42P01", "42703", "PGRST205"]);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient): any {
  return c;
}

/** Start a (lazy) PostgREST query NOW and hand back its promise. A read whose
 *  result is never awaited — because an earlier read's failure returned first
 *  — must not surface as an unhandled rejection, so a no-op handler is
 *  attached; awaiting the returned promise still sees the real outcome. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function started(query: PromiseLike<any>): Promise<any> {
  const p = Promise.resolve(query);
  p.catch(() => undefined);
  return p;
}

/** Bounded like every other planning read — a roster this large is a data
 *  problem, not a page to render. Each bounded read asks for ONE ROW PAST the
 *  bound, so an answer that reached it is told from a whole one (the reads
 *  carry no order: which rows a cut keeps is arbitrary). */
const READ_LIMIT = 500;

const ALL_KINDS: readonly WorkerCommitment["kind"][] = ["project", "booking", "trip", "plan"];

/** The rows of one bounded read, and whether the read reached its bound. */
function bounded<T>(rows: readonly T[] | null | undefined): { rows: T[]; cut: boolean } {
  const all = rows ?? [];
  return { rows: all.slice(0, READ_LIMIT), cut: all.length > READ_LIMIT };
}

/**
 * Every dated commitment the caller may see, for the workers they manage.
 *
 * `workerIds` narrows the read to the roster the caller is asking about. It is
 * a filter, never a grant: RLS decides what comes back regardless of what is
 * asked for, so a fabricated id simply returns nothing.
 *
 * REQUEST-CACHED (see below): within one render the same client and id set
 * get the first answer again. Do NOT call it again after a write that changes
 * commitments (a booking, an assignment, a plan entry, a trip) in the SAME
 * render and expect the new state — it would serve the pre-write answer. A
 * server action is outside React's render cache and always reads afresh.
 */
export async function getEmployerWorkerCommitments(
  workerIds: readonly string[],
  /** OPTIONAL explicit caller (G4 bridge) — absent = the cookie session. */
  caller?: { readonly supabase: SupabaseClient },
): Promise<EmployerCommittedWorkResult> {
  if (workerIds.length === 0) return { status: "ok", commitments: [], undatedProjects: [] };
  const supabase = caller?.supabase ?? (await createClient());
  const ids = workerIds.slice(0, READ_LIMIT);
  // More people asked about than one read covers: the rest were never asked,
  // so the answer says so for every kind instead of leaving them "free".
  const beyond = new Set(workerIds).size > new Set(ids).size;
  // REQUEST-SCOPED (DB load, 2026-12-02): the company page asks for the same
  // roster's commitments from more than one block (roster commitments, the
  // utilisation strip, capacity) — production edge logs show the six reads
  // below twice in one `/dashboard/company` render. React `cache()` answers
  // the second ask from the first, keyed on the SAME client (so the same
  // caller and RLS scope) and the same set of ids; a new render reads again.
  const read = await readCommitmentsOnce(supabase, [...new Set(ids)].sort().join(","));
  return beyond && read.status === "ok" ? { ...read, mayBeCut: true, cutSources: ALL_KINDS } : read;
}

const readCommitmentsOnce = cache(
  (supabase: SupabaseClient, idsKey: string): Promise<EmployerCommittedWorkResult> =>
    readCommitments(supabase, idsKey.split(",")),
);

async function readCommitments(
  supabase: SupabaseClient,
  ids: string[],
): Promise<EmployerCommittedWorkResult> {

  // ONE WAVE (perf 2026-10-22). The bookings, assignments, team assignments,
  // worker-identity and planned-window reads depend on nothing but `ids`, so
  // they start together instead of one after another (this read sat on the
  // critical path of both the who-is-free answer and the planning-conflicts
  // count, eight sequential round trips deep). Each result is still checked
  // below in the ORIGINAL order with the ORIGINAL rule, so the answer —
  // including which failure wins when several reads fail — is unchanged; a
  // read that used to be skipped after an earlier failure is simply ignored.
  const bookingsRead = started(
    // ACCEPTED BOOKINGS. `accepted` is the canonical committed status — the same
    // one `indicatesExpectedWork` requires before a booking counts as expected
    // work on the calendar, so the two surfaces cannot disagree about what a
    // commitment is.
    asAny(supabase)
      .from("booking_requests")
      .select("id, worker_id, start_date, expected_end_date, status")
      .in("worker_id", ids)
      .eq("status", "accepted")
      .limit(READ_LIMIT + 1),
  );
  const assignRead = started(
    // ACTIVE PROJECT ASSIGNMENTS. The dates live on the project, not the
    // assignment row, so the project band is the commitment window — the same
    // band the worker's own calendar draws.
    asAny(supabase)
      .from("project_worker_assignments")
      .select("id, worker_id, project_id, status")
      .in("worker_id", ids)
      .eq("status", "active")
      .limit(READ_LIMIT + 1),
  );
  const teamRead = started(
    asAny(supabase)
      .from("team_assignments")
      .select("id, project_id, work_object_id, task_id")
      .is("ended_at", null)
      .limit(READ_LIMIT + 1),
  );
  const workerRead = started(
    asAny(supabase)
      .from("workers")
      .select("id, profile_id")
      .in("id", ids)
      .limit(READ_LIMIT),
  );
  const planQuery = (select: string) =>
    asAny(supabase)
      .from("work_plan_entries")
      .select(select)
      .in("worker_id", ids)
      .eq("status", "planned")
      .limit(READ_LIMIT + 1);
  const planRead = started(planQuery("id, worker_id, start_date, end_date, recurrence"));

  const bookingsRes = await bookingsRead;
  if (bookingsRes.error) {
    return MISSING_OBJECT_CODES.has(bookingsRes.error.code ?? "")
      ? { status: "needs-migration" }
      : { status: "unavailable" };
  }

  const assignRes = await assignRead;
  if (assignRes.error) {
    return MISSING_OBJECT_CODES.has(assignRes.error.code ?? "")
      ? { status: "needs-migration" }
      : { status: "unavailable" };
  }

  // Kinds whose read reached its bound: their rows may be missing.
  const cut = new Set<WorkerCommitment["kind"]>();
  const bookings = bounded(bookingsRes.data as Record<string, unknown>[] | null);
  if (bookings.cut) cut.add("booking");
  const assigned = bounded(assignRes.data as Record<string, unknown>[] | null);
  if (assigned.cut) cut.add("project");
  const assignments = assigned.rows;

  // The worker identities (started in the first wave) map worker → profile for
  // the trips read, which depends on nothing else — so the trips read starts
  // now, beside the team-member read, instead of after the projects read. The
  // identity read's FAILURE is still reported at its original place below.
  const profileByWorker = new Map<string, string>();
  const workerByProfile = new Map<string, string>();
  const workerRes = await workerRead;
  if (!workerRes.error) {
    for (const w of (workerRes.data ?? []) as Record<string, unknown>[]) {
      const workerId = w.id as string;
      const profileId = (w.profile_id as string | null) ?? null;
      if (!profileId) continue;
      profileByWorker.set(workerId, profileId);
      workerByProfile.set(profileId, workerId);
    }
  }
  const profileIds = [...workerByProfile.keys()];
  const tripsRead =
    !workerRes.error && profileIds.length > 0
      ? started(
          asAny(supabase)
            .from("business_trips")
            .select("id, profile_id, destination, date_from, date_to")
            .in("profile_id", profileIds)
            .in("status", [...PLANNED_TRIP_STATUSES])
            .limit(READ_LIMIT + 1),
        )
      : null;

  // ACTIVE TEAM ASSIGNMENTS (WRK-6, 20261003150600). A team assignment is ONE
  // relationship and writes NO per-person row above, so the members it
  // resolves to are read HERE, from the one source, and join the very same
  // lists: a project-level team assignment commits each member over the
  // project band exactly like a person assignment (kind "project", the same
  // source id, so every consumer — capacity, the reservation verdict, the
  // `exclude` of a just-made assignment — treats the two identically); a task-
  // or object-level one holds the member for a window nobody dated, so it is
  // reported as an UNDATED commitment, never invented into a band.
  //
  // Before the migration is applied the relation does not exist: that is "no
  // team assignments", not a failure of the whole read. Any OTHER failure is
  // unavailable — an unread source must never look like an empty one.
  const wanted = new Set(ids);
  const teamPairs: { workerId: string; projectId: string; scope: "project" | "narrow" }[] = [];
  const teamRes = await teamRead;
  if (teamRes.error) {
    if (!MISSING_OBJECT_CODES.has(teamRes.error.code ?? "")) return { status: "unavailable" };
  } else {
    const teams = bounded(
      teamRes.data as
        | { id: string; project_id: string; work_object_id: string | null; task_id: string | null }[]
        | null,
    );
    // A team assignment holds its members on a project.
    if (teams.cut) cut.add("project");
    const teamRows = teams.rows;
    if (teamRows.length > 0) {
      const memRes = await readAssignmentMembers(
        teamRows.map((r) => r.id),
        (batch) => asAny(supabase).rpc("list_team_assignment_members_v1", { p_assignment_ids: batch }),
      );
      // The assignment relation already returned rows. An unread resolver
      // cannot prove that none of those teams holds a requested worker.
      if (memRes.error) return { status: "unavailable" };
      const rowById = new Map(teamRows.map((r) => [r.id, r]));
      for (const m of memRes.data) {
        const row = rowById.get(m.assignment_id);
        if (!row || !m.worker_id || !wanted.has(m.worker_id)) continue;
        teamPairs.push({
          workerId: m.worker_id,
          projectId: row.project_id,
          scope: row.work_object_id || row.task_id ? "narrow" : "project",
        });
      }
    }
  }
  // A person who is ALSO assigned directly is one commitment, not two.
  const directKey = new Set(assignments.map((a) => `${a.worker_id as string}:${a.project_id as string}`));
  const seenTeamKey = new Set<string>();
  const teamProjectLevel: Record<string, unknown>[] = [];
  const teamNarrow: { workerId: string; projectId: string }[] = [];
  for (const t of teamPairs) {
    const key = `${t.workerId}:${t.projectId}`;
    if (t.scope === "project") {
      if (directKey.has(key) || seenTeamKey.has(key)) continue;
      seenTeamKey.add(key);
      teamProjectLevel.push({ worker_id: t.workerId, project_id: t.projectId });
    } else {
      teamNarrow.push({ workerId: t.workerId, projectId: t.projectId });
    }
  }
  assignments.push(...teamProjectLevel);
  const projectIds = [
    ...new Set([
      ...assignments.map((a) => a.project_id as string),
      ...teamNarrow.map((t) => t.projectId),
    ]),
  ];
  const projectById = new Map<
    string,
    { title: string | null; startDate: string | null; endDate: string | null }
  >();
  if (projectIds.length > 0) {
    const projRes = await asAny(supabase)
      .from("projects")
      .select("id, title, start_date, end_date")
      .in("id", projectIds)
      .limit(READ_LIMIT);
    if (projRes.error) {
      return MISSING_OBJECT_CODES.has(projRes.error.code ?? "")
        ? { status: "needs-migration" }
        : { status: "unavailable" };
    }
    for (const p of (projRes.data ?? []) as Record<string, unknown>[]) {
      projectById.set(p.id as string, {
        title: (p.title as string | null) ?? null,
        startDate: (p.start_date as string | null) ?? null,
        endDate: (p.end_date as string | null) ?? null,
      });
    }
  }

  // APPROVED AND COMPLETED BUSINESS TRIPS.
  //
  // NO NEW AUTHORITY: `business_trips_select` (20260817222000) already admits
  // `profile_id = auth.uid() OR manages_organization(organization_id) OR
  // is_admin()` — the same shape as every other source here, so a manager
  // reads their own organization's trips and a stranger reads none.
  //
  // WHICH STATUSES COUNT is decided in ONE place, `PLANNED_TRIP_STATUSES` in
  // `planning-model.ts`, and imported by every consumer. The employer's
  // capacity read, the reservation verdict, the utilisation window and the
  // person's own calendar therefore cannot come to different conclusions
  // about whether a trip occupies time — which is the failure mode this
  // product has hit before with hours, where three computations gave 0 h, 5 h
  // and 9 h for the same entry.
  //
  // `approved` is a commitment somebody authorized; `completed` demonstrably
  // happened and occupied those days. `draft` and `submitted` are intentions,
  // and treating a pending request as unavailability would block scheduling
  // on something nobody approved — the exact rule the absence read follows.
  // `rejected` and `cancelled` are not commitments at all.
  //
  // `purpose` IS DELIBERATELY NOT READ. It is free text up to 1000 characters
  // and it is not needed to answer "is this person committed"; the destination
  // is, and it is the useful half. The select list is the boundary, the way
  // `employer-availability.ts` makes it one — a column that never enters this
  // process cannot leak from a later refactor.
  //
  // Trips are keyed by PROFILE, not by worker, so the ids are mapped through
  // one bounded read rather than by assuming the two are interchangeable. (The
  // identity read and the trips read were started above, as early as their
  // inputs allow; their failures are reported here, in the original order.)
  if (workerRes.error) {
    return MISSING_OBJECT_CODES.has(workerRes.error.code ?? "")
      ? { status: "needs-migration" }
      : { status: "unavailable" };
  }

  type TripRow = {
    id: string;
    profile_id: string;
    destination: string | null;
    date_from: string | null;
    date_to: string | null;
  };
  let tripRows: TripRow[] = [];
  if (tripsRead) {
    const tripsRes = await tripsRead;
    if (tripsRes.error) {
      return MISSING_OBJECT_CODES.has(tripsRes.error.code ?? "")
        ? { status: "needs-migration" }
        : { status: "unavailable" };
    }
    const trips = bounded(tripsRes.data as TripRow[] | null);
    if (trips.cut) cut.add("trip");
    tripRows = trips.rows;
  }

  // PLANNED WORK WINDOWS (CAL-8, `work_plan_entries`). The organization's own
  // one-off plan for its own people: a commitment somebody with authority made,
  // so it holds the person's days exactly like an accepted booking does.
  //
  // NO NEW AUTHORITY: `work_plan_entries_select` admits the planning
  // organization's managers and the planned worker — a manager reads the
  // windows of the organizations they manage and nobody else's.
  //
  // WHEN THE STORE IS NOT PROVISIONED the table simply does not exist, so no
  // window can exist either: that is a true "nothing planned", not an unread
  // source, and it must not turn every capacity answer into "needs-migration".
  // Any OTHER failure is a real failed read and is reported as `unavailable` —
  // UNKNOWN is never read as zero.
  // (Started in the first wave above.)
  let planRes = await planRead;
  // CAL-8: before the shift-pattern column is provisioned (42703, undefined
  // column) the read is repeated without it — every window is then one-off,
  // which is exactly what every stored row is until that migration runs.
  if (planRes.error?.code === "42703") {
    planRes = await planQuery("id, worker_id, start_date, end_date");
  }
  let planRows: Record<string, unknown>[] = [];
  if (planRes.error) {
    if (!MISSING_OBJECT_CODES.has(planRes.error.code ?? "")) {
      return { status: "unavailable" };
    }
  } else {
    const plans = bounded(planRes.data as Record<string, unknown>[] | null);
    if (plans.cut) cut.add("plan");
    planRows = plans.rows;
  }

  const commitments: WorkerCommitment[] = [];
  const undatedProjects: UndatedProjectCommitment[] = [];
  for (const p of planRows) {
    const startDate = (p.start_date as string | null) ?? null;
    const endDate = (p.end_date as string | null) ?? null;
    // CAL-8: a shift pattern holds only its shift days. Each run of
    // consecutive shift days is its own commitment under the SAME source id,
    // so `reserveCapacity` intersects the asked window with the run — the
    // overlap the database validator (commitment_override_validate_
    // collisions_v1, redefined with the pattern) recomputes for a receipt.
    // A pattern the parser cannot read holds the whole window (over-warning
    // is honest; dropping planned days is not).
    const pattern = p.recurrence == null ? null : parseShiftPattern(p.recurrence);
    const runs =
      startDate && endDate && pattern
        ? expandShiftRuns(pattern, startDate, endDate)
        : [{ startDate, endDate }];
    for (const run of runs) {
      commitments.push({
        workerId: p.worker_id as string,
        kind: "plan",
        sourceId: p.id as string,
        // The window is the fact; a note is free text and is not read.
        label: null,
        startDate: run.startDate,
        endDate: run.endDate,
      });
    }
  }
  for (const t of tripRows) {
    const workerId = workerByProfile.get(t.profile_id);
    if (!workerId) continue;
    commitments.push({
      workerId,
      kind: "trip",
      sourceId: t.id,
      // The place, which is the useful fact. Never the purpose.
      label: t.destination,
      startDate: t.date_from,
      endDate: t.date_to,
    });
  }
  for (const b of bookings.rows) {
    commitments.push({
      workerId: b.worker_id as string,
      kind: "booking",
      sourceId: b.id as string,
      label: null,
      startDate: (b.start_date as string | null) ?? null,
      endDate: (b.expected_end_date as string | null) ?? null,
    });
  }
  for (const a of assignments) {
    // An assignment to a project with no dates is a real assignment to an
    // undated band. It is kept OUT of `commitments` rather than assumed to
    // cover today: assuming would make a worker unavailable on evidence
    // nobody recorded, which is the same class of invention this fix exists
    // to end. It is not thrown away either — it is reported as an undated
    // commitment, so a caller that needs a COMPLETE answer (the reservation
    // verdict) can say "I could not account for this" instead of "clear".
    const project = projectById.get(a.project_id as string);
    if (!project?.startDate) {
      undatedProjects.push({
        workerId: a.worker_id as string,
        projectId: a.project_id as string,
        label: project?.title ?? null,
      });
      continue;
    }
    commitments.push({
      workerId: a.worker_id as string,
      kind: "project",
      sourceId: a.project_id as string,
      label: project.title,
      startDate: project.startDate,
      endDate: project.endDate,
    });
  }
  // Task- / object-level team assignments: a real commitment, window unknown.
  // One entry per (member, project) — and none when the member already holds
  // that project through a dated commitment or an undated one above.
  const heldKey = new Set([
    ...commitments.filter((c) => c.kind === "project").map((c) => `${c.workerId}:${c.sourceId}`),
    ...undatedProjects.map((u) => `${u.workerId}:${u.projectId}`),
  ]);
  for (const t of teamNarrow) {
    const key = `${t.workerId}:${t.projectId}`;
    if (heldKey.has(key)) continue;
    heldKey.add(key);
    undatedProjects.push({
      workerId: t.workerId,
      projectId: t.projectId,
      label: projectById.get(t.projectId)?.title ?? null,
    });
  }
  return {
    status: "ok",
    commitments,
    undatedProjects,
    ...(cut.size > 0 ? { mayBeCut: true as const, cutSources: ALL_KINDS.filter((k) => cut.has(k)) } : {}),
  };
}
