"use server";

import "server-only";
import { redirect } from "next/navigation";
import { timesheetNoticeHref } from "@/lib/planning/timesheets-navigation";
import { saveTimesheetSchedule } from "@/lib/timesheets/timesheet-schedule-core";

/** The timesheets page's form door to the one schedule write. */
export async function saveTimesheetScheduleAction(
  form: FormData,
): Promise<never> {
  const rawLocale = String(form.get("locale") ?? "lt");
  const locale = /^[a-z]{2}$/.test(rawLocale) ? rawLocale : "lt";
  const result = await saveTimesheetSchedule({
    organizationId: String(form.get("organizationId") ?? ""),
    definitionId: String(form.get("definitionId") ?? ""),
    enabled: form.get("enabled") === "true",
    frequency: String(form.get("frequency") ?? ""),
    localTime: String(form.get("localTime") ?? ""),
    timeZone: String(form.get("timeZone") ?? ""),
    weekday: Number(form.get("weekday")),
  });
  return redirect(
    "/" +
      locale +
      timesheetNoticeHref(result === "saved" ? "schedule_saved" : result, form),
  );
}
