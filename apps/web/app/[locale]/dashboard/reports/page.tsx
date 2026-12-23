import type { ReactNode } from "react";
import { BookOpen, BriefcaseBusiness, ClipboardCheck, Clock, Download, Files, FolderKanban, Layers, NotebookPen, Receipt, UserCheck } from "lucide-react";
import { redirect } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Link } from "@/lib/i18n/navigation";
import { getSessionProfile } from "@/lib/auth/session-profile";
import { createClient } from "@/lib/supabase/server";
import {
  getJournalWindowReport,
  journalWindowOfWorkers,
  JOURNAL_WINDOW_KEYS,
  type JournalWindowKey,
  type JournalWindowReport,
  type JournalWindowWorkTime,
} from "@/lib/journal/journal-window-report";
import { journalReportHref } from "@/lib/journal/journal-report-href";
import { readReviewableJournalEntryIds, reviewableIdsOf } from "@/lib/journal/reviewable-count";
import {
  getReportsView,
  REPORT_PROJECT_STATUSES,
  type OrgReportsView,
} from "@/lib/reports/reports-hub";
import { daysSaidApart, recordedWithoutHours, recordedWorkWords } from "@/lib/projects/recorded-work-words";
import { OPEN_WORK_TASK_STATUSES } from "@/lib/tasks/task-model";
import { parseLeagueMeasure, parseLeaguePeriod } from "@/lib/leagues/divisions";
import { readOrganizationLeague } from "@/lib/leagues/organization-league-read";
import { OrganizationLeagueView } from "@/components/app/leagues/organization-league";
import { createUtcFormatter } from "@/lib/time/display";
import type { Role } from "@/lib/auth/actions";
import { PageTitle } from "@/components/app/premium/page-title";
import { PageBack } from "@/components/app/premium/page-back";
import { PremiumActionDeck } from "@/components/ui/premium-action-card";
import { HashTabRedirect } from "@/components/app/hash-tab-redirect";
import { ExplainMore } from "@/components/app/premium/disclosure";
import { dashboardPageMetadata } from "@/lib/navigation/dashboard-metadata";
import { JournalRecordLines } from "@/components/app/reports/journal-record-lines";
import { CrewHoursForm } from "@/components/app/reports/crew-hours-form";
import { isEmployerContextFailure, resolveEmployerCompanyContext } from "@/lib/company/employer-company-context";
import type { DemandFigure } from "@/lib/company/org-demand-rollup";
import { keepWorkspaceParam } from "@/lib/navigation/workspace-href";
import { getProjectOperations } from "@/lib/projects/operations";
import { isIsoDay } from "@/lib/journal/hours-export";
import { viewerWorkToday } from "@/lib/time/viewer-day";
import { currentMonthPeriod } from "@/lib/timesheets/timesheets-model";

// The document title names this page (WCAG 2.4.2) — lib/navigation/dashboard-metadata.ts.
export const generateMetadata = dashboardPageMetadata("/dashboard/reports", "reports.title");


/**
 * Reports hub (control room PR K, capability gap map §12) — the role-specific
 * reports INDEX. Real data only, composed from the caller's own RLS-scoped
 * reads (lib/reports/reports-hub.ts).
 *
 * Honest by construction (guard: lib/guards/universal-search-reports.test.ts):
 *  - every figure carries a BASIS label (reports.basis.*) naming exactly how
 *    it is calculated and from which of the caller's own records;
 *  - no benchmark, no score, no projection, no "real-time" claim — counts
 *    over the caller's own bounded rows, nothing else;
 *  - missing data (unapplied migration, no consent aggregate, no company)
 *    renders an explicit unavailable state — never a fabricated number;
 *  - export links point ONLY at the exports that already exist (evidence
 *    report print, Verified CV print, journal CSV, finance CSV).
 */

export const dynamic = "force-dynamic";

const ROLES = new Set<Role>(["worker", "company", "agency", "customer"]);

const reportsPath = "/dashboard/reports";
const workerReports = [
  { key: "evidence", title: "worker.evidence.title", icon: UserCheck },
  { key: "activity", title: "worker.activity.title", icon: NotebookPen },
  { key: "exports", title: "exports.title", icon: Download },
] as const;
const hoursReport = { key: "hours", title: "org.hours.title", icon: Clock } as const;
const journalReport = { key: "journal", title: "org.journal.title", icon: BookOpen } as const;
const orgReports = [
  journalReport,
  hoursReport,
  // Divisions and leagues of the organization's own people and teams
  // (decision 0035): a view of this screen, not a screen of its own.
  { key: "league", title: "org.league.title", icon: Layers },
  { key: "projects", title: "org.projects.title", icon: FolderKanban },
  { key: "tasks", title: "org.tasks.title", icon: ClipboardCheck },
  { key: "demand", title: "org.demand.title", icon: BriefcaseBusiness },
  { key: "documents", title: "org.documents.title", icon: Files },
  { key: "finance", title: "org.finance.title", icon: Receipt },
] as const;
const journalAnchor = { journal: "journal" };

/** A member row links to the person page only on a real worker id — the
 *  report keys an entry with no worker on "—". */
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SECTION_CLASS =
  "flex flex-col gap-3 rounded-md border border-ink-500 bg-ink-800/30 p-4";
const LINK_CLASS =
  "inline-flex min-h-11 min-w-11 w-fit items-center text-sm font-medium text-brand-blue hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue";
const EMPTY_CLASS =
  "rounded-md border border-dashed border-ink-500 p-3 text-sm text-text-secondary";

/** Which entries of the window the journal report holds. */
interface JournalScope {
  /** The organization the entries were read for: every link names it. */
  readonly organizationId: string | null;
  /** One project's assigned workers. */
  readonly projectId?: string | null;
  /** The entries recorded on one project. */
  readonly recordedOn?: string | null;
  readonly confirmed?: boolean;
  /** One person's entries, listed one by one. */
  readonly personId?: string | null;
}

/** The part of the journal report a figure opened. */
interface JournalNarrowed extends JournalScope {
  readonly label: string;
  readonly clearLabel: string;
}

function journalHref(to: JournalScope & { readonly window: JournalWindowKey }): string {
  return journalReportHref(to);
}

type Translate = Awaited<ReturnType<typeof getTranslations>>;

/** `?journalWindow=` → a valid window key, or null (collapsed summary). An
 *  invalid value collapses rather than guessing a window. */
function journalWindowKeyFrom(
  raw: string | undefined,
): JournalWindowKey | null {
  return raw !== undefined &&
    (JOURNAL_WINDOW_KEYS as readonly string[]).includes(raw)
    ? (raw as JournalWindowKey)
    : null;
}

/** `value === null` means the count could not be read. An em dash, never a
 *  0 — this tile is a person reading their own evidence. */
function MetricTile({
  label,
  value,
  href,
}: {
  label: string;
  value: number | null;
  /** The records behind the figure. A zero has none, so it stays plain. */
  href?: string;
}) {
  const door = href !== undefined && value !== null && value > 0 ? href : null;
  return (
    <div
      className={`relative flex flex-col gap-0.5 rounded-md border border-ink-500 bg-ink-800/40 p-3 ${door ? "transition-colors hover:border-brand-blue" : ""}`}
    >
      <dt className="font-mono text-meta uppercase tracking-label text-text-muted">
        {door ? (
          <Link
            href={door as "/dashboard"}
            className="after:absolute after:inset-0 after:rounded-md after:content-[''] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-brand-blue"
          >
            {label}
          </Link>
        ) : (
          label
        )}
      </dt>
      <dd className="text-lg font-semibold tabular-nums text-text-primary">
        {value === null ? "—" : value}
      </dd>
    </div>
  );
}

/** The per-figure calculation-basis label — every section renders one. */
function BasisNote({ t, basisKey }: { t: Translate; basisKey: string }) {
  // The basis is always one tap away, never a wall above the figures
  // (owner 2026-10-10); the summary names it ("Calculation basis").
  return (
    <ExplainMore summary={t("basis.label")}>
      <p data-testid={`reports-basis-${basisKey}`}>{t(`basis.${basisKey}`)}</p>
    </ExplainMore>
  );
}

function UnavailableNote({
  t,
  state,
}: {
  t: Translate;
  state: "needs-migration" | "unavailable";
}) {
  return (
    <p className={EMPTY_CLASS}>
      {state === "needs-migration"
        ? t("state.needsMigration")
        : t("state.unavailable")}
    </p>
  );
}

export default async function ReportsHubPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams?: Promise<{
    journalWindow?: string;
    view?: string;
    /** The journal section narrowed to one project's assigned workers. */
    project?: string;
    /** The journal section narrowed to the entries recorded on one project. */
    recordedOn?: string;
    /** The journal section narrowed to one person, entry by entry. */
    person?: string;
    /** "confirmed" = the journal section narrowed to approved entries. */
    entries?: string;
    /** The league view: one kind of work, one period, one named measure. */
    activity?: string;
    period?: string;
    by?: string;
    /** The worker hours file: its period, and whether the read just failed. */
    from?: string;
    to?: string;
    failed?: string;
  }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/${locale}/auth/login`);

  // The layout already read this row through the ONE request-cached reader;
  // re-reading it here was one more serial round trip per page view.
  const { profile } = await getSessionProfile();
  const role: Role = ROLES.has(profile?.active_role as Role)
    ? (profile!.active_role as Role)
    : "worker";

  const t = await getTranslations("reports");

  // Windowed journal detail (V8 GAP 4) — an expandable section of THIS page,
  // not a page of its own (product gate A-09: no new surface). Absent or
  // invalid `?journalWindow=` renders the collapsed summary only.
  const sp = (await searchParams) ?? {};
  const journalWindowKey = journalWindowKeyFrom(sp.journalWindow);
  // An invited manager may hold the organization's governance membership while
  // their account role is still `worker`: the hours file follows the active
  // organization, exactly as /dashboard/hours (which links here) does.
  // Asked for by name, it answers itself (no organization, or a failed read).
  const company = await resolveEmployerCompanyContext();
  const withHours = company.kind === "ok" || sp.view === hoursReport.key;
  // The journal of the organization they manage opens the same way.
  const withJournal =
    company.kind === "ok" || (sp.view === "journal" && isEmployerContextFailure(company.reason));
  const sections =
    role !== "worker"
      ? orgReports
      : [...workerReports, ...(withJournal ? [journalReport] : []), ...(withHours ? [hoursReport] : [])];
  const requested = sp.view ?? (journalWindowKey ? "journal" : undefined);
  const section = sections.find(item => item.key === requested);
  if (!section) {
    const tRooms = await getTranslations("companyActionRooms");
    return (
      <div className="flex flex-col gap-6" data-testid="reports-hub">
        {role !== "worker" && <HashTabRedirect tabByAnchor={journalAnchor} current="menu" param="view" />}
        <PageBack href="/dashboard">{tRooms("backToActions")}</PageBack>
        <PageTitle>{t("title")}</PageTitle>
        <PremiumActionDeck
          ariaLabel={t("title")}
          items={sections.map(item => ({
            key: item.key, label: t(item.title), icon: item.icon,
            href: `${reportsPath}?view=${item.key}`, prefetch: false,
          }))}
        />
      </div>
    );
  }
  const view = await getReportsView(section.key === "journal" && role === "worker" ? "company" : role);
  const currentOrg = company.kind === "ok" ? company.organizationId : null;
  // `workTime` — the per-member hours roll-up (issue #1689, owner §14) rides
  // the same read; the collapsed tile above stays count-sized.
  const journalId = (raw: string | undefined) => (section.key === "journal" && UUID_RE.test(raw ?? "") ? raw! : null);
  const recordedOn = journalId(sp.recordedOn);
  const projectId = recordedOn ? null : journalId(sp.project);
  const personId = journalId(sp.person);
  const confirmedOnly = section.key === "journal" && sp.entries === "confirmed";
  const [windowReport, project] =
    view.kind === "org" && section.key === "journal" && journalWindowKey !== null
      ? await Promise.all([
          getJournalWindowReport(journalWindowKey, undefined, {
            workTime: true,
            confirmedOnly,
            recordedOnProjectId: recordedOn,
            workerId: personId,
          }),
          recordedOn ?? projectId ? getProjectOperations((recordedOn ?? projectId)!) : null,
        ])
      : [null, null];
  // A project the caller does not manage has no list here, never everybody's.
  const journalDetail: JournalWindowReport | null =
    windowReport === null || (projectId === null && recordedOn === null)
      ? windowReport
      : recordedOn
        ? project && project.project.organizationId === currentOrg
          ? windowReport
          : { applied: false, reason: "error" }
      : project
        ? journalWindowOfWorkers(windowReport, project.workers.map((w) => w.workerId))
        : { applied: false, reason: "error" };
  const journalNarrowed: JournalNarrowed | null =
    projectId === null && recordedOn === null && personId === null && !confirmedOnly
      ? null
      : {
          organizationId: currentOrg,
          projectId,
          recordedOn,
          personId,
          confirmed: confirmedOnly,
          label: [
            personId !== null && windowReport?.applied ? (windowReport.personName ?? t("journalWindow.table.worker")) : null,
            projectId === null && recordedOn === null
              ? null
              : (project?.project.title ?? (await getTranslations("projects"))("untitledProject")),
            confirmedOnly ? t("journalWindow.table.confirmed") : null,
          ]
            .filter(Boolean)
            .join(" · "),
          clearLabel: (await getTranslations("marketplace"))("filterClear"),
        };
  // Which waiting entries this reader may decide on: the inbox's own set.
  const reviewable = new Set(
    journalDetail?.applied && journalDetail.records?.some((r) => r.review === "awaiting")
      ? (reviewableIdsOf(await readReviewableJournalEntryIds()) ?? [])
      : [],
  );
  // The league view (decision 0035): the organization's own people and teams
  // per kind of work. Read only when it is the section on screen.
  const leagueRead =
    view.kind === "org" && section.key === "league"
      ? await readOrganizationLeague({
          period: parseLeaguePeriod(sp.period),
          orderBy: parseLeagueMeasure(sp.by),
        })
      : null;
  // The worker hours file is the active organization's; the period starts as
  // this month, or as the one a failed download came back with.
  const crewHours =
    section.key === "hours"
      ? { company, month: currentMonthPeriod((await viewerWorkToday()).todayIso) }
      : null;
  const tLeague = leagueRead !== null ? await getTranslations("leagues.organization") : null;
  // Activity labels recorded as a profession slug read in the viewer's
  // language; anything else is the member's own wording, shown as recorded.
  const tProfessions =
    journalDetail !== null || leagueRead !== null ? await getTranslations("professions") : null;
  const activityName = (key: string): string =>
    tProfessions !== null && tProfessions.has(key) ? tProfessions(key) : key;
  // Entries without a duration in the team view's own words (FN-3.43).
  const tTeamView =
    journalDetail !== null ? await getTranslations("projectTeamView") : null;
  const untimedWords = (n: number): string =>
    tTeamView !== null ? tTeamView("untimed", { n }) : String(n);

  return (
    <div className="flex flex-col gap-6" data-testid="reports-hub">
      <PageBack href={reportsPath} data-testid="reports-back">{t("title")}</PageBack>

      {view.kind === "worker" ? (
        <>
          {/* Worker 1 — profile & evidence figures (evidence-report rules). */}
          {section.key === "evidence" && <section
            className={SECTION_CLASS}
            data-testid="reports-worker-evidence"
            aria-labelledby="reports-worker-evidence-heading"
          >
            <h1
              id="reports-worker-evidence-heading"
              className="font-display text-lg font-semibold tracking-tight text-text-primary"
            >
              {t("worker.evidence.title")}
            </h1>
            {view.evidence ? (
              <dl className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                <MetricTile
                  label={t("worker.evidence.totalSkills")}
                  value={view.evidence.totalSkills}
                  href="/dashboard/profile#capabilities"
                />
                <MetricTile
                  label={t("worker.evidence.workSupported")}
                  value={view.evidence.workSupported}
                  href="/dashboard/reports/evidence"
                />
                <MetricTile
                  label={t("worker.evidence.confirmed")}
                  value={view.evidence.confirmed}
                  href="/dashboard/reports/evidence"
                />
                <MetricTile
                  label={t("worker.evidence.journalEntries")}
                  value={view.evidence.journalEntries}
                  href="/dashboard/journal"
                />
                <MetricTile
                  label={t("worker.evidence.confirmations")}
                  value={view.evidence.confirmations}
                  href="/dashboard/reports/evidence"
                />
              </dl>
            ) : view.evidenceUnavailable ? (
              <p className={EMPTY_CLASS} data-testid="reports-worker-evidence-unavailable">
                {t("state.unavailable")}
              </p>
            ) : (
              <p className={EMPTY_CLASS} data-testid="reports-worker-evidence-empty">
                {t("worker.evidence.empty")}
              </p>
            )}
            <BasisNote t={t} basisKey="workerEvidence" />
            <Link
              href={"/dashboard/reports/evidence" as "/dashboard"}
              className={LINK_CLASS}
              data-testid="reports-link-evidence"
            >
              {t("worker.evidence.link")} →
            </Link>
          </section>}

          {/* Worker 2 — journal / evidence activity (own head counts). */}
          {section.key === "activity" && <section
            className={SECTION_CLASS}
            data-testid="reports-worker-activity"
            aria-labelledby="reports-worker-activity-heading"
          >
            <h1
              id="reports-worker-activity-heading"
              className="font-display text-lg font-semibold tracking-tight text-text-primary"
            >
              {t("worker.activity.title")}
            </h1>
            {view.activity.journalEntryCount !== null &&
            view.activity.journalPhotoCount !== null ? (
              <dl className="grid grid-cols-2 gap-2 sm:max-w-sm">
                <MetricTile
                  label={t("worker.activity.entries")}
                  value={view.activity.journalEntryCount}
                  href="/dashboard/journal"
                />
                <MetricTile
                  label={t("worker.activity.photos")}
                  value={view.activity.journalPhotoCount}
                  href="/dashboard/journal"
                />
              </dl>
            ) : (
              <p
                className={EMPTY_CLASS}
                data-testid="reports-worker-activity-unavailable"
              >
                {t("worker.activity.unavailable")}
              </p>
            )}
            <BasisNote t={t} basisKey="workerActivity" />
            <Link
              href={"/dashboard/journal" as "/dashboard"}
              className={LINK_CLASS}
              data-testid="reports-link-journal"
            >
              {t("worker.activity.link")} →
            </Link>
          </section>}

          {/* Worker 3 — the exports that already exist (nothing invented). */}
          {section.key === "exports" && <section
            className={SECTION_CLASS}
            data-testid="reports-worker-exports"
            aria-labelledby="reports-worker-exports-heading"
          >
            <h1
              id="reports-worker-exports-heading"
              className="font-display text-lg font-semibold tracking-tight text-text-primary"
            >
              {t("exports.title")}
            </h1>
            <ul className="flex flex-col gap-1">
              <li>
                <Link
                  href={"/dashboard/reports/evidence" as "/dashboard"}
                  className={LINK_CLASS}
                  data-testid="reports-export-evidence"
                >
                  {t("exports.evidence")} →
                </Link>
              </li>
              <li>
                <Link
                  href={"/cv" as "/dashboard"}
                  className={LINK_CLASS}
                  data-testid="reports-export-cv"
                >
                  {t("exports.cv")} →
                </Link>
              </li>
              <li>
                {/* CSV route handler — a file download, not a page (the
                    documents-page precedent: plain anchor with locale). */}
                <a
                  href={`/${locale}/dashboard/journal/export`}
                  className={LINK_CLASS}
                  data-testid="reports-export-journal-csv"
                >
                  {t("exports.journalCsv")} →
                </a>
              </li>
            </ul>
          </section>}
        </>
      ) : (
        <>
          <OrgSections
            view={view}
            selected={section.key}
            t={t}
            locale={locale}
            journalWindowKey={journalWindowKey}
            journalDetail={journalDetail}
            journalNarrowed={journalNarrowed}
            reviewable={reviewable}
            currentOrg={currentOrg}
            mayOpenOwnRequests={role === "customer"}
            activityName={activityName}
            untimedWords={untimedWords}
          />
          {/* Org 7 — divisions and leagues of the organization's own people and teams. */}
          {leagueRead !== null && tLeague !== null && <section
            className={SECTION_CLASS}
            data-testid="reports-org-league"
            aria-labelledby="reports-org-league-heading"
          >
            <h1
              id="reports-org-league-heading"
              className="font-display text-lg font-semibold tracking-tight text-text-primary"
            >
              {t("org.league.title")}
            </h1>
            {leagueRead.status === "ok" ? (
              <OrganizationLeagueView
                league={leagueRead.league}
                organizationName={leagueRead.organizationName}
                finishedProjects={leagueRead.finishedProjects}
                untitledProject={(await getTranslations("projects"))("untitledProject")}
                teamsRead={leagueRead.teams === "read"}
                selectedActivity={sp.activity ?? null}
                locale={locale}
                t={tLeague}
                activityName={activityName}
              />
            ) : (
              <p className={EMPTY_CLASS} data-testid="reports-org-league-unavailable" data-reason={leagueRead.reason}>
                {leagueRead.reason === "partial" ? tLeague("partial") : t("state.unavailable")}
              </p>
            )}
          </section>}
        </>
      )}

      {/* The worker hours file — for whoever manages the active organization. */}
      {crewHours !== null && <section
        className={SECTION_CLASS}
        data-testid="reports-org-hours"
        aria-labelledby="reports-org-hours-heading"
      >
        <h1
          id="reports-org-hours-heading"
          className="font-display text-lg font-semibold tracking-tight text-text-primary"
        >
          {t("org.hours.title")}
        </h1>
        {crewHours.company.kind === "ok" ? (
          <CrewHoursForm
            locale={locale}
            organizationId={crewHours.company.organizationId}
            from={isIsoDay(sp.from) ? sp.from : crewHours.month.start}
            to={isIsoDay(sp.to) ? sp.to : crewHours.month.end}
            failed={sp.failed === "1"}
          />
        ) : (
          <p className={EMPTY_CLASS} data-testid="reports-org-hours-unavailable">
            {isEmployerContextFailure(crewHours.company.reason) ? t("state.unavailable") : t("journalWindow.noOrg")}
          </p>
        )}
      </section>}
    </div>
  );
}

function OrgSections({
  view,
  selected,
  t,
  locale,
  journalWindowKey,
  journalDetail,
  journalNarrowed,
  reviewable,
  currentOrg,
  mayOpenOwnRequests,
  activityName,
  untimedWords,
}: {
  view: OrgReportsView;
  selected: string;
  t: Translate;
  locale: string;
  /** Non-null = the journal detail is expanded on this window. */
  journalWindowKey: JournalWindowKey | null;
  journalDetail: JournalWindowReport | null;
  journalNarrowed: JournalNarrowed | null;
  /** The entries this reader may decide on. */
  reviewable: ReadonlySet<string>;
  /** The organization these figures were read for: its links name it. */
  currentOrg: string | null;
  /** The buyer room, where a customer's own requests are, admits customers only. */
  mayOpenOwnRequests: boolean;
  activityName: (key: string) => string;
  untimedWords: (n: number) => string;
}): ReactNode {
  const { demand, projects, tasks, documents, finance, journal } = view;
  // The needs page is the organization's: without one it refuses the reader.
  const requestsHref =
    demand.state === "ok"
      ? keepWorkspaceParam("/dashboard/company/needs#demand-intake", currentOrg)
      : mayOpenOwnRequests
        ? "/dashboard/buyer"
        : null;
  const needsHref = (figure: DemandFigure) =>
    keepWorkspaceParam(`/dashboard/company/needs?show=${figure}#company-needs-figure`, currentOrg);
  const projectsHref = (query = "") => keepWorkspaceParam(`/dashboard/projects${query}`, currentOrg);
  return (
    <>
      {/* Org 1 — own demand requests. */}
      {selected === "demand" && <section
        className={SECTION_CLASS}
        data-testid="reports-org-demand"
        aria-labelledby="reports-org-demand-heading"
      >
        <h1
          id="reports-org-demand-heading"
          className="font-display text-lg font-semibold tracking-tight text-text-primary"
        >
          {t("org.demand.title")}
        </h1>
        {demand.state === "ok" ? (
          <>
            {/* W8/W14-6: the ORGANIZATION rollup (org demand spine). */}
            <dl
              className="grid grid-cols-2 gap-2 sm:grid-cols-4"
              data-testid="reports-org-demand-rollup"
            >
              <MetricTile label={t("org.demand.open")} value={demand.open} href={needsHref("open")} />
              <MetricTile label={t("org.demand.total")} value={demand.total} href={needsHref("total")} />
              <MetricTile
                label={t("org.demand.structured")}
                value={demand.structured}
                href={needsHref("structured")}
              />
              {/* People across needs: no list holds them, each need shows its own. */}
              <MetricTile
                label={t("org.demand.shortlisted")}
                value={demand.shortlisted}
              />
              {demand.interest && demand.interest.state === "ok" ? (
                <MetricTile
                  label={t("org.demand.interest")}
                  value={demand.interest.total}
                />
              ) : null}
              {demand.timeToFill && demand.timeToFill.state === "measured" ? (
                <MetricTile
                  label={t("org.demand.timeToFillDays")}
                  value={demand.timeToFill.medianDays}
                />
              ) : null}
            </dl>
            {/* A-12: an unmeasured fact is SAID to be unmeasured — never a
                zero. Production has no accepted bookings yet, so time-to-fill
                has no denominator. */}
            {!demand.timeToFill || demand.timeToFill.state === "unmeasured" ? (
              <p
                className={EMPTY_CLASS}
                data-testid="reports-demand-ttf-unmeasured"
              >
                {t("org.demand.timeToFillUnmeasured")}
              </p>
            ) : null}
            <BasisNote t={t} basisKey="orgDemandOrg" />
          </>
        ) : demand.state === "own" ? (
          <>
            {/* Personal fallback: no org context resolved — these are the
                caller's OWN requests, and the basis label says so. */}
            <dl className="grid grid-cols-2 gap-2 sm:max-w-sm">
              <MetricTile label={t("org.demand.open")} value={demand.open} href={requestsHref ? `${requestsHref}?status=open` : undefined} />
              <MetricTile label={t("org.demand.total")} value={demand.total} href={requestsHref ?? undefined} />
            </dl>
            <BasisNote t={t} basisKey="orgDemand" />
          </>
        ) : (
          <>
            <UnavailableNote t={t} state={demand.state} />
            <BasisNote t={t} basisKey="orgDemand" />
          </>
        )}
        {requestsHref ? (
          <Link
            href={requestsHref as "/dashboard"}
            className={LINK_CLASS}
            data-testid="reports-link-demand"
          >
            {t("org.demand.link")} →
          </Link>
        ) : null}
      </section>}

      {/* Org 2 — own project status counts. */}
      {selected === "projects" && <section
        className={SECTION_CLASS}
        data-testid="reports-org-projects"
        aria-labelledby="reports-org-projects-heading"
      >
        <h1
          id="reports-org-projects-heading"
          className="font-display text-lg font-semibold tracking-tight text-text-primary"
        >
          {t("org.projects.title")}
        </h1>
        {projects.state === "ok" ? (
          projects.total === 0 ? (
            <p className={EMPTY_CLASS}>{t("org.projects.empty")}</p>
          ) : (
            <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {REPORT_PROJECT_STATUSES.map((s) => (
                <MetricTile
                  key={s}
                  label={t(`org.projects.status.${s}`)}
                  value={projects.byStatus[s]}
                  href={projectsHref(s === "completed" ? "?archived=1" : `?status=${s}`)}
                />
              ))}
              {projects.other > 0 ? (
                <MetricTile label={t("org.projects.other")} value={projects.other} href={projectsHref("?status=other")} />
              ) : null}
              <MetricTile label={t("org.projects.total")} value={projects.total} href={projectsHref("?status=all")} />
            </dl>
          )
        ) : (
          <UnavailableNote t={t} state={projects.state} />
        )}
        <BasisNote t={t} basisKey="orgProjects" />
        <Link
          href={projectsHref() as "/dashboard"}
          className={LINK_CLASS}
          data-testid="reports-link-projects"
        >
          {t("org.projects.link")} →
        </Link>
      </section>}

      {/* Org 3 — own task status counts (degrades until D2 is applied). */}
      {selected === "tasks" && <section
        className={SECTION_CLASS}
        data-testid="reports-org-tasks"
        aria-labelledby="reports-org-tasks-heading"
      >
        <h1
          id="reports-org-tasks-heading"
          className="font-display text-lg font-semibold tracking-tight text-text-primary"
        >
          {t("org.tasks.title")}
        </h1>
        {tasks.state === "ok" ? (
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <MetricTile label={t("org.tasks.open")} value={tasks.open} href="/dashboard/tasks?status=open" />
            {OPEN_WORK_TASK_STATUSES.map((s) => (
              <MetricTile
                key={s}
                label={t(`org.tasks.status.${s}`)}
                value={tasks.byStatus[s]}
                href={`/dashboard/tasks?status=${s}`}
              />
            ))}
          </dl>
        ) : (
          <UnavailableNote t={t} state={tasks.state} />
        )}
        <BasisNote t={t} basisKey="orgTasks" />
        <Link
          href={"/dashboard/tasks" as "/dashboard"}
          className={LINK_CLASS}
          data-testid="reports-link-tasks"
        >
          {t("org.tasks.link")} →
        </Link>
      </section>}

      {/* Org 4 — consented pool document readiness (aggregate counts only). */}
      {selected === "documents" && <section
        className={SECTION_CLASS}
        data-testid="reports-org-documents"
        aria-labelledby="reports-org-documents-heading"
      >
        <h1
          id="reports-org-documents-heading"
          className="font-display text-lg font-semibold tracking-tight text-text-primary"
        >
          {t("org.documents.title")}
        </h1>
        {documents.state === "ok" ? (
          documents.workers === 0 ? (
            <p className={EMPTY_CLASS}>{t("org.documents.empty")}</p>
          ) : (
            /* Aggregates only: whose document is behind a number is never
               read here, so no figure opens a list. */
            <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <MetricTile
                label={t("org.documents.workers")}
                value={documents.workers}
              />
              <MetricTile
                label={t("org.documents.expiring")}
                value={documents.expiring}
              />
              <MetricTile
                label={t("org.documents.attention")}
                value={documents.attention}
              />
            </dl>
          )
        ) : (
          <UnavailableNote t={t} state="unavailable" />
        )}
        <BasisNote t={t} basisKey="orgDocuments" />
        <Link
          href={"/dashboard/documents" as "/dashboard"}
          className={LINK_CLASS}
          data-testid="reports-link-documents"
        >
          {t("org.documents.link")} →
        </Link>
      </section>}

      {/* Org 5 — work-journal activity (V8 GAP 5): recorded entries in the
          org's engagements over the last seven calendar days, the current
          review queue, and how many of the window's entries are confirmed.
          Counts only — no rating, no score. The per-worker windowed detail
          (V8 GAP 4) expands INSIDE this section via ?journalWindow= — a
          same-page state, not a new surface (product gate A-09). */}
      {selected === "journal" && <section
        id="journal"
        className={SECTION_CLASS}
        data-testid="reports-org-journal"
        aria-labelledby="reports-org-journal-heading"
      >
        <h1
          id="reports-org-journal-heading"
          className="font-display text-lg font-semibold tracking-tight text-text-primary"
        >
          {t("org.journal.title")}
        </h1>
        {journal.state === "ok" ? (
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <MetricTile
              label={t("org.journal.recorded")}
              value={journal.recorded}
              href={journalHref({ organizationId: currentOrg, window: "week" })}
            />
            <MetricTile
              label={t("org.journal.awaitingReview")}
              value={journal.awaitingReview}
              href="/dashboard/inbox"
            />
            <MetricTile
              label={t("org.journal.confirmed")}
              value={journal.confirmed}
              href={journalHref({ organizationId: currentOrg, window: "week", confirmed: true })}
            />
          </dl>
        ) : (
          <UnavailableNote t={t} state={journal.state} />
        )}
        <BasisNote t={t} basisKey="journal" />
        {journalDetail === null || journalWindowKey === null ? (
          <Link
            href={journalHref({ organizationId: currentOrg, window: "week" }) as "/dashboard"}
            className={LINK_CLASS}
            data-testid="reports-link-journal-report"
          >
            {t("org.journal.link")} →
          </Link>
        ) : (
          <JournalWindowDetail
            t={t}
            locale={locale}
            windowKey={journalWindowKey}
            report={journalDetail}
            narrowed={journalNarrowed}
            reviewable={reviewable}
            organizationId={currentOrg}
            activityName={activityName}
            untimedWords={untimedWords}
          />
        )}
      </section>}

      {/* Org 6 — own finance records (degrades until I2 is applied). */}
      {selected === "finance" && <section
        className={SECTION_CLASS}
        data-testid="reports-org-finance"
        aria-labelledby="reports-org-finance-heading"
      >
        <h1
          id="reports-org-finance-heading"
          className="font-display text-lg font-semibold tracking-tight text-text-primary"
        >
          {t("org.finance.title")}
        </h1>
        {finance.state === "ok" ? (
          <dl className="grid grid-cols-2 gap-2 sm:max-w-sm">
            <MetricTile
              label={t("org.finance.overdue")}
              value={finance.overdueCount}
              href="/dashboard/finance?status=overdue"
            />
            <MetricTile
              label={t("org.finance.total")}
              value={finance.totalCount}
              href="/dashboard/finance"
            />
          </dl>
        ) : (
          <UnavailableNote t={t} state={finance.state} />
        )}
        <BasisNote t={t} basisKey="orgFinance" />
        <div className="flex flex-wrap gap-4">
          <Link
            href={"/dashboard/finance" as "/dashboard"}
            className={LINK_CLASS}
            data-testid="reports-link-finance"
          >
            {t("org.finance.link")} →
          </Link>
          {finance.state === "ok" ? (
            /* CSV route handler — a file download, not a page. */
            <a
              href={`/${locale}/dashboard/finance/export`}
              className={LINK_CLASS}
              data-testid="reports-export-finance-csv"
            >
              {t("exports.financeCsv")} →
            </a>
          ) : null}
        </div>
      </section>}
    </>
  );
}

const DETAIL_CELL_CLASS = "px-3 py-2 text-sm text-text-primary";
const DETAIL_NUM_CELL_CLASS = `${DETAIL_CELL_CLASS} text-right tabular-nums`;
const DETAIL_HEAD_CELL_CLASS =
  "px-3 py-2 text-left font-mono text-meta uppercase tracking-label text-text-muted";

/**
 * The windowed journal detail (V8 GAP 4), expanded INSIDE the journal
 * section: per-member WORK TIME and counts of recorded work entries over a
 * fixed UTC calendar window, with review state. Window switching is plain
 * links back to this page (?journalWindow=…#journal) — no client JS, no new
 * route.
 *
 * The hours (issue #1689, owner §14) come from the one work-intelligence
 * model over the window's own rows — the same figures the person page shows
 * the organization for one member, so the roll-up and the person view can
 * never disagree. Each member's name opens that person page. Counts,
 * durations and timestamps only; the basis line states that absence of
 * entries is not evidence of absence of work. No rating, no score.
 */
function JournalWindowDetail({
  t,
  locale,
  windowKey,
  report,
  narrowed,
  reviewable,
  organizationId,
  activityName,
  untimedWords,
}: {
  t: Translate;
  locale: string;
  windowKey: JournalWindowKey;
  report: JournalWindowReport;
  narrowed: JournalNarrowed | null;
  reviewable: ReadonlySet<string>;
  organizationId: string | null;
  activityName: (key: string) => string;
  untimedWords: (n: number) => string;
}): ReactNode {
  const dayFmt = createUtcFormatter(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  const numFmt = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const pctFmt = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 });
  const hours = (n: number) => t("journalWindow.hours", { hours: numFmt.format(n) });
  // The hours cell through the one composition (FN-3.43): hours where an
  // entry states them, entries without a duration as entries, never "0 h"
  // for work nobody timed. Day records keep their own line under the figure.
  const hoursCell = (work: JournalWindowWorkTime) =>
    recordedWorkWords(daysSaidApart(work), { hours, days: String, untimed: untimedWords });
  // No confirmed-hours figure beside work that states no hours: the
  // confirmed ENTRIES column of the same row carries what was confirmed.
  const confirmedHoursCell = (work: JournalWindowWorkTime) =>
    recordedWithoutHours(daysSaidApart(work)) ? "—" : hours(work.confirmedHours);
  /** Work time was measured for this report (the hours columns render only
   *  then — an unmeasured report shows counts, never "0 h"). */
  const measured = report.applied && report.totals.work !== null;
  /** One member's entries, listed one by one; null when they are on screen. */
  const entriesHref = ({ workerId }: { readonly workerId: string }) =>
    UUID_RE.test(workerId) && narrowed?.personId !== workerId
      ? journalHref({ ...narrowed, organizationId, window: windowKey, personId: workerId })
      : null;

  return (
    <div className="flex flex-col gap-3" data-testid="journal-window-report">
      <div className="flex flex-col gap-1">
        <h3 className="font-display text-base font-semibold text-text-primary">
          {t("journalWindow.title")}
        </h3>
        <p className="text-xs text-text-muted">{t("journalWindow.intro")}</p>
      </div>
      {narrowed ? (
        <p className="flex flex-wrap items-center gap-x-3 text-sm" data-testid="journal-window-narrowed">
          <span className="min-w-0 break-words font-medium text-text-primary">{narrowed.label}</span>
          <Link href={journalHref({ organizationId, window: windowKey }) as "/dashboard"} className={LINK_CLASS}>
            {narrowed.clearLabel}
          </Link>
        </p>
      ) : null}

      {/* Window switch — plain links, the server re-renders (no client state). */}
      <nav
        className="flex flex-wrap gap-2"
        aria-label={t("journalWindow.windowLabel")}
        data-testid="journal-window-switch"
      >
        {JOURNAL_WINDOW_KEYS.map((key) => (
          <Link
            key={key}
            href={journalHref({ ...narrowed, organizationId, window: key }) as "/dashboard"}
            aria-current={key === windowKey ? "page" : undefined}
            data-testid={`journal-window-link-${key}`}
            className={`inline-flex min-h-11 items-center rounded-md border px-3 py-1.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue ${
              key === windowKey
                ? "border-brand-blue bg-brand-blue/10 font-semibold text-brand-blue"
                : "border-ink-500 text-text-secondary hover:border-brand-blue hover:text-text-primary"
            }`}
          >
            {t(`journalWindow.window.${key}`)}
          </Link>
        ))}
      </nav>

      {!report.applied ? (
        <p className={EMPTY_CLASS} data-testid="journal-window-unavailable">
          {report.reason === "no-org"
            ? t("journalWindow.noOrg")
            : t("journalWindow.unavailable")}
        </p>
      ) : (
        <>
          {windowKey === "all" ? null : (
            <p className="font-mono text-meta uppercase tracking-label text-text-muted">
              {t("journalWindow.windowRange", {
                start: dayFmt(report.window.startIso) ?? report.window.startIso,
                end: dayFmt(report.window.endIso) ?? report.window.endIso,
              })}
            </p>
          )}

          {/* Entries that carry no usable duration are named, not folded into
              the hours as zero — the count column still holds them. */}
          {measured &&
          report.totals.work &&
          report.totals.work.entriesWithoutDuration > 0 ? (
            <p
              className="text-xs text-text-muted"
              data-testid="journal-window-without-duration"
            >
              {t("journalWindow.withoutDuration", {
                count: report.totals.work.entriesWithoutDuration,
              })}
            </p>
          ) : null}

          {report.totals.entries === 0 ? (
            <div
              className="flex flex-col gap-1 rounded-md border border-dashed border-ink-500 p-5"
              data-testid="journal-window-empty"
            >
              <p className="text-sm text-text-secondary">
                {t("journalWindow.empty")}
              </p>
              <p className="text-xs text-text-muted">
                {t("journalWindow.emptyNext")}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-md border border-ink-500">
              <table
                className="w-full min-w-[56rem] border-collapse"
                data-testid="journal-window-table"
              >
                <thead className="border-b border-ink-500 bg-ink-800/40">
                  <tr>
                    <th scope="col" className={DETAIL_HEAD_CELL_CLASS}>
                      {t("journalWindow.table.worker")}
                    </th>
                    {measured && (
                      <>
                        <th
                          scope="col"
                          className={`${DETAIL_HEAD_CELL_CLASS} text-right`}
                        >
                          {t("journalWindow.table.hours")}
                        </th>
                        <th
                          scope="col"
                          className={`${DETAIL_HEAD_CELL_CLASS} text-right`}
                        >
                          {t("journalWindow.table.confirmedHours")}
                        </th>
                        <th
                          scope="col"
                          className={`${DETAIL_HEAD_CELL_CLASS} text-right`}
                        >
                          {t("journalWindow.table.days")}
                        </th>
                      </>
                    )}
                    <th
                      scope="col"
                      className={`${DETAIL_HEAD_CELL_CLASS} text-right`}
                    >
                      {t("journalWindow.table.entries")}
                    </th>
                    <th
                      scope="col"
                      className={`${DETAIL_HEAD_CELL_CLASS} text-right`}
                    >
                      {t("journalWindow.table.awaitingReview")}
                    </th>
                    <th
                      scope="col"
                      className={`${DETAIL_HEAD_CELL_CLASS} text-right`}
                    >
                      {t("journalWindow.table.confirmed")}
                    </th>
                    <th
                      scope="col"
                      className={`${DETAIL_HEAD_CELL_CLASS} text-right`}
                    >
                      {t("journalWindow.table.returned")}
                    </th>
                    <th scope="col" className={DETAIL_HEAD_CELL_CLASS}>
                      {t("journalWindow.table.lastEntry")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {report.workers.map((w) => (
                    <tr
                      key={w.workerId}
                      className="border-b border-ink-600/60 last:border-b-0"
                      data-testid={`journal-window-worker-${w.workerId}`}
                    >
                      <td className={DETAIL_CELL_CLASS}>
                        {/* The member's name opens the person page — the
                            organization's full reading of this one person
                            (hours by period, kinds of work, skills, evidence)
                            over the same model. */}
                        {UUID_RE.test(w.workerId) ? (
                          <Link
                            href={`/dashboard/people/${w.workerId}` as "/dashboard"}
                            className="font-medium text-text-primary underline-offset-2 hover:text-brand-blue hover:underline"
                            data-testid={`journal-window-person-${w.workerId}`}
                          >
                            {w.name}
                          </Link>
                        ) : (
                          w.name
                        )}
                        {w.work?.mainActivity ? (
                          <span
                            className="mt-0.5 block text-meta text-text-muted"
                            data-testid={`journal-window-activity-${w.workerId}`}
                          >
                            {w.work.mainActivity.share > 0
                              ? t("journalWindow.mainlyShare", {
                                  activity: activityName(w.work.mainActivity.key),
                                  hours: numFmt.format(w.work.mainActivity.hours),
                                  percent: pctFmt.format(w.work.mainActivity.share),
                                  total: numFmt.format(w.work.hours),
                                })
                              : t("journalWindow.mainly", {
                                  activity: activityName(w.work.mainActivity.key),
                                  hours: numFmt.format(w.work.mainActivity.hours),
                                })}
                          </span>
                        ) : null}
                        {/* The entries column is off a narrow screen. */}
                        {entriesHref(w) ? (
                          <Link
                            href={entriesHref(w) as "/dashboard"}
                            className="flex min-h-11 w-fit items-center text-sm font-medium text-brand-blue underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue lg:hidden"
                            data-testid={`journal-window-entries-narrow-${w.workerId}`}
                          >
                            {t("journalWindow.table.entries")}: {w.entries}
                          </Link>
                        ) : null}
                      </td>
                      {measured && (
                        <>
                          <td
                            className={DETAIL_NUM_CELL_CLASS}
                            data-testid={`journal-window-hours-${w.workerId}`}
                          >
                            {w.work ? hoursCell(w.work) : "—"}
                            {w.work && w.work.dayUnits > 0 ? (
                              <span className="block text-meta text-text-muted">
                                {t("journalWindow.dayUnits", {
                                  days: numFmt.format(w.work.dayUnits),
                                })}
                              </span>
                            ) : null}
                          </td>
                          <td
                            className={DETAIL_NUM_CELL_CLASS}
                            data-testid={`journal-window-confirmed-hours-${w.workerId}`}
                          >
                            {w.work ? confirmedHoursCell(w.work) : "—"}
                          </td>
                          <td className={DETAIL_NUM_CELL_CLASS}>
                            {w.work ? w.work.daysWorked : "—"}
                          </td>
                        </>
                      )}
                      <td className={DETAIL_NUM_CELL_CLASS}>
                        {entriesHref(w) ? (
                          <Link
                            href={entriesHref(w) as "/dashboard"}
                            className="-my-2 inline-flex min-h-11 min-w-11 items-center justify-end font-medium text-brand-blue underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
                            data-testid={`journal-window-entries-${w.workerId}`}
                          >
                            {w.entries}
                          </Link>
                        ) : (
                          w.entries
                        )}
                      </td>
                      <td className={DETAIL_NUM_CELL_CLASS}>{w.awaitingReview}</td>
                      <td className={DETAIL_NUM_CELL_CLASS}>{w.confirmed}</td>
                      <td className={DETAIL_NUM_CELL_CLASS}>{w.returned}</td>
                      <td
                        className={`${DETAIL_CELL_CLASS} font-mono text-meta text-text-muted`}
                      >
                        {dayFmt(w.lastEntryAtIso) ?? "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr
                    className="border-t border-ink-500 bg-ink-800/40 font-semibold"
                    data-testid="journal-window-totals"
                  >
                    <td className={DETAIL_CELL_CLASS}>
                      {t("journalWindow.totals", {
                        count: report.totals.workers,
                      })}
                    </td>
                    {measured && report.totals.work && (
                      <>
                        <td
                          className={DETAIL_NUM_CELL_CLASS}
                          data-testid="journal-window-total-hours"
                        >
                          {hoursCell(report.totals.work)}
                          {report.totals.work.dayUnits > 0 ? (
                            <span className="block text-meta font-normal text-text-muted">
                              {t("journalWindow.dayUnits", {
                                days: numFmt.format(report.totals.work.dayUnits),
                              })}
                            </span>
                          ) : null}
                        </td>
                        <td
                          className={DETAIL_NUM_CELL_CLASS}
                          data-testid="journal-window-total-confirmed-hours"
                        >
                          {confirmedHoursCell(report.totals.work)}
                        </td>
                        <td className={DETAIL_NUM_CELL_CLASS}>
                          {report.totals.work.daysWorked}
                        </td>
                      </>
                    )}
                    <td className={DETAIL_NUM_CELL_CLASS}>
                      {report.totals.entries}
                    </td>
                    <td className={DETAIL_NUM_CELL_CLASS}>
                      {report.totals.awaitingReview}
                    </td>
                    <td className={DETAIL_NUM_CELL_CLASS}>
                      {report.totals.confirmed}
                    </td>
                    <td className={DETAIL_NUM_CELL_CLASS}>
                      {report.totals.returned}
                    </td>
                    <td className={DETAIL_CELL_CLASS} />
                  </tr>
                </tfoot>
              </table>
              {report.totals.reviewNotEnabled > 0 ? (
                <p
                  className="mt-2 text-meta text-text-muted"
                  data-testid="journal-window-review-not-enabled"
                >
                  {t("journalWindow.reviewNotEnabled", {
                    count: report.totals.reviewNotEnabled,
                  })}
                </p>
              ) : null}
            </div>
          )}

          {report.records && report.records.length > 0 ? (
            <JournalRecordLines
              records={report.records}
              reviewable={reviewable}
              organizationId={organizationId}
              locale={locale}
              words={{
                entries: t("journalWindow.table.entries"),
                review: {
                  confirmed: t("journalWindow.table.confirmed"),
                  awaiting: t("journalWindow.table.awaitingReview"),
                  returned: t("journalWindow.table.returned"),
                },
                hours,
                days: (n) => t("journalWindow.dayUnits", { days: numFmt.format(n) }),
                untimed: untimedWords,
                activity: activityName,
              }}
            />
          ) : null}

          {/* The organization's OWN hour ledger over the same window — beside
              the journal figures, never added to them (owner §19). Three
              states: measured, no ledger installed, could not be read. */}
          {report.organizationLedger !== null ? (
            <p
              className="text-xs text-text-secondary"
              data-testid="journal-window-organization-ledger"
              data-state={report.organizationLedger.state}
            >
              {report.organizationLedger.state === "measured"
                ? t("journalWindow.ledger.measured", {
                    hours: numFmt.format(report.organizationLedger.hours),
                    workers: report.organizationLedger.workers,
                  }) +
                  (report.organizationLedger.truncated
                    ? ` ${t("journalWindow.ledger.truncated", { count: report.organizationLedger.rows })}`
                    : "")
                : report.organizationLedger.state === "none"
                  ? t("journalWindow.ledger.none")
                  : t("journalWindow.ledger.unknown")}
            </p>
          ) : null}

          {/* The calculation basis — including the "no entries ≠ no work" rule. */}
          <p
            className="rounded-md border border-ink-600 bg-ink-800/40 px-3 py-2 text-meta leading-relaxed text-text-muted"
            data-testid="journal-window-basis"
          >
            <span className="font-mono uppercase tracking-label">
              {t("journalWindow.basisLabel")}:
            </span>{" "}
            {t("journalWindow.basis")}
          </p>
        </>
      )}

      <Link
        href={"/dashboard/reports?view=journal#journal" as "/dashboard"}
        className={LINK_CLASS}
        data-testid="journal-window-collapse"
      >
        {t("journalWindow.collapse")}
      </Link>
    </div>
  );
}
