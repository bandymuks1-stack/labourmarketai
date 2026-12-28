import { isUuid } from "@/lib/journal/counterparty-review-model";
import { isIsoDay } from "@/lib/journal/journal-calendar";

export const SUBJECT_HISTORY_PAGE_SIZE = 100;

export type SubjectHistoryPosition = { readonly activityDate: string | null; readonly id: string };

export function parseSubjectHistoryPosition(value: unknown): SubjectHistoryPosition | null {
  if (typeof value !== "string" || value.length > 47) return null;
  const [day, id, extra] = value.split(".");
  if (extra !== undefined || !isUuid(id) || (day !== "period" && !isIsoDay(day))) return null;
  return { activityDate: day === "period" ? null : day, id };
}

export function subjectHistoryHref(position: SubjectHistoryPosition): string {
  return `/dashboard/profile?historyAfter=${position.activityDate ?? "period"}.${position.id}#organization-history`;
}
