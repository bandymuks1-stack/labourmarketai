/**
 * Planning-zone view model (Labour Market OS P10) — the pure data shaping
 * behind the ONE visual workforce-planning zone inside the company
 * workspace (`/dashboard/company/planning`). The page stays thin: it fetches
 * via lib/workforce/workforce.ts and renders exactly what this module
 * returns.
 *
 * Composition (all existing P1–P4 modules — never a duplicate model):
 *   entries        composeFutureWork output (passed in from the read service)
 *   requirements   the stored human plan (payload.workforce_plan) when the
 *                  demand carries one, else deterministic derivation
 *                  (deriveWorkforceRequirements). A plan whose lines were all
 *                  REJECTED is honoured — rejection never resurrects the
 *                  machine suggestion.
 *   assessment     assessCapacity over the real internal supply
 *   timeline       buildGapTimeline (month granularity — the zone renders a
 *                  vertical month-bucketed timeline, no horizontal scroll)
 *   actions        recommendActions — the FIRST action is the zone's single
 *                  primary CTA; the rest render as a quiet text list.
 *
 * CTA resolution maps each closed action kind to a REAL existing surface —
 * never a dead button. A kind with no existing surface today
 * (train_existing_worker) resolves to `{ kind: "status" }` and the page
 * renders plain explanatory text instead of a control (constitution §8).
 *
 * Pure module: no server-only import, no DB client, no IO.
 */
import {
  buildRoutingAuditRecord,
  resolveTaskRoute,
  type AiRoutingAuditRecord,
} from "@/lib/ai/runtime/task-routing";
import type {
  FutureWorkEntry,
  FutureWorkSource,
  WorkforcePlanV1,
  WorkforceRequirement,
} from "@/lib/workforce/future-work-model";
import {
  deriveWorkforceRequirements,
  type WorkforceCatalog,
} from "@/lib/workforce/work-breakdown";
import {
  assessCapacity,
  type BrigadeInput,
  type CapacityAssessment,
  type WorkerAssignmentInput,
  type WorkerCapacityInput,
} from "@/lib/workforce/capacity-model";
import {
  buildGapTimeline,
  recommendActions,
  type GapRiskLevel,
  type RecommendedAction,
  type RecommendedActionType,
  alternativeWindows,
  type AlternativeWindow,
} from "@/lib/workforce/gap-timeline";
import type { WorkforceSources } from "@/lib/workforce/workforce";

/* ------------------------------------------------------------------ */
/* Input                                                                */
/* ------------------------------------------------------------------ */

export interface PlanningZoneInput {
  readonly entries: readonly FutureWorkEntry[];
  /** entryId (`demand:<id>`) → stored human plan, where one exists. */
  readonly plans: Readonly<Record<string, WorkforcePlanV1>>;
  readonly workers: readonly WorkerCapacityInput[];
  readonly assignments: readonly WorkerAssignmentInput[];
  readonly brigades: readonly BrigadeInput[];
  readonly sources: WorkforceSources;
  readonly catalog: WorkforceCatalog;
}

/* ------------------------------------------------------------------ */
/* Output                                                               */
/* ------------------------------------------------------------------ */

/** One timeline row — a real composed entry with its capacity numbers. */
export interface PlanningZoneEntry {
  readonly id: string;
  readonly source: FutureWorkSource;
  readonly title: string | null;
  readonly startDate: string | null;
  readonly endDate: string | null;
  /** Real destination for the row (projects have a detail page; demand
   *  entries have no detail surface — honest null, no invented link). */
  readonly href: string | null;
  readonly requiredHeadcount: number;
  readonly coveredHeadcount: number;
  /** Sum of user-entered headcounts on this entry's non-rejected lines —
   *  null when the user entered none (owner principle: shown as the user's
   *  own number, never replaced by a suggestion). */
  readonly userEnteredHeadcount: number | null;
  /** Sum of system-suggested headcounts (labelled suggestions awaiting
   *  confirm/edit) — null when no line carries a suggestion. */
  readonly systemSuggestedHeadcount: number | null;
  /** Sum of headcounts on human-confirmed/edited lines — null when no line
   *  is confirmed yet. */
  readonly confirmedHeadcount: number | null;
}

export interface PlanningZoneMonth {
  /** "YYYY-MM" — the bucket is the entries' start month. */
  readonly monthIso: string;
  readonly entries: readonly PlanningZoneEntry[];
  readonly requiredHeadcount: number;
  readonly coveredHeadcount: number;
  readonly shortfall: number;
  /** 0–100 (capped) — required 0 renders a full bar (nothing missing). */
  readonly coveragePct: number;
  /** Model risk of the matching gap-timeline month bucket ("ok" when the
   *  model produced no bucket for this month). */
  readonly riskLevel: GapRiskLevel;
}

export type ZoneCtaTarget =
  | { readonly kind: "route"; readonly href: string }
  | { readonly kind: "demand-intake" }
  | { readonly kind: "status" };

export interface ZoneAction {
  readonly type: RecommendedActionType;
  readonly entryId: string;
  readonly entryTitle: string | null;
  readonly shortfall: number;
  readonly target: ZoneCtaTarget;
}

export type PlanningZoneNoteId =
  | "assignmentsPending"
  | "languagesPending"
  | "brigadesPending"
  | "demandError"
  | "projectError"
  | "capacityError";

export interface PlanningZoneView {
  readonly isEmpty: boolean;
  /** Routing audit for the derive_workforce_requirements call site — set
   *  when at least one entry's requirements were DERIVED here (vs read from
   *  a stored human plan). providerAdapter "none" + empty dataCategoriesSent
   *  = the deterministic rules ran, no LLM was called, nothing was sent. */
  readonly derivationRouting: AiRoutingAuditRecord | null;
  readonly months: readonly PlanningZoneMonth[];
  readonly undated: readonly PlanningZoneEntry[];
  readonly totals: {
    /** Effective required headcount (user-entered values stay authoritative). */
    readonly requiredHeadcount: number;
    /** available_headcount — capacity that can cover the requirements. */
    readonly coveredHeadcount: number;
    /** headcount_gap — max(0, required - covered). */
    readonly shortfall: number;
    readonly coveragePct: number;
    /** user_entered_required_headcount — null when the user entered none. */
    readonly userEnteredHeadcount: number | null;
    /** system_suggested_headcount — null when nothing is system-suggested. */
    readonly systemSuggestedHeadcount: number | null;
    /** confirmed_required_headcount — null when nothing is confirmed yet. */
    readonly confirmedRequiredHeadcount: number | null;
    readonly requiredHours: number | null;
    readonly shortfallHours: number | null;
    /**
     * How many DISTINCT people could not be assessed against a requirement at
     * all — today only a language level outside the closed CEFR set, which
     * `languageLevelSatisfies` ranks `null` rather than guessing.
     *
     * `capacity-model.ts` counts these as NOT covered, the cautious reading,
     * so the shortfall above is conservative rather than wrong. But cautious
     * is not the same as known: some of those people may well qualify. That
     * module's own contract says a surface showing the shortfall "should say
     * how much of it is unknown rather than missing", and until 2026-09-14
     * nothing did — `unknownWorkerIds` existed in the model and reached no
     * screen, so a manager read a number without its uncertainty (SEP-7 held
     * in the arithmetic and lost at the last step, which is SEP-8).
     */
    readonly unknownCapacityWorkers: number;
  };
  /** Skill slugs PROVEN short somewhere in the assessment: the shortfall
   *  remains even if every worker whose coverage is unknown had the skill. */
  readonly missingSkills: readonly string[];
  /** Skill slugs short on what was read but NOT proven missing: workers
   *  whose coverage could not be determined might close the gap (SEP-7).
   *  Never also in `missingSkills`. */
  readonly unknownSkills: readonly string[];
  readonly risk: {
    readonly level: GapRiskLevel;
    readonly riskDate: string | null;
  };
  /** The single primary recommendation (first realistic action) — null when
   *  nothing needs doing. */
  readonly primaryAction: ZoneAction | null;
  /** Remaining recommendations, deduplicated by kind — quiet text list. */
  readonly secondaryActions: readonly ZoneAction[];
  /** "Try these dates" — the nearest already-computed buckets after the risk
   *  date in which nothing is short. A filter over present readings, never a
   *  forecast and never stored (SEP-1). Empty when nothing in the horizon is
   *  clear, because offering the least-bad window is advice to walk into a
   *  known shortfall. */
  readonly alternativeWindows: readonly AlternativeWindow[];
  readonly notes: readonly PlanningZoneNoteId[];
}

/* ------------------------------------------------------------------ */
/* CTA resolution — closed kind → REAL existing surface                 */
/* ------------------------------------------------------------------ */

/**
 * Map one recommended action to a real existing surface. Routes here MUST
 * exist as pages (guard: lib/guards/labour-market-os-surface.test.ts):
 *   assign_existing_worker  → the project's own page (project entries) or
 *                             the projects/assignments board
 *   transfer_from_project   → the projects/assignments board
 *   form_brigade            → the company workspace team section
 *   train_existing_worker   → NO existing surface — plain status, no button
 *   create_position         → the EXISTING demand form (the demand-intake
 *                             wizard, opened via the audited server action)
 *   engage_staffing_agency  → the existing company scouting surface
 *   engage_partner          → the existing service-requests surface
 */
export function resolveActionTarget(
  action: RecommendedAction,
  entryById: ReadonlyMap<string, FutureWorkEntry>,
): ZoneCtaTarget {
  switch (action.type) {
    case "assign_existing_worker": {
      const entry = entryById.get(action.entryId);
      return entry?.source === "project"
        ? { kind: "route", href: `/dashboard/projects/${entry.sourceId}` }
        : { kind: "route", href: "/dashboard/projects" };
    }
    case "transfer_from_project":
      return { kind: "route", href: "/dashboard/projects" };
    case "form_brigade":
      return { kind: "route", href: "/dashboard/company/people#company-team" };
    case "train_existing_worker":
      // No training surface exists today — honest status, never a dead button.
      return { kind: "status" };
    case "create_position":
      return { kind: "demand-intake" };
    case "engage_staffing_agency":
      return { kind: "route", href: "/dashboard/company/scouting" };
    case "engage_partner":
      return { kind: "route", href: "/dashboard/service-requests" };
  }
}

/* ------------------------------------------------------------------ */
/* Helpers                                                              */
/* ------------------------------------------------------------------ */

function clampPct(covered: number, required: number): number {
  if (required <= 0) return 100;
  return Math.min(100, Math.max(0, Math.round((covered / required) * 100)));
}

function entryHref(entry: FutureWorkEntry): string | null {
  // Same source-link doctrine as lib/planning/planning-model hrefForSource:
  // projects own a real detail page; demand rows have no detail surface.
  return entry.source === "project"
    ? `/dashboard/projects/${entry.sourceId}`
    : null;
}

/** Requirements of one entry: the stored human plan wins (including a plan
 *  whose lines were all rejected — rejection is final until re-derivation);
 *  entries without a plan get the deterministic suggestion. */
export function requirementsForEntry(
  entry: FutureWorkEntry,
  plans: Readonly<Record<string, WorkforcePlanV1>>,
  catalog: WorkforceCatalog,
): readonly WorkforceRequirement[] {
  const plan = plans[entry.id];
  if (plan) {
    const own = plan.requirements.filter((r) => r.entryId === entry.id);
    if (own.length > 0) return own;
  }
  return deriveWorkforceRequirements(entry, catalog);
}

const RISK_ORDER: Readonly<Record<GapRiskLevel, number>> = {
  ok: 0,
  tight: 1,
  critical: 2,
};

function worstRisk(levels: readonly GapRiskLevel[]): GapRiskLevel {
  let worst: GapRiskLevel = "ok";
  for (const l of levels) if (RISK_ORDER[l] > RISK_ORDER[worst]) worst = l;
  return worst;
}

function collectNotes(sources: WorkforceSources): readonly PlanningZoneNoteId[] {
  const notes: PlanningZoneNoteId[] = [];
  if (sources.demand.status === "error") notes.push("demandError");
  if (sources.project.status === "error") notes.push("projectError");
  if (sources.assignments.status === "needs-migration") {
    notes.push("assignmentsPending");
  }
  if (sources.languages.status === "needs-migration") {
    notes.push("languagesPending");
  }
  if (sources.brigades.status === "needs-migration") {
    notes.push("brigadesPending");
  }
  const capacityErrored = (
    [
      sources.assignments,
      sources.workers,
      sources.skills,
      sources.professions,
      sources.languages,
      sources.certificates,
      sources.claims,
      sources.brigades,
    ] as const
  ).some((s) => s.status === "error");
  if (capacityErrored) notes.push("capacityError");
  return notes;
}

/* ------------------------------------------------------------------ */
/* Build                                                                */
/* ------------------------------------------------------------------ */

/**
 * What the action panel says when no recommendation was generated: "nothing
 * needs action" only when nothing is unknown either. With unknown capacity
 * the honest answer is the unknown-state note, never an all-clear (SEP-7).
 * `null` = a recommendation exists, so no empty state.
 */
export function planningActionEmptyState(
  view: Pick<PlanningZoneView, "primaryAction" | "totals">,
): "none" | "unknown" | null {
  if (view.primaryAction) return null;
  return view.totals.unknownCapacityWorkers > 0 ? "unknown" : "none";
}

export function buildPlanningZoneView(
  input: PlanningZoneInput,
): PlanningZoneView {
  const entryById = new Map(input.entries.map((e) => [e.id, e]));

  const requirements = input.entries.flatMap((e) =>
    requirementsForEntry(e, input.plans, input.catalog),
  );
  // REAL task-router call site: requirement derivation. The deterministic
  // rules in work-breakdown.ts are the PRIMARY flow (constitution §5); the
  // router is consulted so the derivation carries an audit record proving
  // what ran (nothing was sent to any provider). A stored human plan needs
  // no derivation — then no routing decision is recorded.
  const derivedAny = input.entries.some((e) => {
    const plan = input.plans[e.id];
    return !(plan && plan.requirements.some((r) => r.entryId === e.id));
  });
  const derivationRouting: AiRoutingAuditRecord | null = derivedAny
    ? buildRoutingAuditRecord(
        resolveTaskRoute("derive_workforce_requirements", { attempt: 1 }),
        {
          providerAdapter: "none",
          schemaValidation: "skipped",
          confidence: null,
          actualCostUsd: null,
          latencyMs: null,
          usage: null,
          humanReviewState: "not_required",
          dataCategoriesSent: [],
        },
      )
    : null;
  const assessment: CapacityAssessment = assessCapacity(
    requirements,
    {
      workers: input.workers,
      assignments: input.assignments,
      brigades: input.brigades,
    },
    { entries: input.entries },
  );
  const timeline = buildGapTimeline(input.entries, assessment, {
    granularity: "month",
  });
  const actions = recommendActions(assessment);

  // Per-entry aggregates — every number traces to the assessment.
  const perEntry = new Map<string, { required: number; covered: number }>();
  for (const r of assessment.requirements) {
    const agg = perEntry.get(r.entryId) ?? { required: 0, covered: 0 };
    agg.required += r.headcountRequired;
    agg.covered += Math.min(r.matchedWorkerIds.length, r.headcountRequired);
    perEntry.set(r.entryId, agg);
  }

  // Headcount provenance per entry (owner principle: the user's number is
  // shown as the user's, a suggestion as a suggestion, confirmed as
  // confirmed) — computed over the same non-rejected requirement lines the
  // assessment used.
  const provenance = new Map<
    string,
    { user: number | null; suggested: number | null; confirmed: number | null }
  >();
  for (const r of requirements) {
    if (r.status === "rejected") continue;
    const agg =
      provenance.get(r.entryId) ??
      ({ user: null, suggested: null, confirmed: null } as {
        user: number | null;
        suggested: number | null;
        confirmed: number | null;
      });
    if (typeof r.userEnteredHeadcount === "number") {
      agg.user = (agg.user ?? 0) + r.userEnteredHeadcount;
    }
    if (typeof r.systemSuggestedHeadcount === "number") {
      agg.suggested = (agg.suggested ?? 0) + r.systemSuggestedHeadcount;
    }
    if (r.status === "confirmed" || r.status === "edited") {
      agg.confirmed = (agg.confirmed ?? 0) + r.headcount;
    }
    provenance.set(r.entryId, agg);
  }

  const toZoneEntry = (e: FutureWorkEntry): PlanningZoneEntry => {
    const agg = perEntry.get(e.id) ?? { required: 0, covered: 0 };
    const prov =
      provenance.get(e.id) ?? { user: null, suggested: null, confirmed: null };
    return {
      id: e.id,
      source: e.source,
      title: e.title,
      startDate: e.startDate,
      endDate: e.endDate,
      href: entryHref(e),
      requiredHeadcount: agg.required,
      coveredHeadcount: agg.covered,
      userEnteredHeadcount: prov.user,
      systemSuggestedHeadcount: prov.suggested,
      confirmedHeadcount: prov.confirmed,
    };
  };

  // Month groups keyed by the entries' START month (each entry appears once).
  const bucketRiskByMonth = new Map<string, GapRiskLevel>();
  for (const b of timeline.buckets) {
    bucketRiskByMonth.set(b.bucketStart.slice(0, 7), b.riskLevel);
  }
  const byMonth = new Map<string, PlanningZoneEntry[]>();
  const undated: PlanningZoneEntry[] = [];
  for (const e of input.entries) {
    const row = toZoneEntry(e);
    if (!e.startDate) {
      undated.push(row);
      continue;
    }
    const month = e.startDate.slice(0, 7);
    const list = byMonth.get(month) ?? [];
    list.push(row);
    byMonth.set(month, list);
  }
  const months: PlanningZoneMonth[] = [...byMonth.keys()].sort().map((m) => {
    const rows = (byMonth.get(m) ?? []).sort((a, b) =>
      `${a.startDate}|${a.id}` < `${b.startDate}|${b.id}` ? -1 : 1,
    );
    const required = rows.reduce((s, r) => s + r.requiredHeadcount, 0);
    const covered = rows.reduce((s, r) => s + r.coveredHeadcount, 0);
    return {
      monthIso: m,
      entries: rows,
      requiredHeadcount: required,
      coveredHeadcount: covered,
      shortfall: Math.max(0, required - covered),
      coveragePct: clampPct(covered, required),
      riskLevel: bucketRiskByMonth.get(m) ?? "ok",
    };
  });

  // Totals.
  const totalRequired = assessment.requirements.reduce(
    (s, r) => s + r.headcountRequired,
    0,
  );
  const totalCovered = assessment.requirements.reduce(
    (s, r) => s + Math.min(r.matchedWorkerIds.length, r.headcountRequired),
    0,
  );
  const hourRows = assessment.requirements.filter(
    (r) => r.hoursGap.requiredHours !== null,
  );
  const requiredHours =
    hourRows.length > 0
      ? hourRows.reduce((s, r) => s + (r.hoursGap.requiredHours ?? 0), 0)
      : null;
  const shortfallHours =
    hourRows.length > 0
      ? hourRows.reduce((s, r) => s + (r.hoursGap.shortfallHours ?? 0), 0)
      : null;

  // DISTINCT people, not occurrences: one person unrankable on two
  // requirements is one person the manager cannot assess, not two.
  const unknownWorkerCount = new Set(
    assessment.requirements.flatMap((r) => [
      // A fitting worker whose availability was never recorded is neither
      // capacity nor a miss — the same "cannot tell" as an unrankable level.
      ...r.headcountGap.unknownWorkerIds,
      ...(r.supervisorGap?.unknownWorkerIds ?? []),
      ...r.skillGaps.flatMap((g) => [...g.unknownWorkerIds]),
      ...r.languageGaps.flatMap((g) => [...g.unknownWorkerIds]),
      ...r.certificateGaps.flatMap((g) => [...g.unknownWorkerIds]),
    ]),
  ).size;

  // A skill gap is a proven miss only when the shortfall survives counting
  // every unknown worker as covering it; otherwise it is unknown, not
  // missing — an unread source must never read as "nobody has it".
  const skillGapsShort = assessment.requirements.flatMap((r) =>
    r.skillGaps.filter((g) => g.shortfall > 0 && g.subject !== null),
  );
  const missingSkills = [
    ...new Set(
      skillGapsShort
        .filter((g) => g.shortfall > g.unknownWorkerIds.length)
        .map((g) => g.subject as string),
    ),
  ].sort();
  const missingSet = new Set(missingSkills);
  const unknownSkills = [
    ...new Set(
      skillGapsShort
        .filter((g) => g.shortfall <= g.unknownWorkerIds.length)
        .map((g) => g.subject as string)
        .filter((s) => !missingSet.has(s)),
    ),
  ].sort();

  const toZoneAction = (a: RecommendedAction): ZoneAction => ({
    type: a.type,
    entryId: a.entryId,
    entryTitle: entryById.get(a.entryId)?.title ?? null,
    shortfall: a.evidence.shortfall,
    target: resolveActionTarget(a, entryById),
  });
  const primaryAction = actions.length > 0 ? toZoneAction(actions[0]) : null;
  const seenKinds = new Set<RecommendedActionType>(
    primaryAction ? [primaryAction.type] : [],
  );
  const secondaryActions: ZoneAction[] = [];
  for (const a of actions.slice(1)) {
    if (seenKinds.has(a.type)) continue;
    seenKinds.add(a.type);
    secondaryActions.push(toZoneAction(a));
    if (secondaryActions.length >= 4) break;
  }

  const sumProvenance = (
    key: "user" | "suggested" | "confirmed",
  ): number | null => {
    let sum: number | null = null;
    for (const agg of provenance.values()) {
      const v = agg[key];
      if (v !== null) sum = (sum ?? 0) + v;
    }
    return sum;
  };

  return {
    derivationRouting,
    isEmpty: input.entries.length === 0,
    months,
    undated,
    totals: {
      requiredHeadcount: totalRequired,
      coveredHeadcount: totalCovered,
      shortfall: assessment.totalHeadcountShortfall,
      coveragePct: clampPct(totalCovered, totalRequired),
      userEnteredHeadcount: sumProvenance("user"),
      systemSuggestedHeadcount: sumProvenance("suggested"),
      confirmedRequiredHeadcount: sumProvenance("confirmed"),
      requiredHours,
      shortfallHours,
      unknownCapacityWorkers: unknownWorkerCount,
    },
    missingSkills,
    unknownSkills,
    risk: {
      level: worstRisk(timeline.buckets.map((b) => b.riskLevel)),
      riskDate: timeline.riskDate,
    },
    primaryAction,
    secondaryActions,
    alternativeWindows: alternativeWindows(timeline, timeline.riskDate),
    notes: collectNotes(input.sources),
  };
}
