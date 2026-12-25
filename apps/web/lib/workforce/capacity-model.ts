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
 *   qualifies  `slotQualification` — THE one slot predicate: fit (or, on a
 *              supervisor line, can supervise) AND every required
 *              certificate held. Headcount, supervisor gap and the slot
 *              matching all read it, so they can never disagree.
 *   eligible   available AND free AND qualifies → counts toward headcount.
 *   busy-fit   fit + available but COMMITTED in the window — surfaced
 *              separately (transfer candidates), never counted as capacity.
 *              Unknown availability is never a transfer candidate.
 *   one slot   a worker fills at most one slot at a time: the planning
 *              horizon is cut into ELEMENTARY segments (boundaries = every
 *              window start and end), and in each segment a MAXIMUM
 *              bipartite matching gives the active slots their workers
 *              (`matchConcurrentSlots`), confirmed lines before suggested
 *              ones. Only the HEADCOUNT reads this matching; skill,
 *              certificate, language and supervisor gaps stay per line.
 *
 * Eight gap types are computed per requirement — headcount, hours, skill,
 * certificate, language, supervisor, location, brigade — each with the
 * worker ids that CAN cover it and an honest shortfall number. Nothing here
 * fabricates capacity: unknown data never matches.
 *
 * Pure module: no server-only import, no DB client, no IO.
 */
import { languageLevelSatisfies, requirementLanguageCode } from "@/lib/market/match-criteria-v2";
import { addDays, rangesOverlapInclusive } from "@/lib/planning/planning-model";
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
  /**
   * Headcount gap only: how many of the open slots the unknown workers could
   * fill AT MOST once every worker is counted once at a time (the segment
   * matching with unknown workers added, minus the one without them). Lower
   * than `unknownWorkerIds.length` when several unknown workers compete for
   * fewer slots, or the same worker is wanted by a concurrent line.
   * Absent = `unknownWorkerIds.length`.
   */
  readonly unknownCoverable?: number;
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

export type SlotQualification = "yes" | "no" | "unknown";

/**
 * THE ONE SLOT PREDICATE: can this worker fill one slot of this requirement,
 * on everything except time (availability and commitments are separate)?
 * The per-line headcount check, the supervisor gap and the concurrent slot
 * matching all read this one function, so a slot can never be counted as
 * covered by one rule and assigned by another.
 *
 *   role          crew: `workerFitsRequirement` (profession, or half the
 *                 skills). Supervisor line: can supervise OR fits the line.
 *   certificates  EVERY required certificate held — the certificate gap is
 *                 sized per head, so a certificate is per-slot mandatory.
 *
 * "unknown" when nothing read rules the worker out but a source the answer
 * needs did not answer (SEP-7); "no" as soon as what was read proves a miss.
 */
export function slotQualification(
  worker: WorkerCapacityInput,
  requirement: Pick<
    WorkforceRequirement,
    "kind" | "professionSlug" | "skills" | "certificates"
  >,
): SlotQualification {
  let role: SlotQualification;
  if (requirement.kind === "supervisor") {
    if (workerCanSupervise(worker) || workerFitsRequirement(worker, requirement)) {
      role = "yes";
    } else if (worker.skillsKnown === false || worker.professionsKnown === false) {
      role = "unknown";
    } else {
      role = "no";
    }
  } else if (workerFitsRequirement(worker, requirement)) {
    role = "yes";
  } else {
    role = workerFitUnknown(worker, requirement) ? "unknown" : "no";
  }
  if (role === "no") return "no";
  let certificates: SlotQualification = "yes";
  for (const cert of requirement.certificates) {
    if (worker.certificates.some((c) => certificateMatches(c, cert))) continue;
    if (worker.certificatesKnown !== false) return "no";
    certificates = "unknown";
  }
  return role === "yes" && certificates === "yes" ? "yes" : "unknown";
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
    const qualification = slotQualification(w, requirement);
    const fit = workerFitsRequirement(w, requirement);
    const free = freeOf(w);
    if (qualification === "yes" && available && free) eligible.push(w.workerId);
    else if (qualification === "yes" && available && !free) busyFit.push(w.workerId);
    // Availability status never recorded, but a known assignment already
    // overlaps the window: busy on what was read, not unknown capacity. Nor
    // a transfer candidate: moving them only helps when they are known to
    // be available once released, and nobody recorded that.
    else if (qualification === "yes" && availability === "unknown" && free) {
      unknownAvailability.push(w.workerId);
    }
    // Fit, supervision or a certificate cannot be decided on what was read.
    else if (qualification === "unknown" && availability !== "unavailable" && free) {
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
      const stated = w.languages.filter((l) => requirementLanguageCode(l.lang) === norm(need.lang));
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

  // The supervisor gap reads the SAME slot predicate as the headcount: a
  // supervisor line's eligible and unknown workers are its supervisors.
  const supervisorGap =
    requirement.kind === "supervisor"
      ? gap(
          "supervisor",
          requirement.id,
          null,
          requirement.headcount,
          eligible,
          [...unknownAvailability, ...unknownFit],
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

export interface SlotDemand {
  readonly requirementId: string;
  readonly kind: WorkforceRequirement["kind"];
  readonly status: WorkforceRequirementStatus;
  readonly headcount: number;
  readonly start: string | null;
  readonly end: string | null;
  /** Workers who PROVABLY fill one slot (qualify, available, free for the
   *  line's whole window — so for every segment of it). */
  readonly proven: readonly string[];
  /** Workers who might fill one: qualification or availability unknown. */
  readonly unknown: readonly string[];
}

/** One requirement's headcount coverage over the segment matching. */
export interface LineCoverage {
  /** Max over the line's segments of the slots left open by the matching on
   *  PROVEN workers only. */
  readonly provenRunShortfall: number;
  /** Max over the line's segments of the slots left open even when the
   *  unknown workers are matched too — the shortfall no unknown can close. */
  readonly potentialShortfall: number;
  /** The proven-only matching's workers for this line in its worst segment
   *  (the one that sets `provenRunShortfall`; the earliest on a tie). */
  readonly provenMatched: readonly string[];
}

export interface SlotSegment {
  /** Inclusive day bounds; null/null = the segment of the undated lines. */
  readonly start: string | null;
  readonly end: string | null;
  readonly requirementIds: readonly string[];
}

export interface SlotMatching {
  readonly lines: ReadonlyMap<string, LineCoverage>;
  readonly segments: readonly SlotSegment[];
}

function demandEnd(d: SlotDemand): string {
  return d.end && d.end >= d.start! ? d.end : d.start!;
}

/** Confirmed (any non-suggested) lines first, then a supervisor line before a
 *  crew line (one missing supervisor can stop the site), then by id. */
function slotPriority(a: SlotDemand, z: SlotDemand): number {
  const sug = Number(a.status === "suggested") - Number(z.status === "suggested");
  if (sug !== 0) return sug;
  const sup = Number(z.kind === "supervisor") - Number(a.kind === "supervisor");
  if (sup !== 0) return sup;
  return a.requirementId < z.requirementId ? -1 : a.requirementId > z.requirementId ? 1 : 0;
}

/**
 * ELEMENTARY SEGMENTS of the planning horizon: the boundaries are every dated
 * window's start and the day after its end, so inside one segment the set of
 * active lines never changes. Segments no dated line covers are dropped. A
 * line without a window has no time to place it on, so it is active in EVERY
 * segment (the cautious reading) and in one segment of its own with the other
 * undated lines.
 */
function elementarySegments(
  demands: readonly SlotDemand[],
): { readonly segment: SlotSegment; readonly active: readonly SlotDemand[] }[] {
  const dated = demands.filter((d) => d.start !== null);
  const undated = demands.filter((d) => d.start === null);
  const out: { segment: SlotSegment; active: SlotDemand[] }[] = [];
  const bounds = new Set<string>();
  for (const d of dated) {
    bounds.add(d.start!);
    bounds.add(addDays(demandEnd(d), 1));
  }
  const points = [...bounds].sort();
  for (let i = 0; i + 1 < points.length; i++) {
    const start = points[i];
    const end = addDays(points[i + 1], -1);
    // Every window starts and ends on a boundary, so a dated line either
    // covers the whole segment or none of it.
    const active = dated.filter((d) => d.start! <= start && demandEnd(d) >= end);
    if (active.length === 0) continue;
    const all = [...active, ...undated];
    out.push({ segment: { start, end, requirementIds: all.map((d) => d.requirementId) }, active: all });
  }
  if (undated.length > 0) {
    out.push({
      segment: { start: null, end: null, requirementIds: undated.map((d) => d.requirementId) },
      active: undated,
    });
  }
  return out;
}

/**
 * A MAXIMUM bipartite matching (augmenting paths, Kuhn) of one segment's
 * slots to workers, in two stages: first the confirmed lines on their own,
 * then the suggested lines. An augmenting path re-routes workers but never
 * unmatches a slot, so the suggested stage only ADDS suggested slots and can
 * never take a confirmed line's worker away from it.
 */
function matchSegment(
  active: readonly SlotDemand[],
  edges: (d: SlotDemand) => readonly string[],
): Map<string, string[]> {
  const ordered = [...active].sort(slotPriority);
  const owner = new Map<string, SlotDemand>(); // worker → requirement
  const augment = (d: SlotDemand, seen: Set<string>): boolean => {
    for (const w of edges(d)) {
      if (seen.has(w)) continue;
      seen.add(w);
      const current = owner.get(w);
      // The current holder keeps its slot count: it re-routes to another
      // worker, or the path fails here.
      if (current === undefined || augment(current, seen)) {
        owner.set(w, d);
        return true;
      }
    }
    return false;
  };
  for (const suggested of [false, true]) {
    for (const d of ordered) {
      if ((d.status === "suggested") !== suggested) continue;
      for (let filled = 0; filled < d.headcount; filled++) {
        // No augmenting path from d now means none later in this stage.
        if (!augment(d, new Set())) break;
      }
    }
  }
  const out = new Map<string, string[]>();
  for (const d of active) {
    const all = edges(d);
    out.set(
      d.requirementId,
      all.filter((w, i) => all.indexOf(w) === i && owner.get(w) === d),
    );
  }
  return out;
}

/**
 * ONE WORKER, ONE SLOT AT A TIME — the headcount of every line, counted over
 * ELEMENTARY time segments. In each segment the active lines' slots are
 * matched to workers by a maximum bipartite matching (`matchSegment`): an
 * edge where `slotQualification` says "yes" (mandatory certificates
 * included) and the worker is available and free for the line's window.
 * Being MAXIMUM, it never reports a gap a different assignment would close
 * (A={1,3}, B={2,3}, C={1,2} is fully covered), and being per SEGMENT it
 * never invents one from grouping: lines Aug 1–5, 4–10 and 9–15 compete only
 * where they actually overlap, so one specialist can serve the first and the
 * last.
 *
 * Run twice: on PROVEN workers only, and on proven + unknown workers. A
 * line's shortfall is the worst segment of each run; what the unknown
 * workers could add is the difference. Confirmed lines are matched first in
 * both runs, so a suggested line never takes a confirmed line's only
 * (proven or potential) worker.
 *
 * KNOWN LIMITATION (honest): a worker matched in every segment of a line's
 * window is not required to be the SAME line in every segment, so the method
 * may count a worker who would really have to switch lines mid-window. It can
 * therefore UNDER-report a shortfall in such cases; it never over-reports one
 * from grouping. Exact interval assignment with eligibility constraints is a
 * hard combinatorial problem; this is the standard sound relaxation.
 */
export function matchConcurrentSlots(
  demands: readonly SlotDemand[],
): SlotMatching {
  const segments = elementarySegments(demands);
  const provenEdges = (d: SlotDemand) => d.proven;
  const potentialEdges = (d: SlotDemand) => [...d.proven, ...d.unknown];
  const lines = new Map<string, LineCoverage>();
  const worst = new Map<
    string,
    { provenRunShortfall: number; potentialShortfall: number; provenMatched: string[] }
  >();
  for (const { active } of segments) {
    const proven = matchSegment(active, provenEdges);
    const potential = matchSegment(active, potentialEdges);
    for (const d of active) {
      const provenHere = proven.get(d.requirementId) ?? [];
      const provenOpen = Math.max(0, d.headcount - provenHere.length);
      const potentialOpen = Math.max(
        0,
        d.headcount - (potential.get(d.requirementId) ?? []).length,
      );
      const prev = worst.get(d.requirementId);
      if (!prev) {
        worst.set(d.requirementId, {
          provenRunShortfall: provenOpen,
          potentialShortfall: potentialOpen,
          provenMatched: provenHere,
        });
        continue;
      }
      if (provenOpen > prev.provenRunShortfall) {
        prev.provenRunShortfall = provenOpen;
        prev.provenMatched = provenHere;
      }
      prev.potentialShortfall = Math.max(prev.potentialShortfall, potentialOpen);
    }
  }
  for (const d of demands) {
    lines.set(
      d.requirementId,
      worst.get(d.requirementId) ?? {
        provenRunShortfall: Math.max(0, d.headcount),
        potentialShortfall: Math.max(0, d.headcount),
        provenMatched: [],
      },
    );
  }
  return { lines, segments: segments.map((s) => s.segment) };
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

  // PER LINE: every gap except the headcount is an eligibility count over the
  // workers free for that line's window (skill, certificate, language,
  // supervisor, location, brigade) — independent of where the matching puts
  // anyone, so matching order can never manufacture a certificate or skill
  // shortage.
  const perLine = active.map((r) =>
    assessRequirement(
      r,
      supply.workers,
      commitmentsByWorker,
      supply.brigades,
      entriesById.get(r.entryId),
    ),
  );

  // HEADCOUNT: one worker, one slot at a time, over elementary segments. Each
  // requirement on its own would count the same free worker for every
  // concurrent line (a project's own assignee is free for every line of that
  // project): crew AND supervisor covered by one person.
  const matching = matchConcurrentSlots(
    perLine.map((rc) => ({
      requirementId: rc.requirementId,
      kind: rc.requirementKind,
      status: rc.requirementStatus,
      headcount: rc.headcountRequired,
      start: rc.needStartDate,
      end: rc.needEndDate,
      proven: rc.matchedWorkerIds,
      unknown: rc.headcountGap.unknownWorkerIds,
    })),
  );
  const assessed = perLine.map((rc) => {
    const cov = matching.lines.get(rc.requirementId)!;
    // Cautious shortfall: the slots not PROVEN covered. When the proven-only
    // run fills a suggested line with a worker a confirmed line may need (an
    // unknown edge there), the run with unknown workers gives that worker to
    // the confirmed line, so the suggested line's shortfall is the larger of
    // the two.
    const shortfall = Math.min(
      rc.headcountRequired,
      Math.max(cov.provenRunShortfall, cov.potentialShortfall),
    );
    const matched = cov.provenMatched.slice(0, Math.max(0, rc.headcountRequired - shortfall));
    const unknownCoverable = Math.max(0, shortfall - cov.potentialShortfall);
    const requiredHours = rc.hoursGap.requiredHours;
    const coverableHours =
      requiredHours !== null && rc.headcountRequired > 0
        ? Math.round((requiredHours * matched.length) / rc.headcountRequired)
        : null;
    return {
      ...rc,
      matchedWorkerIds: matched,
      headcountGap: {
        ...rc.headcountGap,
        matchedWorkerIds: matched,
        shortfall,
        unknownCoverable,
      },
      hoursGap: {
        ...rc.hoursGap,
        coverableHours,
        shortfallHours:
          requiredHours !== null && coverableHours !== null
            ? Math.max(0, requiredHours - coverableHours)
            : null,
      },
    };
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
