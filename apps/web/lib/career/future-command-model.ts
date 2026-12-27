/**
 * FUTURE COMMAND — pure model (vision §1.15 XVIII, FN-11.3).
 *
 * The person's forward view on one screen: the goal they set (their primary
 * work direction; other declared professions beside it) and what moves them
 * towards it. Every line is a door to the place where its step is done;
 * nothing is written here.
 *
 * Composes two readings that already exist, never a third engine:
 *   · the Learning Compass (`buildLearningCompass`): its next steps and its
 *     recommendations are the compass's own lists, in its own order, rendered
 *     by the compass's own components and strings. This model adds no second
 *     wording and no second set of doors for them. One thing is left out: the
 *     two steps the compass words for a learner (`STUDENT_WORDED_STEPS`) are
 *     not shown to a person who is not on the student path;
 *   · the Career Universe (`buildCareerUniverse`): the goal's skills by
 *     evidence state, its open demand and the neighbouring professions.
 *
 * What is this view's own (`actions`): a skill of the goal the person's
 * recorded work points at (POTENTIAL, decision 0023) that the compass does
 * not already recommend, and one neighbouring direction with measured open
 * demand. No score, no percentage; counts only, unknown stays unknown.
 *
 * THE DOORS (FN-11.3). Backing a skill with work opens the conversation's own
 * work-log flow (`LOG_WORK_HREF`: the assistant prepares the entry, the person
 * confirms it — the one journal write path), not a page one step away from
 * it. A neighbouring direction opens its public advertisements. The goal
 * opens the world map on its vacancies where demand was measured
 * (`demandMapHref`).
 */

import {
  importedJobsHref,
  type CompassNextStep,
  type CompassRecommendation,
  type LearningCompass,
} from "@/lib/learning/learning-compass-model";
import { demandMapHref, type CareerProfession, type CareerUniverse } from "@/lib/career/career-universe-model";
import { LOG_WORK_HREF } from "@/lib/home/opportunity-focus";

export type FutureGoal =
  | {
      readonly kind: "profession";
      readonly profession: CareerProfession;
      /** Other declared professions (catalogue slugs), in the person's order. */
      readonly alsoDeclared: readonly string[];
      /** The map on the goal's public vacancies; null without measured demand. */
      readonly mapHref: string | null;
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
  /** The Learning Compass's next steps, in its order — all of them for a
   *  person on the student path, without the learner-worded ones otherwise.
   *  Without a compass reading and without a goal: the one step that sets a
   *  goal. */
  readonly steps: readonly CompassNextStep[];
  /** The Learning Compass's recommendations, exactly as it derives them. */
  readonly recommendations: readonly CompassRecommendation[];
  /** This view's own doors — see the module header. */
  readonly actions: readonly FutureAction[];
}

export const MAX_POTENTIAL_ACTIONS = 3;

/**
 * The compass steps whose wording addresses a learner ("where you are
 * studying", "your first practice or learning entry"). The compass itself is
 * shown only on the student path; a person outside it never reads these on
 * the direction tab. The journal stays one tap away there through the
 * neighbouring-professions block's own door.
 */
export const STUDENT_WORDED_STEPS: ReadonlySet<CompassNextStep> = new Set<CompassNextStep>([
  "add_current_education",
  "log_first_entry",
]);

/**
 * Pure. Either reading may be `null` (its read failed); the view is then built
 * from what was read, never invented. `onStudentPath` is the compass read's
 * own `student` flag (`isStudentPath`) — the condition the profile overview
 * shows the Learning Compass on.
 */
export function buildFutureCommand(input: {
  readonly compass: LearningCompass | null;
  readonly universe: CareerUniverse | null;
  readonly onStudentPath: boolean;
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
        mapHref: demandMapHref(primaryView),
      }
    : { kind: "none" };

  const steps: readonly CompassNextStep[] = compass
    ? input.onStudentPath
      ? compass.nextSteps
      : compass.nextSteps.filter((step) => !STUDENT_WORDED_STEPS.has(step))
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
      actions.push({ kind: "evidence", skillSlug: m.slug, href: LOG_WORK_HREF });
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
