"use server";

import "server-only";

import { getLocale, getTranslations } from "next-intl/server";

import { getWorkspaceContext } from "@/lib/company/active-organization";
import { formatScheduledDelivery, weekdayName } from "@/lib/time/display";
import { viewerWorkToday } from "@/lib/time/viewer-day";
import { saveTimesheetSchedule } from "@/lib/timesheets/timesheet-schedule-core";
import { getTimesheetSchedules } from "@/lib/timesheets/timesheet-schedules";
import { getTimesheetsOverview } from "@/lib/timesheets/timesheets";
import { scheduledTimesheetPeriod, scheduleSettingLine } from "@/lib/timesheets/timesheets-model";

/**
 * THE HOURS REPORT SCHEDULE FROM THE CONVERSATION — the read and the save the
 * chat's card needs, and nothing else. Both are the timesheets page's own:
 * the same organizations, published approval templates and saved settings, and
 * the one write (`saveTimesheetSchedule`). The page's words travel with the
 * read, so the card says exactly what the form says.
 */

export type HoursReportOrganization = {
  readonly id: string;
  readonly name: string;
  readonly templates: ReadonlyArray<{ readonly id: string; readonly name: string }>;
  /** The saved schedule: its recipients and time zone, and, while it is on,
   *  what it is set to — saving the card replaces it. */
  readonly saved: { readonly definitionId: string; readonly timeZone: string; readonly active: string | null } | null;
};

export type HoursReportContext = {
  readonly kind: "ok";
  readonly text: string;
  readonly organizations: readonly HoursReportOrganization[];
  readonly defaultOrganizationId: string;
  readonly timeZone: string;
  /** Monday first. */
  readonly weekdays: readonly string[];
  readonly labels: Readonly<
    Record<
      | "organization"
      | "frequency"
      | "daily"
      | "weekly"
      | "monthly"
      | "weekday"
      | "time"
      | "zone"
      | "recipients"
      | "selectTemplate"
      | "consent"
      | "save"
      | "noTemplate"
      | "unconfirmed",
      string
    >
  >;
};

export async function loadHoursReportChatAction(): Promise<
  HoursReportContext | { readonly kind: "text"; readonly text: string }
> {
  const [t, locale, overview] = await Promise.all([
    getTranslations("timesheets"),
    getLocale(),
    getTimesheetsOverview({ syncDecisions: false }),
  ]);
  if (overview.status !== "ok" || overview.error) return { kind: "text", text: t("readError") };
  if (overview.orgOptions.length === 0) {
    return { kind: "text", text: t(overview.orgOptionsComplete ? "mine.noOrganizations" : "readError") };
  }

  const [workspace, workDay, scheduling] = await Promise.all([
    getWorkspaceContext(),
    viewerWorkToday(),
    getTimesheetSchedules(overview.orgOptions.map((o) => o.organizationId)),
  ]);
  if (!scheduling.available) return { kind: "text", text: t("readError") };

  const organizations = overview.orgOptions.map((o): HoursReportOrganization => {
    const saved = scheduling.schedules.find((s) => s.organization_id === o.organizationId);
    const coverage = saved && scheduledTimesheetPeriod(saved, locale);
    return {
      id: o.organizationId,
      name: o.name ?? t("create.unnamedOrganization"),
      templates: scheduling.templates
        .filter((d) => d.organization_id === o.organizationId)
        .map((d) => ({ id: d.id, name: d.name })),
      saved: saved
        ? {
            definitionId: saved.definition_id,
            timeZone: saved.time_zone,
            active: saved.enabled ? [
              `${t("schedule.enabled")}: ${scheduleSettingLine(t, saved, locale)}`,
              ...(coverage ? [t("rules.coverage", { period: coverage.label })] : []),
            ].join(" · ") : null,
          }
        : null,
    };
  });
  // Nobody to send to in any of them: said plainly, no card.
  if (organizations.every((o) => o.templates.length === 0)) {
    return { kind: "text", text: t(overview.orgOptionsComplete ? "noTemplateNote" : "readError") };
  }
  const defaultOrganization =
    organizations.find((o) => o.id === workspace.activeWorkspaceId) ??
    organizations.find((o) => o.templates.length > 0)!;

  return {
    kind: "ok",
    text: t("schedule.title"),
    organizations,
    defaultOrganizationId: defaultOrganization.id,
    timeZone: workDay.timeZone ?? "UTC",
    weekdays: [1, 2, 3, 4, 5, 6, 7].map((day) => weekdayName(day, locale)),
    labels: {
      organization: t("create.organization"),
      frequency: t("schedule.frequency"),
      daily: t("schedule.daily"),
      weekly: t("schedule.weekly"),
      monthly: t("schedule.monthly"),
      weekday: t("schedule.weekday"),
      time: t("schedule.time"),
      zone: t("schedule.zone"),
      recipients: t("schedule.recipients"),
      selectTemplate: t("schedule.selectTemplate"),
      consent: t("schedule.consent"),
      save: t("schedule.save"),
      noTemplate: t("noTemplateNote"),
      unconfirmed: t("notice.unconfirmed"),
    },
  };
}

/** Saves what the person pressed the button on; the answer is the result. */
export async function saveHoursReportFromChatAction(input: {
  organizationId: string;
  definitionId: string;
  frequency: string;
  localTime: string;
  timeZone: string;
  weekday: number;
}): Promise<{ readonly ok: boolean; readonly text: string }> {
  const t = await getTranslations("timesheets");
  const result = await saveTimesheetSchedule({
    organizationId: String(input.organizationId ?? ""),
    definitionId: String(input.definitionId ?? ""),
    enabled: true,
    frequency: String(input.frequency ?? ""),
    localTime: String(input.localTime ?? ""),
    timeZone: String(input.timeZone ?? ""),
    weekday: Number(input.weekday),
  });
  if (result !== "saved") return { ok: false, text: t(`notice.${result}`) };

  // The next run is the stored one, read back; unread, it is not claimed. The
  // schedule is saved by now, so a failed read never turns into a failed save.
  const read = await getTimesheetSchedules([]).catch(() => null);
  const stored = read?.schedules.find((s) => s.organization_id === input.organizationId && s.enabled);
  const locale = stored ? await getLocale() : null;
  const next = stored && locale ? formatScheduledDelivery(stored.next_run_at, locale, stored.time_zone) : null;
  const coverage = stored && locale && next ? scheduledTimesheetPeriod(stored, locale) : null;
  return {
    ok: true,
    text: [
      t("notice.schedule_saved"),
      ...(stored && next ? [t("schedule.next", { date: next, zone: stored.time_zone })] : []),
      ...(coverage ? [t("rules.coverage", { period: coverage.label })] : []),
    ].join(" "),
  };
}
