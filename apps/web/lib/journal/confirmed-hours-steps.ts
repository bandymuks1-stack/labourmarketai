import { CONFIRMED_HOURS_MARKS } from "@/lib/journal/work-milestones";

/**
 * THE STEPS OF CONFIRMED HOURS — one list for the whole product (decision 0035).
 * Pure: no IO, no clock, no i18n.
 *
 * A step is a plain amount of work that ANOTHER party confirmed. It is named
 * by its figure and nothing else: no level name, no colour of worth. Whoever
 * states a step of confirmed hours (a division of one kind of work, a mark in
 * the achievements) reads this list, so two surfaces can never disagree about
 * where a step lies.
 *
 * A step belongs to ONE thing that was measured: one kind of work, one
 * person's ledger, one team's work in one kind of work. This module never
 * adds figures of different kinds of work together; the caller passes the one
 * figure it measured.
 */

/** The ONE list: the achievements' marks (FN-2.8). Divisions read the same steps. */
export const CONFIRMED_HOURS_STEPS: readonly number[] = CONFIRMED_HOURS_MARKS;
export type ConfirmedHoursStep = number;

export type ConfirmedHoursStanding = {
  /** The highest step the figure has reached; null = none yet. */
  readonly step: ConfirmedHoursStep | null;
  /** The step after it; null = the last step is reached. */
  readonly nextStep: ConfirmedHoursStep | null;
  /** Confirmed hours still missing to `nextStep`; null when there is none. */
  readonly hoursToNextStep: number | null;
};

const round2 = (n: number): number => Math.round(n * 100) / 100;

/**
 * Where a figure of confirmed hours stands on the steps. `null` in (the figure
 * could not be read) is `null` out: unknown is never treated as zero.
 */
export function confirmedHoursStanding(confirmedHours: number | null | undefined): ConfirmedHoursStanding | null {
  if (confirmedHours === null || confirmedHours === undefined || !Number.isFinite(confirmedHours)) return null;
  const hours = Math.max(0, confirmedHours);
  let step: ConfirmedHoursStep | null = null;
  let nextStep: ConfirmedHoursStep | null = null;
  for (const s of CONFIRMED_HOURS_STEPS) {
    if (hours >= s) step = s;
    else {
      nextStep = s;
      break;
    }
  }
  return { step, nextStep, hoursToNextStep: nextStep === null ? null : round2(nextStep - hours) };
}
