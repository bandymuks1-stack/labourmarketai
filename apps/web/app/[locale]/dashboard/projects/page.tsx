import { readProjectResponsibilities, workerResponsibilityCards } from "@/lib/projects/responsible-projects";
import { ResponsibilityBadge, ResponsibilityCards, ResponsibilityUnavailable, responsibilityLabels } from "@/components/app/projects/responsibility-cards";
import { countryOptionsForLocale } from "@/lib/location/country-options";
import { redirect } from "next/navigation";
import { PageBack } from "@/components/app/premium/page-back";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Link } from "@/lib/i18n/navigation";
import { getSessionProfile } from "@/lib/auth/session-profile";
import { createClient } from "@/lib/supabase/server";
import { workerRowsByProfile } from "@/lib/operations/member-display-names";
import { listProjectAssignmentsForProjects } from "@/lib/projects/projects";
import { listProjectMap } from "@/lib/projects/map";
import { getProjectsProgress } from "@/lib/projects/progress";
import { listManagedWorkers, listCompanyRosterWorkers } from "@/lib/instructions/instructions";
import { rosterAssignScope, rosterProjectIdsFor } from "@/lib/projects/assignment-authority";
import { listBookingEngagementWorkers } from "@/lib/projects/booking-engagement-workers";
import {
  ProjectAssignmentManager,
  type ProjectManagerLabels,
} from "@/components/app/project-assignment-manager";
import { ProjectMap } from "@/components/app/arena/project-map";
import { ProjectSquare } from "@/components/app/projects/project-square";
import { buildSquareColumns, squareMayMove } from "@/lib/projects/project-square-model";
import { HistoricalConsolidationPanel } from "@/components/app/historical-consolidation-panel";
import { ConfirmPulse } from "@/components/app/arena/confirm-pulse";
import { listWorkerProjectsResult } from "@/lib/projects/worker-project-access";
import { HomeRetry } from "@/components/app/home/home-retry";
import { getWorkspaceContext } from "@/lib/company/active-organization";
import {
  projectOrganizationAuthority,
  workspaceOpensCompanySpace,
} from "@/lib/company/organization-authority";
import { getSessionIsAdmin } from "@/lib/auth/session-admin-signal";
import { resolveEmployerCompanyContext } from "@/lib/company/employer-company-context";
import { getOrgWorkObjects } from "@/lib/objects/objects";
import {
  countManagedProjects,
  countManagedProjectView,
  MANAGED_PROJECT_VIEWS,
  MANAGED_PROJECTS_BUCKET_LIMIT,
  managedProjectPageWindow,
  listManagedProjects,
} from "@/lib/projects/projects";
import { getOrgMembersData } from "@/lib/operations/org-members";
import { listOrganizationMembers } from "@/lib/company/memberships";
import { getProjectPhotoCounts } from "@/lib/journal/project-gallery";
import {
  readCompanyGalleryLabels,
  readWorkObjectsLabels,
} from "@/lib/company/company-section-labels";
import { WorkObjectsSection } from "@/components/app/work-objects-section";
import { CompanyGallerySection } from "@/components/app/company-gallery-section";
import { OrganizationDoorsServer } from "@/components/app/organization/organization-doors-server";
import { ManagerScopeNotice } from "@/components/app/organization/manager-scope-notice";
import { getCompanyProjectContext } from "@/lib/company/project-context";
import {
  getAssignableTasks,
  getAssignableTeams,
  getProjectTeamAssignments,
} from "@/lib/projects/team-assignment";
import { Archive, FolderKanban, FolderPlus, Images, MapPin, MessagesSquare, UserCheck, UserPlus, UsersRound } from "lucide-react";
import { PremiumActionDeck } from "@/components/ui/premium-action-card";
import { getAvatarForVisibleWorker } from "@/lib/profile/avatar";
import { type Role } from "@/lib/auth/actions";
import { PageTitle } from "@/components/app/premium/page-title";
import { Fold } from "@/components/app/premium/grammar";
import { DetailsHashOpener } from "@/components/app/details-hash-opener";
import { dashboardPageMetadata } from "@/lib/navigation/dashboard-metadata";
import { linkedReadScopeOf, pageWorkspaceOf, workspaceLinkGate } from "@/lib/navigation/workspace-link-gate";
import { keepWorkspaceParam, rowsInLinkedWorkspace, rowWorkspaceOf, workspaceHref } from "@/lib/navigation/workspace-href";

// The document title names this page (WCAG 2.4.2) — lib/navigation/dashboard-metadata.ts.
export const generateMetadata = dashboardPageMetadata("/dashboard/projects");


export const dynamic = "force-dynamic";

const MANAGER_ROLES = new Set<Role>(["company", "agency"]);
/**
 * The manager MAP (TASK 07 slice 2 — MAP → ARENA → DRAFT, living-arena skin
 * over the F4 surface). MAP: arena cards with real team sizes, one click to
 * the ARENA (operations). Pulse: the S3.5 confirm queue woven into the
 * rhythm. DRAFT: the existing gated create/assign flow — every write still
 * goes through the project + caller-roster RPCs; the human decides. Honest
 * empty states throughout.
 */
export default async function ProjectsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ archived?: string; page?: string; status?: string; responsibilityPage?: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  // A `?org=` link naming another workspace: the switch (or "unavailable")
  // INSTEAD of the page, decided in this request before any read
  // (lib/navigation/workspace-link-gate.tsx).
  const linkGate = await workspaceLinkGate("/dashboard/projects", searchParams);
  if (linkGate) return linkGate;
  // In-page links keep the workspace this page rendered for: its `org`, else
  // the active organization of this request (rounds 7–8).
  const currentOrg = await pageWorkspaceOf(searchParams);
  // A link that NAMED the organization (`?org=A`, A active) lists and counts
  // A's projects only — active and finished alike (round 15); a bare link
  // keeps the account-wide list.
  const readScope = await linkedReadScopeOf(searchParams);
  const sp = await searchParams;
  const showArchived = sp.archived === "1";
  // The projects one report figure counts ("completed" is the archived list).
  const statusFilter = showArchived ? null : (MANAGED_PROJECT_VIEWS.find((v) => v === sp.status) ?? null);
  const requestedPage = Number(sp.page ?? "1");
  const pageIndex = Number.isSafeInteger(requestedPage) && requestedPage > 0 && Number.isSafeInteger(requestedPage * MANAGED_PROJECTS_BUCKET_LIMIT)
    ? requestedPage - 1 : 0;
  const activePage = showArchived || statusFilter !== null ? 0 : pageIndex;
  const finishedPage = showArchived ? pageIndex : 0;
  const t = await getTranslations("projects");
  const tRooms = await getTranslations("companyActionRooms");
  const tDisclosure = await getTranslations("common.disclosure");
  const tReports = await getTranslations("reports");
  // The deck names a section with the SECTION'S OWN title (one name per thing).
  const tObjects = await getTranslations("workObjects");
  const tGallery = await getTranslations("companyGallery");

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/${locale}/auth/login`);

  // The layout already read this row through the ONE request-cached reader;
  // re-reading it here was one more serial round trip per page view.
  const { profile } = await getSessionProfile();
  const role = (profile?.active_role as Role) ?? "worker";
  // The Work door of the ACTIVE organization opens for its governance
  // members too (capability matrix P1, 2026-09-23): a manager whose acting
  // identity is `worker` (they hold no company role) must not be sent to
  // their own assignments while standing in the organization they manage.
  //
  // Decided from the ONE workspace resolution first (review P2 on #1859):
  // `getWorkspaceContext()` is the request-cached read the shell already
  // performed, so asking it here costs nothing, and `workspaceOpensCompanySpace`
  // is the same pure rule the layout gate, the page gate and the dispatcher
  // apply. The employer resolver — three organization reads — runs only when
  // the acting identity is company-family or that workspace opens the company
  // space; a plain worker in an employee workspace is answered without them.
  const workspace = await getWorkspaceContext();
  const opensCompanySpace = MANAGER_ROLES.has(role) || workspaceOpensCompanySpace(workspace);
  // The admin signal is request-cached; on the company path it is read beside
  // the employer resolver instead of after it (one round trip fewer).
  const [employerCtx, isPlatformAdmin] = opensCompanySpace
    ? await Promise.all([resolveEmployerCompanyContext(), getSessionIsAdmin()])
    : ([null, false] as const);
  if (!MANAGER_ROLES.has(role) && employerCtx?.kind !== "ok") {
    // RC2 role-aware routing (F11): a worker who lands here gets THEIR OWN
    // projects (real assignments under RLS), never a dead "managers only"
    // explanation. Honest empty state when they have no assignments yet.
    // The failure-keeping read: assignments that could not be read are
    // UNKNOWN, never "you are not assigned to any project" (decision 0022).
    const [myProjectsRead, responsibilities, labels] = await Promise.all([
      listWorkerProjectsResult(),
      readProjectResponsibilities({ organizationId: readScope, page: sp.responsibilityPage }),
      responsibilityLabels(),
    ]);
    const [tOpp, tJournal, tQuick, tRetry] = await Promise.all([
      getTranslations("opportunities"),
      getTranslations("journal"),
      getTranslations("quickNav"),
      getTranslations("homeRegions"),
    ]);
    if (myProjectsRead.status !== "ok") {
      return (
        <div
          className="mx-auto flex w-full max-w-content flex-col gap-4"
          data-testid="worker-projects-list"
        >
          <PageTitle>{t("myProjectsTitle")}</PageTitle>
          <ResponsibilityCards read={responsibilities} scope={readScope} labels={labels}
            locale={locale} filters={sp} workspaces={workspace.workspaces} />
          <div
            className="flex flex-col gap-2 rounded-md border border-state-warning/40 bg-state-warning/5 px-3 py-2 sm:flex-row sm:items-center sm:justify-between"
            role="status"
          >
            <p className="text-sm text-text-secondary" data-testid="worker-projects-unavailable">
              {t("myProjectsUnavailable")}
            </p>
            <HomeRetry
              label={tRetry("retry")}
              pendingLabel={tRetry("retrying")}
              testid="worker-projects-unavailable-retry"
            />
          </div>
        </div>
      );
    }
    // `?org=A` (A active) lists A's projects only (round 16), like the
    // manager list; a bare link keeps every organization's projects.
    const enriched = await workerResponsibilityCards(myProjectsRead.rows, readScope, responsibilities);
    const myProjects = rowsInLinkedWorkspace(enriched.rows, readScope);
    const showEmpty = responsibilities.status === "ok" && !responsibilities.rows.length
      && responsibilities.page === 1 && !enriched.unavailable;
    return (
      <div
        className="mx-auto flex w-full max-w-content flex-col gap-4"
        data-testid="worker-projects-list"
      >
        <PageTitle>{t("myProjectsTitle")}</PageTitle>
        <ResponsibilityCards read={responsibilities} scope={readScope} labels={labels}
          locale={locale} filters={sp} workspaces={workspace.workspaces}
          assigned={new Set(myProjects.map((p) => p.projectId))} />
        {enriched.unavailable ? <ResponsibilityUnavailable labels={labels} /> : null}
        {myProjects.length === 0 ? (showEmpty ? (
          <section
            className="card-border flex flex-col gap-4 p-5"
            data-testid="worker-projects-empty"
          >
            <p className="text-base text-text-primary">{t("myProjectsEmpty")}</p>
            <ul className="grid gap-2 sm:grid-cols-3">
              {[
                { href: "/dashboard/opportunities", label: tOpp("title"), primary: true },
                { href: "/dashboard/journal", label: tJournal("navTitle"), primary: false },
                { href: "/dashboard/profile", label: tQuick("identity"), primary: false },
              ].map((a) => (
                <li key={a.href}>
                  <Link
                    href={a.href as "/dashboard"}
                    className={
                      a.primary
                        ? "flex min-h-11 items-center justify-between gap-2 rounded-control border border-brand-blue/50 bg-brand-blue/10 px-3 py-2 text-sm font-semibold text-brand-blue transition-colors hover:border-brand-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan"
                        : "flex min-h-11 items-center justify-between gap-2 rounded-control border border-ink-500 bg-ink-800/40 px-3 py-2 text-sm font-medium text-text-primary transition-colors hover:border-brand-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan"
                    }
                  >
                    {a.label}
                    <span aria-hidden>→</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null) : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {myProjects.map((p) => (
              <li key={p.projectId}>
                <Link
                  // The list spans organizations: each card names ITS
                  // project's organization, never the active one (round 9).
                  href={workspaceHref(`/dashboard/projects/${p.projectId}`, rowWorkspaceOf(p.organizationId, workspace.workspaces)) as "/dashboard"}
                  data-testid="worker-project-card"
                  className="card-border flex flex-col gap-2 p-4 transition-colors hover:border-brand-blue"
                >
                  <span className="font-display text-base font-semibold tracking-tightest text-text-primary">
                    {p.title ?? t("untitledProject")}
                  </span>
                  {p.responsible ? <ResponsibilityBadge label={labels.heading} /> : null}
                  {p.city || p.country ? (
                    <span className="inline-flex items-center gap-2 font-mono text-meta uppercase tracking-label text-text-secondary">
                      <MapPin className="h-3 w-3" aria-hidden />
                      {[p.city, p.country].filter(Boolean).join(", ")}
                    </span>
                  ) : null}
                  <span
                    className={
                      p.assignmentStatus === "active"
                        ? "w-fit rounded-full border border-state-success/40 bg-state-success/10 px-2.5 py-0.5 font-mono text-meta uppercase tracking-label text-state-success"
                        : "w-fit rounded-full border border-ink-500 bg-ink-800 px-2.5 py-0.5 font-mono text-meta uppercase tracking-label text-text-secondary"
                    }
                  >
                    {p.assignmentStatus === "active"
                      ? t("assignmentActive")
                      : t("assignmentEnded")}
                  </span>
                  {p.viaTeam ? (
                    <span
                      className="font-mono text-meta uppercase tracking-label text-text-secondary"
                      data-testid="worker-project-via-team"
                    >
                      {t("viaTeam", { team: p.viaTeam })}
                    </span>
                  ) : null}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  // DARBAI is one of the organization doors (IA 2026-09-16): the objects /
  // sites register and the project gallery lived only inside the company
  // hub; they belong with the projects they are attached to. Same reads,
  // same components as the hub used; the manager's ONE company context
  // (resolved above, before the branch) scopes them, and a manager without
  // a company workspace simply sees the projects surface as before.
  const ownCompanyId = employerCtx?.kind === "ok" ? employerCtx.companyId : null;
  // `assign_worker_to_project` (migration 20261002142000) admits a roster
  // worker for owner/admin or a platform admin, AND for a manager of the
  // project's organization when the worker is on the ACTIVE roster of the
  // company that owns the project. The form offers exactly that and nothing
  // wider; the database still decides every write.
  const assignScope = rosterAssignScope({
    governs:
      employerCtx?.kind === "ok" &&
      projectOrganizationAuthority({ role: employerCtx.role }).canGovern,
    isPlatformAdmin,
    canOperate:
      employerCtx?.kind === "ok" &&
      projectOrganizationAuthority({ role: employerCtx.role }).canOperate,
    hasCompanyContext: employerCtx?.kind === "ok",
  });
  const rosterAssignable = assignScope !== "none";
  // Wave B — every read that needs only the session and the company context.
  // (2026-10-19 perf: the page ran ~8 sequential waves; now B, C, D.)
  const [
    [
      allProjects,
      workers,
      engagementResult,
      workObjectsRead,
      managedProjects,
      orgMembers,
      tDoors,
      workObjectsLabels,
      companyGalleryLabels,
      projectTotals,
    ],
    // The projects card the company hub used to carry (count · structurally
    // ready · the honest linking note · create) — now beside the projects it
    // counts. Read-only: `getCompanyProjectContext` performs no writes.
    projectContext,
    tOps,
    assignableTeams,
    figureProjects,
    figureTotal,
    mapResponsibilityCount,
    otherResponsibilities,
    labelsForResponsibilities,
  ] = await Promise.all([
    Promise.all([
      listProjectMap({ activePage, finishedPage, organizationId: readScope }),
      assignScope === "own-company-roster" && ownCompanyId
        ? listCompanyRosterWorkers(ownCompanyId)
        : listManagedWorkers(),
      // Accepted-booking engagement candidates (bridge v1) — a SEPARATE list,
      // never merged into the roster read; empty + honest until the owner
      // applies migration 20260723120000.
      listBookingEngagementWorkers(),
      getOrgWorkObjects(),
      ownCompanyId ? listManagedProjects() : Promise.resolve([]),
      ownCompanyId ? getOrgMembersData("company", ownCompanyId) : Promise.resolve(null),
      getTranslations("organizationDoors"),
      readWorkObjectsLabels(),
      readCompanyGalleryLabels(),
      countManagedProjects({ organizationId: readScope }),
    ]),
    getCompanyProjectContext(ownCompanyId),
    getTranslations("companyOps"),
    getAssignableTeams(),
    statusFilter ? listProjectMap({ view: statusFilter, activePage: pageIndex, organizationId: readScope }) : null,
    statusFilter ? countManagedProjectView(statusFilter, readScope) : undefined,
    countManagedProjectView("responsible", readScope),
    readProjectResponsibilities({
      organizationId: readScope, page: sp.responsibilityPage, supplementManagerMap: true,
    }),
    responsibilityLabels(),
  ]);
  const showResponsible = statusFilter === "responsible";
  // The supplemental projection excludes every row already on the map.
  // Keep the map's own pagination independent of these separate cards.
  const extraCount = otherResponsibilities.status === "ok" ? otherResponsibilities.total : null;
  const responsibleTotal = mapResponsibilityCount !== undefined && extraCount !== null
    ? mapResponsibilityCount + extraCount : undefined;
  const hasResponsibility = Boolean(mapResponsibilityCount || extraCount ||
    (otherResponsibilities.status === "ok" && otherResponsibilities.rows.length));

  // Train D — archived filtering: a COMPLETED project is finished work.
  // The map and the draft (assignment) flow show ACTIVE work by default;
  // finished projects live behind an honest toggle (count always visible,
  // no dead buttons — a completed project accepts no new assignments, and
  // the RPC refuses them anyway).
  const archivedProjects = allProjects.filter((p) => p.status === "completed");
  const activeProjects = allProjects.filter((p) => p.status !== "completed");
  const projects = figureProjects ?? (showArchived ? archivedProjects : activeProjects);
  const activeIds = activeProjects.map((p) => p.id);
  const galleryProjects = managedProjects.slice(0, 12);

  // Wave C — everything keyed by the project list read in wave B, at once:
  // members for the objects register, gallery photo counts, Train D derived
  // progress (tasks + stages done/total, computed at read time; no stored
  // number anywhere), ONE read for every active project's assignments (was
  // one per project), and WRK-6 teams as ONE assignment per project.
  const [
    orgMembersForObjects,
    photoCounts,
    progressById,
    assignmentsRead,
    teamAssignmentsRead,
    assignableTasks,
  ] = await Promise.all([
    orgMembers ? listOrganizationMembers(orgMembers.orgId) : Promise.resolve(null),
    getProjectPhotoCounts(galleryProjects.map((p) => p.id)),
    getProjectsProgress(projects.map((p) => p.id)),
    listProjectAssignmentsForProjects(activeProjects.map((p) => p.id)),
    getProjectTeamAssignments(activeIds),
    getAssignableTasks(activeIds),
  ]);
  const assignmentsByProject = assignmentsRead.byProject;
  const companyGalleryProjects = galleryProjects.map((p) => ({
    projectId: p.id,
    title: p.title,
    photoCount: photoCounts.get(p.id) ?? 0,
  }));

  // The count and list are separate scoped reads. An unread count supplies no total.
  const activeWindow = managedProjectPageWindow(activePage, activeProjects.length, projectTotals?.active);
  const archivedWindow = managedProjectPageWindow(finishedPage, archivedProjects.length, projectTotals?.archived);
  const pageWindow = figureProjects
    ? managedProjectPageWindow(pageIndex, figureProjects.length, figureTotal)
    : showArchived
      ? archivedWindow
      : activeWindow;
  const hasPrevPage = pageIndex > 0;
  const pageHref = (number: number) => keepWorkspaceParam(
    `/dashboard/projects?${showArchived ? "archived=1&" : statusFilter ? `status=${statusFilter}&` : ""}page=${number}` as "/dashboard", readScope,
  );

  // Wave D — ONE avatar decision per distinct worker (a worker on five
  // projects was asked five times). Same data, same RLS, same photo rule.
  // The square's team cards show their members' faces too: the same rule.
  const teamRowsByProject = teamAssignmentsRead.status === "ok" ? teamAssignmentsRead.byProject : null;
  const workerIds = [
    ...new Set(
      [
        ...[...assignmentsByProject.values()].flatMap((list) => list.map((a) => a.workerId)),
        ...[...(teamRowsByProject?.values() ?? [])].flatMap((rows) => rows.flatMap((r) => r.members.map((m) => m.workerId))),
      ].filter((id): id is string => Boolean(id)),
    ),
  ];
  const avatarByWorker = new Map(
    await Promise.all(
      // THE one photo rule (D1): the database decides; null = initials.
      workerIds.map(async (id) => [id, await getAvatarForVisibleWorker(id)] as const),
    ),
  );
  // The person responsible for a site opens their page, when the viewer reads it.
  const responsibleWorkers = await workerRowsByProfile(
    supabase,
    workObjectsRead.kind === "ok"
      ? workObjectsRead.rows.flatMap((o) => (o.responsibleProfileId ? [o.responsibleProfileId] : []))
      : [],
  );
  const withAssignments = activeProjects.map((p) => ({
    ...p,
    assignments: (assignmentsByProject.get(p.id) ?? []).map((a) => ({
      ...a,
      avatarUrl: a.workerId ? (avatarByWorker.get(a.workerId) ?? null) : null,
    })),
  }));

  // THE PROJECT SQUARE (§1.15 X): the ACTING organization's unfinished
  // projects only — an account-wide list never puts another organization's
  // people on this board. Moves are offered to whoever passes the confirmed
  // move's own gates; the database still decides every write.
  const squareOrgId = employerCtx?.kind === "ok" ? employerCtx.organizationId : null;
  const squareColumns =
    squareOrgId && !showArchived
      ? buildSquareColumns({
          projects: withAssignments.filter((p) => p.organizationId === squareOrgId),
          assignments: new Map(withAssignments.map((p) => [p.id, p.assignments])),
          teams: teamRowsByProject,
          unreadAssignments: assignmentsRead.unread,
          memberAvatars: new Map(
            [...(teamRowsByProject?.values() ?? [])].flatMap((rows) =>
              rows.flatMap((r) =>
                r.members.map((m) => [m.profileId, m.workerId ? (avatarByWorker.get(m.workerId) ?? null) : null] as const),
              ),
            ),
          ),
          untitled: t("untitledProject"),
        })
      : [];
  const squareMoves = squareMayMove({
    holdsCompanyRole: role === "company" || workspaceOpensCompanySpace(workspace),
    rosterAssignable,
  });

  // WRK-6 — teams as ONE assignment per project, read from the one relation.
  // An unprovisioned or unreadable relation hides the team control; it is never
  // rendered as "no team assigned" (a failed read is not an empty list).
  // (Read in waves B and C above.)
  const teamWork =
    teamAssignmentsRead.status === "ok"
      ? {
          byProject: Object.fromEntries(teamAssignmentsRead.byProject),
          teams: assignableTeams,
          tasks: assignableTasks,
        }
      : undefined;

  const labels: ProjectManagerLabels = {
    createTitle: t("create.title"),
    createNameLabel: t("create.nameLabel"),
    createNamePlaceholder: t("create.namePlaceholder"),
    createCityLabel: t("create.cityLabel"),
    createCountryLabel: t("create.countryLabel"),
    createCountryOptions: countryOptionsForLocale(locale),
    countryRequired: t("create.errorCountry"),
    createCityPlaceholder: t("create.cityPlaceholder"),
    createSubmit: t("create.submit"),
    noCompany: t("create.noCompany"),
    // A refused CREATE (42501 — `projects_insert` is owner/admin today) names
    // who can grant it, not the assign form's roster sentence.
    createNotAuthorized: tOps("createProject.errorNotAuthorized"),
    assignTitle: t("assign.title"),
    projectLabel: t("assign.projectLabel"),
    projectPlaceholder: t("assign.projectPlaceholder"),
    workerLabel: t("assign.workerLabel"),
    workerPlaceholder: t("assign.workerPlaceholder"),
    assignSubmit: t("assign.submit"),
    assigned: t("assign.assigned"),
    notAuthorized: t("assign.notAuthorized"),
    needsMigration: t("needsMigration"),
    errorMsg: t("error"),
    noProjects: activeWindow.total === 0 && archivedWindow.total === 0 ? t("noProjects") : null,
    noWorkers: t("assign.noWorkers"),
    assignmentsTitle: t("assignmentsTitle"),
    noAssignments: t("noAssignments"),
    end: t("end"),
    sending: t("sending"),
    assignFromRoster: t("assign.fromRoster"),
    rosterOwnerOnly: t("assign.rosterOwnerOnly"),
    rosterOtherOrg: t("assign.rosterOtherOrg"),
    openBoard: t("map.openArena"),
    rosterGroupLabel: t("assign.rosterGroup"),
    engagementGroupLabel: t("assign.engagementGroup"),
    reservationCollidesTitle: t("assign.reservation.collidesTitle"),
    reservationNotBlocking: t("assign.reservation.notBlocking"),
    reservationUnknown: t("assign.reservation.unknown"),
    reservationUnknownWhy: {
      undated_window: t("assign.reservation.unknownWhy.undated_window"),
      undated_commitment: t("assign.reservation.unknownWhy.undated_commitment"),
      source_unreadable: t("assign.reservation.unknownWhy.source_unreadable"),
    },
    reservationAlternativesTitle: t("assign.reservation.alternativesTitle"),
    reservationSwap: t("assign.reservation.swap"),
    reservationUndo: t("assign.reservation.undo"),
    reservationKeep: t("assign.reservation.keep"),
    reservationDecided: t("assign.reservation.decided"),
    overrideReasons: {
      label: t("assign.reservation.reasonLabel"),
      none: t("assign.reservation.reasonNone"),
      failed: t("assign.reservation.keepFailed"),
      options: {
        agreed_with_worker: t("assign.reservation.reason.agreed_with_worker"),
        agreed_with_client: t("assign.reservation.reason.agreed_with_client"),
        partial_overlap: t("assign.reservation.reason.partial_overlap"),
        urgent_need: t("assign.reservation.reason.urgent_need"),
        other: t("assign.reservation.reason.other"),
      },
    },
    precheckChecking: t("assign.reservation.precheckChecking"),
    precheckCollidesTitle: t("assign.reservation.precheckCollidesTitle"),
    precheckChoose: t("assign.reservation.precheckChoose"),
    precheckAssignAnyway: t("assign.reservation.precheckAssignAnyway"),
    precheckAdvisory: t("assign.reservation.precheckAdvisory"),
    reservationSource: {
      project: t("assign.reservation.source.project"),
      booking: t("assign.reservation.source.booking"),
      trip: t("assign.reservation.source.trip"),
      plan: t("assign.reservation.source.plan"),
      absence: t("assign.reservation.source.absence"),
    },
  };

  return (
    <div className="mx-auto flex w-full max-w-content flex-col gap-6">
      {ownCompanyId ? <OrganizationDoorsServer ariaLabel={tDoors("label")} /> : null}
      <header className="flex flex-col gap-1">
        <PageBack href="/dashboard" data-testid="back-to-action-center">{tRooms("backToActions")}</PageBack>
        <p
          className="font-mono text-meta uppercase tracking-label text-text-muted"
          data-testid="company-context"
        >
          {tRooms("projects.context")}
        </p>
        <PageTitle>{t("title")}</PageTitle>
      </header>

      {/* A manager's honest scope on the Work door: `projects_select` shows
          them only assigned/live rows and every create/edit answers 42501
          until the owner grants it — said once, never rendered as a generic
          error (a platform admin, whom `is_admin()` admits, reads nothing). */}
      {employerCtx?.kind === "ok" ? <ManagerScopeNotice role={employerCtx.role} /> : null}

      {/* WHAT YOU CAN DO HERE (owner design direction + review 2026-10-26).
          Two tiers, never one flat grid: the three things a person comes here
          to do as raised FEATURE cards (one primary — a new project), and the
          secondary tools as low COMPACT cards. The active/finished switch is
          navigation, so it stays a segmented control by the list below. Every
          card leads to an existing route or to the section that does the
          work; nothing was removed. */}
      {ownCompanyId || employerCtx?.kind === "ok" ? (
        <div className="flex flex-col gap-2 sm:gap-3">
          <PremiumActionDeck
            ariaLabel={t("deck.label")}
            testId="projects-action-deck"
            items={[
              { key: "new", href: keepWorkspaceParam("/dashboard/company/projects/new", currentOrg), icon: FolderPlus, label: t("deck.new"), emphasis: "primary", wide: true, testId: "company-action-primary" },
              { key: "assign", href: rosterAssignable ? "#assign-worker" : "#project-teams", icon: UserPlus, label: t("deck.assign"), testId: "projects-deck-assign" },
              { key: "teams", href: "#project-teams", icon: UsersRound, label: t("deck.teams"), testId: "projects-deck-teams" },
            ]}
          />
          <PremiumActionDeck
            ariaLabel={t("deck.toolsLabel")}
            size="compact"
            testId="projects-tools-deck"
            items={[
              { key: "chat", href: "/dashboard/communication", icon: MessagesSquare, label: t("deck.chat"), testId: "projects-deck-chat" },
              { key: "places", href: "#company-locations", icon: MapPin, label: tObjects("title"), testId: "projects-deck-places" },
              { key: "gallery", href: "#company-gallery", icon: Images, label: tGallery("title"), testId: "projects-deck-gallery" },
            ]}
          />
        </div>
      ) : null}
      {ownCompanyId ? (
        <div
          className="flex flex-col gap-1 rounded-md border border-ink-600 bg-ink-800/40 p-4"
          data-testid="company-ops-projects"
        >
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-display text-sm font-semibold text-text-primary">
              {tOps("projectsTitle")}
            </h2>
            <span className="rounded-full bg-brand-blue/10 px-2 py-0.5 text-meta font-medium text-brand-blue">
              {tOps("projectsReadyBadge")}
            </span>
          </div>
          <p className="text-meta text-text-muted" data-testid="company-ops-projects-count">
            {tOps("projectsCount")}:{" "}
            <span className="font-semibold text-text-primary">{projectContext.projects}</span>
            {projectContext.projects === 0 ? ` · ${tOps("projectsEmpty")}` : ""}
          </p>
          {/* Kept on the owner's order 2026-11-03 ("nepašalinant veikiančios
              projektų kortelės create context funkcijos"): the card's own
              create-context link stays beside the page's primary tile. */}
          <Link
            href={keepWorkspaceParam("/dashboard/company/projects/new", currentOrg)}
            className="w-fit rounded-md border border-brand-blue/40 px-3 py-1 text-xs font-medium text-brand-blue hover:bg-brand-blue/10"
            data-testid="company-ops-projects-create"
          >
            {tOps("createProject.entryCta")}
          </Link>
        </div>
      ) : null}

      {/* ARENA rhythm: the real S3.5 confirm queue pulse, never a fake. */}
      <ConfirmPulse />
      <ResponsibilityCards read={otherResponsibilities} scope={readScope} labels={labelsForResponsibilities}
        locale={locale} filters={sp} workspaces={workspace.workspaces} />

      {/* Train D — active/archived switch: finished work stays reachable,
          never mixed into the operating map. Navigation, so a segmented
          control — not an action card. The switch and the pages open the
          SAME set their counts read (`readScope`): a named `?org=A` stays A,
          a bare link stays account-wide (PR #4014 review round 17). */}
      <nav
        className="inline-flex w-fit max-w-full flex-wrap items-center gap-1 rounded-3xl border border-ink-600 bg-ink-800/60 p-1"
        aria-label={t("archiveToggle.label")}
        data-testid="projects-archive-toggle"
      >
        <Link
          href={keepWorkspaceParam("/dashboard/projects", readScope)}
          aria-current={!showArchived && statusFilter !== "all" && !showResponsible ? "page" : undefined}
          className={`inline-flex min-h-11 items-center gap-1.5 rounded-full px-4 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan ${!showArchived && statusFilter !== "all" && !showResponsible ? "bg-brand-blue/15 text-text-primary ring-1 ring-brand-blue/50" : "text-text-muted hover:text-text-primary"}`}
          data-testid="projects-view-active"
        >
          <FolderKanban className="h-4 w-4" aria-hidden />
          {t("archiveToggle.active")} {activeWindow.total !== undefined ? <span className="tabular-nums text-text-muted">{activeWindow.total}</span> : null}
        </Link>
        <Link
          href={keepWorkspaceParam("/dashboard/projects?archived=1" as "/dashboard", readScope)}
          aria-current={showArchived ? "page" : undefined}
          className={`inline-flex min-h-11 items-center gap-1.5 rounded-full px-4 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan ${showArchived ? "bg-brand-blue/15 text-text-primary ring-1 ring-brand-blue/50" : "text-text-muted hover:text-text-primary"}`}
          data-testid="projects-view-archived"
        >
          <Archive className="h-4 w-4" aria-hidden />
          {t("archiveToggle.archived")} {archivedWindow.total !== undefined ? <span className="tabular-nums text-text-muted">{archivedWindow.total}</span> : null}
        </Link>
        {/* The projects that name THIS person responsible (3.41): offered when
            there is one, and while it is open. */}
        {hasResponsibility || showResponsible ? (
          <Link
            href={keepWorkspaceParam("/dashboard/projects?status=responsible" as "/dashboard", readScope)}
            aria-current={showResponsible ? "page" : undefined}
            className={`inline-flex min-h-11 items-center gap-1.5 rounded-full px-4 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan ${showResponsible ? "bg-brand-blue/15 text-text-primary ring-1 ring-brand-blue/50" : "text-text-muted hover:text-text-primary"}`}
            data-testid="projects-view-responsible"
          >
            <UserCheck className="h-4 w-4" aria-hidden />
            {t("archiveToggle.responsible")} {responsibleTotal !== undefined ? <span className="tabular-nums text-text-muted">{responsibleTotal}</span> : null}
          </Link>
        ) : null}
      </nav>
      {statusFilter && !showResponsible ? (
        <p className="flex flex-wrap items-center gap-x-3 text-sm" data-testid="projects-status-filter">
          <span className="font-medium text-text-primary">
            {tReports(
              statusFilter === "all"
                ? "org.projects.total"
                : statusFilter === "other"
                  ? "org.projects.other"
                  : `org.projects.status.${statusFilter}`,
            )}
          </span>
          <Link href={keepWorkspaceParam("/dashboard/projects", readScope)} className="inline-flex min-h-11 items-center text-brand-blue hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan">
            {(await getTranslations("marketplace"))("filterClear")}
          </Link>
        </p>
      ) : null}
      {pageWindow.range ? (
        <p
          className="text-xs text-text-muted"
          data-testid="projects-partial-view"
        >
          {t("archiveToggle.range", pageWindow.range)}
        </p>
      ) : null}
      {hasPrevPage || pageWindow.hasNext ? (
        <nav className="flex items-center gap-4" aria-label={t(showArchived ? "archiveToggle.pagesLabel" : statusFilter === "all" || showResponsible ? "archiveToggle.label" : "archiveToggle.activePagesLabel")} data-testid={showArchived ? "projects-archived-pages" : "projects-active-pages"}>
          {hasPrevPage ? (
            <Link
              href={pageHref(pageIndex)}
              className="inline-flex min-h-11 items-center text-xs font-semibold text-brand-blue hover:underline"
              data-testid={showArchived ? "projects-archived-prev" : "projects-active-prev"}
            >
              ← {t("archiveToggle.prev")}
            </Link>
          ) : null}
          {pageWindow.hasNext ? (
            <Link
              href={pageHref(pageIndex + 2)}
              className="inline-flex min-h-11 items-center text-xs font-semibold text-brand-blue hover:underline"
              data-testid={showArchived ? "projects-archived-next" : "projects-active-next"}
            >
              {t("archiveToggle.next")} →
            </Link>
          ) : null}
        </nav>
      ) : null}

      {/* Imported rows that are one object — the owner decides, group by group. */}
      {showArchived && employerCtx?.kind === "ok" && projectOrganizationAuthority({ role: employerCtx.role }).canGovern ? (
        <HistoricalConsolidationPanel
          organizationId={employerCtx.organizationId}
          workspaceId={workspace.activeWorkspaceId}
        />
      ) : null}

      {/* MAP — projects → teams → people; one click into each ARENA. */}
      {pageWindow.unavailable ? (
        <p role="status" className="card-border p-4 text-sm text-text-secondary">{t("myProjectsUnavailable")}</p>
      ) : (showResponsible ? extraCount === 0 : pageIndex > 0) && projects.length === 0 ? (
        <p className="card-border p-4 text-sm text-text-secondary">{t("archiveToggle.emptyPage")}</p>
      ) : showArchived && projects.length === 0 ? (
        <p
          className="card-border p-4 text-sm text-text-secondary"
          data-testid="projects-archived-empty"
        >
          {t("archiveToggle.empty")}
        </p>
      ) : null}
      <ProjectMap
        projects={projects}
        locale={locale}
        progress={progressById}
        workspace={readScope}
      />

      <ProjectSquare columns={squareColumns} mayMove={squareMoves} workspaceId={workspace.activeWorkspaceId} />

      {/* DRAFT — the gated create/assign flow (human decision, RPC writes). */}
      <section id="project-teams" className="flex scroll-mt-20 flex-col gap-3" data-testid="draft-section">
        <h2 className="font-mono text-meta uppercase tracking-label text-text-muted">
          {t("draft.title")}
        </h2>
        <ProjectAssignmentManager
          projects={withAssignments}
          workers={workers}
          engagementWorkers={[...engagementResult.workers]}
          rosterAssignable={rosterAssignable}
          rosterProjectIds={rosterProjectIdsFor(
            assignScope,
            withAssignments,
            employerCtx?.kind === "ok" ? employerCtx.organizationId : null,
          )}
          labels={labels}
          teamWork={teamWork}
        />
      </section>

      {/* Sites and the gallery are secondary to the projects themselves —
          one tap away; #company-locations / #company-gallery open the fold. */}
      <DetailsHashOpener targetId="projects-more" />
      <Fold id="projects-more" title={tDisclosure("moreTools")} testId="projects-more">
        {/* OBJECTS / SITES — the canonical work_objects entity (membership-based
            authority), where people, hours and photos are attached. Honest
            gated state until applied. */}
        <div id="company-locations" className="flex flex-col gap-2 scroll-mt-20">
          <WorkObjectsSection
            state={
              workObjectsRead.kind === "ok"
                ? { kind: "ok", rows: workObjectsRead.rows }
                : workObjectsRead.kind === "needs-migration"
                  ? { kind: "needs-migration" }
                  : workObjectsRead.kind === "no-company"
                    ? { kind: "ok", rows: [] }
                    : { kind: "error" }
            }
            projects={managedProjects.map((p) => ({
              id: p.id,
              title: p.title ?? p.id.slice(0, 8),
            }))}
            members={
              orgMembersForObjects && orgMembersForObjects.kind === "ok"
                ? orgMembersForObjects.members
                    .filter((m) => m.status === "active")
                    .map((m) => ({
                      profileId: m.profileId,
                      name: m.fullName ?? m.email ?? m.profileId.slice(0, 8),
                      workerId: responsibleWorkers.get(m.profileId)?.workerId ?? null,
                    }))
                : []
            }
            labels={workObjectsLabels}
          />
        </div>

        {/* F13: company gallery — photo evidence across the company's own
            projects (existing journal-photo projection; same RLS, read-only). */}
        <div id="company-gallery" className="scroll-mt-20">
          <CompanyGallerySection projects={companyGalleryProjects} labels={companyGalleryLabels} />
        </div>
      </Fold>
    </div>
  );
}
