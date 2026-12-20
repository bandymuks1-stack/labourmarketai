"use client";

import { useEffect } from "react";

import {
  timesheetLatestPeriodEnd,
  timesheetPeriodDays,
  timesheetPeriodOverlaps,
} from "@/lib/timesheets/timesheets-model";

/**
 * The timesheet create form's date rule, enforced IN the inputs instead of a
 * sentence under them (owner rule 2026-12-20): the end field can only take a
 * day from the start to the 31st inclusive day, and a period that overlaps one
 * of the person's own timesheets for the chosen organization is refused on
 * submit with the same words the server would answer with. The server action
 * and `create_timesheet_v1` still decide; this only refuses early.
 *
 * Renders nothing: it wires the three controls the form already owns, by id,
 * so the form keeps working without JavaScript.
 */
export function TimesheetPeriodLimits({
  orgFieldId,
  startFieldId,
  endFieldId,
  existing,
  messages,
}: {
  orgFieldId: string;
  startFieldId: string;
  endFieldId: string;
  existing: readonly { organizationId: string; periodStart: string; periodEnd: string }[];
  messages: { overlap: string; invalidPeriod: string };
}) {
  useEffect(() => {
    const org = document.getElementById(orgFieldId) as HTMLSelectElement | null;
    const start = document.getElementById(startFieldId) as HTMLInputElement | null;
    const end = document.getElementById(endFieldId) as HTMLInputElement | null;
    if (!org || !start || !end) return;

    const apply = () => {
      end.min = start.value;
      end.max = timesheetLatestPeriodEnd(start.value) ?? "";
      start.max = end.value;
      let message = "";
      if (start.value && end.value) {
        if (timesheetPeriodDays(start.value, end.value) === null) message = messages.invalidPeriod;
        else if (timesheetPeriodOverlaps(existing, org.value, start.value, end.value)) {
          message = messages.overlap;
        }
      }
      end.setCustomValidity(message);
    };

    apply();
    const controls = [org, start, end];
    for (const c of controls) c.addEventListener("input", apply);
    for (const c of controls) c.addEventListener("change", apply);
    return () => {
      for (const c of controls) c.removeEventListener("input", apply);
      for (const c of controls) c.removeEventListener("change", apply);
    };
  }, [orgFieldId, startFieldId, endFieldId, existing, messages]);

  return null;
}
