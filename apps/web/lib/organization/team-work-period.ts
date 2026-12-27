/**
 * THE PERIOD A MANAGER PICKS FOR THE TEAM'S WORK — pure, from the URL.
 *
 * Four choices, each an explicit inclusive window of UTC calendar days that
 * is handed to THE one work-intelligence reader as its `focusRange`:
 *
 *   month         the current calendar month, up to today
 *   last-month    the previous calendar month, whole
 *   three-months  the current month and the two before it, up to today
 *   custom        the two days the manager typed (`from`, `to`)
 *
 * A custom window that is not two real calendar days with `from <= to` is
 * NOT repaired into another window: `range` is then `null` and the screen
 * shows the date fields and no figure (a window nobody asked for would be an
 * invented answer). An unknown `period` word reads as `month`.
 */
import type { WorkRange } from "@/lib/journal/work-intelligence";

export const TEAM_WORK_PERIODS = ["month", "last-month", "three-months", "custom"] as const;
export type TeamWorkPeriodKey = (typeof TEAM_WORK_PERIODS)[number];

export type TeamWorkPeriod = {
  readonly key: TeamWorkPeriodKey;
  /** `null` only for `custom` without two valid days. */
  readonly range: WorkRange | null;
};

const DAY_RX = /^\d{4}-\d{2}-\d{2}$/;

/** A real calendar day ("2026-02-31" is not one), or null. */
export function calendarDay(value: unknown): string | null {
  if (typeof value !== "string" || !DAY_RX.test(value)) return null;
  const d = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value ? value : null;
}

const iso = (y: number, monthIndex: number, day: number): string =>
  new Date(Date.UTC(y, monthIndex, day)).toISOString().slice(0, 10);

export function isTeamWorkPeriodKey(value: unknown): value is TeamWorkPeriodKey {
  return typeof value === "string" && (TEAM_WORK_PERIODS as readonly string[]).includes(value);
}

export function resolveTeamWorkPeriod(
  raw: { readonly period?: unknown; readonly from?: unknown; readonly to?: unknown },
  todayIso: string,
): TeamWorkPeriod {
  const today = calendarDay(todayIso.slice(0, 10));
  const key: TeamWorkPeriodKey = isTeamWorkPeriodKey(raw.period) ? raw.period : "month";
  if (key === "custom") {
    const from = calendarDay(raw.from);
    const to = calendarDay(raw.to);
    return { key, range: from && to && from <= to ? { startIso: from, endIso: to } : null };
  }
  // No readable "today" names no window: nothing is guessed from the clock here.
  if (!today) return { key, range: null };
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7)) - 1;
  if (key === "last-month") return { key, range: { startIso: iso(y, m - 1, 1), endIso: iso(y, m, 0) } };
  if (key === "three-months") return { key, range: { startIso: iso(y, m - 2, 1), endIso: today } };
  return { key, range: { startIso: iso(y, m, 1), endIso: today } };
}
