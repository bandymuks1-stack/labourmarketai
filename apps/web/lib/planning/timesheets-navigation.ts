import { isPlanningSourceType, isPlanningView, parseIsoDay } from "@/lib/planning/planning-model";
import type { TimesheetNotice } from "@/lib/timesheets/timesheets-model";
import { WORKSPACE_PARAM, normalizeWorkspaceParam } from "@/lib/navigation/workspace-href";

export const PLANNING_PATH = "/dashboard/planning";
export const TIMESHEETS_PATH = PLANNING_PATH + "?section=timesheets";

/**
 * The scoped calendar a timesheets view returns to (PR #4014 round 14). The
 * timesheets are the PERSON's, across every organization, so their URL never
 * carries `org` (round 13); the calendar they were opened from keeps its own
 * scope in this separate return param, which only the way BACK turns into
 * `org` (`calendarReturnHref`) — where the calendar's own gate compares it.
 */
export const CALENDAR_ORG_PARAM = "calendarOrg";

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One organization id (a UUID, the one parse); anything else → null. */
function calendarOrgOf(raw: unknown): string | null {
  const value = normalizeWorkspaceParam(raw);
  return value && UUID_SHAPE.test(value) ? value : null;
}

export function planningOriginParams({ view, date, source, org, calendarOrg }: {
  view?: unknown;
  date?: unknown;
  source?: unknown;
  /** The calendar's own `org` (the calendar view). */
  org?: unknown;
  /** The return scope already carried (the timesheets view). */
  calendarOrg?: unknown;
}): URLSearchParams {
  const query = new URLSearchParams();
  if (typeof view === "string" && isPlanningView(view)) query.set("view", view);
  const day = typeof date === "string" ? parseIsoDay(date) : null;
  if (day) query.set("date", day);
  if (typeof source === "string" && isPlanningSourceType(source)) query.set("source", source);
  const scope = calendarOrgOf(calendarOrg) ?? calendarOrgOf(org);
  if (scope) query.set(CALENDAR_ORG_PARAM, scope);
  return query;
}

/** The calendar a timesheets view returns to: its view, date and source, and
 *  its organization scope as `org` again (the calendar's gate compares it). */
export function calendarReturnHref(origin: URLSearchParams): string {
  const query = new URLSearchParams(origin);
  const scope = calendarOrgOf(query.get(CALENDAR_ORG_PARAM));
  query.delete(CALENDAR_ORG_PARAM);
  if (scope) query.set(WORKSPACE_PARAM, scope);
  const qs = query.toString();
  return qs ? PLANNING_PATH + "?" + qs : PLANNING_PATH;
}

/** Preserve a fixed calendar destination through an ordinary native form post. */
export function timesheetNoticeHref(notice: TimesheetNotice, form: FormData): string {
  const raw = form.get("calendarOrigin");
  const input = new URLSearchParams(typeof raw === "string" && raw.length <= 200 ? raw : "");
  const query = new URLSearchParams({ ts: notice });
  for (const [key, value] of planningOriginParams({
    view: input.get("view"), date: input.get("date"), source: input.get("source"),
    calendarOrg: input.get(CALENDAR_ORG_PARAM),
  })) query.set(key, value);
  return PLANNING_PATH + "?" + query + "#timesheets";
}
