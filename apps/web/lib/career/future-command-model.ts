/**
 * FUTURE COMMAND — pure model (vision §1.15 XVIII, FN-11.3).
 *
 * The person's forward view on one screen: the goal they set (their primary
 * work direction; other declared professions beside it) and the concrete next
 * actions that move them, each one a door to the EXISTING place where it is
 * done. Nothing is done from here and nothing is written.
 *
 * Composes two readings that already exist, never a third engine:
 *   · the Learning Compass (`buildLearningCompass`): the unblocking next steps,
 *     the opportunities that fit now and the recommendations with their basis
 *     (real demand or the direction's own skills);
 *   · the Career Universe (`buildCareerUniverse`): the goal's held/registry
 *     counts, its open demand and the neighbouring professions with demand.
 *
 * Deterministic order: what unblocks first, then what fits now, then what to
 * learn or back with work, then one neighbouring direction worth a look.
 * No score, no percentage; counts only, unknown stays unknown.
 */

import {
  importedJobsHref,
  recommendationNextAction,
  type CompassNextStep,
  type CompassRecommendationBasis,
  type LearningCompass,
} from "@/lib/learning/learning-compass-model";
import type { CareerProfession, CareerUniverse } from "@/lib/career/career-universe-model";

/** The steps that ARE a concrete action of their own here (fits, missing
 *  skills); the rest unblock and are shown as they are. */
export type FutureStep = Exclude<CompassNextStep, "express_interest" | "gain_evidence_for_missing">;

export type FutureGoal =
  | {
      readonly kind: "profession";
      readonly profession: CareerProfession;
      /** Other declared professions (catalogue slugs), in the person's order. */
      readonly alsoDeclared: readonly string[];
    }
  | { readonly kind: "none" };

export type FutureAction =
  | { readonly kind: "step"; readonly step: FutureStep; readonly href: string }
  | { readonly kind: "opportunities"; readonly count: number; readonly href: string }
  | {
      readonly kind: "learn";
      readonly skillSlug: string;
      readonly basis: Exclude<CompassRecommendationBasis, "demand_weak_evidence">;
      readonly href: string;
    }
  | {
      readonly kind: "evidence";
      readonly skillSlug: string;
      /** Why: a real demand asks for a skill the person only declared, or the
       *  person's recorded work points at it (potential). */
      readonly basis: "demand_weak_evidence" | "potential";
      readonly href: string;
    }
  | {
      readonly kind: "explore";
      readonly professionSlug: string;
      readonly openDemand: number;
      readonly href: string;
    };

export interface FutureCommand {
  readonly goal: FutureGoal;
  readonly actions: readonly FutureAction[];
}

/** Where each unblocking step is done — the profile's own tabs and the journal. */
export const FUTURE_STEP_HREF: Readonly<Record<FutureStep, string>> = {
  choose_direction: "/dashboard/profile?tab=edit#profile-edit",
  declare_skills: "/dashboard/profile?tab=skills#capabilities",
  add_current_education: "/dashboard/profile?tab=background#cv-education",
  log_first_entry: "/dashboard/journal",
  set_availability: "/dashboard/profile?tab=details#cv-availability",
};

export const MAX_FUTURE_ACTIONS = 7;
const MAX_SKILL_ACTIONS = 3;

function isFutureStep(step: CompassNextStep): step is FutureStep {
  return step !== "express_interest" && step !== "gain_evidence_for_missing";
}

function recommendationHref(r: Parameters<typeof recommendationNextAction>[0]): string {
  const action = recommendationNextAction(r);
  if (action.kind === "opportunities") {
    return action.professionSlug
      ? `/dashboard/opportunities?profession=${encodeURIComponent(action.professionSlug)}`
      : "/dashboard/opportunities";
  }
  if (action.kind === "journal") return "/dashboard/journal";
  return "/dashboard/profile?tab=skills#capabilities";
}

/**
 * Pure. Either input may be `null` (its read failed or the person has no
 * worker row); the view is then built from what was read, never invented.
 */
export function buildFutureCommand(input: {
  readonly compass: LearningCompass | null;
  readonly universe: CareerUniverse | null;
}): FutureCommand {
  const { compass, universe } = input;

  const primarySlug = compass?.becoming.professionSlug ?? universe?.own[0]?.professionSlug ?? null;
  const primaryView =
    (primarySlug && universe?.own.find((p) => p.professionSlug === primarySlug)) ||
    (primarySlug
      ? {
          professionSlug: primarySlug,
          held: [],
          missing: [],
          missingTotal: 0,
          registryTotal: 0,
          openDemand: null,
        }
      : null);
  const goal: FutureGoal = primaryView
    ? {
        kind: "profession",
        profession: primaryView,
        alsoDeclared: (universe?.own ?? [])
          .map((p) => p.professionSlug)
          .filter((s) => s !== primaryView.professionSlug),
      }
    : { kind: "none" };

  const actions: FutureAction[] = [];

  // 1. What unblocks — the compass's own order.
  if (compass) {
    for (const step of compass.nextSteps) {
      if (isFutureStep(step)) actions.push({ kind: "step", step, href: FUTURE_STEP_HREF[step] });
    }
  } else if (!primaryView) {
    actions.push({ kind: "step", step: "choose_direction", href: FUTURE_STEP_HREF.choose_direction });
  }

  // 2. What fits now — the board's own fits.
  if (compass && compass.fitsNow.length > 0) {
    actions.push({ kind: "opportunities", count: compass.fitsNow.length, href: "/dashboard/opportunities" });
  }

  // 3. What to learn or back with work — the compass's recommendations, each
  //    with its basis; the goal's own potential skills next (decision 0023).
  const seen = new Set<string>();
  let skillActions = 0;
  for (const r of compass?.recommendations ?? []) {
    if (skillActions >= MAX_SKILL_ACTIONS) break;
    if (seen.has(r.skillSlug)) continue;
    seen.add(r.skillSlug);
    skillActions += 1;
    const href = recommendationHref(r);
    if (r.basis === "demand_weak_evidence") {
      actions.push({ kind: "evidence", skillSlug: r.skillSlug, basis: "demand_weak_evidence", href });
    } else {
      actions.push({ kind: "learn", skillSlug: r.skillSlug, basis: r.basis, href });
    }
  }
  if (goal.kind === "profession") {
    for (const m of goal.profession.missing) {
      if (skillActions >= MAX_SKILL_ACTIONS) break;
      if (m.potentialFrom.length === 0 || seen.has(m.slug)) continue;
      seen.add(m.slug);
      skillActions += 1;
      // A potential skill is backed by recording the work that shows it.
      actions.push({ kind: "evidence", skillSlug: m.slug, basis: "potential", href: "/dashboard/journal" });
    }
  }

  // 4. One neighbouring direction with measured open demand.
  const neighbour = universe?.neighbours.find((n) => n.openDemand !== null && n.openDemand > 0);
  if (neighbour && neighbour.openDemand !== null) {
    actions.push({
      kind: "explore",
      professionSlug: neighbour.professionSlug,
      openDemand: neighbour.openDemand,
      href: importedJobsHref(neighbour.professionSlug),
    });
  }

  return { goal, actions: actions.slice(0, MAX_FUTURE_ACTIONS) };
}
