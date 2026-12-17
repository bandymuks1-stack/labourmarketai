import { chipLinkClassName } from "@/components/ui/Chip";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { groupWorkAreas, UNKNOWN_WORK_AREA } from "@/lib/projects/work-areas";
import {
  Activity,
  CalendarDays,
  ClipboardCheck,
  FileWarning,
  MapPin,
  MessageSquare,
  NotebookPen,
  ShieldCheck,
  Users,
} from "lucide-react";

import { getSessionProfile } from "@/lib/auth/session-profile";
import { getWorkspaceContext } from "@/lib/company/active-organization";
import { anyWorkspaceOpensCompanySpace, workspaceGovernsOrganization } from "@/lib/company/organization-authority";
import { createClient } from "@/lib/supabase/server";
import { readProjectCanonicalMap } from "@/lib/projects/projects";
import { getProjectStadium } from "@/lib/projects/stadium";
import { getProjectTeamAssignments } from "@/lib/projects/team-assignment";
import { projectPageTeams, teamsByPerson } from "@/lib/projects/project-page-teams";
import { Badge } from "@/components/ui/Badge";
import { Notice } from "@/components/ui/Notice";
import { StructureTree } from "@/components/ui/StructureTree";
import { ProjectCourseTrack } from "@/components/app/projects/project-course-track";
import { deriveProjectCourse } from "@/lib/projects/project-course";
import { ProjectForecastPanel } from "@/components/app/projects/project-forecast-panel";
import { readProjectForecast } from "@/lib/forecast/forecast-read";
import { ProjectWeekGoal } from "@/components/app/projects/project-week-goal";
import { deriveWeeklyGoal } from "@/lib/projects/weekly-goal";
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
import { MessageButton } from "@/components/app/message-button";
import { NeedDoorLink } from "@/components/app/need-door-link";
import { CountUp } from "@/components/app/today/count-up";
import { ProjectWorkGallery } from "@/components/app/project-work-gallery";
import { CounterpartyLinkPanel } from "@/components/app/counterparty-link-panel";
import { readLinkCandidates } from "@/lib/journal/counterparty-review";
import { ProjectHistoricalWork } from "@/components/app/project-historical-work";
import { EvidenceMediaStrip } from "@/components/app/evidence-media-strip";
import { ProjectLinkedDocuments } from "@/components/app/linked-documents";
import { type Role } from "@/lib/auth/actions";
import { cn } from "@/lib/utils";
import { PageTitle } from "@/components/app/premium/page-title";
import { dashboardPageMetadata } from "@/lib/navigation/dashboard-metadata";
import { workspaceLinkGate } from "@/lib/navigation/workspace-link-gate";
import { keepWorkspaceParam, workspaceParamOf } from "@/lib/navigation/workspace-href";

// The document title names this page (WCAG 2.4.2) — lib/navigation/dashboard-metadata.ts.
export const generateMetadata = dashboardPageMetadata("/dashboard/projects/[id]");


export const dynamic = "force-dynamic";

const MANAGER_ROLES = new Set<Role>(["company", "agency"]);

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
    trace: quiet(
      Promise.all([stages, tasks]).then(([s, t]) => loadProjectTrace(id, "manager", s, t)),
    ),
    forecast: quiet(today.then((d) => readProjectForecast(id, d.todayIso))),
  };
}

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
  searchParams: Promise<{ area?: string }>;
}) {
  const { locale, id } = await params;
  const { area: rawArea } = await searchParams;
  setRequestLocale(locale);
  // A `?org=` link naming another workspace: the switch (or "unavailable")
  // INSTEAD of the page, decided in this request before any read
  // (lib/navigation/workspace-link-gate.tsx).
  const linkGate = await workspaceLinkGate(`/dashboard/projects/${id}`, searchParams);
  if (linkGate) return linkGate;
  // In-page links keep the `org` this page was opened with (round 7).
  const currentOrg = workspaceParamOf(await searchParams);
  const t = await getTranslations("projectOps.stadium");
  const tOps = await getTranslations("projectOps");
  const tProf = await getTranslations("professions");

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/${locale}/auth/login`);

  // The layout already read this row through the ONE request-cached reader;
  // re-reading it here was one more serial round trip per page view.
  const { profile } = await getSessionProfile();
  const role = (profile?.active_role as Role) ?? "worker";

  // RC2 role-aware routing (F11): one canonical project route that branches
  // by real permission. Managers get the stadium; an ASSIGNED worker gets a
  // scoped member view of their own project; only a user with genuinely no
  // relation sees the honest no-access state. Nobody with a valid relation
  // is ever dumped on a dead "this board is for managers" page.
  // A person whose acting identity is `worker` may still GOVERN the project's
  // organization (the project list and the map already show it to them): then
  // this is their project too. Governing some OTHER organization opens nothing.
  const companyIdentity = MANAGER_ROLES.has(role);
  const viewerWorkspaces = companyIdentity ? null : await getWorkspaceContext();
  const isManagerRole = companyIdentity || (viewerWorkspaces !== null && anyWorkspaceOpensCompanySpace(viewerWorkspaces));
  // A manager's page reads seven more things that depend only on the project
  // id (and the viewer's day, which is a cookie, not a round trip). They used
  // to start one wave at a time AFTER the stadium; now they start beside it,
  // each under the same session/RLS as before. If the stadium says no access,
  // their results are simply never rendered. Each early promise gets a no-op
  // catch so an early return never leaves an unhandled rejection; the later
  // `await` still sees the same value or error as before.
  const early = isManagerRole ? startManagerReads(supabase, id) : null;
  const readable = isManagerRole ? await getProjectStadium(id) : null;
  const stadium =
    readable &&
    (viewerWorkspaces === null || workspaceGovernsOrganization(viewerWorkspaces, readable.ops.project.organizationId))
      ? readable
      : null;
  if (!stadium) {
    const workerView = await getWorkerProjectView(id);
    if (workerView) {
      return (
        <WorkerProjectPanel locale={locale} projectId={id} view={workerView} />
      );
    }
    return (
      <div className="mx-auto flex w-full max-w-content flex-col gap-4">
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

  const { ops, positions, entriesToday } = stadium;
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
  const pageTeams = projectPageTeams(teamRows);
  const personTeams = teamsByPerson(teamRows);
  const tTeam = await getTranslations("projectOps.stadium.teams");
  const teamsOf = (w: { workerId: string; workerProfileId: string }) =>
    personTeams.get(w.workerProfileId) ?? personTeams.get(w.workerId) ?? [];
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

  const initialsOf = (name: string) => {
    const parts = name.trim().split(/\s+/).slice(0, 2);
    return parts.map((p) => p[0]?.toUpperCase() ?? "").join("") || "•";
  };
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
    keepWorkspaceParam(`/${locale}/dashboard/projects/${id}${key ? `?area=${encodeURIComponent(key)}` : ""}#stadium-field`, currentOrg);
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
  const stadiumCourse = deriveProjectCourse(courseStages, courseToday.todayIso);
  // This week's goal over every task the manager's session reads.
  const stadiumWeekGoal = deriveWeeklyGoal(courseTasks, { todayIso: courseToday.todayIso, scope: "project" });
  // KAS PASIKEITĖ PROJEKTE: the team's chain as counts + the project's own
  // facts, over the stages and tasks this page already read.
  // The project forecast (SEP-1: a forecast, never a fact), read on demand for
  // this manager from the project's recorded facts — lib/forecast/forecast-read.ts.
  const [projectTrace, forecastRead] = await Promise.all([reads.trace, reads.forecast]);

  return (
    <div className="mx-auto flex w-full max-w-content flex-col gap-6" data-testid="project-stadium">
      {/* ── Arena header: real project facts only ── */}
      <header className="flex flex-col gap-2">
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
            <span className="inline-flex items-center gap-1.5 rounded-full border border-ink-500 bg-ink-800 px-3 py-1 font-mono text-meta uppercase tracking-label text-text-secondary">
              <MapPin className="h-3 w-3" aria-hidden />
              {ops.project.city}
            </span>
          ) : null}
          {ops.project.startDate ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-ink-500 bg-ink-800 px-3 py-1 font-mono text-meta uppercase tracking-label text-text-secondary">
              <CalendarDays className="h-3 w-3" aria-hidden />
              {ops.project.startDate}
            </span>
          ) : null}
          <span className="inline-flex items-center gap-1.5 rounded-full border border-ink-500 bg-ink-800 px-3 py-1 font-mono text-meta uppercase tracking-label text-text-secondary">
            <Users className="h-3 w-3" aria-hidden />
            {t("fieldCount", { n: ops.counters.totalAssigned })}
            {(ops.counters.viaTeam ?? 0) > 0 ? (
              <span data-testid="field-via-team">
                {" · "}
                {t("fieldViaTeam", { n: ops.counters.viaTeam ?? 0 })}
              </span>
            ) : null}
          </span>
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
                <span className="font-display text-4xl font-bold leading-none tracking-tightest text-text-primary tabular-nums sm:text-5xl">
                  {ops.workers.length}
                </span>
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
      <ProjectCourseTrack course={stadiumCourse} locale={locale} />
      <ProjectForecastPanel read={forecastRead} locale={locale} />
      <ProjectWeekGoal goal={stadiumWeekGoal} locale={locale} />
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
        {hasTeam ? (
          <div className="flex flex-col gap-6">
          {shownAreas.map((area) => (
          <div key={area.key} className="flex flex-col gap-3" data-testid={`stadium-area-block-${area.key}`}>
            <h3 className="flex items-baseline gap-3 border-b border-ink-600 pb-2">
              <span className="font-display text-lg font-semibold text-text-primary">{area.label}</span>
              <span className="font-mono text-sm tabular-nums text-text-muted">{area.workers.length}</span>
            </h3>
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {area.workers.map((w) => (
              <li
                key={w.workerId}
                className="card-border rise-in flex flex-col gap-3 p-4"
                data-testid="stadium-player"
              >
                {/* F2/RC2: a fielded worker card opens the permitted person
                    page (fail-closed by can_view_worker RLS there). */}
                <Link
                  href={`/${locale}/dashboard/people/${w.workerId}`}
                  className="group flex items-center gap-3"
                  data-testid={`stadium-player-open-${w.workerId}`}
                >
                  <span
                    aria-hidden
                    className={cn(
                      "flex h-16 w-14 shrink-0 items-center justify-center rounded-xl border bg-ink-700 font-display text-lg font-bold text-text-primary",
                      (w.confirmedSkills ?? 0) > 0
                        ? "border-trust-accent/50"
                        : "border-ink-500",
                    )}
                  >
                    {initialsOf(w.name)}
                  </span>
                  <div className="min-w-0">
                    <p className="font-display text-lg font-semibold leading-tight tracking-tightest text-text-primary group-hover:text-brand-blue">
                      {w.name}
                    </p>
                    <p className="truncate font-mono text-meta uppercase tracking-label text-text-muted">
                      {positionLabel(w.workerId)}
                    </p>
                  </div>
                </Link>
                {teamsOf(w).length > 0 ? (
                  <div className="flex flex-wrap gap-1.5" data-testid="stadium-player-teams">
                    {teamsOf(w).map((name, i) => (
                      <Badge key={`${name ?? "team"}-${i}`} tone="neutral" className="max-w-full break-words normal-case">
                        {tTeam("personTeam", { team: name ?? tTeam("unnamed") })}
                      </Badge>
                    ))}
                  </div>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-md border border-ink-600 bg-ink-800/40 px-2 py-1 font-mono text-meta text-text-secondary">
                    <NotebookPen className="h-3 w-3" aria-hidden />
                    {w.journalEntries ?? "—"}
                  </span>
                  <span
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-md border px-2 py-1 font-mono text-meta",
                      (w.confirmedSkills ?? 0) > 0
                        ? "border-state-success/30 bg-state-success/10 text-state-success"
                        : "border-ink-600 bg-ink-800/40 text-text-secondary",
                    )}
                  >
                    <ShieldCheck className="h-3 w-3" aria-hidden />
                    {w.confirmedSkills ?? "—"}
                  </span>
                  {w.openReviewItems !== null && w.openReviewItems > 0 ? (
                    <span className="inline-flex items-center gap-1.5 rounded-md border border-state-warning/30 bg-state-warning/10 px-2 py-1 font-mono text-meta text-state-warning">
                      <ClipboardCheck className="h-3 w-3" aria-hidden />
                      {w.openReviewItems}
                    </span>
                  ) : null}
                  {w.docsMissing > 0 ? (
                    <span className="inline-flex items-center gap-1.5 rounded-md border border-state-warning/30 bg-state-warning/10 px-2 py-1 font-mono text-meta text-state-warning">
                      <FileWarning className="h-3 w-3" aria-hidden />
                      {t("docsMissingChip", { n: w.docsMissing })}
                    </span>
                  ) : w.docsChecked > 0 ? (
                    <span className="inline-flex items-center gap-1.5 rounded-md border border-state-success/30 bg-state-success/10 px-2 py-1 font-mono text-meta text-state-success">
                      <ShieldCheck className="h-3 w-3" aria-hidden />
                      {t("docsCheckedChip", { n: w.docsChecked })}
                    </span>
                  ) : null}
                </div>
                <p className="text-meta leading-relaxed text-text-muted">
                  {w.lastActivity
                    ? t("lastActivity", { date: w.lastActivity.slice(0, 10) })
                    : t("noActivity")}
                </p>
                {/* WRITE — the person on the project opens the ONE conversation
                    (the §8.1 gate reads the caller's own authority over this
                    project; nothing is sent until the manager writes). */}
                <MessageButton
                  profileId={w.workerProfileId}
                  projectId={id}
                  labelKey="messageWorker"
                />
              </li>
            ))}
          </ul>
          </div>
          ))}
          </div>
        ) : (
          <div
            className="card-border flex flex-col items-start gap-3 p-6"
            data-testid="stadium-empty-team"
          >
            <p className="text-sm leading-relaxed text-text-secondary">
              {t("emptyTeam")}
            </p>
            <Link
              href={keepWorkspaceParam(`/${locale}/dashboard/projects`, currentOrg)}
              data-testid="stadium-draft-cta"
              className="inline-flex min-h-11 items-center gap-2 rounded-md bg-gradient-cta px-5 py-3 text-sm font-semibold text-text-on-brand transition-transform duration-fast ease-out hover:-translate-y-0.5"
            >
              {t("emptyTeamCta")} →
            </Link>
          </div>
        )}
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
                    meta: tTeam("kindTeam"),
                    count: team.members.length,
                    empty: tTeam("noMembers"),
                    children: team.members.map((m) => ({
                      id: `team-${team.teamOrgId}-${m.key}`,
                      label: (
                        <span className="break-words" data-testid="stadium-team-member">
                          {m.name ?? tTeam("unnamedMember")}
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
                            meta: positionLabel(w.workerId),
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
        className="card-border flex flex-col gap-2 p-5"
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
        <p className="text-xs leading-relaxed text-text-secondary">
          {locationStatusText}
        </p>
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
        className="card-border glow-hover flex flex-wrap items-center gap-4 p-5"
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
            <span className="min-w-0 flex-1 text-sm leading-relaxed text-text-secondary">
              {t("todayCount", { n: entriesToday })}
            </span>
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
