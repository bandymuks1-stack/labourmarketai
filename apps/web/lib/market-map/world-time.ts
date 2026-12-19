/**
 * WORLD TIME — the pure time dimension of the one world map (vision chapter
 * VI, "esama ir būsima būsena"). No IO, no React: the read hands in the dates a
 * record STATES, the viewer's own calendar day comes from `viewerWorkToday`,
 * and this module only compares them.
 *
 *   past     the stated end is before today, or the record itself says it is
 *            finished and states at least one date;
 *   planned  the stated start is after today;
 *   now      it has started, has not ended, and the record does not say the
 *            work is stopped or not yet begun (a paused or draft project);
 *   undated  the time is not known: the dates needed to say any of that are
 *            missing, or they say "now" while the record says no work is going
 *            on. Such an object is counted and can be opened on its own, never
 *            dropped or guessed. An end still ahead with no start belongs here
 *            too: it may be running or not yet begun, and the record does not
 *            say which.
 *
 * A month asks "was this going on then": an open-ended record is claimed up to
 * today and no further.
 *
 * ONE DAY BASIS. "Today" is the viewer's own calendar day, so an instant (an
 * assignment's `assigned_at`) is read as the day it fell on for the viewer.
 * Date-only values are calendar days and are never shifted.
 */

import { toIsoDay } from "@/lib/forecast/forecast-days";
import { isActivePlanningStatus } from "@/lib/projects/project-lifecycle-model";
import { localDayKey } from "@/lib/time/local-day";

export const WORLD_TIME_CHOICES = ["any", "past", "now", "planned", "undated"] as const;
export type WorldTimeChoice = (typeof WORLD_TIME_CHOICES)[number];
export type WorldPhase = Exclude<WorldTimeChoice, "any">;
export type WorldMonth = `${number}-${number}`;
export type WorldTime = WorldTimeChoice | WorldMonth;

/** The ONE address parameter that carries the chosen time (`?when=`). */
export const WORLD_TIME_PARAM = "when";

const MONTH_RX = /^\d{4}-(0[1-9]|1[0-2])$/;

export function isWorldMonth(value: unknown): value is WorldMonth {
  return typeof value === "string" && MONTH_RX.test(value);
}

/** Validate a time from the address or the browser; `null` = not a time. */
export function parseWorldTime(value: unknown): WorldTime | null {
  if (isWorldMonth(value)) return value;
  return WORLD_TIME_CHOICES.find((c) => c === value) ?? null;
}

/** What a record states about its time. Days are `YYYY-MM-DD`, `null` = not stated. */
export interface WorldPeriod {
  readonly start: string | null;
  readonly end: string | null;
  /** The record itself says it is over (a completed project, an ended job). */
  readonly finished?: boolean;
  /** The record itself says no work is going on (a draft or paused project):
   *  its dates stand, and it is never "now". */
  readonly notRunning?: boolean;
}

export const UNDATED_PERIOD: WorldPeriod = Object.freeze({ start: null, end: null });

export function worldPeriod(
  start: string | null | undefined,
  end: string | null | undefined,
  finished = false,
  notRunning = false,
): WorldPeriod {
  return {
    start: toIsoDay(start),
    end: toIsoDay(end),
    ...(finished ? { finished: true } : notRunning ? { notRunning: true } : {}),
  };
}

/**
 * A project's period. Only a live project is work in progress — the one
 * mapping the planning layer uses (`isActivePlanningStatus`). A completed one
 * is over; a draft, a paused one, or a project whose status could not be read
 * keeps its dates and is never "now".
 */
export function projectPeriod(
  start: string | null | undefined,
  end: string | null | undefined,
  status: string | null | undefined,
): WorldPeriod {
  return worldPeriod(start, end, status === "completed", !isActivePlanningStatus(status));
}

/**
 * The calendar day a stored value falls on for the viewer. A date-only value is
 * that day; an instant is the day it was in the viewer's zone (`null` = zone
 * not known: UTC, the same basis `viewerWorkToday` then gives "today" in).
 */
export function viewerDay(value: string | null | undefined, timeZone: string | null = null): string | null {
  if (typeof value !== "string") return null;
  const day = toIsoDay(value);
  if (!day || value.length <= 10) return day;
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? day : localDayKey(at, timeZone ?? "UTC");
}

/** The period of a need: the dates of its stated `structured_v2.time`. */
export function demandPeriod(time: unknown): WorldPeriod {
  if (!time || typeof time !== "object") return UNDATED_PERIOD;
  const t = time as Record<string, unknown>;
  const day = (v: unknown) => (typeof v === "string" ? v : null);
  return worldPeriod(day(t.start_earliest) ?? day(t.start_latest), day(t.end_date));
}

/**
 * A person's time on a project they are assigned to: from the later of the
 * project's start and the assignment, to the assignment's own end (else the
 * project's). Joining in June does not put them there in January.
 */
export function assignmentPeriod(
  project: WorldPeriod,
  assignment: { readonly assignedAt: string | null; readonly endedAt: string | null; readonly ended: boolean },
  /** The viewer's zone: `assigned_at` and `ended_at` are instants. */
  timeZone: string | null = null,
): WorldPeriod {
  const assigned = viewerDay(assignment.assignedAt, timeZone);
  const start = assigned && project.start ? (assigned > project.start ? assigned : project.start) : (assigned ?? project.start);
  const left = assignment.ended ? viewerDay(assignment.endedAt, timeZone) : null;
  // An ended assignment with no recorded end never borrows the project's.
  const end = assignment.ended ? left : project.end;
  return worldPeriod(start, end, assignment.ended || project.finished === true, project.notRunning === true);
}

export function phaseOf(period: WorldPeriod, today: string): WorldPhase {
  const { start, end } = period;
  if (!start && !end) return "undated";
  if (period.finished || (end !== null && end < today)) return "past";
  if (!start) return "undated";
  if (start > today) return "planned";
  // The dates say "now"; a record that says no work is going on does not.
  return period.notRunning ? "undated" : "now";
}

/** First and last month the record can be claimed for; `null` = undated. */
function monthSpan(period: WorldPeriod, today: string): { from: string; to: string } | null {
  const { start, end } = period;
  if (!start && !end) return null;
  // Only an end is stated: that month is all that is known.
  const from = start ?? (end as string);
  // Open-ended and running: claimed up to today. Over or not running: only
  // where it began.
  const openEnd = !period.finished && !period.notRunning && from < today ? today : from;
  // Finished ahead of its stated end: the months still to come never happened.
  const to = end ? (period.finished && end > today ? today : end) : openEnd;
  return { from: from.slice(0, 7), to: (to < from ? from : to).slice(0, 7) };
}

export function matchesWorldTime(period: WorldPeriod, time: WorldTime, today: string): boolean {
  if (time === "any") return true;
  if (!isWorldMonth(time)) return phaseOf(period, today) === time;
  const span = monthSpan(period, today);
  return span !== null && span.from <= time && time <= span.to;
}

/**
 * Months offered at once: the ones nearest today. One long open-ended record,
 * or one mistyped year, cannot turn the list into hundreds of rows; an older
 * month is still reached through "past" and the dates each record shows.
 */
export const WORLD_MONTHS_OFFERED = 60;

const monthIndex = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1;
const monthOf = (i: number) =>
  `${String(Math.floor(i / 12)).padStart(4, "0")}-${String((i % 12) + 1).padStart(2, "0")}` as WorldMonth;

/**
 * Can the time layer be set to this month at all? Only a month inside the
 * span it offers around today: an address or a sentence naming year 9999 (or
 * 1950) is not a time the map has a choice for.
 */
export function isOfferableWorldMonth(month: unknown, today: string): month is WorldMonth {
  return isWorldMonth(month) && Math.abs(monthIndex(month) - monthIndex(today)) < WORLD_MONTHS_OFFERED;
}

/** The months these records cover that lie nearest today, newest first. */
export function monthsCovered(periods: readonly WorldPeriod[], today: string): WorldMonth[] {
  const now = monthIndex(today);
  const out = new Set<number>();
  for (const p of periods) {
    const span = monthSpan(p, today);
    if (!span) continue;
    const from = monthIndex(span.from);
    const to = monthIndex(span.to);
    // Of one record, only its months nearest today can make the list.
    const near = Math.min(Math.max(now, from), to);
    const first = Math.max(from, near - WORLD_MONTHS_OFFERED + 1);
    const last = Math.min(to, near + WORLD_MONTHS_OFFERED - 1);
    for (let i = first; i <= last; i += 1) out.add(i);
  }
  return [...out]
    .sort((a, b) => Math.abs(a - now) - Math.abs(b - now) || b - a)
    .slice(0, WORLD_MONTHS_OFFERED)
    .sort((a, b) => b - a)
    .map(monthOf);
}
