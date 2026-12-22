"use client";

import { useEffect } from "react";

import { LAST_DATE } from "@/lib/time/last-date";
import {
  timesheetLatestPeriodEnd,
  timesheetPeriodDays,
  timesheetPeriodOverlaps,
} from "@/lib/timesheets/timesheets-model";

/**
 * The timesheet create form's date rule, enforced IN the inputs instead of a
 * sentence under them (owner rule 2026-12-20): the end field can only take a
 * day from the start to the 31st inclusive day (moving the start carries the
 * end along when it no longer fits), and a period that overlaps one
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
      // Only when it changes: writing a bound again empties an end half typed.
      const latest = timesheetLatestPeriodEnd(start.value) ?? LAST_DATE;
      if (end.min !== start.value) end.min = start.value;
      if (end.max !== latest) end.max = latest;
      let message = "";
      if (start.value && end.value) {
        if (timesheetPeriodDays(start.value, end.value) === null) message = messages.invalidPeriod;
        else if (timesheetPeriodOverlaps(existing, org.value, start.value, end.value)) {
          message = messages.overlap;
        }
      }
      end.setCustomValidity(message);
    };

    // Moving the start carries the end with it when the old end no longer
    // fits (before the new start, or past its 31st day). The start itself is
    // never capped by the current end: a cap would lock the picker inside the
    // default month, so a later period could only be reached by typing. It is
    // measured against the end the person chose: a start being typed passes
    // through other days ("1" on the way to December, year 2 to 2027).
    let chosenEnd = end.value;
    const chooseEnd = () => {
      chosenEnd = end.value;
    };
    const followStart = () => {
      const latest = timesheetLatestPeriodEnd(start.value);
      if (!latest) return;
      if (chosenEnd) end.value = chosenEnd;
      if (!end.value || end.value < start.value || end.value > latest) end.value = latest;
      apply();
    };

    apply();
    const controls = [org, start, end];
    for (const c of controls) c.addEventListener("input", apply);
    for (const c of controls) c.addEventListener("change", apply);
    start.addEventListener("change", followStart);
    end.addEventListener("input", chooseEnd);
    return () => {
      for (const c of controls) c.removeEventListener("input", apply);
      for (const c of controls) c.removeEventListener("change", apply);
      start.removeEventListener("change", followStart);
      end.removeEventListener("input", chooseEnd);
    };
  }, [orgFieldId, startFieldId, endFieldId, existing, messages]);

  return null;
}
