/**
 * Capacity model (Labour Market OS P3) — pure comparison of workforce
 * requirements against the REAL internal supply: workers (availability,
 * planned commitments, skills, professions, certificates, languages,
 * location, preferences), project assignments and brigades.
 *
 * PRIVACY: `WorkerCapacityInput` and every output type carry opaque worker
 * ids only — no name, no email, no phone, no contact field of any kind may
 * cross this boundary (type-level test pins this).
 *
 * Matching rules (documented in
 * docs/product/workforce-capacity-skill-gap-contract-v1.md):
 *   available  availability_status is KNOWN and !== "unavailable" AND
 *              (available_from <= need start when both are known). A null
 *              status is UNKNOWN availability, not free capacity: the worker
 *              is reported in the headcount gap's `unknownWorkerIds`, never
 *              counted as eligible (SEP-7 — the same null `match-v1` maps to
 *              `unknown`). CAPABILITY (has the skill) stays a separate
 *              question from AVAILABLE CAPACITY.
 *   free       no planned commitment overlaps the need window — INCLUSIVE
 *              calendar-day ranges, the exact booking-accept-guard
 *              semantics (rangesOverlapInclusive). Without a need window
 *              the check degrades honestly to availability only.
 *   fit        professions include the requirement's profession, OR the
 *              worker covers at least half (rounded up) of the
 *              requirement's skills.
 *   eligible   available AND free AND fit → counts toward headcount.
 *   busy-fit   fit + available but COMMITTED in the window — surfaced
 *              separately (transfer candidates), never counted as capacity.
 *              Unknown availability is never a transfer candidate.
 *   one slot   a worker fills at most one slot among requirements whose
 *              windows overlap (`allocateSlots`): never crew AND supervisor.
 *
 * Eight gap types are computed per requirement — headcount, hours, skill,
 * certificate, language, supervisor, location, brigade — each with the
 * worker ids that CAN cover it and an honest shortfall number. Nothing here
 * fabricates capacity: unknown data never matches.
 *
 * Pure module: no server-only import, no DB client, no IO.
 */
import { languageLevelSatisfies } from "@/lib/market/match-criteria-v2";
import { rangesOverlapInclusive } from "@/lib/planning/planning-model";
import type {
  FutureWorkEntry,
  WorkforceRequirement,
  WorkforceRequirementStatus,
} from "@/lib/workforce/future-work-model";

/* ------------------------------------------------------------------ */
/* Supply inputs (opaque ids only — never contact data)                 */
/* ------------------------------------------------------------------ */

export interface CommitmentRange {
  readonly startDate: string;
  /** Null collapses to the start day (booking-guard coalesce semantics). */
  readonly endDate: string | null;
  /** The project the commitment is on, when known. A commitment on the
   *  project being assessed is that project's own capacity, never a
   *  conflict with it. */
  readonly projectId?: string | null;
}

export interface WorkerCapacityPreferences {
  readonly willingToRelocate: boolean | null;
  readonly needsAccommodation: boolean | null;
  readonly hasTransport: boolean | null;
  readonly maxTripDays: number | null;
  readonly teamAvailable: boolean | null;
  readonly soloAvailable: boolean | null;
}

export interface WorkerCapacityInput {
  /** workers.id — opaque; NEVER profile contact data. */
  readonly workerId: string;
  readonly availabilityStatus: string | null;
  readonly availableFrom: string | null;
  /** Date ranges the worker is already committed to (assignments/bookings). */
  readonly plannedCommitments: readonly CommitmentRange[];
  /** Canonical skill slugs: worker_skills + confirmed profile claims. */
  readonly skills: readonly string[];
  readonly professions: readonly string[];
  /** Certificate labels from worker_documents (professional_certificate). */
  readonly certificates: readonly string[];
  readonly languages: readonly { readonly lang: string; readonly level: string }[];
  readonly locationCountry: string | null;
  readonly preferences: WorkerCapacityPreferences;
  readonly brigadeIds: readonly string[];
  /** Living-CV signal — confirmed work-history entries (0 when unknown). */
  readonly confirmedWorkHistoryCount: number;
  /**
   * SEP-7 per source. `false` means the source behind the matching list
   * above could not be read for this caller (error, migration missing, or a
   * read cut off at its bound), so an EMPTY list is "we do not know", not
   * "this worker has none". Absent or `true` = the list is the whole answer.
   * A worker who matches anyway (a skill from a confirmed profile claim, a
   * certificate the partial read did return) still matches.
   */
  readonly skillsKnown?: boolean;
  readonly professionsKnown?: boolean;
  readonly certificatesKnown?: boolean;
  readonly languagesKnown?: boolean;
}

export interface WorkerAssignmentInput {
  readonly workerId: string;
  readonly startDate: string | null;
  readonly endDate: string | null;
  readonly projectId?: string | null;
}

export interface BrigadeInput {
  readonly brigadeId: string;
  readonly memberWorkerIds: readonly string[];
}

export interface WorkforceSupply {
  readonly workers: readonly WorkerCapacityInput[];
  /** Extra commitments (merged with each worker's plannedCommitments). */
  readonly assignments: readonly WorkerAssignmentInput[];
  readonly brigades: readonly BrigadeInput[];
}

/* ------------------------------------------------------------------ */
/* Gap outputs                                                          */
/* ------------------------------------------------------------------ */

export const CAPACITY_GAP_KINDS = [
  "headcount",
  "hours",
  "skill",
  "certificate",
  "language",
  "supervisor",
  "location",
  "brigade",
] as const;
export type CapacityGapKind = (typeof CAPACITY_GAP_KINDS)[number];

export interface CapacityGap {
  readonly kind: CapacityGapKind;
  readonly requirementId: string;
  /** Skill slug / certificate label / language code — null for count gaps. */
  readonly subject: string | null;
  readonly required: number;
  /** Workers that CAN cover this dimension (opaque ids). */
  readonly matchedWorkerIds: readonly string[];
  /**
   * Workers whose coverage of this dimension COULD NOT BE DETERMINED — as
   * opposed to determined-and-negative, which is simply absence from
   * `matchedWorkerIds`. Every dimension that reads a worker detail source
   * can produce this: language (a stated level outside the closed CEFR set
   * ranks `null`, or the languages source did not answer), skill and
   * certificate (their source did not answer for this caller), and
   * headcount / supervisor (a worker who FITS but whose availability status
   * was never recorded, or whose fit cannot be decided because the skills
   * or professions source did not answer). Guessing either way would put
   * a number in front of an employer that the data does not support.
   * `shortfall` counts these as NOT covered (the cautious reading), so a
   * surface that ignores this field is conservative rather than wrong — but
   * a surface that shows the shortfall should say how much of it is unknown
   * rather than missing.
   */
  readonly unknownWorkerIds: readonly string[];
  readonly shortfall: number;
}

export interface HoursGap {
  readonly requirementId: string;
  /** Null when the requirement carries no derivable hour volume. */
  readonly requiredHours: number | null;
  /** Proportional model: requiredHours × min(eligible, headcount)/headcount.
   *  No per-worker hour ledger exists — documented approximation. */
  readonly coverableHours: number | null;
  readonly shortfallHours: number | null;
}

export interface RequirementCapacity {
  readonly requirementId: string;
  readonly requirementKind: WorkforceRequirement["kind"];
  readonly requirementStatus: WorkforceRequirementStatus;
  readonly entryId: string;
  readonly needStartDate: string | null;
  readonly needEndDate: string | null;
  readonly headcountRequired: number;
  /** Fully eligible workers (available + free + fit). */
  readonly matchedWorkerIds: readonly string[];
  /** Fit + available but committed in the window — transfer candidates. */
  readonly busyMatchedWorkerIds: readonly string[];
  /** Fit, but availability was never recorded — neither capacity nor a
   *  proven miss. Also carried in `headcountGap.unknownWorkerIds`. */
  readonly unknownAvailabilityWorkerIds: readonly string[];
  /** Right profession but missing required skills — training candidates. */
  readonly nearMissWorkerIds: readonly string[];
  readonly headcountGap: CapacityGap;
  readonly hoursGap: HoursGap;
  readonly skillGaps: readonly CapacityGap[];
  readonly certificateGaps: readonly CapacityGap[];
  readonly languageGaps: readonly CapacityGap[];
  /** Only supervisor-kind requirements produce one. */
  readonly supervisorGap: CapacityGap | null;
  readonly locationGap: CapacityGap | null;
  /** Only brigade-shaped requirements produce one. */
  readonly brigadeGap: CapacityGap | null;
  /** True when the requirement expects an external partner (never covered
   *  by internal workers — surfaced for the recommendation layer). */
  readonly partnerNeeded: boolean;
}

export interface CapacityAssessment {
  readonly requirements: readonly RequirementCapacity[];
  readonly workersConsidered: number;
  readonly totalHeadcountShortfall: number;
}

/* ------------------------------------------------------------------ */
/* Deterministic matching helpers                                       */
/* ------------------------------------------------------------------ */

/**
 * THE CEFR LADDER LIVES IN `match-criteria-v2`. This module used to carry its
 * own copy, and the copies disagreed on the case that matters: the canonical
 * one answers `null` when either level string is outside the closed set
 * (unknown), while the copy answered `false` — so an unreadable level became
 * "this worker does not speak it", and the employer was shown a headcount
 * shortfall that may not exist. SEP-7: UNKNOWN is not FAILED.
 */

function norm(s: string): string {
  return s.trim().toLowerCase();
}

/** Certificate match: normalized equality or containment either way —
 *  certificates are bounded free text on both sides (no taxonomy yet). */
export function certificateMatches(
  workerCertificate: string,
  requiredCertificate: string,
): boolean {
  const a = norm(workerCertificate);
  const b = norm(requiredCertificate);
  if (a.length === 0 || b.length === 0) return false;
  return a === b || a.includes(b) || b.includes(a);
}

function skillCoverage(
  worker: WorkerCapacityInput,
  skills: readonly string[],
): number {
  if (skills.length === 0) return 0;
  const have = new Set(worker.skills.map(norm));
  let covered = 0;
  for (const s of skills) if (have.has(norm(s))) covered += 1;
  return covered;
}

/** fit = profession match OR >= half (rounded up) of the skills covered. */
export function workerFitsRequirement(
  worker: WorkerCapacityInput,
  requirement: Pick<WorkforceRequirement, "professionSlug" | "skills">,
): boolean {
  if (
    requirement.professionSlug !== null &&
    worker.professions.some((p) => norm(p) === norm(requirement.professionSlug!))
  ) {
    return true;
  }
  if (requirement.skills.length === 0) return false;
  const covered = skillCoverage(worker, requirement.skills);
  return covered >= Math.ceil(requirement.skills.length / 2);
}

/**
 * Fit cannot be decided: the worker does not fit on what was read, but a
 * source the fit rule needs did not answer. Never counted as capacity and
 * never reported as a proven miss.
 */
export function workerFitUnknown(
  worker: WorkerCapacityInput,
  requirement: Pick<WorkforceRequirement, "professionSlug" | "skills">,
): boolean {
  if (workerFitsRequirement(worker, requirement)) return false;
  return (
    (worker.skillsKnown === false && requirement.skills.length > 0) ||
    (worker.professionsKnown === false && requirement.professionSlug !== null)
  );
}

export type CapacityAvailability = "available" | "unavailable" | "unknown";

/**
 * THREE answers, not two. A worker whose `availability_status` was never
 * recorded is UNKNOWN — not free. Before 2026-09-20 this returned `true` for
 * `null`, so every unmeasured person on the roster counted as eligible
 * capacity while `match-v1` mapped the same null to `unknown`.
 */
export function availabilityOf(
  worker: Pick<WorkerCapacityInput, "availabilityStatus" | "availableFrom">,
  needStart: string | null,
): CapacityAvailability {
  const status = (worker.availabilityStatus ?? "").trim();
  if (status.length === 0) return "unknown";
  if (status === "unavailable") return "unavailable";
  if (worker.availableFrom && needStart && worker.availableFrom > needStart) {
    return "unavailable";
  }
  return "available";
}

function isFree(
  commitments: readonly CommitmentRange[],
  needStart: string | null,
  needEnd: string | null,
  /** The project being assessed: a commitment on it is not a conflict. */
  assessedProjectId: string | null = null,
): boolean {
  if (!needStart) return true; // no window → degrade to availability only
  const end = needEnd && needEnd >= needStart ? needEnd : needStart;
  for (const c of commitments) {
    if (assessedProjectId !== null && c.projectId === assessedProjectId) continue;
    const cEnd = c.endDate && c.endDate >= c.startDate ? c.endDate : c.startDate;
    if (rangesOverlapInclusive(c.startDate, cEnd, needStart, end)) return false;
  }
  return true;
}

function locationMatches(
  worker: WorkerCapacityInput,
  country: string | null,
): boolean {
  if (!country) return true; // no stated country → location is not a gap axis
  if (worker.locationCountry && norm(worker.locationCountry) === norm(country)) {
    return true;
  }
  return worker.preferences.willingToRelocate === true;
}

/** Supervision capability: coordinating profession or supervision skills. */
const SUPERVISION_PROFESSIONS = new Set(["foreman", "site_manager"]);
const SUPERVISION_SKILLS = new Set([
  "site-supervision",
  "site-management",
  "team-coordination",
]);

export function workerCanSupervise(worker: WorkerCapacityInput): boolean {
  if (worker.professions.some((p) => SUPERVISION_PROFESSIONS.has(norm(p)))) {
    return true;
  }
  return worker.skills.some((s) => SUPERVISION_SKILLS.has(norm(s)));
}

/* ------------------------------------------------------------------ */
/* Assessment                                                           */
/* ------------------------------------------------------------------ */

function gap(
  kind: CapacityGapKind,
  requirementId: string,
  subject: string | null,
  required: number,
  matchedWorkerIds: readonly string[],
  unknownWorkerIds: readonly string[] = [],
): CapacityGap {
  return {
    kind,
    requirementId,
    subject,
    required,
    matchedWorkerIds,
    unknownWorkerIds,
    shortfall: Math.max(0, required - matchedWorkerIds.length),
  };
}

function assessRequirement(
  requirement: WorkforceRequirement,
  workers: readonly WorkerCapacityInput[],
  commitmentsByWorker: ReadonlyMap<string, readonly CommitmentRange[]>,
  brigades: readonly BrigadeInput[],
  entry: FutureWorkEntry | undefined,
): RequirementCapacity {
  const needStart = entry?.startDate ?? null;
  const needEnd = entry?.endDate ?? null;
  const country = entry?.location.country ?? null;
  // A worker already assigned to THIS project is covering it, not busy on
  // other work: their commitment on it never makes them a transfer candidate.
  const assessedProjectId = entry?.source === "project" ? entry.sourceId : null;
  const freeOf = (w: WorkerCapacityInput) =>
    isFree(
      commitmentsByWorker.get(w.workerId) ?? w.plannedCommitments,
      needStart,
      needEnd,
      assessedProjectId,
    );

  const eligible: string[] = [];
  const busyFit: string[] = [];
  const nearMiss: string[] = [];
  const unknownAvailability: string[] = [];
  const unknownFit: string[] = [];

  for (const w of workers) {
    const availability = availabilityOf(w, needStart);
    const available = availability === "available";
    const fit = workerFitsRequirement(w, requirement);
    const free = freeOf(w);
    if (fit && available && free) eligible.push(w.workerId);
    else if (fit && available && !free) busyFit.push(w.workerId);
    // Availability status never recorded, but a known assignment already
    // overlaps the window: busy on what was read, not unknown capacity. Nor
    // a transfer candidate: moving them only helps when they are known to
    // be available once released, and nobody recorded that.
    else if (fit && availability === "unknown" && free) unknownAvailability.push(w.workerId);
    else if (
      availability !== "unavailable" &&
      free &&
      workerFitUnknown(w, requirement)
    ) {
      unknownFit.push(w.workerId);
    }
    if (
      !fit &&
      requirement.professionSlug !== null &&
      w.professions.some((p) => norm(p) === norm(requirement.professionSlug!))
    ) {
      // (unreachable by construction: profession match implies fit) — kept
      // explicit so a future fit-rule change cannot silently drop near-miss.
      nearMiss.push(w.workerId);
    } else if (
      !fit &&
      requirement.skills.length > 0 &&
      skillCoverage(w, requirement.skills) > 0
    ) {
      // Covers SOME required skills but under the fit bar — training candidate.
      if (available) nearMiss.push(w.workerId);
    }
  }

  const eligibleWorkers = workers.filter((w) => eligible.includes(w.workerId));
  const headcountGap = gap(
    "headcount",
    requirement.id,
    null,
    requirement.headcount,
    eligible,
    [...unknownAvailability, ...unknownFit],
  );

  const requiredHours = requirement.totalHours;
  const coverableHours =
    requiredHours !== null && requirement.headcount > 0
      ? Math.round(
          (requiredHours * Math.min(eligible.length, requirement.headcount)) /
            requirement.headcount,
        )
      : null;
  const hoursGap: HoursGap = {
    requirementId: requirement.id,
    requiredHours,
    coverableHours,
    shortfallHours:
      requiredHours !== null && coverableHours !== null
        ? Math.max(0, requiredHours - coverableHours)
        : null,
  };

  // THREE ANSWERS here too: a worker without the skill or certificate on
  // what was read is a proven miss only when its source answered in full.
  // A worker the headcount gap counts as UNKNOWN (fit or availability not
  // decidable) is unknown here too, unless what was read proves they lack
  // this skill / certificate — otherwise the skill would read as "missing"
  // while the headcount says those very workers might cover it.
  const headcountUnknownWorkers = workers.filter(
    (w) => unknownAvailability.includes(w.workerId) || unknownFit.includes(w.workerId),
  );
  const skillGaps = requirement.skills.map((skill) => {
    const has = (w: WorkerCapacityInput) =>
      w.skills.some((s) => norm(s) === norm(skill));
    return gap(
      "skill",
      requirement.id,
      skill,
      requirement.headcount,
      eligibleWorkers.filter(has).map((w) => w.workerId),
      [
        ...eligibleWorkers.filter((w) => !has(w) && w.skillsKnown === false),
        ...headcountUnknownWorkers.filter((w) => has(w) || w.skillsKnown === false),
      ].map((w) => w.workerId),
    );
  });

  const certificateGaps = requirement.certificates.map((cert) => {
    const has = (w: WorkerCapacityInput) =>
      w.certificates.some((c) => certificateMatches(c, cert));
    return gap(
      "certificate",
      requirement.id,
      cert,
      requirement.headcount,
      eligibleWorkers.filter(has).map((w) => w.workerId),
      [
        ...eligibleWorkers.filter((w) => !has(w) && w.certificatesKnown === false),
        ...headcountUnknownWorkers.filter((w) => has(w) || w.certificatesKnown === false),
      ].map((w) => w.workerId),
    );
  });

  // THREE ANSWERS, NOT TWO. `languageLevelSatisfies` is now the canonical
  // one, which returns `null` for a level string outside the closed CEFR set.
  // A worker whose stated level cannot be ranked is neither a match nor a
  // proven miss: they go in `unknownWorkerIds` so the shortfall can be
  // reported with its uncertainty instead of silently absorbing it.
  const languageGaps = requirement.languages.map((need) => {
    const verdictOf = (w: WorkerCapacityInput) => {
      const stated = w.languages.filter((l) => norm(l.lang) === norm(need.lang));
      if (stated.length === 0) {
        // Nothing stated is a miss only when the languages source answered.
        return {
          workerId: w.workerId,
          verdict: (w.languagesKnown === false ? null : false) as boolean | null,
        };
      }
      // Best stated level wins: a `true` beats a `null` beats a `false`.
      const results = stated.map((l) => languageLevelSatisfies(l.level, need.level));
      if (results.some((r) => r === true)) return { workerId: w.workerId, verdict: true };
      if (results.some((r) => r === null)) return { workerId: w.workerId, verdict: null };
      return { workerId: w.workerId, verdict: false };
    };
    const verdicts = eligibleWorkers.map(verdictOf);
    return gap(
      "language",
      requirement.id,
      need.lang,
      need.onePerTeamSufficient ? 1 : requirement.headcount,
      verdicts.filter((v) => v.verdict === true).map((v) => v.workerId),
      [
        ...verdicts.filter((v) => v.verdict === null).map((v) => v.workerId),
        // Same rule as skills and certificates: a worker the headcount gap
        // counts as unknown is unknown here too, unless what was read proves
        // they lack the language.
        ...headcountUnknownWorkers
          .filter((w) => verdictOf(w).verdict !== false)
          .map((w) => w.workerId),
      ],
    );
  });

  const supervisorGap =
    requirement.kind === "supervisor"
      ? gap(
          "supervisor",
          requirement.id,
          null,
          requirement.headcount,
          workers
            .filter(
              (w) =>
                workerCanSupervise(w) &&
                availabilityOf(w, needStart) === "available" &&
                freeOf(w),
            )
            .map((w) => w.workerId),
          // A supervisor whose availability was never recorded is UNKNOWN
          // supervision capacity — reported, never counted.
          // So is one who cannot supervise on what was read while the skills
          // or professions source did not answer.
          workers
            .filter((w) => {
              const availability = availabilityOf(w, needStart);
              const free = freeOf(w);
              // A known overlapping assignment makes a supervisor busy, not
              // unknown, even when availability status was never recorded.
              if (workerCanSupervise(w)) return availability === "unknown" && free;
              return (
                availability !== "unavailable" &&
                free &&
                (w.skillsKnown === false || w.professionsKnown === false)
              );
            })
            .map((w) => w.workerId),
        )
      : null;

  const locationGap = country
    ? gap(
        "location",
        requirement.id,
        country,
        requirement.headcount,
        eligibleWorkers
          .filter((w) => locationMatches(w, country))
          .map((w) => w.workerId),
      )
    : null;

  let brigadeGap: CapacityGap | null = null;
  if (requirement.teamShape === "brigade") {
    const eligibleSet = new Set(eligible);
    // Members the headcount gap counts as UNKNOWN (fit or availability not
    // decidable) are unknown brigade capacity too — never a proven miss.
    const unknownSet = new Set([...unknownAvailability, ...unknownFit]);
    // The best brigade is the one that COULD cover the most (confirmed +
    // unknown members), then the one with more confirmed members: a brigade
    // whose unknown members might complete it beats one that is proven short.
    // "Form a brigade" then fires only when no brigade could potentially
    // cover the need.
    let best: { brigadeId: string; members: string[]; unknown: string[] } | null =
      null;
    for (const b of [...brigades].sort((a, z) =>
      a.brigadeId < z.brigadeId ? -1 : 1,
    )) {
      const members = b.memberWorkerIds.filter((id) => eligibleSet.has(id));
      const unknown = b.memberWorkerIds.filter((id) => unknownSet.has(id));
      const potential = members.length + unknown.length;
      const bestPotential = best ? best.members.length + best.unknown.length : -1;
      if (
        best === null ||
        potential > bestPotential ||
        (potential === bestPotential && members.length > best.members.length)
      ) {
        best = { brigadeId: b.brigadeId, members, unknown };
      }
    }
    brigadeGap = gap(
      "brigade",
      requirement.id,
      best?.brigadeId ?? null,
      requirement.headcount,
      best?.members ?? [],
      best?.unknown ?? [],
    );
  }

  return {
    requirementId: requirement.id,
    requirementKind: requirement.kind,
    requirementStatus: requirement.status,
    entryId: requirement.entryId,
    needStartDate: needStart,
    needEndDate: needEnd,
    headcountRequired: requirement.headcount,
    matchedWorkerIds: eligible,
    busyMatchedWorkerIds: busyFit,
    unknownAvailabilityWorkerIds: unknownAvailability,
    nearMissWorkerIds: nearMiss,
    headcountGap,
    hoursGap,
    skillGaps,
    certificateGaps,
    languageGaps,
    supervisorGap,
    locationGap,
    brigadeGap,
    partnerNeeded: requirement.partnerNeeded,
  };
}

interface SlotDemand {
  readonly requirementId: string;
  readonly kind: WorkforceRequirement["kind"];
  readonly headcount: number;
  readonly start: string | null;
  readonly end: string | null;
  /** Workers who can fill one of this requirement's slots. */
  readonly candidates: readonly string[];
}

/** Two needs compete for the same people when their windows overlap. A need
 *  without a window competes with everything (the cautious reading). */
function windowsOverlap(a: SlotDemand, b: SlotDemand): boolean {
  if (a.start === null || b.start === null) return true;
  return rangesOverlapInclusive(
    a.start,
    a.end && a.end >= a.start ? a.end : a.start,
    b.start,
    b.end && b.end >= b.start ? b.end : b.start,
  );
}

/**
 * Greedy slot allocation across concurrent requirements. The scarcest
 * requirement picks first (fewest spare candidates; a supervisor line before
 * a crew line on a tie, since one missing supervisor can stop the site), and
 * takes the candidates the fewest other concurrent requirements could use.
 * Returns, per requirement, the workers ANOTHER overlapping requirement
 * holds — those never count here. Surplus workers nobody needed stay
 * available to every requirement.
 */
export function allocateSlots(
  demands: readonly SlotDemand[],
): Map<string, Set<string>> {
  const order = [...demands].sort((a, z) => {
    const slack = (a.candidates.length - a.headcount) - (z.candidates.length - z.headcount);
    if (slack !== 0) return slack;
    const sup = Number(z.kind === "supervisor") - Number(a.kind === "supervisor");
    if (sup !== 0) return sup;
    return a.requirementId < z.requirementId ? -1 : a.requirementId > z.requirementId ? 1 : 0;
  });
  const holder = new Map<string, SlotDemand[]>(); // worker → requirements holding them
  const held = new Map<string, string[]>(); // requirement → workers it holds
  for (const d of order) {
    const taken = (id: string) =>
      (holder.get(id) ?? []).some((other) => windowsOverlap(other, d));
    const demandOn = new Map<string, number>();
    for (const o of demands) {
      if (o === d || !windowsOverlap(o, d)) continue;
      for (const id of o.candidates) demandOn.set(id, (demandOn.get(id) ?? 0) + 1);
    }
    const free = d.candidates
      .filter((id) => !taken(id))
      .sort(
        (a, z) =>
          (demandOn.get(a) ?? 0) - (demandOn.get(z) ?? 0) || (a < z ? -1 : a > z ? 1 : 0),
      );
    const picked = free.slice(0, Math.max(0, d.headcount));
    held.set(d.requirementId, picked);
    for (const id of picked) holder.set(id, [...(holder.get(id) ?? []), d]);
  }
  const out = new Map<string, Set<string>>();
  for (const d of demands) {
    const elsewhere = new Set<string>();
    for (const o of demands) {
      if (o === d || !windowsOverlap(o, d)) continue;
      for (const id of held.get(o.requirementId) ?? []) elsewhere.add(id);
    }
    out.set(d.requirementId, elsewhere);
  }
  return out;
}

/**
 * Assess every non-rejected requirement against the supply. Rejected lines
 * are excluded (a human said no); everything else — including unconfirmed
 * suggestions — is assessed, but the per-line status travels with the
 * result so the recommendation layer can gate on human confirmation.
 */
export function assessCapacity(
  requirements: readonly WorkforceRequirement[],
  supply: WorkforceSupply,
  options?: { readonly entries?: readonly FutureWorkEntry[] },
): CapacityAssessment {
  const entriesById = new Map<string, FutureWorkEntry>();
  for (const e of options?.entries ?? []) entriesById.set(e.id, e);

  // Merge explicit assignment ranges into each worker's commitments.
  const commitmentsByWorker = new Map<string, CommitmentRange[]>();
  for (const w of supply.workers) {
    commitmentsByWorker.set(w.workerId, [...w.plannedCommitments]);
  }
  for (const a of supply.assignments) {
    if (!a.startDate) continue;
    const list = commitmentsByWorker.get(a.workerId);
    if (!list) continue;
    list.push({
      startDate: a.startDate,
      endDate: a.endDate,
      projectId: a.projectId ?? null,
    });
  }

  const active = requirements.filter((r) => r.status !== "rejected");
  const assessOne = (
    r: WorkforceRequirement,
    workers: readonly WorkerCapacityInput[],
  ) =>
    assessRequirement(
      r,
      workers,
      commitmentsByWorker,
      supply.brigades,
      entriesById.get(r.entryId),
    );

  // ONE WORKER, ONE SLOT PER WINDOW. Each requirement on its own would count
  // the same free worker (a project's own assignee is free for every line of
  // that project): crew AND supervisor covered by one person. A first pass
  // finds each requirement's candidates; `allocateSlots` hands each worker to
  // at most one of the requirements whose windows overlap; the second pass
  // assesses each requirement without the workers held by another one.
  const firstPass = active.map((r) => assessOne(r, supply.workers));
  const claimedElsewhere = allocateSlots(
    firstPass.map((rc) => ({
      requirementId: rc.requirementId,
      kind: rc.requirementKind,
      headcount: rc.headcountRequired,
      start: rc.needStartDate,
      end: rc.needEndDate,
      // A supervisor line's slots are filled by people who can supervise.
      candidates: rc.supervisorGap?.matchedWorkerIds ?? rc.matchedWorkerIds,
    })),
  );
  const assessed = active.map((r, i) => {
    const held = claimedElsewhere.get(r.id);
    if (!held || held.size === 0) return firstPass[i];
    return assessOne(
      r,
      supply.workers.filter((w) => !held.has(w.workerId)),
    );
  });

  return {
    requirements: assessed,
    workersConsidered: supply.workers.length,
    totalHeadcountShortfall: assessed.reduce(
      (sum, r) => sum + r.headcountGap.shortfall,
      0,
    ),
  };
}
