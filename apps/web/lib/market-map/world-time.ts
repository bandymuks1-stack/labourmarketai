/**
 * WORLD TIME — the pure time dimension of the one world map (vision chapter
 * VI, "esama ir būsima būsena"). No IO, no React: the read hands in the dates a
 * record STATES, the viewer's own calendar day comes from `viewerWorkToday`,
 * and this module only compares them.
 *
 *   past     the stated end is before today, or the record itself says it is
 *            finished and states at least one date;
 *   planned  the stated start is after today;
 *   now      it has started and has not ended;
 *   undated  the dates needed to say any of that are missing. Such an object is
 *            counted and can be opened on its own, never dropped or guessed.
 *            An end still ahead with no start belongs here too: it may be
 *            running or not yet begun, and the record does not say which.
 *
 * A month asks "was this going on then": an open-ended record is claimed up to
 * today and no further.
 */

import { toIsoDay } from "@/lib/forecast/forecast-days";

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
}

export const UNDATED_PERIOD: WorldPeriod = Object.freeze({ start: null, end: null });

export function worldPeriod(
  start: string | null | undefined,
  end: string | null | undefined,
  finished = false,
): WorldPeriod {
  return { start: toIsoDay(start), end: toIsoDay(end), ...(finished ? { finished: true } : {}) };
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
): WorldPeriod {
  const assigned = toIsoDay(assignment.assignedAt);
  const start = assigned && project.start ? (assigned > project.start ? assigned : project.start) : (assigned ?? project.start);
  const left = assignment.ended ? toIsoDay(assignment.endedAt) : null;
  // An ended assignment with no recorded end never borrows the project's.
  const end = assignment.ended ? left : project.end;
  return worldPeriod(start, end, assignment.ended || project.finished === true);
}

export function phaseOf(period: WorldPeriod, today: string): WorldPhase {
  const { start, end } = period;
  if (!start && !end) return "undated";
  if (period.finished || (end !== null && end < today)) return "past";
  if (!start) return "undated";
  return start > today ? "planned" : "now";
}

/** First and last month the record can be claimed for; `null` = undated. */
function monthSpan(period: WorldPeriod, today: string): { from: string; to: string } | null {
  const { start, end } = period;
  if (!start && !end) return null;
  // Only an end is stated: that month is all that is known.
  const from = start ?? (end as string);
  const openEnd = !period.finished && from < today ? today : from;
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

/** Months listed per record, newest kept: one mistyped year cannot flood the list. */
const MONTHS_PER_RECORD = 600;

/** Every month at least one of these records covers, newest first. */
export function monthsCovered(periods: readonly WorldPeriod[], today: string): WorldMonth[] {
  const out = new Set<WorldMonth>();
  for (const p of periods) {
    const span = monthSpan(p, today);
    if (!span) continue;
    const index = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1;
    const last = index(span.to);
    for (let i = last; i >= index(span.from) && i > last - MONTHS_PER_RECORD; i -= 1) {
      out.add(`${String(Math.floor(i / 12)).padStart(4, "0")}-${String((i % 12) + 1).padStart(2, "0")}` as WorldMonth);
    }
  }
  return [...out].sort().reverse();
}
