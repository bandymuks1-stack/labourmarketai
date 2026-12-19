/**
 * FUTURE COMMAND — pure model (vision §1.15 XVIII, FN-11.3).
 *
 * The person's forward view on one screen: the goal they set (their primary
 * work direction; other declared professions beside it) and what moves them
 * towards it. Nothing is done from here and nothing is written.
 *
 * Composes two readings that already exist, never a third engine:
 *   · the Learning Compass (`buildLearningCompass`): its next steps and its
 *     recommendations are carried AS THEY ARE — the compass's own list, in its
 *     own order, rendered by the compass's own components and strings. This
 *     model adds no second wording and no second set of doors for them;
 *   · the Career Universe (`buildCareerUniverse`): the goal's skills by
 *     evidence state, its open demand and the neighbouring professions.
 *
 * What is this view's own (`actions`): a skill of the goal the person's
 * recorded work points at (POTENTIAL, decision 0023) that the compass does
 * not already recommend, and one neighbouring direction with measured open
 * demand. No score, no percentage; counts only, unknown stays unknown.
 */

import {
  importedJobsHref,
  type CompassNextStep,
  type CompassRecommendation,
  type LearningCompass,
} from "@/lib/learning/learning-compass-model";
import type { CareerProfession, CareerUniverse } from "@/lib/career/career-universe-model";

export type FutureGoal =
  | {
      readonly kind: "profession";
      readonly profession: CareerProfession;
      /** Other declared professions (catalogue slugs), in the person's order. */
      readonly alsoDeclared: readonly string[];
    }
  | { readonly kind: "none" };

export type FutureAction =
  | {
      readonly kind: "evidence";
      /** A skill of the goal the person's recorded work points at. */
      readonly skillSlug: string;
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
  /** The Learning Compass's next steps, exactly as it lists them. Without a
   *  compass reading and without a goal: the one step that sets a goal. */
  readonly steps: readonly CompassNextStep[];
  /** The Learning Compass's recommendations, exactly as it derives them. */
  readonly recommendations: readonly CompassRecommendation[];
  /** This view's own doors — see the module header. */
  readonly actions: readonly FutureAction[];
}

export const MAX_POTENTIAL_ACTIONS = 3;

/**
 * Pure. Either input may be `null` (its read failed); the view is then built
 * from what was read, never invented.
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

  const steps: readonly CompassNextStep[] = compass
    ? compass.nextSteps
    : primaryView
      ? []
      : ["choose_direction"];
  const recommendations = compass?.recommendations ?? [];

  const actions: FutureAction[] = [];

  // The goal's potential skills (decision 0023) — backed by recording the
  // work that shows them. A skill the compass already recommends is the
  // compass's line, not repeated here.
  if (goal.kind === "profession") {
    const recommended = new Set(recommendations.map((r) => r.skillSlug));
    for (const m of goal.profession.missing) {
      if (actions.length >= MAX_POTENTIAL_ACTIONS) break;
      if (m.potentialFrom.length === 0 || recommended.has(m.slug)) continue;
      actions.push({ kind: "evidence", skillSlug: m.slug, href: "/dashboard/journal" });
    }
  }

  // One neighbouring direction with measured open demand.
  const neighbour = universe?.neighbours.find((n) => n.openDemand !== null && n.openDemand > 0);
  if (neighbour && neighbour.openDemand !== null) {
    actions.push({
      kind: "explore",
      professionSlug: neighbour.professionSlug,
      openDemand: neighbour.openDemand,
      href: importedJobsHref(neighbour.professionSlug),
    });
  }

  return { goal, steps, recommendations, actions };
}
