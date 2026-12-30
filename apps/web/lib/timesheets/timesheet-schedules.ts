import "server-only";

import { createClient } from "@/lib/supabase/server";
import { lastSubmittedTimesheetId } from "./timesheets-model";

export type TimesheetSchedule = {
  id: string;
  organization_id: string;
  definition_id: string;
  frequency: "daily" | "weekly" | "monthly";
  local_time: string;
  time_zone: string;
  weekday: number;
  enabled: boolean;
  next_run_at: string;
  last_outcome: string | null;
  last_run_at: string | null;
  last_timesheet_id: string | null;
};
export type TimesheetScheduleTemplate = {
  id: string;
  organization_id: string;
  name: string;
};

/** Own opt-ins and existing published templates; the request-scoped client keeps RLS. */
export async function getTimesheetSchedules(
  organizationIds: readonly string[],
  visibleOwnReports?: ReadonlyMap<string, string>,
) {
  const client = await createClient();
  const {
    data: { user },
  } = await client.auth.getUser();
  const olderOwnReports = new Map<string, string>();
  if (!user) return { available: false, schedules: [], templates: [], olderOwnReports };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = client as any;
  // A failed template lookup must not take the person's existing rules or
  // report links down with it. Editing still requires both complete responses.
  const [settings, templates] = await Promise.allSettled([
    db
      .from("timesheet_schedules")
      .select(
        "id,organization_id,definition_id,frequency,local_time,time_zone,weekday,enabled,next_run_at,last_outcome,last_run_at,last_timesheet_id",
      )
      .eq("profile_id", user.id)
      .order("updated_at", { ascending: false })
      .limit(100),
    organizationIds.length
      ? db
          .from("workflow_definitions")
          .select(
            "id,organization_id,name,workflow_definition_versions!inner(published_at)",
          )
          .in("organization_id", organizationIds)
          .eq("context_entity_type", "timesheet")
          .eq("is_active", true)
          .not("workflow_definition_versions.published_at", "is", null)
          .order("name")
          .limit(100)
      : Promise.resolve({ data: [], error: null }),
  ]);
  const settingsOk = settings.status === "fulfilled" && !settings.value?.error && Array.isArray(settings.value?.data);
  const templatesOk = templates.status === "fulfilled" && !templates.value?.error && Array.isArray(templates.value?.data);
  const schedules = (settingsOk ? settings.value.data : []) as TimesheetSchedule[];
  if (visibleOwnReports) {
    const ids = new Set<string>();
    const orgs = new Set<string>();
    for (const schedule of schedules) {
      const id = lastSubmittedTimesheetId(schedule);
      if (id && !visibleOwnReports.has(id)) {
        ids.add(id);
        orgs.add(schedule.organization_id);
      }
    }
    if (ids.size) {
      // The overview also lists other workers' documents for managers. Check
      // the authenticated worker explicitly under RLS, even for an admin.
      try {
        const { data, error } = await db.from("timesheets")
          .select("id,organization_id,workers!inner(profile_id)")
          .eq("workers.profile_id", user.id)
          .in("id", [...ids]).in("organization_id", [...orgs]).limit(ids.size);
        if (!error && Array.isArray(data)) {
          for (const row of data) olderOwnReports.set(row.id, row.organization_id);
        }
      } catch {
        // A failed supplementary read withholds these links only.
      }
    }
  }
  return {
    available: settingsOk && templatesOk,
    schedules,
    olderOwnReports,
    templates: (templatesOk ? templates.value.data : []) as TimesheetScheduleTemplate[],
  };
}
