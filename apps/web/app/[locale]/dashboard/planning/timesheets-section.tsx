import { AutomationsList, reportSettingsId } from "@/components/app/automations-list";
import { DetailsHashOpener } from "@/components/app/details-hash-opener";
import { weekdayName } from "@/lib/time/display";
import { getMySavedSearches } from "@/lib/opportunities/saved-searches";
import { getTimesheetSchedules } from "@/lib/timesheets/timesheet-schedules";
import { saveTimesheetScheduleAction } from "@/lib/timesheets/timesheet-schedule-actions";
import { getTranslations } from "next-intl/server";

import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Select } from "@/components/ui/Select";
import { Link } from "@/lib/i18n/navigation";
import { PageTitle } from "@/components/app/premium/page-title";
import { WorkflowTimeline } from "@/components/app/workflow-timeline";
import { TimesheetPeriodLimits } from "@/components/app/timesheet-period-limits";
import {
  createTimesheetAction,
  installTimesheetApprovalPackAction,
  refreshTimesheetAction,
  reopenTimesheetAction,
  submitTimesheetAction,
  syncTimesheetDecisionAction,
} from "@/lib/timesheets/timesheets-actions";
import {
  TIMESHEET_REOPEN_NOTE_MAX,
  currentMonthPeriod,
  isEditableTimesheetStatus,
  timesheetLatestPeriodEnd,
  isReopenableTimesheetStatus,
  type TimesheetNotice,
  type TimesheetRow,
} from "@/lib/timesheets/timesheets-model";
import {
  getTimesheetsOverview,
  type TimesheetTemplateState,
  type TimesheetWorkflowState,
} from "@/lib/timesheets/timesheets";
import { createUtcFormatter } from "@/lib/time/display";
import { viewerWorkToday } from "@/lib/time/viewer-day";
import { getWorkspaceContext } from "@/lib/company/active-organization";

/**
 * Timesheets area of the planning (calendar) page — the audit's MISSING
 * "timesheet" row made real.
 *
 * Constitution note: deliberately NOT a new dashboard route. The blessed
 * pattern for new capability is expansion INSIDE an existing declared
 * surface (the network #approvals precedent); the calendar is the
 * time-and-periods surface, a timesheet is a period document over the same
 * journal-derived time facts the calendar already renders, so the area
 * lives here in its own addressed view.
 *
 * DERIVED, NEVER A SECOND HOURS STORE: every number shown is a frozen or
 * recomputed COPY of journal work-item hours. Editing hours happens in the
 * Work Journal; approval decisions happen in the approvals area on
 * /dashboard/network (the canonical Workflow & Approval Engine) — this
 * section links to both and re-implements neither.
 *
 * Honest degradation: while the human-gated timesheets migration is
 * unapplied the whole area shows a calm "not enabled yet" state; an org
 * without a published timesheet template gets a clear message (and org
 * owners/admins a one-click default-pack install) instead of a dead
 * submit button.
 */

const STATUS_TONE: Record<TimesheetRow["status"], string> = {
  draft: "border-ink-500 text-text-muted",
  submitted: "border-brand-blue/50 text-brand-blue",
  approved: "border-state-success/50 text-state-success",
  rejected: "border-state-danger/50 text-state-danger",
  reopened: "border-state-warning/50 text-state-warning",
};

const SUCCESS_NOTICES: readonly TimesheetNotice[] = [
  "created",
  "refreshed",
  "submitted",
  "reopened",
  "approved",
  "template_created",
  "schedule_saved",
];

export async function TimesheetsSection({
  locale,
  notice,
  calendarOrigin = "",
}: {
  locale: string;
  notice: TimesheetNotice | null;
  calendarOrigin?: string;
}) {
  const t = await getTranslations("timesheets");
  const dateFmt = createUtcFormatter(locale, { dateStyle: "medium" });
  const overview = await getTimesheetsOverview();

  if (overview.status === "not-authed") return null;

  const header = (
    <div className="flex flex-col gap-1">
      <PageTitle>{t("title")}</PageTitle>
    </div>
  );

  const calendarOriginField = calendarOrigin
    ? <input type="hidden" name="calendarOrigin" value={calendarOrigin} />
    : null;

  const noticeBanner = notice ? (
    <p
      role="status"
      className={`rounded-md border px-3 py-2 text-sm ${
        (SUCCESS_NOTICES as readonly string[]).includes(notice)
          ? "border-state-success/50 bg-state-success/10 text-state-success"
          : "border-state-warning/50 bg-state-warning/10 text-text-primary"
      }`}
      data-testid={`timesheets-notice-${notice}`}
    >
      {t(`notice.${notice}`)}
    </p>
  ) : null;

  if (overview.status === "needs-migration") {
    return (
      <section
        className="flex flex-col gap-3"
        data-testid="timesheets-section"
      >
        {header}
        {noticeBanner}
        <p
          className="rounded-md border border-dashed border-ink-500 p-4 text-sm text-text-muted"
          data-testid="timesheets-needs-migration"
        >
          {t("needsMigration")}
        </p>
      </section>
    );
  }

  const ownReportOrganizations = new Map(overview.mine.map(sheet => [sheet.id, sheet.organizationId]));
  const [workDay, workspace, scheduling, savedSearches] = await Promise.all([
    viewerWorkToday(),
    getWorkspaceContext(),
    getTimesheetSchedules(overview.orgOptions.map((o) => o.organizationId), ownReportOrganizations),
    getMySavedSearches({ withMatchHistory: true }),
  ]);
  const defaultPeriod = currentMonthPeriod(workDay.todayIso);
  // Prefer the displayed organization only if the existing reader allows it.
  const defaultOrganizationId =
    overview.orgOptions.find(
      (o) => o.organizationId === workspace.activeWorkspaceId,
    )?.organizationId ?? overview.orgOptions[0]?.organizationId;
  const fmt = (d: string) => dateFmt(d) ?? d;

  function totalsLine(sheet: TimesheetRow): string {
    const parts = [
      t("totals.hours", { hours: sheet.snapshot.totals.totalHours }),
    ];
    if (sheet.snapshot.totals.totalDayUnits > 0) {
      parts.push(
        t("totals.dayUnits", { days: sheet.snapshot.totals.totalDayUnits }),
      );
    }
    parts.push(t("totals.lines", { count: sheet.snapshot.totals.lineCount }));
    return parts.join(" · ");
  }

  /** `own`: the person's own hours, so each day opens its journal records. */
  function SheetLines({ sheet, own = false }: { sheet: TimesheetRow; own?: boolean }) {
    if (sheet.snapshot.lines.length === 0) {
      return <p className="text-xs text-text-muted">{t("noLines")}</p>;
    }
    return (
      <ul
        className="flex flex-col gap-1"
        data-testid={`timesheet-lines-${sheet.id}`}
      >
        {sheet.snapshot.lines.map((line) => (
          <li
            key={line.lineKey}
            className="flex flex-wrap items-center gap-2 text-xs text-text-secondary"
          >
            {own ? (
              <Link
                href={`/dashboard/journal?date=${line.day}#journal-entries` as "/dashboard"}
                className="inline-flex min-h-11 items-center rounded-control font-mono text-meta text-text-muted underline-offset-4 transition-colors hover:text-brand-blue hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
                data-testid={`timesheet-line-day-${line.day}`}
              >
                {line.day}
              </Link>
            ) : (
              <span className="font-mono text-meta text-text-muted">
                {line.day}
              </span>
            )}
            <span className="min-w-0 break-words">{line.title}</span>
            <span className="font-mono tabular-nums">
              {line.value} {t(`unit.${line.unit}`)}
            </span>
            {line.projectTitle ? (
              <span className="text-text-muted">{line.projectTitle}</span>
            ) : null}
            {/* Chain step A. Attributed only when exactly one live task link
                exists; more than one is stated plainly rather than guessed. */}
            {line.taskTitle ? (
              <span className="text-text-secondary">{line.taskTitle}</span>
            ) : line.taskLinkCount > 1 ? (
              <span className="text-text-muted">
                {t("taskAmbiguous", { count: line.taskLinkCount })}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
    );
  }

  function WorkflowBlock({
    sheet,
    wf,
  }: {
    sheet: TimesheetRow;
    wf: TimesheetWorkflowState | undefined;
  }) {
    if (!wf) return null;
    return (
      <details className="rounded-md border border-ink-600 bg-ink-800/20 p-2">
        <summary className="cursor-pointer text-xs text-text-secondary">
          {t("approvalTimeline")}
        </summary>
        <div className="mt-2 flex flex-col gap-2">
          <WorkflowTimeline
            locale={locale}
            steps={wf.steps}
            slots={wf.slots}
            transitions={wf.transitions}
          />
          <Link
            href={"/dashboard/network#approvals" as "/dashboard"}
            className="text-xs text-brand-blue underline-offset-2 hover:underline"
            data-testid={`timesheet-approvals-link-${sheet.id}`}
          >
            {t("openApprovals")}
          </Link>
        </div>
      </details>
    );
  }

  const templateFor = (orgId: string): TimesheetTemplateState | undefined =>
    overview.templates.get(orgId);
  const missingTemplate = (orgId: string) => {
    const template = templateFor(orgId);
    return !template || template.published === false;
  };

  return (
    <section
      className="flex flex-col gap-4"
      data-testid="timesheets-section"
    >
      {header}
      {noticeBanner}
      {overview.error || [...overview.templates.values()].some(template => template.published === null) ? (
        <p className="rounded-md border border-state-warning/50 bg-state-warning/10 px-3 py-2 text-xs text-text-primary">
          {t("readError")}
        </p>
      ) : null}

      {/* ── My documents (worker side) ─────────────────────────────────── */}
      <div className="flex flex-col gap-3">
        <h2 className="font-mono text-meta uppercase tracking-label text-text-muted">
          {t("mine.title")}
        </h2>

        {overview.orgOptions.length > 0 ? (
          <form
            action={createTimesheetAction}
            className="flex flex-wrap items-end gap-2 rounded-md border border-ink-600 bg-ink-800/20 p-3"
            data-testid="timesheet-create-form"
          >
            <input type="hidden" name="locale" value={locale} />
            {calendarOriginField}
            <div className="flex flex-col gap-1">
              <Label htmlFor="timesheet-org">{t("create.organization")}</Label>
              <Select
                key={workspace.activeWorkspaceId}
                id="timesheet-org"
                name="organizationId"
                defaultValue={defaultOrganizationId}
                required
              >
                {overview.orgOptions.map((o) => (
                  <option key={o.organizationId} value={o.organizationId}>
                    {o.name ?? t("create.unnamedOrganization")}
                  </option>
                ))}
              </Select>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="timesheet-start">{t("create.periodStart")}</Label>
              <Input
                id="timesheet-start"
                type="date"
                name="periodStart"
                defaultValue={defaultPeriod.start}
                required
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="timesheet-end">{t("create.periodEnd")}</Label>
              <Input
                id="timesheet-end"
                type="date"
                name="periodEnd"
                defaultValue={defaultPeriod.end}
                min={defaultPeriod.start}
                max={timesheetLatestPeriodEnd(defaultPeriod.start) ?? undefined}
                required
              />
            </div>
            <Button type="submit" data-testid="timesheet-create-submit">
              {t("create.action")}
            </Button>
            <TimesheetPeriodLimits
              orgFieldId="timesheet-org"
              startFieldId="timesheet-start"
              endFieldId="timesheet-end"
              existing={overview.mine.map((m) => ({
                organizationId: m.organizationId,
                periodStart: m.periodStart,
                periodEnd: m.periodEnd,
              }))}
              messages={{ overlap: t("notice.overlap"), invalidPeriod: t("notice.invalid_period") }}
            />
          </form>
        ) : (
          <p className="text-xs text-text-muted">
            {t(overview.orgOptionsComplete ? "mine.noOrganizations" : "readError")}
          </p>
        )}

        {savedSearches.readFailed && (
          <p role="status" className="text-sm text-text-muted">
            {(await getTranslations("opportunities.savedSearches"))("noticeReadFailed")}
          </p>
        )}
        <AutomationsList
          t={t}
          locale={locale}
          schedules={scheduling.schedules}
          schedulesAvailable={scheduling.available}
          organizationNames={
            new Map(overview.orgOptions.map((o) => [o.organizationId, o.name]))
          }
          organizationsComplete={overview.orgOptionsComplete}
          calendarOriginField={calendarOriginField}
          searches={savedSearches.searches}
          matchDates={savedSearches.matchDates}
          ownReports={overview.mine}
          ownReportOrganizations={ownReportOrganizations}
          olderOwnReports={scheduling.olderOwnReports}
        />

        <DetailsHashOpener targetId="timesheet-schedule-settings" />
        <details
          id="timesheet-schedule-settings"
          className="rounded-md border border-ink-600 p-3"
          data-testid="timesheet-schedule-settings"
        >
          <summary className="cursor-pointer text-sm text-text-primary">
            {t("schedule.title")}
          </summary>
          <div className="mt-3 flex flex-col gap-3">
            {!scheduling.available ? (
              <p role="status" className="text-sm text-text-muted">
                {t("readError")}
              </p>
            ) : (
              <>
                {overview.orgOptions.length === 0 && (
                  <p className="text-xs text-text-muted">{t("schedule.consent")}</p>
                )}
                {overview.orgOptions.map((org) => {
                  const saved = scheduling.schedules.find(
                    (s) => s.organization_id === org.organizationId,
                  );
                  const templates = scheduling.templates.filter(
                    (d) => d.organization_id === org.organizationId,
                  );
                  const prefix = reportSettingsId(org.organizationId);
                  return (
                    <form
                      key={org.organizationId}
                      id={prefix}
                      tabIndex={-1}
                      aria-labelledby={prefix + "-title"}
                      aria-describedby={prefix + "-consent"}
                      action={saveTimesheetScheduleAction}
                      className="flex scroll-mt-32 flex-wrap items-end gap-3 rounded-md border border-ink-600 p-3 target:border-brand-blue"
                    >
                      <h3 id={prefix + "-title"} className="w-full break-words text-sm font-semibold">
                        {org.name ?? t("create.unnamedOrganization")}
                      </h3>
                      <p id={prefix + "-consent"} className="w-full text-xs text-text-muted">
                        {t("schedule.consent")}
                      </p>
                      <input type="hidden" name="locale" value={locale} />
                      {calendarOriginField}
                      <input
                        type="hidden"
                        name="organizationId"
                        value={org.organizationId}
                      />
                      <label className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          name="enabled"
                          value="true"
                          defaultChecked={saved?.enabled ?? false}
                        />
                        {t("schedule.enabled")}
                      </label>
                      <div className="flex flex-col gap-1">
                        <Label htmlFor={prefix + "frequency"}>
                          {t("schedule.frequency")}
                        </Label>
                        <Select
                          id={prefix + "frequency"}
                          name="frequency"
                          defaultValue={saved?.frequency ?? "weekly"}
                        >
                          {(["daily", "weekly", "monthly"] as const).map(
                            (f) => (
                              <option key={f} value={f}>
                                {t("schedule." + f)}
                              </option>
                            ),
                          )}
                        </Select>
                      </div>
                      <div className="flex flex-col gap-1">
                        <Label htmlFor={prefix + "weekday"}>
                          {t("schedule.weekday")}
                        </Label>
                        <Select
                          id={prefix + "weekday"}
                          name="weekday"
                          defaultValue={saved?.weekday ?? 1}
                        >
                          {[1, 2, 3, 4, 5, 6, 7].map((day) => (
                            <option key={day} value={day}>
                              {weekdayName(day, locale)}
                            </option>
                          ))}
                        </Select>
                      </div>
                      <div className="flex flex-col gap-1">
                        <Label htmlFor={prefix + "time"}>
                          {t("schedule.time")}
                        </Label>
                        <Input
                          id={prefix + "time"}
                          type="time"
                          name="localTime"
                          defaultValue={
                            saved?.local_time.slice(0, 5) ?? "09:00"
                          }
                        />
                      </div>
                      <div className="flex min-w-0 flex-col gap-1">
                        <Label htmlFor={prefix + "zone"}>
                          {t("schedule.zone")}
                        </Label>
                        <Input
                          id={prefix + "zone"}
                          name="timeZone"
                          maxLength={64}
                          defaultValue={
                            saved?.time_zone ?? workDay.timeZone ?? "UTC"
                          }
                        />
                      </div>
                      <div className="flex min-w-0 flex-col gap-1">
                        <Label htmlFor={prefix + "template"}>
                          {t("schedule.recipients")}
                        </Label>
                        <Select
                          id={prefix + "template"}
                          name="definitionId"
                          defaultValue={
                            saved?.definition_id ?? templates[0]?.id ?? ""
                          }
                        >
                          <option value="">
                            {t("schedule.selectTemplate")}
                          </option>
                          {templates.map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.name}
                            </option>
                          ))}
                        </Select>
                      </div>
                      <Button type="submit">{t("schedule.save")}</Button>
                      {templates.length === 0 ? (
                        <p className="w-full text-xs text-text-muted">
                          {t("noTemplateNote")}
                        </p>
                      ) : null}
                    </form>
                  );
                })}
                <Link
                  href={"/dashboard/network#approvals" as "/dashboard"}
                  className="text-xs text-brand-blue"
                >
                  {t("schedule.manageRecipients")}
                </Link>
              </>
            )}
          </div>
        </details>

        {overview.mine.length === 0 ? (
          <p
            className="rounded-md border border-dashed border-ink-500 p-4 text-sm text-text-muted"
            data-testid="timesheets-mine-empty"
          >
            {t("mine.empty")}
          </p>
        ) : (
          <ul
            className="flex flex-col gap-2"
            data-testid="timesheets-mine-list"
          >
            {overview.mine.map((sheet) => {
              const wf = overview.workflows.get(sheet.id);
              const template = templateFor(sheet.organizationId);
              const editable = isEditableTimesheetStatus(sheet.status);
              return (
                <li
                  key={sheet.id}
                  className="flex flex-col gap-2 rounded-md border border-ink-500 bg-ink-800/30 p-3"
                  id={`timesheet-${sheet.id}`}
                  data-testid={`timesheet-${sheet.id}`}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-text-primary">
                      {fmt(sheet.periodStart)} – {fmt(sheet.periodEnd)}
                    </span>
                    <span
                      className={`inline-flex items-center rounded-full border px-2 py-0.5 font-mono text-meta uppercase tracking-label ${STATUS_TONE[sheet.status]}`}
                      data-testid={`timesheet-status-${sheet.id}`}
                    >
                      {t(`status.${sheet.status}`)}
                    </span>
                    <span className="text-meta text-text-muted">
                      {totalsLine(sheet)}
                    </span>
                  </div>
                  <details className="rounded-md border border-ink-600 bg-ink-800/20 p-2">
                    <summary className="cursor-pointer text-xs text-text-secondary">
                      {t("linesTitle", {
                        count: sheet.snapshot.totals.lineCount,
                      })}
                    </summary>
                    <div className="mt-2">
                      <SheetLines sheet={sheet} own />
                    </div>
                  </details>
                  <WorkflowBlock sheet={sheet} wf={wf} />
                  <div className="flex flex-wrap items-center gap-2">
                    {editable ? (
                      <>
                        <form action={refreshTimesheetAction}>
                          <input type="hidden" name="locale" value={locale} />
                          {calendarOriginField}
                          <input
                            type="hidden"
                            name="timesheetId"
                            value={sheet.id}
                          />
                          <Button
                            type="submit"
                            variant="secondary"
                            data-testid={`timesheet-refresh-${sheet.id}`}
                          >
                            {t("actions.refresh")}
                          </Button>
                        </form>
                        {template?.published ? (
                          <form action={submitTimesheetAction}>
                            <input type="hidden" name="locale" value={locale} />
                            {calendarOriginField}
                            <input
                              type="hidden"
                              name="timesheetId"
                              value={sheet.id}
                            />
                            <Button
                              type="submit"
                              data-testid={`timesheet-submit-${sheet.id}`}
                            >
                              {t("actions.submit")}
                            </Button>
                          </form>
                        ) : template?.published === null ? null : (
                          <span
                            className="text-xs text-text-muted"
                            data-testid={`timesheet-no-template-${sheet.id}`}
                          >
                            {t("noTemplateNote")}
                          </span>
                        )}
                      </>
                    ) : null}
                    {sheet.status === "submitted" ? (
                      <form action={syncTimesheetDecisionAction}>
                        <input type="hidden" name="locale" value={locale} />
                        {calendarOriginField}
                        <input
                          type="hidden"
                          name="timesheetId"
                          value={sheet.id}
                        />
                        <Button
                          type="submit"
                          variant="secondary"
                          data-testid={`timesheet-sync-${sheet.id}`}
                        >
                          {t("actions.sync")}
                        </Button>
                      </form>
                    ) : null}
                    <a
                      href={`/${locale}/dashboard/planning/timesheets/${sheet.id}/export`}
                      className="text-xs text-brand-blue underline-offset-2 hover:underline"
                      data-testid={`timesheet-export-${sheet.id}`}
                    >
                      {t("actions.exportCsv")}
                    </a>
                    <a
                      href={`/${locale}/dashboard/planning/timesheets/${sheet.id}/export?format=xlsx`}
                      className="text-xs text-brand-blue underline-offset-2 hover:underline"
                      data-testid={`timesheet-export-xlsx-${sheet.id}`}
                    >
                      {t("actions.exportXlsx")}
                    </a>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* ── Documents of workers I manage (org side) ───────────────────── */}
      {overview.org.length > 0 ||
      overview.orgOptions.some(
        (o) => missingTemplate(o.organizationId),
      ) ? (
        <div className="flex flex-col gap-3">
          <h2 className="font-mono text-meta uppercase tracking-label text-text-muted">
            {t("org.title")}
          </h2>
          <p className="text-xs text-text-muted">{t("org.decideNote")}</p>

          {/* Honest template state. The install offer is rendered ONLY for
              people the engine's authoring RPCs would actually accept
              (owner/admin membership — mirrored as canGovern); everyone
              else reads WHO can unblock this instead of meeting a button
              that can only answer not_authorized. The action delegates to
              the engine's own idempotent default-pack installer, so no
              rival timesheet definition can be created from here. */}
          {overview.orgOptions
            .filter((o) => missingTemplate(o.organizationId))
            .map((o) => {
              const orgName = o.name ?? t("create.unnamedOrganization");
              // Workers are ACTUALLY waiting when documents already exist in
              // an editable state — computed from the reads this page has,
              // never invented.
              const blockedCount = [...overview.mine, ...overview.org].filter(
                (s) =>
                  s.organizationId === o.organizationId &&
                  isEditableTimesheetStatus(s.status),
              ).length;
              return o.canGovern ? (
                <form
                  key={o.organizationId}
                  action={installTimesheetApprovalPackAction}
                  className="flex flex-wrap items-center gap-2 rounded-md border border-ink-600 bg-ink-800/20 p-3"
                  data-testid={`timesheet-template-offer-${o.organizationId}`}
                >
                  <input type="hidden" name="locale" value={locale} />
                  {calendarOriginField}
                  <input
                    type="hidden"
                    name="organizationId"
                    value={o.organizationId}
                  />
                  <span className="text-xs text-text-secondary">
                    {t("org.noTemplateFor", { name: orgName })}
                  </span>
                  {blockedCount > 0 ? (
                    <span
                      className="w-full text-xs text-state-warning"
                      data-testid={`timesheet-template-blocked-${o.organizationId}`}
                    >
                      {t("org.blockedNote", { count: blockedCount })}
                    </span>
                  ) : null}
                  <Button type="submit" variant="secondary">
                    {t("org.createTemplate")}
                  </Button>
                </form>
              ) : (
                <p
                  key={o.organizationId}
                  className="rounded-md border border-ink-600 bg-ink-800/20 p-3 text-xs text-text-secondary"
                  data-testid={`timesheet-template-needs-admin-${o.organizationId}`}
                >
                  {t("org.noTemplateFor", { name: orgName })}{" "}
                  {t("org.templateNeedsAdmin")}
                </p>
              );
            })}

          {overview.org.length > 0 ? (
            <ul
              className="flex flex-col gap-2"
              data-testid="timesheets-org-list"
            >
              {overview.org.map((sheet) => {
                const wf = overview.workflows.get(sheet.id);
                return (
                  <li
                    key={sheet.id}
                    className="flex flex-col gap-2 rounded-md border border-ink-500 bg-ink-800/30 p-3"
                    data-testid={`timesheet-org-${sheet.id}`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-text-primary">
                        {overview.workerNames.get(sheet.workerId) ??
                          t("org.unnamedWorker")}
                      </span>
                      <span className="text-sm text-text-secondary">
                        {fmt(sheet.periodStart)} – {fmt(sheet.periodEnd)}
                      </span>
                      <span
                        className={`inline-flex items-center rounded-full border px-2 py-0.5 font-mono text-meta uppercase tracking-label ${STATUS_TONE[sheet.status]}`}
                      >
                        {t(`status.${sheet.status}`)}
                      </span>
                      <span className="text-meta text-text-muted">
                        {totalsLine(sheet)}
                      </span>
                    </div>
                    <details className="rounded-md border border-ink-600 bg-ink-800/20 p-2">
                      <summary className="cursor-pointer text-xs text-text-secondary">
                        {t("linesTitle", {
                          count: sheet.snapshot.totals.lineCount,
                        })}
                      </summary>
                      <div className="mt-2">
                        <SheetLines sheet={sheet} />
                      </div>
                    </details>
                    <WorkflowBlock sheet={sheet} wf={wf} />
                    <div className="flex flex-wrap items-center gap-2">
                      {sheet.status === "submitted" ? (
                        <Link
                          href={"/dashboard/network#approvals" as "/dashboard"}
                          className="text-xs text-brand-blue underline-offset-2 hover:underline"
                        >
                          {t("org.decideInApprovals")}
                        </Link>
                      ) : null}
                      {isReopenableTimesheetStatus(sheet.status) ? (
                        <form
                          action={reopenTimesheetAction}
                          className="flex flex-wrap items-end gap-2"
                          data-testid={`timesheet-reopen-form-${sheet.id}`}
                        >
                          <input type="hidden" name="locale" value={locale} />
                          {calendarOriginField}
                          <input
                            type="hidden"
                            name="timesheetId"
                            value={sheet.id}
                          />
                          <div className="flex flex-col gap-1">
                            <Label htmlFor={`reopen-note-${sheet.id}`}>
                              {t("org.reopenNote")}
                            </Label>
                            <Input
                              id={`reopen-note-${sheet.id}`}
                              name="note"
                              maxLength={TIMESHEET_REOPEN_NOTE_MAX}
                              required
                              placeholder={t("org.reopenNotePlaceholder")}
                            />
                          </div>
                          <Button type="submit" variant="secondary">
                            {t("org.reopen")}
                          </Button>
                        </form>
                      ) : null}
                      <a
                        href={`/${locale}/dashboard/planning/timesheets/${sheet.id}/export`}
                        className="text-xs text-brand-blue underline-offset-2 hover:underline"
                      >
                        {t("actions.exportCsv")}
                      </a>
                      <a
                        href={`/${locale}/dashboard/planning/timesheets/${sheet.id}/export?format=xlsx`}
                        className="text-xs text-brand-blue underline-offset-2 hover:underline"
                      >
                        {t("actions.exportXlsx")}
                      </a>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
