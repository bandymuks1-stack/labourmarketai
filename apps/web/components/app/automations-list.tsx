import type { ReactNode } from "react";
import type { getTranslations } from "next-intl/server";

import { PendingButton } from "@/components/app/pending-submit";
import { Link } from "@/lib/i18n/navigation";
import { journalRecordReviewHref } from "@/lib/journal/journal-record-selection";
import { savedSearchHref, type SavedSearch } from "@/lib/opportunities/saved-search-model";
import { notificationEventHref } from "@/lib/notifications/events";
import { formatScheduledDelivery, formatUtcDate, formatUtcDateRange } from "@/lib/time/display";
import { saveTimesheetScheduleAction } from "@/lib/timesheets/timesheet-schedule-actions";
import type { TimesheetSchedule } from "@/lib/timesheets/timesheet-schedules";
import {
  lastSubmittedTimesheetId,
  scheduledTimesheetPeriod,
  scheduleSettingLine,
  timesheetPeriodOverlaps,
  type TimesheetRow,
} from "@/lib/timesheets/timesheets-model";

export function reportSettingsId(organizationId: string): string {
  return "ts-schedule-" + organizationId;
}

/**
 * THE PERSON'S OWN RULES in one list: report schedules and saved searches.
 *
 * Only what each store records is said. A report schedule keeps its next run,
 * last run and last result; saved search alerts are recorded on the notification feed.
 * Each rule is changed where it always was: the schedule in the form below,
 * the search on the opportunities page. Keep the off-only action here for
 * known schedules when the settings form cannot be shown.
 */
export function AutomationsList({
  t,
  locale,
  schedules,
  schedulesAvailable,
  organizationNames,
  organizationsComplete,
  calendarOriginField,
  searches,
  matchDates,
  ownReports,
  ownReportOrganizations,
  olderOwnReports,
}: {
  t: Awaited<ReturnType<typeof getTranslations<"timesheets">>>;
  locale: string;
  schedules: readonly TimesheetSchedule[];
  schedulesAvailable: boolean;
  /** The organizations the person belongs to now. */
  organizationNames: ReadonlyMap<string, string | null>;
  /** `false` when that list was not read in full. */
  organizationsComplete: boolean;
  calendarOriginField: ReactNode;
  searches: readonly SavedSearch[];
  matchDates?: ReadonlyMap<string, readonly string[]> | null;
  ownReports: readonly Pick<TimesheetRow, "id" | "organizationId" | "periodStart" | "periodEnd" | "status">[];
  ownReportOrganizations: ReadonlyMap<string, string>;
  olderOwnReports: ReadonlyMap<string, string>;
}) {
  if (schedules.length === 0 && searches.length === 0) return null;

  const state = (on: boolean) => (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-meta ${
        on ? "border-state-success/50 text-state-success" : "border-ink-500 text-text-muted"
      }`}
    >
      {on ? t("schedule.enabled") : t("rules.disabled")}
    </span>
  );
  const row = "flex flex-col gap-1 rounded-md border border-ink-600 p-3 text-xs text-text-secondary";

  return (
    <div className="flex flex-col gap-2" data-testid="automations">
      <h3 className="text-sm font-semibold text-text-primary">{t("rules.title")}</h3>
      {schedulesAvailable ? null : (
        <p role="status" className="text-xs text-text-muted">
          {t("readError")}
        </p>
      )}
      {matchDates === null && searches.length > 0 && (
        <p role="status" className="text-xs text-text-muted">{t("rules.matchHistoryUnavailable")}</p>
      )}
      <ul className="flex flex-col gap-2">
        {schedules.map((s) => {
          const listed = organizationNames.has(s.organization_id);
          // Only a full read of the memberships shows that access has ended.
          const ended = !listed && organizationsComplete;
          const next = s.enabled && !ended ? formatScheduledDelivery(s.next_run_at, locale, s.time_zone) : null;
          const coverage = next ? scheduledTimesheetPeriod(s, locale) : null;
          // Only visible documents of the signed-in person. No claim that
          // an empty intersection with this bounded list means the dates are free.
          const overlaps = coverage && listed ? ownReports.filter((sheet) =>
            ownReportOrganizations.get(sheet.id) === s.organization_id &&
            timesheetPeriodOverlaps([sheet], s.organization_id, coverage.start, coverage.end),
          ) : [];
          const last = s.last_run_at ? formatScheduledDelivery(s.last_run_at, locale, s.time_zone) : null;
          const reportId = lastSubmittedTimesheetId(s);
          const onPage = reportId && ownReportOrganizations.get(reportId) === s.organization_id;
          const canDownload = reportId && olderOwnReports.get(reportId) === s.organization_id;
          return (
            <li key={s.id} className={row} data-testid="automation-schedule">
              <div className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 break-words text-sm font-semibold text-text-primary">
                  {listed
                    ? `${t("schedule.title")} · ${organizationNames.get(s.organization_id) ?? t("create.unnamedOrganization")}`
                    : t("schedule.title")}
                </span>
                {state(s.enabled)}
              </div>
              <span>{scheduleSettingLine(t, s, locale)}</span>
              {listed && schedulesAvailable && (
                <a
                  href={`#${reportSettingsId(s.organization_id)}`}
                  className="inline-flex min-h-11 items-center self-start break-words text-sm text-brand-blue underline"
                >
                  {t("rules.reportSettings")}
                  <span className="sr-only"> · {organizationNames.get(s.organization_id) ?? t("create.unnamedOrganization")}</span>
                </a>
              )}
              {ended ? <span>{t("rules.accessEnded")}</span> : null}
              {next ? <span>{t("schedule.next", { date: next, zone: s.time_zone })}</span> : null}
              {coverage && <span data-testid="automation-coverage">{t("rules.coverage", { period: coverage.label })}</span>}
              {coverage && listed && (
                // The worker's journal includes other work too. It is not a report snapshot.
                <Link
                  href={journalRecordReviewHref("recorded", { startIso: coverage.start, endIso: coverage.end }) as "/dashboard"}
                  prefetch={false}
                  className="inline-flex min-h-11 items-center break-words text-sm text-brand-blue underline"
                  data-testid="automation-journal"
                >
                  {t("rules.periodJournal")}
                  <span className="sr-only"> · {coverage.label}</span>
                </Link>
              )}
              {overlaps.map(sheet => {
                const period = formatUtcDateRange(sheet.periodStart, sheet.periodEnd, locale);
                return period && (
                  <a key={sheet.id} href={`#timesheet-${sheet.id}`} data-testid="automation-overlap"
                    className="inline-flex min-h-11 items-center break-words text-brand-blue underline">
                    {t("rules.openOverlap", { period, status: t(`status.${sheet.status}`) })}
                  </a>
                );
              })}
              {last ? <span>{t("rules.lastRun", { date: last, zone: s.time_zone })}</span> : null}
              {s.last_outcome && !(ended && s.last_outcome === "not_allowed") ? (
                <span>{t(`schedule.outcome.${s.last_outcome}`)}</span>
              ) : null}
              {(onPage || canDownload) && (
                <a href={onPage ? `#timesheet-${reportId}` : `/${locale}/dashboard/planning/timesheets/${reportId}/export`}
                  className="inline-flex min-h-11 items-center text-brand-blue underline">
                  {t(onPage ? "rules.openTimesheet" : "actions.exportCsv")}
                </a>
              )}
              {s.enabled && (!listed || !schedulesAvailable) ? (
                <form action={saveTimesheetScheduleAction}>
                  <input type="hidden" name="locale" value={locale} />
                  {calendarOriginField}
                  <input type="hidden" name="organizationId" value={s.organization_id} />
                  <PendingButton variant="pill" data-testid="automation-schedule-off">
                    {t("rules.turnOff")}
                  </PendingButton>
                </form>
              ) : null}
            </li>
          );
        })}
        {searches.map((s) => {
          const dates = matchDates?.get(s.id);
          return (
            <li key={s.id} className={row} data-testid="automation-search">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-text-primary">{t("rules.savedSearch")}</span>
                <Link
                  href={savedSearchHref("/dashboard/opportunities", s.criteria) as "/dashboard"}
                  className="inline-flex min-h-11 min-w-0 items-center break-words text-sm text-brand-blue underline-offset-2 hover:underline"
                >
                  {s.label}
                </Link>
                {state(s.notify)}
              </div>
              {dates && dates.length > 0 && (
                <details className="mt-1">
                  <summary className="min-h-11 cursor-pointer py-3">{t("rules.recentMatchNotices")}</summary>
                  <ul className="flex flex-col gap-1">
                    {dates.map((date, index) => (
                      <li key={`${date}-${index}`}><time dateTime={date}>{formatUtcDate(date, locale)}</time></li>
                    ))}
                  </ul>
                  <Link
                    href={notificationEventHref("saved_search", { savedSearchId: s.id }) as "/dashboard"}
                    prefetch={false}
                    className="inline-flex min-h-11 items-center text-brand-blue underline"
                  >
                    {t("rules.openNewMatches")}
                  </Link>
                </details>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
