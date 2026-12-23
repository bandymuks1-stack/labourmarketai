import "server-only";

import { revalidatePath } from "next/cache";

import { createClient } from "@/lib/supabase/server";
import { isValidTimeZone } from "@/lib/time/local-day";

export type TimesheetScheduleInput = {
  readonly organizationId: string;
  readonly definitionId: string;
  readonly enabled: boolean;
  readonly frequency: string;
  readonly localTime: string;
  readonly timeZone: string;
  readonly weekday: number;
};

export type TimesheetScheduleSaveResult =
  | "saved"
  | "invalid"
  | "not_authorized"
  | "no_template"
  /** The database refused: nothing was saved. */
  | "error"
  /** No answer came back: it is not known whether it was saved. */
  | "unconfirmed";

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The ONE write of a person's own report schedule. The timesheets form and the
 * conversation's card both save through it. Self-only: there is no actor
 * parameter, and SQL re-checks the actor, membership and published template.
 */
export async function saveTimesheetSchedule(
  input: TimesheetScheduleInput,
): Promise<TimesheetScheduleSaveResult> {
  const { organizationId, definitionId, enabled, frequency, localTime } = input;
  const { timeZone, weekday } = input;
  if (
    !UUID.test(organizationId) ||
    (enabled &&
      (!UUID.test(definitionId) ||
        !["daily", "weekly", "monthly"].includes(frequency) ||
        !/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(localTime) ||
        !isValidTimeZone(timeZone) ||
        !Number.isInteger(weekday) ||
        weekday < 1 ||
        weekday > 7))
  )
    return "invalid";
  const client = await createClient();
  const {
    data: { user },
  } = await client.auth.getUser();
  if (!user) return "not_authorized";
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (client as any).rpc(
    "save_timesheet_schedule_v1",
    {
      p_organization_id: organizationId,
      p_definition_id: enabled ? definitionId : null,
      p_frequency: frequency,
      p_local_time: localTime,
      p_time_zone: timeZone,
      p_weekday: enabled ? weekday : 1,
      p_enabled: enabled,
    },
  );
  // A database refusal carries its code; a lost connection carries none.
  if (error) return error.code ? "error" : "unconfirmed";
  if (data !== "saved")
    return data === "no_template" || data === "invalid"
      ? data
      : "not_authorized";
  revalidatePath("/", "layout");
  return "saved";
}
