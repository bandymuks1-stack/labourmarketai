import { isPlanningSourceType, isPlanningView, parseIsoDay } from "@/lib/planning/planning-model";
import type { TimesheetNotice } from "@/lib/timesheets/timesheets-model";

export const PLANNING_PATH = "/dashboard/planning";
export const TIMESHEETS_PATH = PLANNING_PATH + "?section=timesheets";

export function planningOriginParams({ view, date, source }: {
  view?: unknown;
  date?: unknown;
  source?: unknown;
}): URLSearchParams {
  const query = new URLSearchParams();
  if (typeof view === "string" && isPlanningView(view)) query.set("view", view);
  const day = typeof date === "string" ? parseIsoDay(date) : null;
  if (day) query.set("date", day);
  if (typeof source === "string" && isPlanningSourceType(source)) query.set("source", source);
  return query;
}

/** Preserve a fixed calendar destination through an ordinary native form post. */
export function timesheetNoticeHref(notice: TimesheetNotice, form: FormData): string {
  const raw = form.get("calendarOrigin");
  const input = new URLSearchParams(typeof raw === "string" && raw.length <= 100 ? raw : "");
  const query = new URLSearchParams({ ts: notice });
  for (const [key, value] of planningOriginParams({
    view: input.get("view"), date: input.get("date"), source: input.get("source"),
  })) query.set(key, value);
  return PLANNING_PATH + "?" + query + "#timesheets";
}
