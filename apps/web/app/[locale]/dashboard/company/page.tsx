import { Suspense } from "react";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { PageBack } from "@/components/app/premium/page-back";
import { FolderPlus, Handshake, History, UserPlus, UserSearch } from "lucide-react";

import { TelemetryView } from "@/components/app/telemetry-view";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";
import { Link } from "@/lib/i18n/navigation";
import { requireRoleOrRedirect } from "@/lib/auth/require-role";
import { pageWorkspaceOf, workspaceLinkGate } from "@/lib/navigation/workspace-link-gate";
import { keepWorkspaceParam, workspaceLinkHref } from "@/lib/navigation/workspace-href";
import { actsAsAgency, resolveNeedsAudience } from "@/lib/company/agency-capability";
import { resolveEmployerCompanyContext, type EmployerCompanyContext } from "@/lib/company/employer-company-context";
import { projectOrganizationAuthority } from "@/lib/company/organization-authority";
import { OPEN_NEEDS_BOARD_HREF } from "@/lib/company/needs-page-doors";
import {
  getAccessibleCompanyById,
  type CompanyReadResult,
} from "@/lib/company/company-setup";
import { ManagerScopeNotice } from "@/components/app/organization/manager-scope-notice";
import {
  getActiveOrganizationContext,
  governedActiveOrganizationId,
} from "@/lib/company/active-organization";
import { readOrganizationCapabilities } from "@/lib/organizations/capability-read";
import { EMPLOYER_DEMAND_KINDS, listOwnCustomerRequests } from "@/lib/buyer/customer-requests";
import { listClaimablePublicIntakes } from "@/lib/company/claim-public-intake";
import { listMyConnectionInvites } from "@/lib/agency/bridge-read";
import { listAgencyClients } from "@/lib/agency/clients";
import {
  listActiveCompanyWorkers,
  listCompanyWorkerInvitations,
} from "@/lib/company/company-workers";
import { getTeamBrigadesData } from "@/lib/company/team-brigades";
import { countReviewablePendingEntries } from "@/lib/journal/reviewable-count";
import { countCounterpartyToDecide } from "@/lib/journal/counterparty-to-decide-count";
import { countWorkersWithUnconfirmableWork } from "@/lib/operations/org-members";
import { countRosterConflicts } from "@/lib/planning/roster-conflicts";
import { membersWithoutReviewHref, organizationQueueHref } from "@/lib/journal/review-scope";
import { loadCompanyHomeField } from "@/lib/company/company-home-field";
import { homeReadbackRows, pendingInvitationCount, splitDecisionEntries } from "@/lib/company/company-home-field-model";
import { CompanyHomeFieldSection } from "@/components/app/company-home-field-section";
import { CompanyMarketForYou, loadCompanyMarket } from "@/components/app/company-market-for-you";
import { OrganizationTodayView } from "@/components/app/organization/organization-today-view";
import { CompanyNoProfileGuide } from "@/components/app/company-next-actions";
import { NeedDoorLink } from "@/components/app/need-door-link";
import { SkeletonBlock, SkeletonScreen } from "@/components/app/skeleton";
import { PageTitle } from "@/components/app/premium/page-title";
import { started } from "@/lib/perf/started";
import { dashboardPageMetadata } from "@/lib/navigation/dashboard-metadata";

// The document title names this page (WCAG 2.4.2) — lib/navigation/dashboard-metadata.ts.
export const generateMetadata = dashboardPageMetadata("/dashboard/company", "roleDashboards.company.title");

/**
 * DABAR — the organization's first screen (owner IA correction 2026-09-16,
 * design/final/03 §0, §2).
 *
 * It answers four questions and nothing else:
 *   WHAT IS HAPPENING   the home field (frozen design §2.6 C1): each active
 *                       project as one row [now | next DERIVED | risk], who is
 *                       free now, what is missing within four weeks, what
 *                       needs you, partners — every object a door to the
 *                       SAME page or action the chat would dispatch;
 *   WHAT NEEDS ME       the decisions strip — pending journal reviews,
 *                       pending invitations, claimable public intakes; zero
 *                       pending = no strip, never fake urgency;
 *   WHAT CAN I DO       four primary actions — a need, a project, an
 *                       invitation, the historical import;
 *   WHERE CAN I GO      the organization doors, rendered by the layout above
 *                       this page on EVERY organization route.
 *
 * FIRST PAINT (2026-12-21): the header and the primary actions wait only for
 * the company row. The decisions, the home field and the market stream in
 * below them, in that order, each boundary inside the one above it. Their
 * reads start together, before that row is awaited.
 *
 * Everything that used to stack below (twenty-odd sections across six
 * domains) now lives behind its door: People, Work (`/dashboard/projects`),
 * Needs, Calendar, Partners, Learning, History, Settings. Same components,
 * same reads, same words — reached through one door instead of one scroll.
 * Regrowth is guarded (`lib/guards/product-ia-anti-slop.test.ts`).
 */
export default async function CompanyDashboardPage({
  params,
  searchParams,
}: { params: Promise<{ locale: string }>; searchParams?: Promise<{ view?: string | string[] }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  // `?org=` naming another workspace: answered here, first (lib/navigation/workspace-link-gate.tsx).
  const linkGate = await workspaceLinkGate("/dashboard/company", searchParams, { roleGate: () => requireRoleOrRedirect(locale, "company") });
  if (linkGate) return linkGate;
  await requireRoleOrRedirect(locale, "company");
  // In-page links keep the workspace this page rendered for: its `org`, else
  // the active organization of this request (rounds 7–8).
  const currentOrg = await pageWorkspaceOf(searchParams);

  const t = await getTranslations("roleDashboards.company");
  const tDoors = await getTranslations("organizationDoors.pages.now");
  const tSpaces = await getTranslations("spaces");
  const tRooms = await getTranslations("companyActionRooms");
  const tSides = await getTranslations("organizationDoors.pages.needsSides");

  // The ACTIVE WORKSPACE's company (membership-validated; the by-id read
  // re-checks the caller's own membership row-side — READ access, so the
  // manager the resolver accepted opens the door too). No valid company
  // workspace → the honest entry state: the setup guide when there is no
  // organization, the membership notice when there is one that does not act
  // as a company for this person — never empty technical blocks.
  const employerCtx = await resolveEmployerCompanyContext();
  const companyId = employerCtx.kind === "ok" ? employerCtx.companyId : null;
  // WHAT DOES THIS ORGANIZATION DO? — answered against the `organizations`
  // row this company mirrors; a separate axis from `companyType`. The employer
  // context already names the company, so the declared capabilities and every
  // read that needs only the ids start beside the company row, not after it.
  const orgContext = await getActiveOrganizationContext();
  const capabilityOrgId =
    (companyId ? orgContext.organizations.find((o) => o.legacyCompanyId === companyId)?.id : null) ??
    // Only a GOVERNED active organization — never an employee-only one.
    governedActiveOrganizationId(orgContext);
  const todayView = (await searchParams)?.view === "today";
  const noCompany: CompanyReadResult =
    employerCtx.kind !== "ok" && employerCtx.reason === "needs-migration"
      ? { kind: "needs-migration" }
      : { kind: "ok", row: null };
  const [companyProfile, declaredCapabilities, home] = await Promise.all([
    companyId ? getAccessibleCompanyById(companyId) : noCompany,
    capabilityOrgId ? readOrganizationCapabilities(capabilityOrgId) : ([] as readonly string[]),
    // Without a company only the needs-migration state reaches the parts below:
    // its unread counts say so. Every other one renders the entry guide.
    !todayView && (companyId || noCompany.kind === "needs-migration") ? startHomeReads(companyId, capabilityOrgId, employerCtx) : null,
  ]);
  // A company row with NO legal name is the unnamed shell the setup form
  // completes — a nameless workspace is not a workspace.
  const setupIncomplete =
    companyProfile.kind === "ok" &&
    companyProfile.row !== null &&
    companyProfile.row.legalName === null;
  if (companyProfile.kind === "ok" && (companyProfile.row === null || setupIncomplete)) {
    return (
      <div className="flex flex-col gap-6" data-testid="company-dashboard">
        <TelemetryView
          event={FUNNEL_EVENTS.companyDashboardViewed}
          metadata={{ surface: "company", step: setupIncomplete ? "setup_incomplete" : "no_profile" }}
        />
        <header className="flex flex-col gap-1">
          <p className="font-mono text-meta uppercase tracking-label text-text-muted">
            {t("eyebrow")}
          </p>
          <PageTitle>{t("title")}</PageTitle>
        </header>
        <CompanyNoProfileGuide
          reason={employerCtx.kind === "ok" ? null : employerCtx.reason}
          activeWorkspaceName={employerCtx.kind === "ok" ? null : employerCtx.activeWorkspaceName}
        />
      </div>
    );
  }
  const companyRow = companyProfile.kind === "ok" ? companyProfile.row : null;
  const isStaffingAgencyType = companyRow?.companyType === "staffing_agency";
  const isCompanyOwner = !!companyRow;
  if (todayView) {
    return <OrganizationTodayView organizationId={capabilityOrgId} company={companyRow} context={employerCtx} />;
  }
  // ORG-2: "acts as an agency" is the ONE capability rule (type OR declared
  // workforce role), never the company TYPE alone. A capability answer only —
  // `listAgencyClients` is still fenced by owns_company + the RPC/RLS.
  const isStaffingAgency = actsAsAgency(companyRow?.companyType, declaredCapabilities);
  // First-time agency (2026-12-13): the open-needs board, under the Needs page's and board's authority.
  const showOpenNeedsBoard = isStaffingAgency && employerCtx.kind === "ok" &&
    projectOrganizationAuthority({ role: employerCtx.role, isCreator: employerCtx.isCreator, invitationDelegate: employerCtx.invitationDelegate }).canManageInvitations;

  // The two partner reads that need the company's type; the teams are asked above.
  const partnersRead = home
    ? started(
        Promise.all([
          isCompanyOwner && !isStaffingAgencyType ? listMyConnectionInvites() : null,
          isStaffingAgency ? listAgencyClients() : null,
          home.teams,
        ]).then(([clientInvites, agencyClientsState, teamBrigades]) => ({
          agencies: clientInvites && clientInvites.kind === "ok" ? clientInvites.rows : null,
          clients: agencyClientsState && agencyClientsState.kind === "ok" ? agencyClientsState.rows : null,
          teams:
            teamBrigades?.applied && teamBrigades.error === null
              ? teamBrigades.teams.map((tm) => ({ id: tm.id, name: tm.name, members: tm.members.length }))
              : null,
        })),
      )
    : null;

  const primaryActions = [
    ...(showOpenNeedsBoard ? [{ key: "open-needs", href: keepWorkspaceParam(OPEN_NEEDS_BOARD_HREF, currentOrg), label: tSides("boardDoor"), icon: <Handshake className="h-4 w-4" aria-hidden /> }] : []),
    { key: "project", href: keepWorkspaceParam("/dashboard/company/projects/new", currentOrg), label: tDoors("newProject"), icon: <FolderPlus className="h-4 w-4" aria-hidden /> },
    { key: "invite", href: keepWorkspaceParam("/dashboard/network?invite=1&type=join_as_employee", currentOrg), label: tDoors("invite"), icon: <UserPlus className="h-4 w-4" aria-hidden /> },
    { key: "history", href: keepWorkspaceParam("/dashboard/company/history", currentOrg), label: tDoors("importHistory"), icon: <History className="h-4 w-4" aria-hidden /> },
  ];

  return (
    <div className="flex flex-col gap-6" data-testid="company-dashboard">
      <TelemetryView
        event={FUNNEL_EVENTS.companyDashboardViewed}
        metadata={{ surface: "company", role_context: "company" }}
      />
      <header className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <PageBack href="/dashboard" data-testid="back-to-action-center">{tRooms("backToActions")}</PageBack>
          <Link
            href="/dashboard"
            className="shrink-0 rounded-md border border-brand-blue/40 px-2.5 py-1 text-xs font-medium text-brand-blue transition-colors hover:bg-brand-blue/10"
            data-testid="room-my-spaces-link"
          >
            {tSpaces("mySpaces")} →
          </Link>
        </div>
        <p
          className="font-mono text-meta uppercase tracking-label text-text-muted"
          data-testid="company-context"
        >
          {tRooms("company.context")}
        </p>
        <PageTitle>{t("title")}</PageTitle>
        {/* ONE canonical company profile — the workspace re-labels itself
            from companies.company_type after every save/refresh. An agency is
            this same profile with type 'staffing_agency'. */}
        {companyRow && companyRow.companyType !== "other" ? (
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <Link
              href={keepWorkspaceParam("/dashboard/company/settings", currentOrg) as "/dashboard"}
              className="inline-flex min-h-11 items-center rounded-sm border border-brand-cyan/40 bg-brand-cyan/5 px-3 font-mono text-meta uppercase tracking-label text-text-muted transition-colors hover:border-brand-cyan hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan"
              data-testid="company-dashboard-type-chip"
            >
              {t(`setup.companyTypeOptions.${companyRow.companyType}`)}
            </Link>
          </div>
        ) : null}
      </header>

      {/* A manager's honest scope: the pages open, the database still refuses
          their operational writes and roster reads until the owner grants it
          (renders for no other role). */}
      {employerCtx.kind === "ok" ? <ManagerScopeNotice role={employerCtx.role} /> : null}

      {/* WHAT CAN I DO — the four primary actions, each the canonical one. */}
      <nav
        aria-label={tDoors("primaryActions")}
        data-testid="company-primary-actions"
        className="flex flex-wrap gap-2"
      >
        {/* Not for an organisation whose Needs door opens on an offer. */}
        {resolveNeedsAudience({ companyType: companyRow?.companyType, capabilities: declaredCapabilities }).audience === "need" ? (
          <NeedDoorLink surface="company_home_actions" testId="company-primary-action-need"
            icon={<UserSearch className="h-4 w-4" aria-hidden />}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-control border border-brand-blue/50 bg-brand-blue/10 px-3 py-2 text-sm font-semibold text-brand-blue transition-colors hover:border-brand-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan"
          />
        ) : null}
        {primaryActions.map((a) => (
          <Link
            key={a.key}
            href={a.href as "/dashboard"}
            data-testid={`company-primary-action-${a.key}`}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-control border border-brand-blue/50 bg-brand-blue/10 px-3 py-2 text-sm font-semibold text-brand-blue transition-colors hover:border-brand-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan"
          >
            {a.icon}
            {a.label}
          </Link>
        ))}
      </nav>

      {/* Top to bottom: each part appears under one already in place, so a
          strip with nothing pending never moves what is being read. */}
      {home && partnersRead ? (
        <Suspense fallback={<SkeletonScreen testId="company-decisions-pending"><SkeletonBlock height="h-24" variant="surface" /><SkeletonBlock height="min-h-[32rem]" variant="surface" /></SkeletonScreen>}>
          {/* WHAT NEEDS ME — the counted decisions. */}
          <CompanyDecisions locale={locale} capabilityOrgId={capabilityOrgId} counts={home.decisions} />
          <Suspense fallback={<SkeletonScreen testId="company-home-field-pending"><SkeletonBlock height="min-h-[32rem]" variant="surface" /></SkeletonScreen>}>
            {/* WHAT IS HAPPENING — the home field (frozen design §2.6 C1). Only over a
                company row that was READ: without its type an agency would be
                asked for a need, like an employer. */}
            {companyRow && home.field ? (
              <CompanyHomeFieldSection
                locale={locale}
                companyType={companyRow?.companyType ?? null}
                capabilityOrgId={capabilityOrgId}
                capabilities={declaredCapabilities}
                field={home.field}
                // ONE read, two directions: its NEEDS are what is missing; an agency's
                // own `agency_offer` is capacity it HAS, shown as what it offers.
                needs={home.needs}
                offers={home.offers}
                partners={partnersRead}
              />
            ) : null}
            {/* WHAT IS OUT THERE — orders to take, partners who offer (one step each). */}
            <Suspense fallback={<SkeletonScreen testId="company-market-pending"><SkeletonBlock height="min-h-[20rem]" variant="surface" /></SkeletonScreen>}>
              <CompanyMarketForYou market={home.market} companyCountry={companyRow?.country ?? null} needs={home.needs} />
            </Suspense>
          </Suspense>
        </Suspense>
      ) : null}
    </div>
  );
}

/**
 * Every read below the first paint that needs only the ids, asked together
 * (nothing here waits for anything else here). The roster read is shared with
 * the home field's who-is-free answer (QA Q-3), so it is created once.
 */
function startHomeReads(companyId: string | null, capabilityOrgId: string | null, employerCtx: EmployerCompanyContext) {
  const readback = started(listOwnCustomerRequests(EMPLOYER_DEMAND_KINDS));
  return {
    needs: started(readback.then((r) => homeReadbackRows(r, "demand"))),
    offers: started(readback.then((r) => homeReadbackRows(r, "supply"))),
    teams: companyId ? started(getTeamBrigadesData()) : null,
    field: companyId ? started(loadCompanyHomeField({ roster: started(listActiveCompanyWorkers(companyId)) })) : null,
    market: started(loadCompanyMarket(employerCtx)), // what is out there: orders to take, partners who offer
    decisions: started(
      Promise.all([
        companyId && capabilityOrgId ? countReviewablePendingEntries(capabilityOrgId) : null,
        // Entries submitted to THIS caller as a client (decision 0018) - a
        // different job from employer review, shown as its own labelled item.
        countCounterpartyToDecide(),
        companyId && capabilityOrgId ? countWorkersWithUnconfirmableWork(capabilityOrgId) : null,
        // People with a planning conflict (two commitments, or a commitment/plan
        // against approved leave) — the SAME reads and rules the planning page's
        // timeline flags, so the number matches what the link opens.
        companyId ? countRosterConflicts() : 0,
        // UNKNOWN IS NOT ZERO (SEP-7): a failed invitations read is `null` ("could not be read").
        companyId ? listCompanyWorkerInvitations(companyId).then(pendingInvitationCount) : 0,
        listClaimablePublicIntakes().then((rows) => rows.length),
      ]),
    ),
  };
}

/** WHAT NEEDS ME: the counted decisions, each a door to its own page. */
async function CompanyDecisions({ locale, capabilityOrgId, counts }: {
  readonly locale: string;
  readonly capabilityOrgId: string | null;
  readonly counts: ReturnType<typeof startHomeReads>["decisions"];
}) {
  const t = await getTranslations("roleDashboards.company");
  const [reviewPendingCount, clientToDecide, reviewOffWorkers, rosterConflicts, pendingCount, claimableIntakes] =
    await counts;
  const decisionCandidates: { key: string; count: number | null; href: string }[] = [
    { key: "review", count: reviewPendingCount, href: `/${locale}${organizationQueueHref(capabilityOrgId)}` },
    // Never summed with the employer count above: its own number and label.
    {
      key: "clientReview",
      // null = the count could not be read (SEP-7) — kept, never 0.
      count: clientToDecide,
      href: `/${locale}/dashboard/inbox/counterparty`,
    },
    // Recorded work nobody can confirm yet (review switched off). Unknown (a
    // failed read) is not shown as 0 and not shown as a number — it renders
    // as "could not be read".
    {
      key: "reviewOff",
      count: reviewOffWorkers,
      href: `/${locale}${membersWithoutReviewHref(capabilityOrgId, "recorded")}`,
    },
    // Planning conflicts (owner programme 2026-10-12, manager clarity in three
    // seconds): who is committed twice on the same days, straight to the list.
    // This organization's counts name it (`org`, PR #4014 round 6): its page's gate says when the workspace moved.
    { key: "conflicts", count: rosterConflicts, href: `/${locale}${workspaceLinkHref("/dashboard/company/planning#roster-timeline", capabilityOrgId)}` },
    { key: "invitations", count: pendingCount, href: `/${locale}${workspaceLinkHref("/dashboard/company/people?view=team#company-invitations", capabilityOrgId)}` },
    { key: "claims", count: claimableIntakes, href: `/${locale}${workspaceLinkHref("/dashboard/company/needs#company-claims", capabilityOrgId)}` },
  ];
  // UNKNOWN IS NOT ZERO (SEP-7): a failed read is listed apart, never dropped as "nothing waiting".
  const { unread: unreadDecisions, entries: decisionEntries } = splitDecisionEntries(decisionCandidates);

  return (
    <>
      {unreadDecisions.length > 0 ? (
        <p className="text-sm text-text-muted" data-testid="company-decisions-unread">
          {unreadDecisions
            .map((e) => `${t(`decisions.${e.key}`)}: ${t("decisions.unreadable")}`)
            .join(" · ")}
        </p>
      ) : null}

      {/* WHAT NEEDS ME — count-gated; zero pending = no strip. */}
      {decisionEntries.length > 0 ? (
        <section
          aria-label={t("decisions.title")}
          data-testid="company-decisions-strip"
          className="flex flex-col gap-2"
        >
          <p className="font-mono text-meta uppercase tracking-label text-text-muted">
            {t("decisions.title")}
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            {decisionEntries.map((e) => (
              <a
                key={e.key}
                href={e.href}
                data-testid={`company-decision-${e.key}`}
                className="group flex min-h-16 items-center gap-4 rounded-card border border-brand-blue/40 bg-brand-blue/5 px-4 py-3 text-base font-medium text-text-primary transition-colors hover:border-brand-blue hover:bg-brand-blue/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan"
              >
                <span className="font-display text-3xl font-semibold leading-none tracking-tight text-brand-blue tabular-nums">
                  {e.count}
                </span>
                <span className="min-w-0 flex-1 break-words">{t(`decisions.${e.key}`)}</span>
                <span aria-hidden className="text-brand-blue transition-transform group-hover:translate-x-0.5">→</span>
              </a>
            ))}
          </div>
        </section>
      ) : null}
    </>
  );
}
