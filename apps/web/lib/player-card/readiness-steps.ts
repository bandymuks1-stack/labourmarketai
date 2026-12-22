import type {
  ReadinessPillarKey,
  WorkerReadiness,
} from "@/lib/player-card/readiness";
import { WORK_CARD_EDITOR_ID } from "@/lib/worker/work-card-anchor";

/**
 * Readiness → next steps (full-completion train PR 2).
 *
 * Turns each UNMET readiness signal into ONE concrete, honest next action the
 * worker can take to improve it. No fake verification, no auto-confirm — every
 * step is a real route the worker controls. The order follows the readiness
 * pillars so the most foundational gap is surfaced first.
 *
 * Pure, deterministic, no DB, no external references.
 */

export type ReadinessStep = {
  pillar: ReadinessPillarKey;
  /** Real in-app route the step points at. */
  href: string;
  /** i18n key (under playerCard.readinessSteps) for the action label. */
  labelKey: string;
};

const STEP_BY_PILLAR: Record<ReadinessPillarKey, { href: string; labelKey: string }> = {
  profession: { href: "/dashboard/profile#profile-edit", labelKey: "profession" },
  availability: { href: `/dashboard/profile#${WORK_CARD_EDITOR_ID}`, labelKey: "availability" },
  skills: { href: "/dashboard/profile#capabilities", labelKey: "skills" },
  journal: { href: "/dashboard/journal", labelKey: "journal" },
  evidence: { href: "/dashboard/journal", labelKey: "evidence" },
  workCard: { href: `/dashboard/profile#${WORK_CARD_EDITOR_ID}`, labelKey: "workCard" },
};

/** The ordered next steps for every readiness signal NOT yet met. */
export function readinessNextSteps(readiness: WorkerReadiness): ReadinessStep[] {
  return readiness.pillars
    // An unknown pillar (its read did not answer) is not a step to take.
    .filter((p) => !p.met && !p.unknown)
    .map((p) => ({
      pillar: p.key,
      href: STEP_BY_PILLAR[p.key].href,
      labelKey: STEP_BY_PILLAR[p.key].labelKey,
    }));
}

/** The single most important next step (or null when no KNOWN step is left —
 *  which is not "fully ready" while a pillar is unknown). */
export function primaryReadinessStep(readiness: WorkerReadiness): ReadinessStep | null {
  return readinessNextSteps(readiness)[0] ?? null;
}
