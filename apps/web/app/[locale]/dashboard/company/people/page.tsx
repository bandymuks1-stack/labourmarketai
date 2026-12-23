import { Suspense } from "react";
import { actsAsAgency } from "@/lib/company/agency-capability";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { ClipboardList, ListTree, Network, NotebookPen, Upload, UserPlus, UserRoundCheck, Users } from "lucide-react";
import { OfferNoticePanel } from "../offer-notice-panel";

import { Link } from "@/lib/i18n/navigation";
import { requireRoleOrRedirect } from "@/lib/auth/require-role";
import { linkedOrganizationAdmissible } from "@/lib/auth/org-link-recovery";
import { pageWorkspaceOf, repeatedWorkspaceParamNotice, workspaceLinkGate } from "@/lib/navigation/workspace-link-gate";
import { offerNoticeWorkspaceRecovery } from "@/lib/navigation/linked-workspace-notice";
import { keepWorkspaceParam, workspaceHref } from "@/lib/navigation/workspace-href";
import { resolveEmployerCompanyContext } from "@/lib/company/employer-company-context";
import { getAccessibleCompanyById } from "@/lib/company/company-setup";
import { ManagerScopeNotice } from "@/components/app/organization/manager-scope-notice";
import { projectOrganizationAuthority } from "@/lib/company/organization-authority";
import {
  getActiveOrganizationContext,
  getWorkspaceContext,
  governedActiveOrganizationId,
} from "@/lib/company/active-organization";
import { readOrganizationCapabilities } from "@/lib/organizations/capability-read";
import {
  COMPANY_ROSTER_READ_LIMIT,
  listActiveCompanyWorkers,
  listCompanyWorkerInvitations,
} from "@/lib/company/company-workers";
import { companyRosterPeople } from "@/lib/company/people-outside-teams";
import { teamStructureScope } from "@/lib/company/team-structure-scope";
import { getOrgMembersData, readOrgMemberReviewSelection } from "@/lib/operations/org-members";
import { isUuid } from "@/lib/journal/counterparty-review-model";
import { memberReviewModeOf, REVIEW_ACCESS_HELP } from "@/lib/journal/review-scope";
import { getTeamBrigadesData } from "@/lib/company/team-brigades";
import { Unreadable, retryLabels } from "@/components/app/home/region-frame";
import { CompanyTeamStructure } from "@/components/app/organization/company-team-structure";
import { listManagedProjects } from "@/lib/projects/projects";
import { getWorkerReadiness } from "@/lib/company/worker-readiness";
import { getManagerEvidence } from "@/lib/operations/manager-evidence";
import {
  listRosterLinkCandidatesFromEngagements,
  mergeRosterLinkCandidates,
} from "@/lib/organization-evidence/roster-link-candidates";
import { createClient } from "@/lib/supabase/server";
import { getAvatarForVisibleWorker } from "@/lib/profile/avatar";
import { isOperationsRoleEnabled } from "@/lib/operations/role-capabilities";
import { isLifecycleNotice } from "@/lib/lifecycle/lifecycle-model";
import {
  readOrgMembersLabels,
  readWorkersLabels,
} from "@/lib/company/company-section-labels";
import { whoIsAvailableCore } from "@/lib/conversation/capacity-core";
import { derivePeopleTeamState } from "@/lib/company/people-team-state";
import { createUtcFormatter } from "@/lib/time/display";
import { professionDisplayName } from "@/lib/worker/self-declared-profession";
import { listBookedPeople } from "@/lib/company/booked-people";
import { BookedPeopleSection } from "@/components/app/booked-people-section";
import {
  CompanyWorkersSection,
  type CompanyWorkersTeamView,
} from "@/components/app/company-workers-section";
import { TeamRecordedWork, TeamRecordedWorkPending } from "@/components/app/organization/team-recorded-work";
import { TeamPeriodWorkView, TeamWorkPending, teamPeriodHref } from "@/components/app/organization/team-period-work";
import { TeamNeedComparisonView, teamCompareHref } from "@/components/app/organization/team-need-comparison";
import { hasOpenNeedToCompare, rosterScopePeople } from "@/lib/organization/team-work-read";
import { resolveTeamWorkPeriod } from "@/lib/organization/team-work-period";
import { resolveTeamWorkScope, teamScopeOptions } from "@/lib/organization/team-work-summary";
import { pickedTeams } from "@/lib/organization/team-need-comparison";
import { viewerWorkToday } from "@/lib/time/viewer-day";
import { PersonName } from "@/components/app/identity/person-name";
import { TeamBrigadesPanel } from "@/components/app/team-brigades-panel";
import { TeamRosterEmptyState } from "@/components/app/team-roster-empty-state";
import { PeopleImportPanel } from "@/components/app/people-import-panel";
import { OrganizationRosterSection } from "@/components/app/organization-roster-section";
import { WorkerReadinessSummary } from "@/components/app/worker-readiness-summary";
import { ManagerEvidenceCard } from "@/components/app/manager-evidence-card";
import { OrgMembersPanel } from "@/components/app/org-members-panel";
import { WorkspaceChangedNotice } from "@/components/app/organization/workspace-changed-notice";
import { workspaceNoticeLabels } from "@/lib/navigation/workspace-notice-labels";
import { LifecycleSection } from "../lifecycle-section";
import { CompanyNoProfileGuide } from "@/components/app/company-next-actions";
import { PageTitle } from "@/components/app/premium/page-title";
import { PageBack } from "@/components/app/premium/page-back";
import { Notice } from "@/components/ui/Notice";
import { HashTabRedirect } from "@/components/app/hash-tab-redirect";
import { PremiumActionDeck } from "@/components/ui/premium-action-card";
import { TeamDemandOfferForm } from "@/components/app/team-demand-offer-form";
import { dashboardPageMetadata } from "@/lib/navigation/dashboard-metadata";
import { dashboardGoalHref } from "@/lib/navigation/dashboard-goal";
import { PEOPLE_MENU_HREF, workerInviteHref } from "@/lib/navigation/work-areas";

// The document title names this page (WCAG 2.4.2) — lib/navigation/dashboard-metadata.ts.
export const generateMetadata = dashboardPageMetadata("/dashboard/company/people", "organizationDoors.pages.people.title");

const PEOPLE_HREF = "/dashboard/company/people";

async function UnavailableTeamList() {
  const [t, labels] = await Promise.all([getTranslations("organizationMembers.members"), retryLabels()]);
  return <Unreadable text={t("unavailable")} testid="company-teams-unavailable" labels={labels} />;
}
const MEMBERS_LINK = "?view=members#org-members";

async function ReviewWorkspaceRecovery({ organizationId, title }: { organizationId: string | null; title: string }) {
  const [review, labels] = await Promise.all([getTranslations("companyModel.today"), workspaceNoticeLabels()]);
  const context = organizationId ? await getWorkspaceContext() : null;
  const workspaces = context?.workspaces ?? [];
  const target = workspaces.find((workspace) => workspace.kind === "organization"
    && workspace.companyBound === true && workspace.id === organizationId);
  // Not in an INCOMPLETE membership list: unknown, so try again, never
  // "unavailable" (decision 0022, PR #4014 round 6).
  const unknown = context?.membershipsComplete === false
    && !workspaces.some((workspace) => workspace.kind === "organization" && workspace.id === organizationId);
  return target
    ? <WorkspaceChangedNotice state="changed" organizationId={target.id} labels={labels}
        title={<PageTitle>{title}</PageTitle>} testId="member-review-workspace-changed" />
    : unknown
    ? <WorkspaceChangedNotice state="read-failed" labels={labels} title={<PageTitle>{title}</PageTitle>}
        testId="member-review-workspace-read-failed" />
    : <WorkspaceChangedNotice state="unavailable" labels={labels} title={<PageTitle>{title}</PageTitle>}
        testId="member-review-workspace-unavailable"
        unavailableDestination={{ href: REVIEW_ACCESS_HELP, label: review("reviewHelp") }} />;
}

async function MemberReviewStation({ organizationId, mode, title }: {
  organizationId: string;
  mode: "off" | "recorded";
  title: string;
}) {
  const [selection, labels, activity, review, attention] = await Promise.all([
    readOrgMemberReviewSelection(organizationId, mode),
    readOrgMembersLabels(),
    getTranslations("activityCentre"),
    getTranslations("companyModel.today"),
    getTranslations("todayScreen.home.open"),
  ]);
  return (
    <section id="org-members" className="flex scroll-mt-20 flex-col gap-4" data-testid="company-people-review"
      data-review={mode}>
      <header className="flex flex-col gap-1">
        <PageBack href={workspaceHref(`${PEOPLE_HREF}${MEMBERS_LINK}`, organizationId)} prefetch={false}>{labels.title}</PageBack>
        <PageTitle>{title}</PageTitle>
      </header>
      {selection.kind === "unavailable" ? (
        <Notice testId="member-review-unavailable" tone="warning"
          destination={{ href: REVIEW_ACCESS_HELP, label: review("reviewHelp") }}>{review("notReviewer")}</Notice>
      ) : selection.kind === "unreadable" ? (
        <Notice testId="member-review-unreadable" tone="warning">{attention("unknown")}</Notice>
      ) : selection.members.length === 0 ? (
        <Notice testId="member-review-empty">{activity("rowClear")}</Notice>
      ) : (
        <OrgMembersPanel orgId={organizationId} members={selection.members} addable={[]} labels={labels} reviewOnly />
      )}
    </section>
  );
}

/**
 * The organization’s people directory opens on the team’s daily work.
 * Import and its roster readback, member review, and employment each have a
 * focused view over the same authorized organization and existing actions.
 */
export default async function CompanyPeoplePage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  // A repeated `org` (`?org=A&org=B`) names no workspace (PR #4014 round 15):
  // "unavailable" instead of the page, before any read — never the active
  // workspace's data for a link that named another.
  const repeatedOrg = await repeatedWorkspaceParamNotice(searchParams, ["org", "organization"]);
  if (repeatedOrg) return repeatedOrg;
  const sp = (await searchParams) ?? {};
  const rawLc = typeof sp.lc === "string" ? sp.lc : "";
  const lifecycleNotice = isLifecycleNotice(rawLc) ? rawLc : null;
  const requestedView = typeof sp.view === "string" ? sp.view : lifecycleNotice ? "employment" : "team";
  const reviewMode = memberReviewModeOf(requestedView, sp.review);
  const wantsTeam = !["menu", "import", "members", "employment", "more", "work", "compare"].includes(requestedView);
  // The team's work over a period, and two teams beside one need: each its own
  // block (decision 0034) over this page's roster and teams.
  const wantsWork = requestedView === "work" || requestedView === "compare";
  // A `?org=` link naming another workspace: the switch (or "unavailable")
  // INSTEAD of the page, decided in this request before any read
  // (lib/navigation/workspace-link-gate.tsx). The role gate runs first except
  // for an organization the person governs (lib/auth/org-link-recovery.ts).
  const linkGate = await workspaceLinkGate("/dashboard/company/people", sp, {
    roleGate: () => requireRoleOrRedirect(locale, "company"),
  });
  if (linkGate) return linkGate;
  // `?org=` is the one workspace param (lib/navigation/workspace-href.ts);
  // `?organization=` is its older alias.
  const reviewedParam = sp.org ?? sp.organization;
  const reviewedOrganizationId = isUuid(reviewedParam) ? reviewedParam.toLowerCase() : null;
  const reviewTitle = reviewMode === "off" ? (await getTranslations("orgMembers"))("reviewOff")
    : reviewMode === "recorded" ? (await getTranslations("roleDashboards.company.decisions"))("reviewOff") : null;
  // MEMBER REVIEW RECOVERY BEFORE THE ROLE GATE (PR #4014 round 8): the link
  // gate skips this mode, so a `?org=A` member review link opened by a person
  // who governs A (access by membership, no `profile_roles.company`) while
  // another workspace is active answers "open A" here, never a role refusal.
  // The ONE rule the layout admits by (`linkedOrganizationAdmissible`); a
  // person who does not govern A meets the unchanged role gate.
  if (reviewMode && reviewTitle && reviewedOrganizationId) {
    const recoveryWorkspace = await getWorkspaceContext();
    if (
      linkedOrganizationAdmissible(recoveryWorkspace, reviewedOrganizationId)
      && reviewedOrganizationId !== recoveryWorkspace.activeWorkspaceId.toLowerCase()
    ) {
      return <ReviewWorkspaceRecovery organizationId={reviewedOrganizationId} title={reviewTitle} />;
    }
  }
  // OFFER NOTICE RECOVERY BEFORE THE ROLE GATE (round 14): an offer notice
  // link naming another organization the person governs answers "open <org>"
  // (the offer link kept for after the switch); anyone else meets the
  // unchanged role gate below.
  if (sp.offerNotice !== undefined) {
    const offerRecovery = await offerNoticeWorkspaceRecovery(sp.org, {
      title: <PageTitle>{(await getTranslations("organizationDoors.pages.people"))("title")}</PageTitle>,
      testId: "people-offer-workspace-recovery",
    });
    if (offerRecovery) return offerRecovery;
  }
  await requireRoleOrRedirect(locale, "company");
  // In-page links keep the workspace this page rendered for: its `org`, else
  // the active organization of this request (rounds 7–8).
  const currentOrg = await pageWorkspaceOf(searchParams);

  const t = await getTranslations("organizationDoors.pages.people");
  const tNetwork = await getTranslations("network");

  const employerCtx = await resolveEmployerCompanyContext();
  if (sp.offerNotice !== undefined) {
    return <OfferNoticePanel employer={employerCtx} surface="people" rawKind={sp.offerNotice} rawOrganizationId={sp.org}
      rawOfferId={sp.offer} backLabel={t("title")} />;
  }
  if (reviewMode && reviewTitle && (!reviewedOrganizationId || employerCtx.kind !== "ok"
    || employerCtx.organizationId !== reviewedOrganizationId)) {
    return <ReviewWorkspaceRecovery organizationId={reviewedOrganizationId} title={reviewTitle} />;
  }
  // READ access (any governance role the resolver accepted) — a manager
  // opens the People door of the organization they belong to.
  const companyProfile =
    employerCtx.kind === "ok" ? await getAccessibleCompanyById(employerCtx.companyId) : null;
  const companyRow =
    companyProfile && companyProfile.kind === "ok" ? companyProfile.row : null;
  if (!companyRow || companyRow.legalName === null) {
    return (
      <div className="flex flex-col gap-6" data-testid="company-people">
        <CompanyNoProfileGuide
          reason={employerCtx.kind === "ok" ? null : employerCtx.reason}
          activeWorkspaceName={employerCtx.kind === "ok" ? null : employerCtx.activeWorkspaceName}
        />
      </div>
    );
  }
  if (reviewMode && reviewTitle && employerCtx.kind === "ok") {
    return <MemberReviewStation organizationId={employerCtx.organizationId} mode={reviewMode} title={reviewTitle} />;
  }
  // `manage-invitations` (owner direction 2026-09-24): owner/admin, never a
  // job title. Without it the invitations are not read at all — the database
  // would answer zero rows, which is not "nobody is invited" — and the page
  // says who handles them instead.
  const canManageInvitations =
    employerCtx.kind === "ok" &&
    projectOrganizationAuthority({
      role: employerCtx.role,
      isCreator: employerCtx.isCreator,
      invitationDelegate: employerCtx.invitationDelegate,
    }).canManageInvitations;
  // Operational roles are an owner/admin write (`assign_company_worker_role`
  // is `owns_company`; the action refuses anyone else). A manager used to be
  // shown the form and answered "could not save" - the button is not offered
  // to someone the database will refuse.
  const canAssignRoles =
    employerCtx.kind === "ok" &&
    projectOrganizationAuthority({
      role: employerCtx.role,
      isCreator: employerCtx.isCreator,
    }).canGovern;

  // WAVE A (2026-10-18 perf: this page ran ~9 reads one after another, 4.5 s
  // in production). The organization context and the six company reads need
  // only `companyRow`, so they run together.
  const [
    orgContext,
    [rWorkers, rInvitations, orgMembers, initialBrigades, managerEvidence, initialProjects],
  ] = await Promise.all([
    getActiveOrganizationContext(),
    Promise.all([
      requestedView === "menu" ? null : listActiveCompanyWorkers(companyRow.id),
      canManageInvitations && requestedView !== "menu" ? listCompanyWorkerInvitations(companyRow.id) : null,
      getOrgMembersData("company", companyRow.id),
      wantsTeam || wantsWork ? getTeamBrigadesData() : null,
      getManagerEvidence(),
      wantsTeam ? listManagedProjects() : null,
    ]),
  ]);
  const capabilityOrgId =
    orgContext.organizations.find((o) => o.legacyCompanyId === companyRow.id)?.id ??
    // Only a GOVERNED active organization — never an employee-only one.
    governedActiveOrganizationId(orgContext);
  const workersResult = rWorkers ?? ({ kind: "ok", rows: [] } as const);
  const invitationsResult = rInvitations ?? ({ kind: "ok", rows: [] } as const);
  const activeWorkerRows = workersResult.kind === "ok" ? workersResult.rows : [];
  // THE TEAMS THIS ORGANIZATION'S SCREEN OFFERS. A team is the person's own
  // row with no company link, so its only tie to an organization is its
  // members: a team with nobody on THIS organization's roster is not offered
  // here (a person who runs A and B never sees B's teams while standing in A).
  const organizationId = employerCtx.kind === "ok" ? employerCtx.organizationId : null;
  const teamRoster = wantsTeam || wantsWork
    ? companyRosterPeople(workersResult, orgMembers?.members ?? null, COMPANY_ROSTER_READ_LIMIT, {
        membersReadFailed: orgMembers?.membersReadFailed === true,
      })
    : null;
  const teamOptions = teamRoster && initialBrigades?.applied && initialBrigades.error === null
    ? teamScopeOptions(teamRoster.people, initialBrigades.teams)
    : [];
  // "Compare by need" is offered only with two teams and an open need. The
  // People screen only LINKS to it, so it asks the cheap question (one id);
  // the comparison screen reads the needs and their requirements itself. A
  // failed check offers nothing.
  const openNeedCheck = organizationId && teamOptions.length >= 2 && requestedView !== "structure"
    ? hasOpenNeedToCompare(organizationId).catch(() => false)
    : Promise.resolve(false);
  const compareOffered = requestedView === "compare" ? await openNeedCheck : false;
  const availableViews = {
    menu: true,
    team: true,
    work: Boolean(organizationId),
    compare: compareOffered,
    // The company -> teams -> people tree: its own block (decision 0034).
    structure: true,
    import: Boolean(capabilityOrgId),
    members: Boolean(orgMembers || managerEvidence),
    employment: Boolean(orgMembers),
    // Keep the old general disclosure bookmark available to its callers.
    more: Boolean(capabilityOrgId || orgMembers || managerEvidence),
  };
  const view =
    (Object.keys(availableViews) as (keyof typeof availableViews)[]).find(
      (key) => key === requestedView && availableViews[key],
    ) ?? "team";
  // The team of "Team work" and the two teams of the comparison come from
  // the URL and are accepted only when they are this organization's own (the
  // need is checked by the view, against the needs it reads for this
  // organization).
  const scopeTeams = initialBrigades?.applied && initialBrigades.error === null ? initialBrigades.teams : [];
  const workTeamId = typeof sp.team === "string" ? sp.team : null;
  const comparedPair = pickedTeams(teamOptions, typeof sp.a === "string" ? sp.a : null, typeof sp.b === "string" ? sp.b : null);
  // The members of the asked team(s): worker ids are resolved for the people
  // these screens will show.
  const askedTeamIds: readonly string[] =
    view === "compare" ? comparedPair ?? [] : view === "work" && workTeamId ? [workTeamId] : [];
  const askedTeamMembers = askedTeamIds.flatMap((teamId) => {
    const team = scopeTeams.find((t) => t.id === teamId);
    return team ? [team.members.map((m) => m.profileId)] : [];
  });
  const showTeam = view === "team";
  const showStructure = view === "structure";
  const showImport = availableViews.import && (view === "import" || view === "more");

  // WAVE B: everything below needs only wave A's answers, so it runs together.
  const [
    declaredCapabilities,
    engagementCandidates,
    availability,
    readinessMap,
    avatarPairs,
    bookedPeople,
    teamBrigades,
    managedProjects,
    hasOpenNeed,
    scopePeople,
    workToday,
  ] = await Promise.all([
    capabilityOrgId ? readOrganizationCapabilities(capabilityOrgId) : Promise.resolve([]),
    // Roster-link candidates = the DATABASE's rule (active engagement or
    // membership + a worker row), not the legacy company_workers list alone —
    // the organization's own owner, named on its timesheet, is eligible too.
    showImport && capabilityOrgId
      ? createClient().then((client) => listRosterLinkCandidatesFromEngagements(client, capabilityOrgId))
      : Promise.resolve([]),
    // The team's STATE (free / working / away) is the ONE capacity read the chat,
    // the home and the planning page already use — handed the roster read above so
    // the roster is not queried twice, for today, every person. A failed read says
    // nothing about anyone (unknown is not zero).
    showTeam
      ? whoIsAvailableCore(
          companyRow.id,
          null,
          { roster: workersResult },
          new Date().toISOString().slice(0, 10),
          500,
        )
      : null,
    showTeam ? getWorkerReadiness(activeWorkerRows.map((w) => w.workerId)) : null,
    showTeam
      ? Promise.all(
          activeWorkerRows.map(
            async (w) => [w.workerId, await getAvatarForVisibleWorker(w.workerId)] as const,
          ),
        )
      : [],
    showTeam
      ? listBookedPeople(companyRow.id, {
          excludeWorkerIds: new Set(activeWorkerRows.map((w) => w.workerId)),
          memberProfileIds: new Set(
            (orgMembers?.members ?? [])
              .map((m) => m.profileId)
              .filter((v): v is string => Boolean(v)),
          ),
        })
      : null,
    // An inaccessible focused view falls back to the authorized team view.
    showTeam || showStructure ? initialBrigades ?? getTeamBrigadesData() : null,
    showTeam ? initialProjects ?? listManagedProjects() : [],
    showTeam || view === "work" || view === "compare" ? openNeedCheck : false,
    // The roster as people a reading can be made for (worker ids).
    view === "work" || view === "compare"
      ? rosterScopePeople(
          teamRoster,
          activeWorkerRows.map((w) => ({ profileId: w.profileId, workerId: w.workerId })),
          askedTeamMembers,
        )
      : [],
    // The viewer's own day: the period's windows, and "from today" for a need
    // that has already begun.
    view === "work" || view === "compare" ? viewerWorkToday() : null,
  ]);
  const canCompare = teamOptions.length >= 2 && hasOpenNeed === true;
  // ORG-2: the ONE agency rule (type OR declared workforce role).
  const isStaffingAgency = actsAsAgency(companyRow.companyType, declaredCapabilities);
  const teamState = availability ? derivePeopleTeamState(availability) : null;
  const tTeam = await getTranslations("roleDashboards.company.workers.team");
  // JOINED THROUGH AN INVITATION (walk 2026-10-11): a worker who accepts a
  // "join as employee" link gets the CANONICAL engagement_contexts relationship
  // only; the roster above reads the legacy company_workers store, so the
  // owner was told "no linked workers yet" about someone already working and
  // already reviewable. They are named here from the same org-members read,
  // with the review state and the one place that manages it.
  const tInviteLinked = await getTranslations("roleDashboards.company.workers.inviteLinked");
  // Whose own page this viewer can open: the roster and the members whose
  // worker row their session can read.
  const workerIdByProfile: Record<string, string> = Object.fromEntries([
    ...(orgMembers?.members ?? []).flatMap((m) => (m.profileId && m.workerId ? [[m.profileId, m.workerId]] : [])),
    ...activeWorkerRows.flatMap((w) => (w.profileId ? [[w.profileId, w.workerId]] : [])),
  ]);
  const rosterProfileIds = new Set(activeWorkerRows.map((w) => w.profileId).filter(Boolean));
  const inviteLinked = (orgMembers?.members ?? []).filter(
    (m) =>
      m.role === "employee" &&
      !m.isRegisteredOwner &&
      m.profileId !== null &&
      !rosterProfileIds.has(m.profileId),
  );
  const dayFmt = createUtcFormatter(locale, { day: "numeric", month: "short" });
  const teamView: CompanyWorkersTeamView = {
    counts: teamState?.counts ?? null,
    byWorker: Object.fromEntries(
      Object.entries(teamState?.byWorker ?? {}).map(([id, r]) => {
        const date = r.until ? (dayFmt(r.until) ?? r.until) : null;
        const text =
          r.state === "free"
            ? tTeam("free")
            : r.state === "away"
              ? date
                ? tTeam("awayUntil", { date })
                : tTeam("away")
              : [
                  r.project ? tTeam("workingOn", { project: r.project }) : tTeam("working"),
                  date ? tTeam("until", { date }) : null,
                ]
                  .filter(Boolean)
                  .join(" · ");
        return [id, { state: r.state, text }] as const;
      }),
    ),
  };
  // The team's PHOTOS (owner D1, 2026-09-30): an ACTIVE company_workers row is
  // a real work relationship, which the one photo rule
  // (worker_avatar_path_v1) already admits. The database decides per person;
  // anything else stays initials.
  const avatarByWorker: Record<string, string | null> = Object.fromEntries(avatarPairs);
  const tProf = await getTranslations("professions");
  const professionsByWorker: Record<string, string[]> = Object.fromEntries(
    activeWorkerRows.map((w) => [
      w.workerId,
      w.professions
        .map((e) => professionDisplayName(e, (slug) => (tProf.has(slug) ? tProf(slug) : null)))
        .filter((n): n is string => !!n),
    ]),
  );
  // Booked people (R-2 GREEN half): the direct-booking relationship, visible
  // beside the roster it is not part of, with its honest journal state. The
  // read is RLS-scoped to this company's own engagement rows.
  const readinessRows = activeWorkerRows.map((w) => ({
    workerId: w.workerId,
    workerName: w.displayName ?? (w.email ? w.email.split("@")[0] : "—"),
    readiness: readinessMap?.get(w.workerId) ?? {
      journalEntries: 0,
      declaredSkills: 0,
      confirmedSkills: 0,
      openReviewItems: 0,
      lastActivity: null,
    },
  }));
  // UNKNOWN IS NOT ZERO (SEP-7): a failed invitations read must not read as
  // "0 invitations pending" - it renders its own "could not be read" summary.
  const pendingCount: number | null =
    invitationsResult.kind === "ok"
      ? invitationsResult.rows.filter((i) => i.status === "pending").length
      : null;
  const memberCount = orgMembers?.members.length ?? 0;
  const reviewCount = orgMembers?.members.filter((m) => m.reviewEnabled).length ?? 0;

  const [workersLabels, orgMembersLabels, tImport, tRoster, tBrigades, tLifecycle, tManagerEvidence, tNav, tTeamWork] =
    await Promise.all([
      readWorkersLabels(),
      readOrgMembersLabels(),
      getTranslations("peopleImport"),
      getTranslations("organizationRoster"),
      getTranslations("teamBrigades"),
      getTranslations("lifecycle"),
      getTranslations("managerEvidence"),
      getTranslations("common.nav"),
      getTranslations("teamRecordedWork"),
    ]);
  const titles = {
    menu: t("title"),
    team: workersLabels.title,
    structure: tBrigades("structure.title"),
    work: tTeamWork("period.title"),
    compare: tTeamWork("compare.title"),
    import: tImport("title"),
    members: orgMembers ? orgMembersLabels.title : tManagerEvidence("title"),
    employment: tLifecycle("title"),
    more: t("title"),
  };
  const inviteLeads = isStaffingAgency && canManageInvitations;
  const inviteHref = canManageInvitations && employerCtx.kind === "ok" ? workerInviteHref(employerCtx.organizationId) : null;
  const inviteCard = inviteHref ? {
    key: "invite",
    icon: UserPlus,
    label: tNetwork("invite.title"),
    href: inviteHref,
    emphasis: isStaffingAgency ? "primary" as const : "default" as const,
    testId: "company-invite-link",
  } : null;
  const tabByAnchor = {
    "company-team": "team",
    "company-invitations": "team",
    "team-brigades": "team",
    operations: "team",
    "company-team-structure": "structure",
    ...(availableViews.import ? {
      "people-import-section": "import",
      "people-import": "import",
      "organization-roster": "import",
    } : {}),
    ...(orgMembers ? { "org-members": "members", lifecycle: "employment" } : {}),
    ...(availableViews.more ? { "people-more": "more" } : {}),
  };

  return (
    <div className="flex flex-col gap-6" data-testid="company-people">
      <header className="flex flex-col gap-1">
        {view === "menu" ? (
          <PageBack href={dashboardGoalHref("menu")}>{tNav("areas")}</PageBack>
        ) : (
          <PageBack href={keepWorkspaceParam(PEOPLE_MENU_HREF, currentOrg)} data-testid="company-people-back">{t("title")}</PageBack>
        )}
        <PageTitle>{titles[view]}</PageTitle>
        {showTeam && <p
          className="font-mono text-meta text-text-muted tabular-nums"
          data-testid="company-people-summary"
        >
          {canManageInvitations && pendingCount === null
            ? t("summaryInvitationsUnread", {
                active: activeWorkerRows.length,
                members: memberCount,
                review: reviewCount,
              })
            : canManageInvitations
              ? t("summary", {
                  active: activeWorkerRows.length,
                  pending: pendingCount ?? 0,
                  members: memberCount,
                  review: reviewCount,
                })
            : t("summaryWithoutInvitations", {
                active: activeWorkerRows.length,
                members: memberCount,
                review: reviewCount,
              })}
        </p>}
      </header>

      {view === "menu" && <PremiumActionDeck
        layout="directory"
        ariaLabel={t("title")}
        testId="company-people-functions"
        items={[
          ...(inviteCard && isStaffingAgency ? [inviteCard] : []),
          {
            key: "team",
            icon: Users,
            label: workersLabels.title,
            href: keepWorkspaceParam(PEOPLE_HREF, currentOrg),
            prefetch: false,
            emphasis: inviteLeads ? "default" : "primary",
            testId: "company-people-team-card",
          },
          {
            key: "brigades",
            icon: Network,
            label: tBrigades("title"),
            href: keepWorkspaceParam(`${PEOPLE_HREF}#team-brigades`, currentOrg),
            prefetch: false,
            testId: "company-people-brigades-card",
          },
          {
            key: "structure",
            icon: ListTree,
            label: tBrigades("structure.title"),
            href: keepWorkspaceParam(`${PEOPLE_HREF}?view=structure`, currentOrg),
            prefetch: false,
            testId: "company-people-structure-card",
          },
          ...(availableViews.work ? [{
            key: "work",
            icon: NotebookPen,
            label: tTeamWork("period.title"),
            href: teamPeriodHref(currentOrg),
            prefetch: false,
            testId: "company-people-work-card",
          }] : []),
          ...(inviteCard && !isStaffingAgency ? [inviteCard] : []),
          ...(availableViews.import ? [{
            key: "import",
            icon: Upload,
            label: tImport("title"),
            hint: tRoster("title"),
            hintAlways: true,
            href: keepWorkspaceParam(`${PEOPLE_HREF}?view=import`, currentOrg),
            prefetch: false,
            testId: "company-people-import-card",
          }] : []),
          ...(availableViews.members ? [{
            key: "members",
            icon: UserRoundCheck,
            label: orgMembers ? orgMembersLabels.title : tManagerEvidence("title"),
            href: keepWorkspaceParam(`${PEOPLE_HREF}?view=members`, currentOrg),
            prefetch: false,
            testId: "company-people-members-card",
          }] : []),
          ...(availableViews.employment ? [{
            key: "employment",
            icon: ClipboardList,
            label: tLifecycle("title"),
            href: keepWorkspaceParam(`${PEOPLE_HREF}?view=employment`, currentOrg),
            prefetch: false,
            testId: "company-people-employment-card",
          }] : []),
        ]}
      />}
      <HashTabRedirect tabByAnchor={tabByAnchor} current={view} param="view" />

      {showTeam && inviteLeads && inviteCard && <PremiumActionDeck ariaLabel={workersLabels.title} items={[inviteCard]} />}

      {showStructure ? (
        <div id="company-team-structure" className="scroll-mt-20" data-testid="company-people-structure-view">
          {teamBrigades?.applied && teamBrigades.error !== null ? (
            <UnavailableTeamList />
          ) : teamBrigades?.applied ? (
            <CompanyTeamStructure
              organizationName={(companyRow.displayName || companyRow.legalName || "").trim()}
              teams={teamBrigades.teams}
              // Teams are the viewer's own rows with no company link: rooted
              // under this company only when it is the one they could belong to.
              scope={teamStructureScope(orgContext.organizations, companyRow.id)}
              // "Not in a team" = this company's roster (both roster reads
              // above) minus team members - never the bounded invite pickers.
              // A failed members read is not "nobody joined by invitation".
              roster={companyRosterPeople(workersResult, orgMembers?.members ?? null, COMPANY_ROSTER_READ_LIMIT, {
                membersReadFailed: orgMembers?.membersReadFailed === true,
              })}
              rosterReadLimit={COMPANY_ROSTER_READ_LIMIT}
              workerIdByProfile={workerIdByProfile}
            />
          ) : (
            <TeamRosterEmptyState variant={isStaffingAgency ? "agency" : "company"} />
          )}
        </div>
      ) : null}

      {/* STREAMED, like the roster's recorded work below: the page paints
          first, each screen follows into its own placeholder. */}
      {view === "work" && organizationId ? (
        <Suspense fallback={<TeamWorkPending testId="team-period-work-pending" />}>
          <TeamPeriodWorkView
            locale={locale}
            organizationId={organizationId}
            currentOrg={currentOrg}
            scope={resolveTeamWorkScope(scopePeople, scopeTeams, workTeamId)}
            teams={teamOptions}
            period={resolveTeamWorkPeriod({ period: sp.period, from: sp.from, to: sp.to }, workToday?.todayIso ?? "")}
            rosterCapped={teamRoster?.capped === true}
            rosterIncomplete={teamRoster?.incomplete === true}
            rosterUnread={teamRoster === null}
            compareHref={canCompare ? teamCompareHref(currentOrg) : null}
            compareLabel={tTeamWork("compare.title")}
          />
        </Suspense>
      ) : null}

      {view === "compare" && organizationId ? (
        <Suspense fallback={<TeamWorkPending testId="team-need-comparison-pending" />}>
          <TeamNeedComparisonView
            locale={locale}
            organizationId={organizationId}
            currentOrg={currentOrg}
            teams={teamOptions}
            needId={typeof sp.need === "string" ? sp.need : null}
            picked={comparedPair ? comparedPair.map((teamId) => resolveTeamWorkScope(scopePeople, scopeTeams, teamId)) : null}
            rosterCapped={teamRoster?.capped === true}
            rosterIncomplete={teamRoster?.incomplete === true}
            todayIso={workToday?.todayIso ?? null}
          />
        </Suspense>
      ) : null}

      {showTeam ? (
        <div className="flex flex-col gap-6" data-testid="company-people-team-view">
          {employerCtx.kind === "ok" ? <ManagerScopeNotice role={employerCtx.role} /> : null}
          <div id="company-team" className="scroll-mt-20">
            <CompanyWorkersSection
              workersResult={workersResult}
              invitationsResult={invitationsResult}
              labels={workersLabels}
              avatarByWorker={avatarByWorker}
              professionsByWorker={professionsByWorker}
              roleCoordinationEnabled={isOperationsRoleEnabled("foreman")}
              canAssignRoles={canAssignRoles}
              canManageInvitations={canManageInvitations}
              team={teamView}
              reviewElsewhere={
                orgMembers ? { href: MEMBERS_LINK, label: orgMembersLabels.title } : undefined
              }
              inviteFirst={isStaffingAgency}
            />
            {/* Užfiksuotas darbas (owner req. 15–17, #1724): the roster's
                recorded work through THE one work-intelligence reader, one call
                per row as this manager, bounded to the rows above. */}
            {/* STREAMED (DB load, 2026-12-02): one work-intelligence read per
                roster row (up to TEAM_ROLLUP_MAX, ~7 queries each) used to hold
                the whole page; the roster above now paints first and this
                block follows into a placeholder of its own collapsed structure. */}
            {activeWorkerRows.length > 0 ? (
              <Suspense fallback={<TeamRecordedWorkPending />}>
                <TeamRecordedWork
                  locale={locale}
                  members={activeWorkerRows.map((w) => ({
                    workerId: w.workerId,
                    displayName: w.displayName,
                    email: w.email,
                  }))}
                />
              </Suspense>
            ) : null}
            {/* The same reading for a chosen team and period: its own screen. */}
            {activeWorkerRows.length > 0 && availableViews.work ? (
              <Link href={teamPeriodHref(currentOrg) as "/dashboard"} prefetch={false}
                className="mt-2 inline-flex min-h-11 w-fit items-center text-sm font-medium text-brand-blue hover:underline"
                data-testid="company-people-work-link">
                {tTeamWork("period.title")} →
              </Link>
            ) : null}
          </div>

          {inviteLinked.length > 0 ? (
            <section
              className="card-border flex flex-col gap-3 p-5"
              data-testid="people-invite-linked"
              aria-labelledby="people-invite-linked-title"
            >
              <h2 id="people-invite-linked-title" className="font-display text-lg font-semibold text-text-primary">
                {tInviteLinked("title", { count: inviteLinked.length })}
              </h2>
              <p className="text-sm text-text-secondary">{tInviteLinked("body")}</p>
              <ul className="flex flex-col gap-1.5 text-sm">
                {inviteLinked.map((m) => (
                  <li key={m.engagementId} className="flex flex-wrap items-baseline justify-between gap-2">
                    <PersonName name={m.name} workerId={m.workerId} className="text-text-primary" />
                    <span className="text-meta text-text-muted">
                      {m.reviewEnabled ? tInviteLinked("reviewOn") : tInviteLinked("reviewOff")}
                    </span>
                  </li>
                ))}
              </ul>
              <Link href={keepWorkspaceParam(`${PEOPLE_HREF}${MEMBERS_LINK}` as "/dashboard", currentOrg)} className="w-fit text-sm text-brand-blue hover:underline">
                {tInviteLinked("manage")}
              </Link>
            </section>
          ) : null}

          {/* People the company BOOKED directly: a real work relationship that no
              roster section shows, with the truthful reason its journal is not
              reviewable and the one legitimate way to change that. */}
          {bookedPeople && <BookedPeopleSection result={bookedPeople} inviteHref={inviteHref} />}

          {/* WHO NEEDS ATTENTION — daily information, always open. */}
          <WorkerReadinessSummary rows={readinessRows} />

          {/* Teams / brigades (§8.3): a brigade is an organizations row
              (organization_type='team'); membership arrives ONLY via an accepted
              join_team invitation; honest not-applied state otherwise. */}
          <div id="team-brigades" className="scroll-mt-20">
            {teamBrigades?.applied && teamBrigades.error !== null ? (
              <UnavailableTeamList />
            ) : teamBrigades?.applied ? (
              <TeamBrigadesPanel
                teams={teamBrigades.teams}
                locale={locale}
                invitationsApplied={teamBrigades.invitationsApplied}
                detailsApplied={teamBrigades.detailsApplied}
                enquiriesApplied={teamBrigades.enquiriesApplied}
                rolesApplied={teamBrigades.rolesApplied}
                disbanded={teamBrigades.disbanded ?? []}
                workerIdByProfile={workerIdByProfile}
                teamWorkHref={availableViews.work ? teamPeriodHref(currentOrg) : null}
                projects={managedProjects
                  .filter((p) => p.status !== "completed")
                  .map((p) => ({ id: p.id, title: p.title }))}
              />
            ) : (
              <TeamRosterEmptyState variant={isStaffingAgency ? "agency" : "company"} />
            )}
            {/* Two teams beside one stated need: offered only when both exist. */}
            {canCompare ? (
              <Link href={teamCompareHref(currentOrg) as "/dashboard"} prefetch={false}
                className="mt-3 inline-flex min-h-11 w-fit items-center text-sm font-medium text-brand-blue hover:underline"
                data-testid="company-people-compare-link">
                {tTeamWork("compare.title")} →
              </Link>
            ) : null}
          </div>

          {/* The company / agency offers ITSELF against an open need — its people,
              its service, as a subcontractor — with no brigade to create first
              (owner P0 2026-10-11). Managers only; the database re-checks. */}
          {canManageInvitations && employerCtx.kind === "ok" ? (
            <TeamDemandOfferForm teamId={employerCtx.organizationId} memberCount={memberCount} kind="organization" />
          ) : null}
        </div>
      ) : view !== "menu" && view !== "work" && view !== "compare" ? (
        <div id={view === "more" ? "people-more" : undefined} className="flex scroll-mt-20 flex-col gap-6">
          {/* BRINGING PEOPLE IN. The relationship that LEADS follows what the
              workspace declared; every other truthful relationship stays
              available, because an agency still employs people and a school
              still hires. */}
          {showImport ? (
            <div id="people-import-section" className="scroll-mt-20">
              <PeopleImportPanel
                organizationName={(companyRow.displayName || companyRow.legalName || "").trim()}
                suggested={
                  declaredCapabilities.includes("training_provider")
                    ? "student"
                    : isStaffingAgency ||
                        declaredCapabilities.includes("workforce_provider") ||
                        declaredCapabilities.includes("recruitment_partner")
                      ? "candidate"
                      : "employee"
                }
              />
            </div>
          ) : null}

          {/* THE ROSTER, READ BACK — directly under the panel that fills it. */}
          {showImport ? (
            <OrganizationRosterSection
              locale={locale}
              linkCandidates={mergeRosterLinkCandidates(
                activeWorkerRows
                  .filter((w) => w.status === "active")
                  .map((w) => ({ workerId: w.workerId, profileId: w.profileId, name: w.displayName ?? w.email ?? w.workerId })),
                engagementCandidates,
              )}
            />
          ) : null}

          {(view === "members" || view === "more") && orgMembers && (
            <div id="org-members" className="scroll-mt-20">
              <OrgMembersPanel
                orgId={orgMembers.orgId}
                members={orgMembers.members}
                addable={orgMembers.addable}
                labels={orgMembersLabels}
                viewerIsRegisteredOwner={orgMembers.viewerIsRegisteredOwner}
                governanceWithoutReviewer={orgMembers.governanceWithoutReviewer}
              />
            </div>
          )}
          {(view === "members" || view === "more") && managerEvidence && (
            <ManagerEvidenceCard evidence={managerEvidence} />
          )}

          {/* Employment lifecycle on the SAME canonical engagement_contexts rows
              the members panel above manages. Honest gated state until applied. */}
          {(view === "employment" || view === "more") && orgMembers && (
            <LifecycleSection locale={locale} orgId={orgMembers.orgId} notice={lifecycleNotice} />
          )}
        </div>
      ) : null}
    </div>
  );
}
