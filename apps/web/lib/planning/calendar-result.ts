"use server";

import "server-only";

import { getLocale, getTranslations } from "next-intl/server";

import { getPlanning, type PlanningSources } from "@/lib/planning/planning";
import {
  PLANNING_WINDOW_DAYS,
  addDays,
  buildAgenda,
  planningEventOnDay,
  conflictItemIds,
  detectConflicts,
  itemsForDay,
  startOfWeekMonday,
  visibleRange,
} from "@/lib/planning/planning-model";
import { buildWorkRhythm, compactHours } from "@/lib/planning/work-rhythm";
import { viewerWorkToday } from "@/lib/time/viewer-day";
import { dateLocale } from "@/lib/time/display";

/**
 * THE CALENDAR RESULT (W3 — the panel presentation of the Time Engine).
 *
 * "Parodyk mano kalendorių" already had a SENTENCE (`loadContextBrief` renders
 * the agenda into the chat thread) and a FULL SCREEN (`/dashboard/planning`).
 * What it did not have was the panel presentation — `ResultBody` had no
 * `calendar` case, so the `?result=calendar` deep link fell through to the
 * honest "pending" line. This loader is that missing presentation's read.
 *
 * ONE CALCULATION, TWO PRESENTATIONS. This module reads the SAME canonical
 * projection the planning page and the chat sentence read — `getPlanning` →
 * `buildAgenda` — and builds NO view of its own, reads NO table of its own,
 * and adds NO second truth store. The anti-second-calendar rule survives by
 * construction: everything below is a bounded re-shaping of the same items.
 *
 * Honesty contract (same as the chat sentence):
 *   - every line is a real record from the caller's own RLS-scoped sources;
 *   - an empty window says so — never invented items;
 *   - REAL conflicts are marked on the item and counted;
 *   - sources that could not be read are NAMED (`degraded`), so a partial
 *     answer can never present itself as a complete one.
 *
 * All copy is resolved server-side (like `agenda-summary.ts`) so the client
 * component renders plain strings and stays presentation-only.
 */

/** The panel shows at most this many day groups… */
const PANEL_DAY_LIMIT = 7;
/** …and at most this many items per day. Bounded output, honest "+n". */
const PANEL_ITEMS_PER_DAY = 4;

export interface CalendarResultItem {
  /** Stable id from the projection (`${sourceType}:${sourceId}`). */
  readonly id: string;
  /** "Source: name (status)" — localized server-side. */
  readonly text: string;
  /** Where the calendar itself opens this item. */
  readonly href: string;
  /** This item participates in a REAL overlap conflict. */
  readonly conflict: boolean;
}

export interface CalendarResultDay {
  /** "YYYY-MM-DD" (UTC). */
  readonly day: string;
  /** Localized short label (e.g. "08-04, pr."). */
  readonly dayLabel: string;
  readonly isToday: boolean;
  readonly items: readonly CalendarResultItem[];
  /** Items beyond the per-day bound — shown as an honest "+n". */
  readonly moreCount: number;
}

export type CalendarResultView =
  | { readonly kind: "blocked" }
  | {
      readonly kind: "ready";
      readonly windowDays: number;
      readonly days: readonly CalendarResultDay[];
      /** Day groups beyond the panel bound. */
      readonly hiddenDayCount: number;
      readonly conflictCount: number;
      readonly undatedCount: number;
      readonly laterCount: number;
      /** Localized nouns of sources whose read ERRORED — the partial marker. */
      readonly degraded: readonly string[];
      /**
       * THIS WEEK'S WORK RHYTHM (premium chat, 2026-09-29) — the same
       * `buildWorkRhythm` the calendar week draws, over the same planning
       * read: Monday–Sunday, recorded time per day and whether someone other
       * than the worker confirmed it. Already formatted; the panel draws it.
       */
      readonly week: CalendarResultWeek;
    };

export interface CalendarResultWeek {
  readonly totalLabel: string | null;
  readonly days: readonly {
    readonly day: string;
    readonly weekday: string;
    readonly minutes: number;
    readonly hoursLabel: string | null;
    readonly confirmed: "all" | "partial" | "none" | "unknown";
    readonly isToday: boolean;
    readonly isFuture: boolean;
  }[];
  /** The longest day in view, for bar heights (never below 8 h). */
  readonly scaleMinutes: number;
}

/** Failed sources and incomplete stay reads (not an owner-gated absence — an
 *  unapplied migration is an honest 0, not a failed read). */
function degradedSourceKeys(sources: PlanningSources): string[] {
  return (Object.keys(sources) as Array<keyof PlanningSources>).filter(
    (k) => sources[k].status === "error" || (k === "stay" && sources[k].mayBeCut === true),
  );
}

export async function loadCalendarResult(): Promise<CalendarResultView> {
  const locale = await getLocale();
  const todayIso = (await viewerWorkToday()).todayIso;
  const range = visibleRange("agenda", todayIso);
  // ONE read, widened back to this week's Monday so the rhythm strip sees
  // the days already worked. The agenda below is built from exactly the
  // items it saw before (see `agendaItems`), so its answer is unchanged.
  const weekStart = startOfWeekMonday(todayIso);
  const planning = await getPlanning({
    rangeStart: weekStart < range.start ? weekStart : range.start,
    rangeEnd: range.end,
  });
  if (planning.status !== "ok") return { kind: "blocked" };

  const [tPlanning, tAll] = await Promise.all([
    getTranslations({ locale, namespace: "planning" }),
    getTranslations({ locale }),
  ]);

  const agendaItems = planning.items.filter(
    (it) => it.startDate === null || (it.endDate ?? it.startDate) >= range.start,
  );
  const agenda = buildAgenda(agendaItems, new Date(`${todayIso}T00:00:00Z`), PLANNING_WINDOW_DAYS);

  const rhythm = buildWorkRhythm({
    days: [...Array(7).keys()].map((i) => {
      const day = addDays(weekStart, i);
      return { day, items: itemsForDay(planning.items, day) };
    }),
    todayIso,
    confirmedIds: planning.journalConfirmedIds,
    conflictIds: conflictItemIds(detectConflicts(planning.items)),
  });
  const weekdayFmt = new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" });
  const durLabel = (m: number) =>
    `${compactHours(m, locale)} ${tPlanning("rhythm.hoursUnit")}`;
  const week: CalendarResultWeek = {
    totalLabel: rhythm.recordedMinutes > 0 ? durLabel(rhythm.recordedMinutes) : null,
    scaleMinutes: Math.max(rhythm.maxDayMinutes, 8 * 60),
    days: rhythm.days.map((d) => ({
      day: d.day,
      weekday: weekdayFmt.format(new Date(`${d.day}T00:00:00Z`)).slice(0, 2),
      minutes: d.recordedMinutes,
      hoursLabel: d.recordedMinutes > 0 ? compactHours(d.recordedMinutes, locale) : null,
      confirmed: d.confirmation,
      isToday: d.isToday,
      isFuture: d.isFuture,
    })),
  };

  const dayFmt = new Intl.DateTimeFormat(dateLocale(locale), {
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    timeZone: "UTC",
  });

  const days: CalendarResultDay[] = agenda.days
    .slice(0, PANEL_DAY_LIMIT)
    .map((group) => ({
      day: group.day,
      dayLabel: dayFmt.format(new Date(`${group.day}T00:00:00Z`)),
      isToday: group.isToday,
      items: group.items.slice(0, PANEL_ITEMS_PER_DAY).map((entry) => {
        const item = planningEventOnDay(entry, group.day);
        const source = tPlanning(item.sourceKey);
        const name = item.label ?? tPlanning(`fallback.${item.sourceType}`);
        const status = tAll(item.statusKey);
        return {
          id: item.id,
          href: item.href,
          text: `${source}: ${name} (${status})`,
          conflict: agenda.conflictIds.has(item.id),
        };
      }),
      moreCount: Math.max(0, group.items.length - PANEL_ITEMS_PER_DAY),
    }));

  return {
    kind: "ready",
    windowDays: PLANNING_WINDOW_DAYS,
    days,
    hiddenDayCount: Math.max(0, agenda.days.length - PANEL_DAY_LIMIT),
    conflictCount: agenda.conflicts.length,
    undatedCount: agenda.undated.length,
    laterCount: agenda.later.length,
    degraded: degradedSourceKeys(planning.sources).map((k) =>
      tPlanning(`source.${k}`),
    ),
    week,
  };
}
