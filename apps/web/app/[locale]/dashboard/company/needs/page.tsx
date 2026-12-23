import { setRequestLocale, getTranslations } from "next-intl/server";
import { Handshake, UserSearch } from "lucide-react";

import { Link } from "@/lib/i18n/navigation";
import { requireRoleOrRedirect } from "@/lib/auth/require-role";
import { pageWorkspaceOf, workspaceLinkGate } from "@/lib/navigation/workspace-link-gate";
import { DEMAND_FIGURES, needsBehindFigure } from "@/lib/company/org-demand-rollup";
import { keepWorkspaceParam } from "@/lib/navigation/workspace-href";
import { resolveEmployerCompanyContext } from "@/lib/company/employer-company-context";
import { getAccessibleCompanyById } from "@/lib/company/company-setup";
import {
  getActiveOrganizationContext,
  governedActiveOrganizationId,
} from "@/lib/company/active-organization";
import { actsAsAgency, resolveNeedsSides } from "@/lib/company/agency-capability";
import { needsPageDoors } from "@/lib/company/needs-page-doors";
import { projectOrganizationAuthority } from "@/lib/company/organization-authority";
import { readOrganizationCapabilities } from "@/lib/organizations/capability-read";
import { EMPLOYER_DEMAND_KINDS, listOwnCustomerRequests } from "@/lib/buyer/customer-requests";
import { listClaimablePublicIntakesState } from "@/lib/company/claim-public-intake";
import { VerifyEmailPrompt } from "@/components/app/verify-email-prompt";
import { listPendingInterestCountsForCompany } from "@/lib/opportunities/interest";
import { readDemandReadbackLabels } from "@/lib/company/company-section-labels";
import { readOpenNeedsUsage } from "@/lib/billing/open-needs-usage-read";
import { DemandRequestButton } from "@/components/app/demand-request-button";
import { TelemetryView } from "@/components/app/telemetry-view";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";
import { DemandRequestsReadback } from "@/components/app/demand-requests-readback";
import { loadNeedProgress } from "@/lib/demand/need-progress-read";
import { ClaimPublicIntakeCard } from "@/components/app/claim-public-intake-card";
import { PublicDemandSection } from "@/components/app/public-demand-section";
import { CompanyScoutingBridge } from "@/components/app/company-scouting-bridge";
import { CompanyNoProfileGuide } from "@/components/app/company-next-actions";
import { PageTitle } from "@/components/app/premium/page-title";
import { dashboardPageMetadata } from "@/lib/navigation/dashboard-metadata";

// The document title names this page (WCAG 2.4.2) — lib/navigation/dashboard-metadata.ts.
export const generateMetadata = dashboardPageMetadata("/dashboard/company/needs", "organizationDoors.pages.needs.title");



/**
 * POREIKIAI — the organization's demand door (owner IA correction
 * 2026-09-16, design/final/03 §2).
 *
 * The CANONICAL demand intake (the full describe → criteria → review wizard,
 * structured v2, estimate builder, prefill, draft auto-continue) was the
 * first section of the company hub; it is the first section here, under the
 * same `#demand-intake` anchor every demand door in the product targets, so
 * `/dashboard/company/needs#demand-intake` is the one address for "I need
 * people". The readback of what was already asked for travels WITH it, and
 * matching is one door further (`/dashboard/company/scouting`) — the next
 * step is named at the top, never at the far end of a page.
 */
export default async function CompanyNeedsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams?: Promise<{ repeat?: string; audience?: string; show?: string }>;
}) {
  const { locale } = await params;
  // "Repeat this need": the past request id is only a HINT for the wizard's
  // prefill; the server action re-checks ownership, kind and workspace.
  const sp = await searchParams;
  const repeatRaw = sp?.repeat ?? "";
  const repeatRequestId =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(repeatRaw)
      ? repeatRaw
      : null;
  setRequestLocale(locale);
  // A `?org=` link naming another workspace: the switch (or "unavailable")
  // INSTEAD of the page, decided in this request before any read
  // (lib/navigation/workspace-link-gate.tsx). The role gate runs first except
  // for an organization the person governs (lib/auth/org-link-recovery.ts).
  const linkGate = await workspaceLinkGate("/dashboard/company/needs", sp, {
    roleGate: () => requireRoleOrRedirect(locale, "company"),
  });
  if (linkGate) return linkGate;
  await requireRoleOrRedirect(locale, "company");
  // In-page links keep the workspace this page rendered for: its `org`, else
  // the active organization of this request (rounds 7–8).
  const currentOrg = await pageWorkspaceOf(searchParams);

  const tNeeds = await getTranslations("organizationDoors.pages.needs");
  const tNeedsAgency = await getTranslations("organizationDoors.pages.needsAgency");
  const tSides = await getTranslations("organizationDoors.pages.needsSides");
  const tWow = await getTranslations("auth.dashboard.wow");
  const tFlow = await getTranslations("auth.dashboard.wow.flow");
  const tReadback = await getTranslations("demandReadback");
  const tClaim = await getTranslations("companyClaimIntake");

  const employerCtx = await resolveEmployerCompanyContext();
  // The org context needs the company row only to CONFIRM which organization
  // it mirrors, so it starts alongside the company read, as on the company
  // home (request-cached: the await below reuses this promise). A failure
  // still throws where it is awaited; until then it is not unhandled.
  const earlyOrgContext = getActiveOrganizationContext();
  void earlyOrgContext.catch(() => undefined);
  // READ access (any governance role the resolver accepted).
  const companyProfile =
    employerCtx.kind === "ok" ? await getAccessibleCompanyById(employerCtx.companyId) : null;
  const companyRow =
    companyProfile && companyProfile.kind === "ok" ? companyProfile.row : null;
  // Same rule as /dashboard/company: a row with no legal name is the unnamed
  // shell the setup form completes, not a workspace (2026-09-19 — this page
  // and /people let the shell through while the hub did not).
  if (!companyRow || companyRow.legalName === null) {
    return (
      <div className="flex flex-col gap-6" data-testid="company-needs">
        <CompanyNoProfileGuide
          reason={employerCtx.kind === "ok" ? null : employerCtx.reason}
          activeWorkspaceName={employerCtx.kind === "ok" ? null : employerCtx.activeWorkspaceName}
        />
      </div>
    );
  }
  // The page's own reads depend on nothing the capability answer decides, so
  // they start now and run alongside the capability read (one round trip
  // less). Same reads, same arguments, read only for a real company row.
  // A figure of the reports opens exactly the needs it counts.
  const figure = DEMAND_FIGURES.find((f) => f === sp?.show) ?? null;
  const pageReads = Promise.all([
    listOwnCustomerRequests(EMPLOYER_DEMAND_KINDS, { behindRollup: figure !== null }),
    listClaimablePublicIntakesState(),
    listPendingInterestCountsForCompany(),
    readDemandReadbackLabels(),
    readOpenNeedsUsage(),
  ]);
  void pageReads.catch(() => undefined);
  const orgContext = await earlyOrgContext;
  const capabilityOrgId =
    orgContext.organizations.find((o) => o.legacyCompanyId === companyRow.id)?.id ??
    // Only a GOVERNED active organization — never an employee-only one.
    governedActiveOrganizationId(orgContext);
  const declaredCapabilities = capabilityOrgId
    ? await readOrganizationCapabilities(capabilityOrgId)
    : [];
  // ORG-2: agency is a capability (type OR declared workforce role), not the
  // company type alone. OI-195: an organization that is BOTH agency and client
  // sees BOTH sides with both doors (never an either/or switch); `?audience=`
  // only picks which intake opens. It selects an already-allowed demand kind.
  const { sides, primary: audience } = resolveNeedsSides({
    companyType: companyRow.companyType,
    capabilities: declaredCapabilities,
    requested: sp?.audience,
  });
  // The open-needs board door: the same authority "What we offer" checks
  // before it renders its form (the database re-checks on every offer).
  const canOfferOnBoard =
    employerCtx.kind === "ok" &&
    projectOrganizationAuthority({
      role: employerCtx.role,
      isCreator: employerCtx.isCreator,
      invitationDelegate: employerCtx.invitationDelegate,
    }).canManageInvitations;
  const doors = needsPageDoors({ sides, primary: audience, canOfferOnBoard });
  const sideDoors = doors.filter((d) => d.key !== "board");
  const boardDoor = doors.find((d) => d.key === "board") ?? null;
  const isStaffingAgency = audience === "offer";
  const actsAgency = actsAsAgency(companyRow.companyType, declaredCapabilities);
  // SEP-4: an agency's page is about what it OFFERS; the wizard below runs
  // with the `partner` intent (agency_offer) for exactly that reason.
  const t = isStaffingAgency ? tNeedsAgency : tNeeds;

  const [demandReadback, claimableState, rPendingInterest, readbackLabels, openNeedsUsage] =
    await pageReads;
  // WHERE EACH NEED STANDS: the caller's own shortlist and booking facts on
  // these needs, the same rows the need's scouting page reads.
  const needProgress =
    demandReadback.kind === "ok"
      ? await loadNeedProgress(
          demandReadback.rows.filter((r) => r.direction === "demand").map((r) => r.id),
        )
      : undefined;

  // An unverified address reads NOTHING from the intake queue (the service role is
  // never reached); the page offers the progressive proof instead — and says
  // nothing about whether an intake exists for that address.
  const claimableIntakes = claimableState.status === "ok" ? claimableState.intakes : [];

  // WHO IS WAITING — one localized line per demand that has hands raised.
  // Resolved here because the plural form is a locale rule.
  const pendingInterest = new Map<string, { count: number; label: string }>();
  for (const [requestId, count] of rPendingInterest) {
    if (count > 0) {
      pendingInterest.set(requestId, {
        count,
        label: tReadback("interestWaiting", { count }),
      });
    }
  }

  // Intent follows the company's own type: a staffing agency supplies
  // candidates (partner), any other company hires (hire_workers).
  const demandIntent = isStaffingAgency ? ("partner" as const) : ("hire_workers" as const);
  // E-4 (UX gaps 2026-11-18): "Fill from my last request" only when there is
  // one. Derived from the readback this page already reads (the caller's own
  // rows of this direction, any status, drafts included); unknown (a failed
  // read) keeps the button, as before.
  const hasOwnPreviousRequest =
    demandReadback.kind === "ok"
      ? demandReadback.rows.some(
          (r) => r.ownedByCaller && r.direction === (demandIntent === "partner" ? "supply" : "demand"),
        )
      : null;
  const demandPilotKey = demandIntent === "hire_workers" ? "hire" : "partner";

  const readback: typeof demandReadback =
    figure !== null && demandReadback.kind === "ok"
      ? {
          kind: "ok",
          rows: needsBehindFigure(demandReadback.rows, figure, employerCtx.kind === "ok" ? employerCtx.organizationId : null),
        }
      : demandReadback;

  return (
    <div className="flex flex-col gap-6" data-testid="company-needs">
      <header className="flex flex-col gap-1">
        <PageTitle>{t("title")}</PageTitle>
      </header>

      {/* THE NEXT STEP FIRST: matching lives one door further. */}
      <Link
        href={keepWorkspaceParam("/dashboard/company/scouting", currentOrg)}
        data-testid="company-needs-matching-door"
        className="flex items-center gap-3 rounded-card border border-ink-600 bg-ink-800/40 px-4 py-3 transition-colors hover:border-brand-blue"
      >
        <UserSearch className="h-5 w-5 shrink-0 text-brand-cyan" aria-hidden />
        <span className="font-semibold text-text-primary">{tNeeds("matchingDoor")} →</span>
      </Link>

      {/* OI-195: the SUPPLY side's door — other organizations' open needs
          (workers or a subcontractor) this organization may offer itself on.
          No agency role is required; the client stays unnamed until it
          accepts. */}
      {boardDoor ? (
        <Link
          href={keepWorkspaceParam(boardDoor.href, currentOrg) as "/dashboard"}
          data-testid="company-needs-open-needs-door"
          className="flex items-center gap-3 rounded-card border border-ink-600 bg-ink-800/40 px-4 py-3 transition-colors hover:border-brand-blue"
        >
          <Handshake className="h-5 w-5 shrink-0 text-brand-cyan" aria-hidden />
          <span className="font-semibold text-text-primary">{tSides("boardDoor")} →</span>
        </Link>
      ) : null}

      {/* The CANONICAL demand intake. #demand-intake is the stable anchor
          every demand door in the product targets. Position pinned by
          `lib/guards/company-demand-first-action.test.ts`. */}
      <section
        id="company-requests"
        className="card-border flex flex-col gap-5 p-5 scroll-mt-20 sm:p-6"
        data-testid="company-dashboard-first-action"
      >
        <div
          id="demand-intake"
          data-testid="demand-intake-section"
          className="flex flex-col gap-5 scroll-mt-20"
        >
          <div className="flex flex-col gap-1">
            <span className="inline-flex items-center gap-2 font-mono text-meta uppercase tracking-label text-text-muted">
              <span className="live-dot" aria-hidden />
              {tFlow("company.eyebrow")}
            </span>
            <h2 className="font-display text-2xl font-semibold tracking-tightest text-text-primary">
              {tWow(`demand.${demandPilotKey}.title`)}
            </h2>
            <p className="mt-1 max-w-prose text-sm leading-relaxed text-text-secondary">
              {tWow(`demand.${demandPilotKey}.body`)}
            </p>
          </div>
          {/* OI-195: BOTH sides, side by side, for an organization that has
              both — publish a need AND offer capacity. Each door keeps the
              `?audience=` deep link; the intake below is the active one. */}
          {sideDoors.length > 0 ? (
            <div className="flex flex-col gap-2" data-testid="company-needs-sides">
              <span className="text-meta font-medium text-text-secondary">{tSides("heading")}</span>
              <div className="grid gap-2 sm:grid-cols-2" role="group" aria-label={tSides("heading")}>
                {sideDoors.map((door) => (
                  <Link
                    key={door.key}
                    href={keepWorkspaceParam(door.href, currentOrg) as "/dashboard"}
                    aria-current={door.active ? "true" : undefined}
                    data-testid={`company-needs-audience-${door.key}`}
                    data-active={door.active ? "true" : "false"}
                    className={`flex min-h-11 flex-col gap-0.5 rounded-card border px-4 py-3 transition-colors hover:border-brand-blue ${
                      door.active ? "border-brand-blue bg-brand-blue/5" : "border-ink-600 bg-ink-800/40"
                    }`}
                  >
                    <span className="font-semibold text-text-primary">
                      {door.key === "need" ? tSides("needDoor") : tSides("offerDoor")}
                    </span>
                  </Link>
                ))}
              </div>
            </div>
          ) : null}
          {/* The intake rendered (activation audit 2026-10-26 §2): the step
              between a need door's click (`company_demand_action_clicked`)
              and the server-side `demand_saved`. Until now it fired only from
              a form no company page mounts. Once per tab session per surface
              (TelemetryView), so it counts companies that reached the form,
              not re-renders; `entity_type` says need or offer. */}
          <TelemetryView
            event={FUNNEL_EVENTS.demandFormViewed}
            metadata={{
              surface: "company_needs",
              role_context: "company",
              entity_type: isStaffingAgency ? "agency_offer" : "company_request",
            }}
          />
          <DemandRequestButton
            intent={demandIntent}
            stepTitles={[tFlow("company.c1"), tFlow("company.c2"), tFlow("company.c3")]}
            repeatRequestId={repeatRequestId}
            hasOwnPreviousRequest={hasOwnPreviousRequest}
            usage={openNeedsUsage}
            organizationId={employerCtx.kind === "ok" ? employerCtx.organizationId : null}
          />
          {/* HONEST VISIBILITY (2026-09-22): `list_open_demand_for_workers`
              shows a need to workers ONLY when companies.verification_status
              = 'verified' (migration 20260906140000, the join on
              c.verification_status). Every other status — active_unverified,
              needs_checks, pending_verification, unverified, draft — keeps the
              need private to this company and the review team, so the page
              says so in the person's language instead of implying a reach it
              does not have. Status-aware: a verified company never sees it. */}
          {companyRow.verificationStatus !== "verified" ? (
            <div
              className="flex flex-wrap items-center gap-2"
              data-testid="company-needs-not-verified-note"
              data-verification-status={companyRow.verificationStatus}
            >
              {/* The consequence as a state chip, and the way forward: the
                  company setup screen holds the registration code and the
                  review request an operator verifies against. */}
              <span className="rounded-sm border border-state-warning/40 bg-state-warning/5 px-2 py-0.5 text-meta font-medium text-text-secondary">
                {tReadback("hiddenFromWorkers")}
              </span>
              <Link
                href="/dashboard/start/company"
                className="inline-flex min-h-11 items-center text-sm font-semibold text-brand-blue hover:underline"
                data-testid="company-needs-not-verified-howto"
              >
                {tReadback("notVerifiedHowTo")}
              </Link>
            </div>
          ) : null}
        </div>
      </section>

      {/* The ONE owner readback of what this organisation already asked for —
          honest stored status only, with the per-demand scouting deep link. */}
      {figure !== null ? (
        <p id="company-needs-figure" className="-mb-3 flex scroll-mt-20 flex-wrap items-center gap-x-3 text-sm" data-testid="company-needs-figure">
          <span className="font-medium text-text-primary">{(await getTranslations("reports"))(`org.demand.${figure}`)}</span>
          <Link
            href={keepWorkspaceParam("/dashboard/company/needs#demand-readback-title" as "/dashboard", currentOrg)}
            className="inline-flex min-h-11 items-center text-brand-blue hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan"
          >
            {(await getTranslations("marketplace"))("filterClear")}
          </Link>
        </p>
      ) : null}
      <DemandRequestsReadback
        result={readback}
        labels={readbackLabels}
        locale={locale}
        pendingInterest={pendingInterest}
        companyVerificationStatus={companyRow.verificationStatus}
        progress={needProgress}
        workspaceOrg={currentOrg}
      />

      {/* Canonical-journey P3 — claim bridge: the caller's own PUBLIC
          /company-need submissions continue here as a real draft demand. */}
      {claimableState.status === "email_unverified" ? (
        <div id="company-claims-verify" className="scroll-mt-20">
          <VerifyEmailPrompt locale={locale} next={keepWorkspaceParam("/dashboard/company/needs", currentOrg)} variant="intake" />
        </div>
      ) : null}
      {claimableIntakes.length > 0 ? (
        <div id="company-claims" className="scroll-mt-20">
          <ClaimPublicIntakeCard
            locale={locale}
            intakes={claimableIntakes}
            labels={{
              title: tClaim("title"),
              body: tClaim("body"),
              claimCta: tClaim("claimCta"),
              claimed: tClaim("claimed"),
              error: tClaim("error"),
              draftExists: tClaim("draftExists"),
              workersLabel: tClaim("workersLabel"),
            }}
          />
        </div>
      ) : null}

      {/* Real market demand on the first session (never an empty
          marketplace): the public vacancy pool for staffing agencies and
          education institutions, with its provenance stated on the card. */}
      {actsAgency || declaredCapabilities.includes("training_provider") ? (
        <PublicDemandSection audience={actsAgency ? "agency" : "institution"} />
      ) : null}

      <CompanyScoutingBridge />
    </div>
  );
}
