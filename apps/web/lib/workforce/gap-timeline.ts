/**
 * Gap timeline + recommendations (Labour Market OS P4) — pure projections
 * over the capacity assessment. Answers, per week/month bucket: when does
 * the need start, when does existing capacity become insufficient
 * (riskDate), how many people short, which skills, for which work, and how
 * risky that is.
 *
 * Risk thresholds (documented, deterministic):
 *   ok        bucket shortfall = 0.
 *   critical  shortfall ratio > CRITICAL_SHORTFALL_RATIO (0.2 — more than a
 *             fifth of the required heads missing), OR any supervisor or
 *             certificate shortfall inside the bucket (one missing
 *             supervisor / mandatory certificate can stop the whole site).
 *   tight     any other non-zero shortfall.
 *
 * riskDate = the first day capacity is insufficient: the later of the
 * first shortfall bucket's start and the earliest need start inside that
 * bucket (a need cannot be at risk before it begins).
 *
 * Severity and riskDate use the PROVEN shortfall only: what stays short even
 * if every worker whose coverage is unknown covered it (`provenShortfall`),
 * taken per requirement as the largest over headcount, certificate and
 * supervisor (`requirementProvenShortfall`). A skill gap is NOT part of it:
 * the fit rule accepts profession OR half the skills, so a skill is not
 * mandatory per head the way a certificate (`slotQualification`) or
 * supervision is. A line staffed by workers who fit without one skill is
 * staffed; the skill stays in the bucket's `missingSkills` and in the
 * training advice, and never makes the line "critical" or dates a risk.
 * A gap that is only unknown is never "critical" and never dates a risk; it
 * stays in the bucket's `shortfall` (what was read) and in the unknown
 * capacity count (SEP-7).
 *
 * Recommendations are REALISTIC internal actions only — the closed
 * RECOMMENDED_ACTION_TYPES set. HARD RULE (guard- and test-pinned):
 * `create_position` may be recommended ONLY for a gap on a HUMAN-CONFIRMED
 * requirement (requirementStatus === "confirmed") — a machine-suggested
 * line may never spawn a position on its own.
 *
 * Pure module: no server-only import, no DB client, no IO.
 */
import {
  addDays,
  addMonths,
  firstDayOfMonth,
  rangesOverlapInclusive,
  startOfWeekMonday,
} from "@/lib/planning/planning-model";
import type { FutureWorkEntry } from "@/lib/workforce/future-work-model";
import type {
  CapacityAssessment,
  CapacityGapKind,
  RequirementCapacity,
} from "@/lib/workforce/capacity-model";

/* ------------------------------------------------------------------ */
/* Timeline                                                             */
/* ------------------------------------------------------------------ */

export const GAP_TIMELINE_GRANULARITIES = ["week", "month"] as const;
export type GapTimelineGranularity =
  (typeof GAP_TIMELINE_GRANULARITIES)[number];

export const GAP_RISK_LEVELS = ["ok", "tight", "critical"] as const;
export type GapRiskLevel = (typeof GAP_RISK_LEVELS)[number];

/** Shortfall ratio above which a bucket is critical (documented threshold). */
export const CRITICAL_SHORTFALL_RATIO = 0.2;

/** Bounded projection horizon — never an unbounded bucket loop. */
export const GAP_TIMELINE_MAX_BUCKETS = 104;

export interface GapTimelineBucket {
  /** Inclusive "YYYY-MM-DD" bucket bounds. */
  readonly bucketStart: string;
  readonly bucketEnd: string;
  /** Entries whose need band intersects this bucket. */
  readonly entryIds: readonly string[];
  readonly requiredHeadcount: number;
  readonly matchedHeadcount: number;
  readonly shortfall: number;
  /** Skill slugs with a non-zero shortfall inside this bucket. */
  readonly missingSkills: readonly string[];
  readonly riskLevel: GapRiskLevel;
}

export interface GapTimeline {
  readonly granularity: GapTimelineGranularity;
  readonly buckets: readonly GapTimelineBucket[];
  /** First day existing capacity is insufficient — null when never. */
  readonly riskDate: string | null;
  /** Entries with no start date — honestly outside the timeline. */
  readonly undatedEntryIds: readonly string[];
}

function bucketAnchor(day: string, granularity: GapTimelineGranularity): string {
  return granularity === "week" ? startOfWeekMonday(day) : firstDayOfMonth(day);
}

function nextBucket(day: string, granularity: GapTimelineGranularity): string {
  return granularity === "week" ? addDays(day, 7) : addMonths(day, 1);
}

function effectiveEnd(start: string, end: string | null): string {
  return end && end >= start ? end : start;
}

/** Shortfall that remains even if every worker whose coverage could not be
 *  determined covered it — the only shortfall that is a proven gap. */
export function provenShortfall(g: {
  readonly shortfall: number;
  readonly unknownWorkerIds: readonly string[];
  /** Slots the unknown workers can fill at most, each counted once across
   *  concurrent requirements (the potential matching) — when present. */
  readonly unknownCoverable?: number;
}): number {
  return Math.max(0, g.shortfall - (g.unknownCoverable ?? g.unknownWorkerIds.length));
}

/** A requirement's largest PROVEN shortage over the dimensions that can stop
 *  the work: headcount, a mandatory certificate, supervision. A full crew
 *  without the mandatory certificate is short, not ok. Skill gaps are left
 *  out on purpose: skills are not per-head mandatory under the fit rule, so a
 *  skill-only gap is missing-skill / training advice, not a risk. */
export function requirementProvenShortfall(r: RequirementCapacity): number {
  return Math.max(
    provenShortfall(r.headcountGap),
    ...r.certificateGaps.map(provenShortfall),
    r.supervisorGap ? provenShortfall(r.supervisorGap) : 0,
  );
}

function riskLevelFor(
  required: number,
  shortfall: number,
  hasSupervisorShortfall: boolean,
  hasCertificateShortfall: boolean,
): GapRiskLevel {
  if (shortfall === 0) return "ok";
  if (hasSupervisorShortfall || hasCertificateShortfall) return "critical";
  if (required > 0 && shortfall / required > CRITICAL_SHORTFALL_RATIO) {
    return "critical";
  }
  return "tight";
}

/**
 * Project the assessed requirements onto week/month buckets covering every
 * dated need band. Deterministic; buckets carry only aggregate counts —
 * every number traces back to a requirement assessment.
 */
export function buildGapTimeline(
  entries: readonly FutureWorkEntry[],
  assessment: CapacityAssessment,
  options?: { readonly granularity?: GapTimelineGranularity },
): GapTimeline {
  const granularity = options?.granularity ?? "week";

  const dated = assessment.requirements.filter(
    (r) => r.needStartDate !== null,
  );
  // Undated needs: assessed requirements without a window PLUS composed
  // entries that never stated a start date — honestly outside the timeline.
  const undatedEntryIds = [
    ...new Set([
      ...assessment.requirements
        .filter((r) => r.needStartDate === null)
        .map((r) => r.entryId),
      ...entries.filter((e) => e.startDate === null).map((e) => e.id),
    ]),
  ].sort();

  if (dated.length === 0) {
    return { granularity, buckets: [], riskDate: null, undatedEntryIds };
  }

  let minDay = dated[0].needStartDate!;
  let maxDay = effectiveEnd(dated[0].needStartDate!, dated[0].needEndDate);
  for (const r of dated) {
    const start = r.needStartDate!;
    const end = effectiveEnd(start, r.needEndDate);
    if (start < minDay) minDay = start;
    if (end > maxDay) maxDay = end;
  }

  const buckets: GapTimelineBucket[] = [];
  let riskDate: string | null = null;
  let cursor = bucketAnchor(minDay, granularity);
  for (
    let i = 0;
    i < GAP_TIMELINE_MAX_BUCKETS && cursor <= maxDay;
    i++, cursor = nextBucket(cursor, granularity)
  ) {
    const bucketStart = cursor;
    const bucketEnd = addDays(nextBucket(cursor, granularity), -1);

    const inBucket = dated.filter((r) =>
      rangesOverlapInclusive(
        r.needStartDate!,
        effectiveEnd(r.needStartDate!, r.needEndDate),
        bucketStart,
        bucketEnd,
      ),
    );
    if (inBucket.length === 0) {
      buckets.push({
        bucketStart,
        bucketEnd,
        entryIds: [],
        requiredHeadcount: 0,
        matchedHeadcount: 0,
        shortfall: 0,
        missingSkills: [],
        riskLevel: "ok",
      });
      continue;
    }

    const required = inBucket.reduce((s, r) => s + r.headcountRequired, 0);
    const matched = inBucket.reduce(
      (s, r) => s + Math.min(r.matchedWorkerIds.length, r.headcountRequired),
      0,
    );
    const shortfall = inBucket.reduce(
      (s, r) => s + r.headcountGap.shortfall,
      0,
    );
    // Severity and the risk date read the largest proven shortage of each
    // requirement (headcount, certificate, supervisor), not headcount alone:
    // a proven certificate shortage with a full crew is still a risk. A
    // skill-only gap is not (see requirementProvenShortfall).
    const proven = inBucket.reduce(
      (s, r) => s + requirementProvenShortfall(r),
      0,
    );
    const missingSkills = [
      ...new Set(
        inBucket.flatMap((r) =>
          r.skillGaps
            .filter((g) => provenShortfall(g) > 0)
            .map((g) => g.subject)
            .filter((s): s is string => s !== null),
        ),
      ),
    ].sort();
    const hasSupervisorShortfall = inBucket.some(
      (r) => r.supervisorGap !== null && provenShortfall(r.supervisorGap) > 0,
    );
    const hasCertificateShortfall = inBucket.some((r) =>
      r.certificateGaps.some((g) => provenShortfall(g) > 0),
    );

    if (proven > 0 && riskDate === null) {
      // A need cannot be at risk before it starts: clamp to the earliest
      // need start among the short requirements in this bucket.
      const shortStarts = inBucket
        .filter((r) => requirementProvenShortfall(r) > 0)
        .map((r) => r.needStartDate!)
        .sort();
      const earliestShortStart = shortStarts[0] ?? bucketStart;
      riskDate =
        earliestShortStart > bucketStart ? earliestShortStart : bucketStart;
    }

    buckets.push({
      bucketStart,
      bucketEnd,
      entryIds: [...new Set(inBucket.map((r) => r.entryId))].sort(),
      requiredHeadcount: required,
      matchedHeadcount: matched,
      shortfall,
      missingSkills,
      riskLevel: riskLevelFor(
        required,
        proven,
        hasSupervisorShortfall,
        hasCertificateShortfall,
      ),
    });
  }

  return { granularity, buckets, riskDate, undatedEntryIds };
}

/* ------------------------------------------------------------------ */
/* Recommendations                                                      */
/* ------------------------------------------------------------------ */

export const RECOMMENDED_ACTION_TYPES = [
  "assign_existing_worker",
  "transfer_from_project",
  "form_brigade",
  "train_existing_worker",
  "create_position",
  "engage_staffing_agency",
  "engage_partner",
] as const;
export type RecommendedActionType = (typeof RECOMMENDED_ACTION_TYPES)[number];

/** Shortfall size at which an agency engagement becomes worth suggesting. */
export const AGENCY_SHORTFALL_THRESHOLD = 5;
/** …or when more than half the required heads are missing. */
export const AGENCY_SHORTFALL_RATIO = 0.5;

export interface RecommendedAction {
  readonly type: RecommendedActionType;
  readonly requirementId: string;
  readonly entryId: string;
  /** Honest, human-readable trigger description (English, internal). */
  readonly reason: string;
  readonly evidence: {
    readonly gapKind: CapacityGapKind;
    readonly shortfall: number;
    /** Workers the action would involve (opaque ids). */
    readonly workerIds: readonly string[];
  };
}

function recommendForRequirement(
  rc: RequirementCapacity,
): RecommendedAction[] {
  const actions: RecommendedAction[] = [];
  const shortfall = rc.headcountGap.shortfall;
  // HIRING, TRANSFERS and BRIGADES are sized on the PROVEN shortfall: what
  // stays short even if every worker whose fit or availability is unknown
  // turned out to cover it (the same rule as the zone's missing skills). A
  // gap that is only "unknown" recommends none of them — nobody should open
  // a position or move people for capacity the company may already have
  // (SEP-7).
  const proven = provenShortfall(rc.headcountGap);

  // Capacity that CAN cover — assign it before anything else.
  if (rc.matchedWorkerIds.length > 0) {
    actions.push({
      type: "assign_existing_worker",
      requirementId: rc.requirementId,
      entryId: rc.entryId,
      reason: `${rc.matchedWorkerIds.length} eligible worker(s) can cover this requirement now`,
      evidence: {
        gapKind: "headcount",
        shortfall,
        workerIds: rc.matchedWorkerIds,
      },
    });
  }

  // Fit workers committed elsewhere in the window — transfer candidates.
  if (proven > 0 && rc.busyMatchedWorkerIds.length > 0) {
    actions.push({
      type: "transfer_from_project",
      requirementId: rc.requirementId,
      entryId: rc.entryId,
      reason: `${proven} head(s) short while ${rc.busyMatchedWorkerIds.length} fitting worker(s) are committed on other work in the window`,
      evidence: {
        gapKind: "headcount",
        shortfall: proven,
        workerIds: rc.busyMatchedWorkerIds,
      },
    });
  }

  // Brigade-shaped need with a partial brigade — form/complete one.
  // Members whose fit or availability is unknown might complete it: only a
  // brigade still short after counting them is a reason to form one.
  if (rc.brigadeGap && provenShortfall(rc.brigadeGap) > 0) {
    actions.push({
      type: "form_brigade",
      requirementId: rc.requirementId,
      entryId: rc.entryId,
      reason: `brigade-shaped need: best existing brigade covers ${rc.brigadeGap.matchedWorkerIds.length} of ${rc.brigadeGap.required}`,
      evidence: {
        gapKind: "brigade",
        shortfall: rc.brigadeGap.shortfall,
        workerIds: rc.brigadeGap.matchedWorkerIds,
      },
    });
  }

  // Skill gaps with near-miss workers — training beats hiring. Only a skill
  // PROVEN missing (the shortfall survives counting every unknown worker as
  // covering it, the zone's missingSkills rule) is a training reason.
  for (const g of rc.skillGaps) {
    if (provenShortfall(g) > 0 && rc.nearMissWorkerIds.length > 0) {
      actions.push({
        type: "train_existing_worker",
        requirementId: rc.requirementId,
        entryId: rc.entryId,
        reason: `skill "${g.subject}" is ${g.shortfall} head(s) short and ${rc.nearMissWorkerIds.length} worker(s) partially cover the skill set`,
        evidence: {
          gapKind: "skill",
          shortfall: g.shortfall,
          workerIds: rc.nearMissWorkerIds,
        },
      });
      break; // one training recommendation per requirement is enough
    }
  }

  // HARD GATE: create_position ONLY on a HUMAN-CONFIRMED requirement.
  // A machine-suggested line never spawns a position (guard-pinned).
  if (proven > 0 && rc.requirementStatus === "confirmed") {
    actions.push({
      type: "create_position",
      requirementId: rc.requirementId,
      entryId: rc.entryId,
      reason: `confirmed requirement is ${proven} head(s) short after internal options`,
      evidence: { gapKind: "headcount", shortfall: proven, workerIds: [] },
    });
  }

  // Big remaining shortfalls — a staffing agency is realistic.
  if (
    proven >= AGENCY_SHORTFALL_THRESHOLD ||
    (rc.headcountRequired > 0 &&
      proven / rc.headcountRequired >= AGENCY_SHORTFALL_RATIO &&
      proven > 0)
  ) {
    actions.push({
      type: "engage_staffing_agency",
      requirementId: rc.requirementId,
      entryId: rc.entryId,
      reason: `${proven} of ${rc.headcountRequired} head(s) cannot be covered internally`,
      evidence: { gapKind: "headcount", shortfall: proven, workerIds: [] },
    });
  }

  // Work that expects an external partner (company supply / subcontract).
  if (rc.partnerNeeded) {
    actions.push({
      type: "engage_partner",
      requirementId: rc.requirementId,
      entryId: rc.entryId,
      reason: "the demand itself expects an external partner (company supply / subcontract)",
      evidence: { gapKind: "headcount", shortfall, workerIds: [] },
    });
  }

  return actions;
}

/**
 * Realistic next actions per assessed requirement — deterministic order
 * (assessment order, then the fixed per-requirement rule order above).
 * Every action names its trigger gap; nothing is recommended without an
 * evidencing gap.
 */
/**
 * "TRY THESE DATES" — the other half of an alternative.
 *
 * THE GAP THIS CLOSES. The planning zone already answers "this crew instead":
 * `recommendActions` composes the capacity assessment into assign / transfer /
 * form-a-brigade / engage-an-agency, and the zone renders the first as its one
 * CTA with the rest as a quiet list. What it could not answer was "try these
 * dates" — the timeline knew exactly WHEN capacity was short and nothing said
 * when it would not be. Detection reached a warning and stopped.
 *
 * ── A WINDOW IS A SUGGESTION, NEVER A FORECAST AND NEVER A FACT (SEP-1) ────
 *
 * This returns buckets the timeline ALREADY computed and already shows, in
 * which the shortfall is zero. It predicts nothing, models nothing and stores
 * nothing: it is a filter over present readings, so it cannot harden into a
 * record the way a forecast would. If the underlying capacity changes, the
 * same call returns different windows and no stale promise survives anywhere.
 *
 * ── AN EMPTY ANSWER IS AN ANSWER ──────────────────────────────────────────
 *
 * When no bucket in the horizon is clear, this returns nothing rather than the
 * least-bad one. "The nearest tight week" presented as an alternative would be
 * a recommendation to walk into a known shortfall.
 */
export interface AlternativeWindow {
  readonly bucketStart: string;
  readonly bucketEnd: string;
  /** Carried so a surface can say WHY this one is clear. */
  readonly requiredHeadcount: number;
  readonly matchedHeadcount: number;
}

/** How many clear windows are worth offering. Beyond a few it is a calendar,
 *  not a suggestion. */
export const MAX_ALTERNATIVE_WINDOWS = 3;

/**
 * The nearest buckets AFTER `from` in which nothing is short.
 *
 * `from` is normally the risk date — the first day capacity is insufficient.
 * Buckets at or before it are skipped: an alternative that starts before the
 * problem is not an alternative.
 */
export function alternativeWindows(
  timeline: GapTimeline,
  from: string | null,
): AlternativeWindow[] {
  if (from === null) return [];
  const out: AlternativeWindow[] = [];
  for (const b of timeline.buckets) {
    if (b.bucketStart <= from) continue;
    // `ok` is the timeline's own word for "nothing short here", and the
    // shortfall check is belt-and-braces against a risk rule that changes.
    if (b.riskLevel !== "ok" || b.shortfall !== 0) continue;
    out.push({
      bucketStart: b.bucketStart,
      bucketEnd: b.bucketEnd,
      requiredHeadcount: b.requiredHeadcount,
      matchedHeadcount: b.matchedHeadcount,
    });
    if (out.length === MAX_ALTERNATIVE_WINDOWS) break;
  }
  return out;
}

export function recommendActions(
  assessment: CapacityAssessment,
): readonly RecommendedAction[] {
  return assessment.requirements.flatMap(recommendForRequirement);
}
