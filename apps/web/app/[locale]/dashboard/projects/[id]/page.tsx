import { PROJECT_LIST_BACK_PARAM, carryProjectListBack, readProjectListBack } from "@/lib/projects/project-list-address";
import { readProjectResponsibilities } from "@/lib/projects/responsible-projects";
import { ResponsibilityBadge, ResponsibilityFacts, ResponsibilityUnavailable, responsibilityLabels } from "@/components/app/projects/responsibility-cards";
import { Suspense } from "react";
import { chipLinkClassName } from "@/components/ui/Chip";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { groupWorkAreas, UNKNOWN_WORK_AREA } from "@/lib/projects/work-areas";
import {
  Activity,
  CalendarDays,
  MapPin,
  MessageSquare,
  NotebookPen,
  Users,
} from "lucide-react";

import { getWorkspaceContext } from "@/lib/company/active-organization";
import { createClient } from "@/lib/supabase/server";
import { readProjectCanonicalMap } from "@/lib/projects/projects";
import { callerManagesProject } from "@/lib/projects/project-manage-authority";
import { getProjectStadium, projectEntriesTodayHref } from "@/lib/projects/stadium";
import { getProjectTeamAssignments } from "@/lib/projects/team-assignment";
import { crewCompany, projectPageTeams } from "@/lib/projects/project-page-teams";
import { readProjectCompanies } from "@/lib/projects/project-companies";
import { Notice } from "@/components/ui/Notice";
import { StructureTree } from "@/components/ui/StructureTree";
import { CrewCompany, RosterCompany, UnlessSupplied } from "@/components/app/projects/crew-company";
import { ProjectCourseTrack } from "@/components/app/projects/project-course-track";
import { deriveProjectCourse } from "@/lib/projects/project-course";
import { ProjectForecastPanel } from "@/components/app/projects/project-forecast-panel";
import { readSavedForecasts } from "@/lib/forecast/saved-forecasts";
import { readProjectForecast } from "@/lib/forecast/forecast-read";
import { ProjectWeekGoal } from "@/components/app/projects/project-week-goal";
import { deriveWeeklyGoal } from "@/lib/projects/weekly-goal";
import { buildProjectTeamView } from "@/lib/projects/team-view-model";
import { loadProjectTeamFacts, loadProjectTeamPeople } from "@/lib/projects/team-view-read";
import { READINESS_STATUSES, type ReadinessStatus } from "@/lib/projects/operations-derive";
import { listProjectTasks } from "@/lib/tasks/tasks";
import { listProjectStages } from "@/lib/projects/stages";
import { ProjectFirstStep } from "@/components/app/projects/project-first-step";
import { ProjectTraceRegion } from "@/components/app/projects/project-trace";
import { loadProjectTrace } from "@/lib/projects/project-trace-server";
import { viewerWorkToday } from "@/lib/time/viewer-day";
import { getWorkerProjectView } from "@/lib/projects/worker-project-access";
import { WorkerProjectPanel } from "@/components/app/worker-project-panel";
import {
  deriveProjectLocation,
  formatProjectPlace,
} from "@/lib/projects/location";
import { ConfirmPulse } from "@/components/app/arena/confirm-pulse";
import { ProjectTeamView } from "@/components/app/projects/team-view/project-team-view";
import { NeedDoorLink } from "@/components/app/need-door-link";
import { CountUp } from "@/components/app/today/count-up";
import { ProjectWorkGallery } from "@/components/app/project-work-gallery";
import { CounterpartyLinkPanel } from "@/components/app/counterparty-link-panel";
import { readLinkCandidates } from "@/lib/journal/counterparty-review";
import { ProjectHistoricalWork } from "@/components/app/project-historical-work";
import { EvidenceMediaStrip } from "@/components/app/evidence-media-strip";
import { ProjectLinkedDocuments } from "@/components/app/linked-documents";
import { cn } from "@/lib/utils";
import { PageTitle } from "@/components/app/premium/page-title";
import { dashboardPageMetadata } from "@/lib/navigation/dashboard-metadata";
import { workspaceLinkGate } from "@/lib/navigation/workspace-link-gate";
import { keepWorkspaceParam, rowWorkspaceOf, workspaceParamOf } from "@/lib/navigation/workspace-href";
import { WORLD_BACK_PARAM, carryWorldBack, worldBack } from "@/lib/market-map/world-address";

// The document title names this page (WCAG 2.4.2) — lib/navigation/dashboard-metadata.ts.
export const generateMetadata = dashboardPageMetadata("/dashboard/projects/[id]");


export const dynamic = "force-dynamic";


/** Swallow a rejection for the early-return path only; awaiting `p` still rejects. */
function quiet<T>(p: Promise<T>): Promise<T> {
  p.catch(() => {});
  return p;
}

/**
 * The manager page's reads that depend only on the project id, started
 * together. Each one starts the moment its own input is ready: the merged
 * title after the canonical map, the trace after the stages and tasks, the
 * forecast after the viewer's day (a cookie). Same readers, same session,
 * same honest null/"unavailable" results as the former one-by-one waves.
 */
function startManagerReads(supabase: Awaited<ReturnType<typeof createClient>>, id: string) {
  const stages = quiet(listProjectStages(id).catch(() => null));
  const tasks = quiet(listProjectTasks(id).catch(() => null));
  const today = quiet(viewerWorkToday());
  const canonical = quiet(
    readProjectCanonicalMap(supabase, [id]).then(async ({ canonicalOf, fragmentsOf }) => {
      const mergedInto = canonicalOf.get(id) ?? null;
      const mergedIntoTitle = mergedInto
        ? (((await supabase.from("projects").select("title").eq("id", mergedInto).maybeSingle()).data?.title as
            | string
            | null) ?? null)
        : null;
      return { canonicalOf, fragmentsOf, mergedIntoTitle };
    }),
  );
  return {
    linkCandidates: quiet(readLinkCandidates(supabase, id)),
    teamAssignments: quiet(getProjectTeamAssignments([id])),
    canonical,
    stages,
    tasks,
    today,
    teamFacts: quiet(loadProjectTeamFacts(id, today.then((d) => d.todayIso)).catch(() => null)),
    trace: quiet(
      Promise.all([stages, tasks]).then(([s, t]) => loadProjectTrace(id, "manager", s, t)),
    ),
    forecast: quiet(today.then((d) => readProjectForecast(id, d.todayIso))),
  };
}

const CHIP_LINK =
  "inline-flex items-center gap-1.5 rounded-full border border-ink-500 bg-ink-800 min-h-11 px-3 py-1 font-mono text-meta uppercase tracking-label text-text-secondary transition-colors hover:border-brand-blue hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan";

/**
 * STADIONAS (TASK 07 slice 3) — the live project visualization. The project
 * as an arena: who is on the field today (real active assignments), their
 * positions (real primary professions), the day's journal pulse (real
 * RLS-readable entries), confirmation + F5 document-readiness signals.
 *
 * ONLY real data or honest empty states (handoff T07.3): an empty team says
 * "pradėk draftą", an unknown position says it is unknown, the needs model
 * does not exist yet and says so — no fake liveliness, no fake movements.
 */
export default async function ProjectStadiumPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<{ area?: string; forecastHistory?: string | string[]; [WORLD_BACK_PARAM]?: string | string[]; [PROJECT_LIST_BACK_PARAM]?: string | string[] }>;
}) {
  const { locale, id } = await params;
  const { area: rawArea, forecastHistory, [WORLD_BACK_PARAM]: cameFromMap, [PROJECT_LIST_BACK_PARAM]: fromProjects } = await searchParams;
  setRequestLocale(locale);
  // A `?org=` link naming another workspace: the switch (or "unavailable")
  // INSTEAD of the page, decided in this request before any read
  // (lib/navigation/workspace-link-gate.tsx).
  const linkGate = await workspaceLinkGate(`/dashboard/projects/${id}`, searchParams);
  if (linkGate) return linkGate;
  // In-page links keep the `org` this page was opened with (round 7).
  const currentOrg = workspaceParamOf(await searchParams);
  const listBack = readProjectListBack(fromProjects, currentOrg);
  const listLink = listBack ? (
    <Link href={`/${locale}${listBack}`} className="inline-flex min-h-11 w-fit items-center gap-2 underline" data-testid="project-list-back">
      {(await getTranslations("projects"))("myProjectsTitle")}
    </Link>
  ) : null;
  const t = await getTranslations("projectOps.stadium");
  const tOps = await getTranslations("projectOps");
  const tProf = await getTranslations("professions");
  // THE WAY BACK TO THE MAP (FN-12.1), only for a person who came from it:
  // the layer, time and place the map's own link carried. What arrives is
  // re-read through the map's address reader, never trusted; nothing valid
  // carried, no link. The page's own links carry it on (`areaHref`).
  const cameFrom = worldBack(cameFromMap);
  const mapLink = cameFrom
    ? { href: keepWorkspaceParam(`/${locale}${cameFrom.href}`, currentOrg), label: t("mapLink") }
    : undefined;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/${locale}/auth/login`);

  // RC2 role-aware routing (F11): one canonical project route that branches
  // by real permission. Managers get the stadium; an ASSIGNED worker gets a
  // scoped member view of their own project; only a user with genuinely no
  // relation sees the honest no-access state. Nobody with a valid relation
  // is ever dumped on a dead "this board is for managers" page.
  // Asked of the PROJECT, not of the acting identity (`callerManagesProject`):
  // an employee here who runs another company gets their own view, and a
  // manager acting as `worker` keeps the manager's.
  const managesProject = await callerManagesProject(id);
  // A manager's page reads seven more things that depend only on the project
  // id (and the viewer's day, which is a cookie, not a round trip). They used
  // to start one wave at a time AFTER the stadium; now they start beside it,
  // each under the same session/RLS as before. If the stadium says no access,
  // their results are simply never rendered. Each early promise gets a no-op
  // catch so an early return never leaves an unhandled rejection; the later
  // `await` still sees the same value or error as before.
  const early = managesProject ? startManagerReads(supabase, id) : null;
  const stadium = managesProject ? await getProjectStadium(id) : null;
  if (!stadium) {
    const [workerView, responsibilities, labels] = await Promise.all([
      getWorkerProjectView(id),
      readProjectResponsibilities({ projectId: id, organizationId: currentOrg }),
      responsibilityLabels(),
    ]);
    const card = responsibilities.status === "ok" ? responsibilities.rows[0] : undefined;
    if (workerView) {
      // Keep every worker action. A person assigned through a team can have
      // an unreadable project row and a separately granted responsibility.
      const view = !workerView.project && card ? { ...workerView, project: card } : workerView;
      return (
        <>
          {listLink}
          {card ? <ResponsibilityBadge label={labels.heading} /> : null}
          <WorkerProjectPanel locale={locale} projectId={id} view={view} mapLink={mapLink} />
        </>
      );
    }
    if (card || responsibilities.status === "unavailable") {
      return (
        <div className="mx-auto flex w-full max-w-content flex-col gap-4">
          {listLink ?? (
            <Link className="inline-flex min-h-11 items-center gap-2 underline"
              href={keepWorkspaceParam(`/${locale}/dashboard/projects`, currentOrg)}>
              {labels.back}
            </Link>
          )}
          {card ? (
            <section className="card-border flex flex-col gap-3 p-5 [overflow-wrap:anywhere]" data-testid="responsible-project">
              <ResponsibilityBadge label={labels.heading} />
              <PageTitle>{card.title ?? labels.untitled}</PageTitle>
              <ResponsibilityFacts project={card} locale={locale} labels={labels} />
              {mapLink ? <Link className="inline-flex min-h-11 items-center underline" href={mapLink.href}>{mapLink.label}</Link> : null}
            </section>
          ) : <ResponsibilityUnavailable labels={labels} />}
        </div>
      );
    }
    return (
      <div className="mx-auto flex w-full max-w-content flex-col gap-4">
        {listLink}
        <PageTitle>{t("eyebrow")}</PageTitle>
        <p
          className="card-border p-4 text-sm text-text-secondary"
          data-testid="stadium-not-authorized"
        >
          {tOps("notAuthorized")}
        </p>
      </div>
    );
  }

  const { ops, positions, entriesToday, entriesListed } = stadium;
  const hasTeam = ops.workers.length > 0;
  // Workers with a real relationship here + their active counterparty link
  // (null = unreadable, rendered as "could not load", never as "none").
  // The link candidates and the teams are independent reads, started beside
  // the stadium (startManagerReads).
  const reads = early ?? startManagerReads(supabase, id);
  const [linkCandidates, teamAssignments] = await Promise.all([
    reads.linkCandidates,
    reads.teamAssignments,
  ]);
  // WHICH teams work here (not only "N via team"). A read that failed is said
  // as such below - it is never shown as "no teams" (SEP-7).
  const teamRows = teamAssignments.status === "ok" ? (teamAssignments.byProject.get(id) ?? []) : [];
  const tTeam = await getTranslations("projectOps.stadium.teams");
  // People assigned one by one (a person who is also in a team stays here:
  // the individual assignment is the stronger fact, lib/projects/assigned-people.ts).
  const individuals = ops.workers.filter((w) => !w.viaTeam);

  // systemic-ux-project-v1: honest location status (no fake marker) + project
  // place line, reusing the signal-only market-map mappability rule.
  const location = deriveProjectLocation({
    city: ops.project.city,
    country: ops.project.country,
  });
  const place = formatProjectPlace(location);
  const tLoc = await getTranslations("projectOps.stadium.location");
  const tComm = await getTranslations("projectOps.stadium.communication");
  const locationStatusText =
    location.status === "missing"
      ? tLoc("statusMissing")
      : location.status === "verified"
        ? tLoc("statusVerified")
        : location.status === "unverified"
          ? tLoc("statusUnverified")
          : tLoc("statusTextOnly");

  const positionLabel = (workerId: string) => {
    const slug = positions.get(workerId) ?? null;
    if (slug && tProf.has(slug)) return tProf(slug);
    if (slug) return slug.replace(/-/g, " ");
    return t("positionUnknown");
  };

  // ── WORK AREAS (premium project field, 2026-09-29) ──────────────────────
  // People organized around the work: grouped by each person's PRIMARY
  // profession — the fact the stadium already reads. An assignment carries
  // no trade, so the grouping is named for what it is ("by primary
  // profession") and a person with none sits in an explicit unknown area.
  const UNKNOWN_AREA = UNKNOWN_WORK_AREA;
  const areas = groupWorkAreas({
    workers: ops.workers,
    positions,
    labelOf: (slug) => (tProf.has(slug) ? tProf(slug) : slug.replace(/-/g, " ")),
    unknownLabel: t("areaUnknown"),
  });
  const selectedArea = areas.some((a) => a.key === rawArea) ? rawArea! : null;
  const shownAreas = selectedArea ? areas.filter((a) => a.key === selectedArea) : areas;
  const areaHref = (key: string | null) =>
    carryProjectListBack(
      keepWorkspaceParam(
        carryWorldBack(
          `/${locale}/dashboard/projects/${id}${key ? `?area=${encodeURIComponent(key)}` : ""}#stadium-field`,
          cameFrom,
        ),
        currentOrg,
      ),
      listBack,
    );
  const AREA_TONES = [
    "bg-brand-cyan/70",
    "bg-brand-blue/70",
    "bg-brand-violet/70",
    "bg-brand-orange/70",
    "bg-state-success/60",
    "bg-brand-purple/70",
  ];
  const toneOf = (i: number, key: string) =>
    key === UNKNOWN_AREA ? "bg-ink-500" : AREA_TONES[i % AREA_TONES.length];

  // CONSOLIDATION (marker 20260930120000): a fragment says where it was merged
  // and links there; a canonical project says how many rows it now includes.
  // Both rows and all their records are kept.
  // The merged-into title is read as soon as the canonical map lands.
  const { canonicalOf, fragmentsOf, mergedIntoTitle } = await reads.canonical;
  const mergedInto = canonicalOf.get(id) ?? null;
  const mergedFragments = fragmentsOf.get(id)?.length ?? 0;

  // The project course: the stages the manager's session reads (stage RLS),
  // through the same model the assigned workers' view uses.
  const [courseStages, courseToday, courseTasks] = await Promise.all([
    reads.stages,
    reads.today,
    reads.tasks,
  ]);
  // THE TEAM BY STAGE: the same stages, tasks and teams, plus the hours, plan
  // and leave this manager may already read (lib/projects/team-view-read.ts).
  const [teamFacts, teamPeople, companies] = await Promise.all([
    reads.teamFacts,
    loadProjectTeamPeople(
      id,
      ops.project.organizationId ?? null,
      ops.workers.map((w) => w.workerId),
      reads.stages,
    ).catch(() => null),
    readProjectCompanies(ops.project.organizationId ?? null, teamRows, [
      ...individuals.map((w) => w.workerId),
      ...teamRows.flatMap((r) => r.members.flatMap((m) => (m.workerId ? [m.workerId] : []))),
    ]).catch(() => null),
  ]);
  const pageTeams = projectPageTeams(teamRows);
  // One read per need: the names stream in, the page does not wait for them.
  const supplierOf = async (teamOrgId: string) =>
    companies ? crewCompany(teamRows, teamOrgId, await companies.suppliers) : null;
  // The project's own company, beside a person on its active roster.
  const ownCompany = (workerId: string | undefined) =>
    workerId && companies?.own?.workerIds.has(workerId) && companies.own.name.trim() ? (
      <RosterCompany name={companies.own.name} t={tTeam} />
    ) : null;
  // The move simulation reads the ACTIVE organization workspace. This page
  // opens through bare links too, and for a project of another organization
  // than the active one, so that door names the project's OWN organization
  // (one of the person's workspaces, `rowWorkspaceOf`); the planning page's
  // gate offers the switch before any read. Else the page's own `org`.
  const moveWorkspace =
    rowWorkspaceOf(ops.project.organizationId, (await getWorkspaceContext()).workspaces) ?? currentOrg;
  const teamView = buildProjectTeamView({
    projectId: id,
    todayIso: courseToday.todayIso,
    viewerProfileId: user.id,
    workers: ops.workers,
    professionOf: positionLabel,
    stages: courseStages,
    tasks: courseTasks,
    teams: teamAssignments.status === "ok" ? teamRows : null,
    responsible: teamPeople?.responsible ?? null,
    hours: teamFacts?.hours ?? null,
    plan: teamFacts?.plan ?? null,
    absences: teamFacts?.absences ?? null,
    photos: teamPeople?.photos ?? new Map<string, string | null>(),
    openable: teamPeople?.openable ?? null,
    roles: teamPeople?.roles ?? null,
    bind: (href) => keepWorkspaceParam(href, currentOrg),
    bindMove: (href) => keepWorkspaceParam(href, moveWorkspace),
    completed: ops.project.status === "completed",
    merged: mergedInto !== null,
  });
  const readinessLabels = Object.fromEntries(
    READINESS_STATUSES.map((s) => [s, tOps(`readinessStatuses.${s}`)]),
  ) as Record<ReadinessStatus, string>;
  const stadiumCourse = deriveProjectCourse(courseStages, courseToday.todayIso);
  // This week's goal over every task the manager's session reads.
  const stadiumWeekGoal = deriveWeeklyGoal(courseTasks, { todayIso: courseToday.todayIso, scope: "project" });
  // KAS PASIKEITĖ PROJEKTE: the team's chain as counts + the project's own
  // facts, over the stages and tasks this page already read.
  // The project forecast (SEP-1: a forecast, never a fact), read on demand for
  // this manager from the project's recorded facts — lib/forecast/forecast-read.ts.
  const [projectTrace, forecastRead] = await Promise.all([reads.trace, reads.forecast]);
  const showHistory = forecastHistory === "1";
  const historyBase = areaHref(selectedArea).split("#", 1)[0];
  const historyHref = showHistory
    ? `${historyBase}#project-forecast`
    : `${historyBase}${historyBase.includes("?") ? "&" : "?"}forecastHistory=1#project-forecast`;
  const history = showHistory && managesProject && forecastRead.state !== "not_manager"
    ? await readSavedForecasts(id, { supabase, userId: user.id, locale })
    : null;

  /** Place and dates are changed on the operations page's own form. */
  const factsHref = keepWorkspaceParam(`/${locale}/dashboard/projects/${id}/operations#ops-manage`, currentOrg);

  return (
    <div className="mx-auto flex w-full max-w-content flex-col gap-6" data-testid="project-stadium">
      {/* ── Arena header: real project facts only ── */}
      <header className="flex flex-col gap-2">
        {listLink}
        {mapLink ? (
          <Link
            href={mapLink.href}
            className="inline-flex min-h-11 w-fit items-center text-sm font-medium text-brand-blue hover:underline"
            data-testid="project-map-link"
          >
            ← {mapLink.label}
          </Link>
        ) : null}
        <span className="inline-flex items-center gap-2 font-mono text-meta uppercase tracking-label text-text-muted">
          <Activity className="h-3.5 w-3.5" aria-hidden />
          {t("eyebrow")}
        </span>
        <PageTitle>{ops.project.title ?? tOps("untitledProject")}</PageTitle>
        {mergedInto ? (
          <p className="text-sm text-text-secondary" data-testid="project-merged-into">
            {t("merged.into")}{" "}
            <Link href={keepWorkspaceParam(`/${locale}/dashboard/projects/${mergedInto}`, currentOrg)} className="font-medium text-brand-blue hover:underline">
              {mergedIntoTitle ?? t("merged.canonical")} →
            </Link>
          </p>
        ) : null}
        {ops.project.organizationId &&
        (await getWorkspaceContext()).workspaces.some(
          (w) => w.kind === "organization" && w.id === ops.project.organizationId,
        ) ? (
          /* The project's organization, one door away (#3354): its history
             and projects. Shown only to the organization's members, the same
             rule that door applies — an assigned person from outside would
             reach an empty page. The workspace list is request-cached (the
             layout already read it), so this adds no round trip. */
          <Link
            href={keepWorkspaceParam(`/${locale}/dashboard/company/history?org=${ops.project.organizationId}`, currentOrg)}
            className="w-fit text-sm font-medium text-brand-blue hover:underline"
            data-testid="project-organization-link"
          >
            {t("organizationLink")} →
          </Link>
        ) : null}
        {mergedFragments > 0 ? (
          <p className="text-meta text-text-muted" data-testid="project-merged-fragments">
            {t("merged.includes", { count: mergedFragments })}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {ops.project.city ? (
            <Link href={factsHref} className={CHIP_LINK} data-testid="stadium-chip-place">
              <MapPin className="h-3 w-3" aria-hidden />
              {ops.project.city}
            </Link>
          ) : null}
          {ops.project.startDate ? (
            <Link href={factsHref} className={CHIP_LINK} data-testid="stadium-chip-start">
              <CalendarDays className="h-3 w-3" aria-hidden />
              {ops.project.startDate}
            </Link>
          ) : null}
          <a href="#stadium-field" className={CHIP_LINK} data-testid="stadium-chip-people">
            <Users className="h-3 w-3" aria-hidden />
            {t("fieldCount", { n: ops.counters.totalAssigned })}
            {(ops.counters.viaTeam ?? 0) > 0 ? (
              <span data-testid="field-via-team">
                {" · "}
                {t("fieldViaTeam", { n: ops.counters.viaTeam ?? 0 })}
              </span>
            ) : null}
          </a>
        </div>

        {/* W11 F7 — the way into this project's operating centre sits WITH the
            project's identity, not below the whole arena. It used to be the
            last element on a page that runs location → communication → confirm
            pulse → today's pulse → the field → the gallery → positions, so on
            a phone it was several screens of scrolling past the answer the
            manager already had. Same route, same manager-only destination;
            only its position changed, so nothing new is claimed. */}
        <Link
          href={keepWorkspaceParam(`/${locale}/dashboard/projects/${id}/operations`, currentOrg)}
          data-testid="stadium-open-operations"
          className="inline-flex min-h-11 w-fit items-center gap-1.5 rounded-md border border-brand-blue/40 px-4 py-2.5 text-sm font-medium text-brand-blue transition-colors duration-fast hover:bg-brand-blue/10"
        >
          {t("openOps")} →
        </Link>

        {/* THE FORMATION — who is on this project, by work area: the real
            count per primary profession as one band, each segment a door
            into that area of the field below. Counts, never a score. */}
        {hasTeam ? (
          <div
            className="mt-2 flex flex-col gap-3 rounded-2xl border border-ink-600 bg-surface-1/60 p-4 sm:p-6"
            data-testid="stadium-formation"
          >
            <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
              <div className="flex flex-col">
                <span className="font-mono text-meta uppercase tracking-label text-text-muted">
                  {place ?? t("teamLabel")}
                </span>
                <a
                  href="#stadium-field"
                  className="w-fit font-display text-4xl font-bold leading-none tracking-tightest text-text-primary tabular-nums transition-colors hover:text-brand-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan sm:text-5xl"
                  aria-label={t("fieldCount", { n: ops.workers.length })}
                  data-testid="stadium-team-count"
                >
                  {ops.workers.length}
                </a>
              </div>
              <span className="font-mono text-meta uppercase tracking-label text-text-muted">
                {t("areaBasis")}
              </span>
            </div>
            <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-ink-800" aria-hidden>
              {areas.map((a, i) => (
                <span
                  key={a.key}
                  className={cn("rhythm-grow-x h-full border-r border-ink-900 last:border-r-0", toneOf(i, a.key))}
                  style={{ width: `${(a.workers.length / ops.workers.length) * 100}%`, animationDelay: `${i * 60}ms` }}
                />
              ))}
            </div>
            <nav aria-label={t("areasLabel")} className="flex flex-wrap gap-2" data-testid="stadium-areas">
              <Link
                href={areaHref(null)}
                aria-current={selectedArea === null ? "true" : undefined}
                className={chipLinkClassName(selectedArea === null)}
              >
                {t("allAreas")}
                <span className="tabular-nums text-text-primary">{ops.workers.length}</span>
              </Link>
              {areas.map((a, i) => (
                <Link
                  key={a.key}
                  href={areaHref(a.key)}
                  aria-current={selectedArea === a.key ? "true" : undefined}
                  data-testid={`stadium-area-${a.key}`}
                  className={chipLinkClassName(selectedArea === a.key)}
                >
                  <span aria-hidden className={cn("size-2 rounded-full", toneOf(i, a.key))} />
                  {a.label}
                  <span className="font-mono tabular-nums text-text-primary">{a.workers.length}</span>
                </Link>
              ))}
            </nav>
          </div>
        ) : null}
      </header>

      {/* ── THE PROJECT COURSE (Future Experience C): the same route the
            assigned workers see — one shared goal for the whole team. ── */}
      <ProjectCourseTrack course={stadiumCourse} locale={locale} projectId={id} />
      <ProjectForecastPanel
        read={forecastRead}
        locale={locale}
        projectId={id}
        workspaceId={currentOrg}
        history={history}
        projectIsDraft={ops.project.status === "draft"}
        historyHref={managesProject ? historyHref : undefined}
      />
      <ProjectWeekGoal goal={stadiumWeekGoal} locale={locale} projectId={id} />
      {/* Where the course or the week has nothing to draw: the REAL first
          step (the stages panel, the task form), never a decorative screen. */}
      <ProjectFirstStep
        projectId={id}
        stagesMissing={stadiumCourse.kind === "none"}
        tasksMissing={stadiumWeekGoal.kind === "none"}
      />
      <ProjectTraceRegion trace={projectTrace} locale={locale} reviewHref="/dashboard/inbox/quick" />

      {/* ── THE FIELD comes first: the people around the work are what a
            manager opens this page for. Location, communication and the
            pulses follow — same sections, same facts. ── */}
      {/* ── THE FIELD: real assigned workers as positioned cards ── */}
      <section id="stadium-field" className="flex scroll-mt-20 flex-col gap-3" data-testid="stadium-field">
        <h2 className="font-mono text-meta uppercase tracking-label text-text-muted">
          {t("fieldTitle")}
        </h2>
        {hasTeam ? null : (
          <div
            className="card-border flex flex-col items-start gap-3 p-6"
            data-testid="stadium-empty-team"
          >
            <p className="text-sm leading-relaxed text-text-secondary">
              {t("emptyTeam")}
            </p>
            <Link
              href={keepWorkspaceParam(`/${locale}/dashboard/projects#project-teams`, currentOrg)}
              data-testid="stadium-draft-cta"
              className="inline-flex min-h-11 items-center gap-2 rounded-md bg-gradient-cta px-5 py-3 text-sm font-semibold text-text-on-brand transition-transform duration-fast ease-out hover:-translate-y-0.5"
            >
              {t("emptyTeamCta")} →
            </Link>
          </div>
        )}
        {/* The people by the stage they really hold work in, the places nobody
            holds, and the team's figures (lib/projects/team-view-model.ts). */}
        {hasTeam || teamView.lanes.length > 0 || teamView.looseTasks.length > 0 ? (
          <ProjectTeamView
            view={teamView}
            projectId={id}
            readinessLabels={readinessLabels}
            focusIds={selectedArea ? shownAreas.flatMap((a) => a.workers.map((w) => w.workerId)) : null}
            needDoor={
              <NeedDoorLink
                surface="project_positions"
                forceNeedAudience
                testId="team-open-need-door"
                className="inline-flex min-h-11 items-center text-sm font-medium text-brand-blue underline-offset-4 hover:underline"
              />
            }
          />
        ) : null}
      </section>

      {/* ── WHO WORKS HERE, AS A STRUCTURE: project → teams → people, plus the
            people assigned one by one. The same rows the assignment screen
            reads; changing them stays there. Shared StructureTree (DESIGN §10). ── */}
      {teamAssignments.status !== "ok" || hasTeam || pageTeams.length > 0 ? (
        <section id="stadium-teams" className="flex scroll-mt-20 flex-col gap-3" data-testid="stadium-teams">
          <h2 className="font-mono text-meta uppercase tracking-label text-text-muted">
            {tTeam("title")}
          </h2>
          {teamAssignments.status !== "ok" ? (
            <Notice tone="error" testId="stadium-teams-unavailable">
              {tTeam("unavailable")}
            </Notice>
          ) : null}
          <StructureTree
            label={tTeam("title")}
            testId="stadium-structure"
            openDepth={2}
            nodes={[
              {
                id: "project",
                label: ops.project.title ?? t("eyebrow"),
                count: ops.counters.totalAssigned,
                children: [
                  ...pageTeams.map((team) => ({
                    id: `team-${team.teamOrgId}`,
                    label: (
                      <span className="break-words" data-testid="stadium-team">
                        {team.name ?? tTeam("unnamed")}
                      </span>
                    ),
                    meta: (
                      <>
                        {tTeam("kindTeam")}
                        <Suspense fallback={null}>
                          <CrewCompany company={supplierOf(team.teamOrgId)} t={tTeam} />
                        </Suspense>
                      </>
                    ),
                    count: team.members.length,
                    empty: tTeam("noMembers"),
                    children: team.members.map((m) => ({
                      id: `team-${team.teamOrgId}-${m.key}`,
                      meta: ownCompany(m.workerId) ? (
                        <Suspense fallback={null}>
                          <UnlessSupplied company={supplierOf(team.teamOrgId)}>{ownCompany(m.workerId)}</UnlessSupplied>
                        </Suspense>
                      ) : null,
                      label: (
                        <span className="break-words" data-testid="stadium-team-member">
                          {m.workerId ? (
                            <Link
                              href={`/${locale}/dashboard/people/${m.workerId}`}
                              className="inline-flex min-h-11 items-center break-words underline-offset-4 hover:text-brand-blue hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan"
                            >
                              {m.name ?? tTeam("unnamedMember")}
                            </Link>
                          ) : (
                            (m.name ?? tTeam("unnamedMember"))
                          )}
                        </span>
                      ),
                    })),
                  })),
                  ...(individuals.length > 0
                    ? [
                        {
                          id: "individual",
                          label: <span data-testid="stadium-individual">{tTeam("individual")}</span>,
                          count: individuals.length,
                          children: individuals.map((w) => ({
                            id: `person-${w.workerId}`,
                            label: (
                              <Link
                                href={`/${locale}/dashboard/people/${w.workerId}`}
                                className="break-words underline-offset-4 hover:underline focus-visible:underline"
                              >
                                {w.name}
                              </Link>
                            ),
                            meta: (
                              <>
                                {[teamPeople?.roles?.get(w.workerId)?.role, positionLabel(w.workerId)]
                                  .filter(Boolean)
                                  .join(" · ")}
                                {ownCompany(w.workerId) ? <> · {ownCompany(w.workerId)}</> : null}
                              </>
                            ),
                          })),
                        },
                      ]
                    : []),
                ],
                // "No team yet" only when the teams were read: an unreadable
                // team read (the notice above) never also says "no team".
                ...(teamAssignments.status === "ok" ? { empty: t("emptyTeam") } : {}),
              },
            ]}
          />
          <Link
            href={keepWorkspaceParam(`/${locale}/dashboard/projects#project-teams`, currentOrg)}
            className="inline-flex min-h-11 items-center self-start text-sm font-medium text-brand-blue underline-offset-4 hover:underline focus-visible:underline"
            data-testid="stadium-teams-manage"
          >
            {tTeam("manage")} →
          </Link>
        </section>
      ) : null}

      {/* ── Location: a project is a real work object, with honest place
            context. NO fake marker — a map point only ever appears with
            verified coordinates (systemic-ux-project-v1). ── */}
      <section
        className="card-border relative flex flex-col gap-2 p-5 transition-colors hover:border-brand-blue"
        data-testid="project-location"
        data-location-status={location.status}
      >
        <h2 className="inline-flex items-center gap-2 font-mono text-meta uppercase tracking-label text-text-muted">
          <MapPin className="h-3.5 w-3.5" aria-hidden />
          {tLoc("title")}
        </h2>
        {place ? (
          <p className="text-base font-semibold text-text-primary">{place}</p>
        ) : null}
        <Link
          href={factsHref}
          className="inline-flex min-h-11 w-fit items-center text-xs leading-relaxed text-text-secondary underline-offset-4 after:absolute after:inset-0 after:rounded-card after:content-[''] hover:text-text-primary hover:underline focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-brand-cyan"
          data-testid="project-location-edit"
        >
          {locationStatusText}
        </Link>
        {!location.mappable && (
          <div
            className="mt-1 flex items-center gap-2 rounded-md border border-dashed border-ink-500 px-3 py-3 text-meta leading-relaxed text-text-muted"
            data-testid="project-location-no-marker"
          >
            <MapPin className="h-4 w-4 shrink-0 text-text-muted" aria-hidden />
            {tLoc("noMarkerNote")}
          </div>
        )}
      </section>

      {/* ── Communication: every project has a clearly-scoped way in. The
            real chat persistence is the existing inbox; a dedicated
            project-bound thread is an owner-gated follow-up. No fake chat. ── */}
      <section
        className="card-border flex flex-col gap-3 p-5"
        data-testid="project-communication"
      >
        <h2 className="inline-flex items-center gap-2 font-mono text-meta uppercase tracking-label text-text-muted">
          <MessageSquare className="h-3.5 w-3.5" aria-hidden />
          {tComm("title")}
        </h2>
        <p className="text-xs leading-relaxed text-text-secondary">
          {tComm("context")}
        </p>
        <Link
          href={`/${locale}/dashboard/communication`}
          data-testid="project-chat-cta"
          className="inline-flex min-h-11 w-fit items-center gap-2 rounded-md border border-brand-blue/40 px-4 py-2.5 text-sm font-medium text-brand-blue transition-colors duration-fast hover:bg-brand-blue/10"
        >
          <MessageSquare className="h-4 w-4" aria-hidden />
          {tComm("cta")}
        </Link>
        <p className="text-meta leading-relaxed text-text-muted">
          {tComm("notReadyNote")}
        </p>
      </section>

      {/* ── Client acceptance of the work: the owning organization's
            authorized representative registers itself as the counterparty of
            a worker who has a REAL active assignment here (person or team),
            and can revoke it. Nothing is manufactured; the database derives
            the candidates and re-checks every write. ── */}
      <CounterpartyLinkPanel
        projectId={id}
        candidates={linkCandidates ?? []}
        loadFailed={linkCandidates === null}
      />

      {/* ── Confirm pulse — the S3.5 queue in the stadium rhythm ── */}
      <ConfirmPulse />

      {/* ── Today's journal pulse: real RLS-readable entries only ── */}
      <section
        className="card-border glow-hover relative flex flex-wrap items-center gap-4 p-5"
        data-testid="stadium-today-pulse"
      >
        <NotebookPen
          className={cn(
            "h-6 w-6 shrink-0",
            entriesToday !== null && entriesToday > 0 ? "text-state-live" : "text-text-muted",
          )}
          aria-hidden
        />
        {entriesToday === null ? (
          // The count could not be read: say nothing numeric (SEP-7).
          <span
            className="min-w-0 flex-1 font-mono text-sm text-text-muted"
            data-testid="stadium-today-unknown"
          >
            —
          </span>
        ) : entriesToday > 0 ? (
          <>
            <CountUp
              text={String(entriesToday)}
              className="font-mono text-3xl font-bold tracking-tightest text-text-primary"
            />
            {entriesListed ? (
              <Link
                href={`/${locale}${projectEntriesTodayHref(id)}`}
                className="min-w-0 flex-1 text-sm leading-relaxed text-text-secondary after:absolute after:inset-0 after:rounded-card after:content-[''] hover:text-text-primary focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-brand-cyan"
                data-testid="stadium-today-open"
              >
                {t("todayCount", { n: entriesToday })}
              </Link>
            ) : (
              <span className="min-w-0 flex-1 text-sm leading-relaxed text-text-secondary">
                {t("todayCount", { n: entriesToday })}
              </span>
            )}
          </>
        ) : (
          <span className="min-w-0 flex-1 text-sm leading-relaxed text-text-secondary">
            {t("todayZero")}
          </span>
        )}
      </section>

      {/* ── Work gallery: photo evidence from this project's journal entries.
            Read-only projection of what workers attached to their OWN entries;
            visibility is exactly the session's RLS (WAGON 8, areas 15/16). ── */}
      <div id="project-gallery" className="scroll-mt-20">
        <ProjectWorkGallery
          projectId={id}
          workerNames={
            new Map(ops.workers.map((w) => [w.workerId, w.name] as const))
          }
        />
      </div>

      {/* ── Historical work: organization-provided imported history on this project ── */}
      <ProjectHistoricalWork projectId={id} locale={locale} />

      {/* ── Historical photos the organization supplied, by their stated work-object anchor ── */}
      <EvidenceMediaStrip locale={locale} anchor={{ kind: "project", projectId: id }} />

      {/* ── Register documents linked to this project (read-only, RLS-scoped) ── */}
      <ProjectLinkedDocuments projectId={id} />

      {/* ── Missing positions: needs are not bound to a project row, so the
            people a project lacks are described as a need through THE need
            door (ux-company 2026-12-13: it used to say "not available yet"
            while the Needs door already takes needs and receives offers). ── */}
      <section className="flex flex-col gap-2" data-testid="stadium-positions-note">
        <h2 className="font-mono text-meta uppercase tracking-label text-text-muted">
          {t("positionsTitle")}
        </h2>
        <p className="rounded-md border border-dashed border-ink-500 px-3 py-2 text-xs leading-relaxed text-text-muted">
          {t("positionsEmpty")}
        </p>
        <NeedDoorLink
          surface="project_positions"
          forceNeedAudience
          testId="stadium-positions-need-door"
          className="inline-flex min-h-11 w-fit items-center gap-2 rounded-md border border-brand-blue/40 px-4 py-2.5 text-sm font-medium text-brand-blue transition-colors duration-fast hover:bg-brand-blue/10"
        />
      </section>
    </div>
  );
}
