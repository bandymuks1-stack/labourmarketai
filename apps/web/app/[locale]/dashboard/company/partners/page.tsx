import { setRequestLocale, getTranslations } from "next-intl/server";
import { OfferNoticePanel } from "../offer-notice-panel";

import { actsAsClient } from "@/lib/company/agency-capability";
import { readOrganizationCapabilities } from "@/lib/organizations/capability-read";
import { readActsAsAgency } from "@/lib/company/agency-capability-read";
import { Link } from "@/lib/i18n/navigation";
import { requireRoleOrRedirect } from "@/lib/auth/require-role";
import { pageWorkspaceOf, repeatedWorkspaceParamNotice, workspaceLinkGate } from "@/lib/navigation/workspace-link-gate";
import { offerNoticeWorkspaceRecovery } from "@/lib/navigation/linked-workspace-notice";
import { keepWorkspaceParam } from "@/lib/navigation/workspace-href";
import { resolveEmployerCompanyContext } from "@/lib/company/employer-company-context";
import { getAccessibleCompanyById } from "@/lib/company/company-setup";
import { listActiveCompanyWorkers } from "@/lib/company/company-workers";
import { listAgencyClients, listAgencyDemands } from "@/lib/agency/clients";
import { sharedNeedsAwaitingWorker } from "@/lib/agency/bridge-model";
import {
  listAgencyConnections,
  listMyClientBridgeConnections,
  listMyClientInviteDeliveries,
  listSharedRequestsByClient,
  listSharedRequestsForAgency,
  listAgencyOfferProgress,
} from "@/lib/agency/bridge-read";
import {
  readAgencyBridgeLabels,
  readAgencyClientsLabels,
  readClientBridgeLabels,
} from "@/lib/company/company-section-labels";
import { countryOptionsForLocale } from "@/lib/location/country-options";
import { AgencyClientsSection } from "@/components/app/agency-clients-section";
import { AgencyBridgeSection } from "@/components/app/agency-bridge-section";
import { ClientAgencyBridgeSection } from "@/components/app/client-agency-bridge-section";
import {
  AgencyDelegationPanel,
  type AgencyDelegationLabels,
} from "@/components/app/agency-delegation-panel";
import { ClientDraftedNeedsPanel } from "@/components/app/client-drafted-needs-panel";
import {
  listAgencyDraftedNeeds,
  listAgencyPlacements,
  listClientDraftedNeeds,
} from "@/lib/agency/delegation-read";
import { CompanyNoProfileGuide } from "@/components/app/company-next-actions";
import { resolveDemandTitle } from "@/lib/demand/sanitize-demand-title";
import { PageTitle } from "@/components/app/premium/page-title";
import { PlacementTermForm } from "@/components/app/agency/placement-term-form";
import { formatPlacementFee, readOwnPlacementTerm } from "@/lib/agency/placement-terms";
import { readAgencyCooperation } from "@/lib/agency/partnerships";
import { AgencyPartnershipsSection } from "@/components/app/agency/agency-partnerships-section";
import { dashboardPageMetadata } from "@/lib/navigation/dashboard-metadata";

// The document title names this page (WCAG 2.4.2) — lib/navigation/dashboard-metadata.ts.
export const generateMetadata = dashboardPageMetadata("/dashboard/company/partners", "organizationDoors.pages.partners.title");


/**
 * KLIENTAI IR PARTNERIAI — the relationship door (owner IA correction
 * 2026-09-16, design/final/03 §2).
 *
 * A staffing agency sees its operating mode, its client records and the real
 * two-subject bridge (invite a client company, see only shared requests,
 * offer a roster worker, watch the derived stage). Any other organization
 * sees the client side of that same bridge — the agencies that invited it and
 * the requests it chose to share. Same components, same reads as the hub;
 * the door exists only when the relationship exists (`loadOrganizationDoors`).
 *
 * `?notice=invitation_accepted` (2026-09-24): the invite link's acceptance
 * lands here — the person accepted the agency's INVITATION; the CONNECTION
 * is still confirmed below, with their own company, through the one consent
 * path. The notice says exactly that.
 */
const NOTICES = new Set(["invitation_accepted"]);

export default async function CompanyPartnersPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ notice?: string; view?: string; offerNotice?: string | string[]; offer?: string | string[]; org?: string | string[] }>;
}) {
  const { locale } = await params;
  const { notice, view, offerNotice, offer, org } = await searchParams;
  const awaitingOfferOnly = view === "awaiting-offer";
  const safeNotice = notice && NOTICES.has(notice) ? notice : null;
  setRequestLocale(locale);
  // A repeated `org` (`?org=A&org=B`) names no workspace (PR #4014 round 15):
  // "unavailable" instead of the page, before any read — never the active
  // workspace's data for a link that named another.
  const repeatedOrg = await repeatedWorkspaceParamNotice(searchParams);
  if (repeatedOrg) return repeatedOrg;
  // A `?org=` link naming another workspace: the switch (or "unavailable")
  // INSTEAD of the page, decided in this request before any read
  // (lib/navigation/workspace-link-gate.tsx). The role gate runs first except
  // for an organization the person governs (lib/auth/org-link-recovery.ts).
  const linkGate = await workspaceLinkGate("/dashboard/company/partners", searchParams, {
    roleGate: () => requireRoleOrRedirect(locale, "company"),
  });
  if (linkGate) return linkGate;
  // OFFER NOTICE RECOVERY BEFORE THE ROLE GATE (round 14): an offer notice
  // link naming another organization the person governs answers "open <org>"
  // (the offer link kept for after the switch); anyone else meets the
  // unchanged role gate below.
  if (offerNotice !== undefined) {
    const offerRecovery = await offerNoticeWorkspaceRecovery(org, {
      title: <PageTitle>{(await getTranslations("organizationDoors.pages.partners"))("title")}</PageTitle>,
      testId: "partners-offer-workspace-recovery",
    });
    if (offerRecovery) return offerRecovery;
  }
  await requireRoleOrRedirect(locale, "company");
  // In-page links keep the workspace this page rendered for: its `org`, else
  // the active organization of this request (rounds 7–8).
  const currentOrg = await pageWorkspaceOf(searchParams);

  const t = await getTranslations("organizationDoors.pages.partners");
  const tCompany = await getTranslations("roleDashboards.company");
  // A stored placeholder title ("Hiring workers — demand") is English on every
  // row; the display seam renders the locale's label instead (P1-6).
  const tReadback = await getTranslations("demandReadback");
  const syntheticTitle = {
    hiringWorkers: tReadback("syntheticTitle.hiringWorkers"),
    agencyPartnership: tReadback("syntheticTitle.agencyPartnership"),
  };
  const localizeTitles = <T extends { readonly title: string }>(
    state: { kind: "ok"; rows: readonly T[] } | { kind: string },
  ) =>
    state.kind === "ok" && "rows" in state
      ? {
          ...state,
          rows: (state as { rows: readonly T[] }).rows.map((r) => ({
            ...r,
            title: resolveDemandTitle(r.title, syntheticTitle),
          })),
        }
      : state;

  const employerCtx = await resolveEmployerCompanyContext();
  // READ access (any governance role the resolver accepted).
  const companyProfile =
    employerCtx.kind === "ok" ? await getAccessibleCompanyById(employerCtx.companyId) : null;
  const companyRow =
    companyProfile && companyProfile.kind === "ok" ? companyProfile.row : null;
  if (offerNotice !== undefined && !companyRow) {
    return <OfferNoticePanel employer={null} surface="partners" rawKind={offerNotice} rawOrganizationId={org}
      rawOfferId={offer} backLabel={t("title")} />;
  }
  if (!companyRow) {
    return (
      <div className="flex flex-col gap-6" data-testid="company-partners">
        <CompanyNoProfileGuide
          reason={employerCtx.kind === "ok" ? null : employerCtx.reason}
          activeWorkspaceName={employerCtx.kind === "ok" ? null : employerCtx.activeWorkspaceName}
        />
      </div>
    );
  }
  // The ONE agency rule (lib/company/agency-capability): company type OR a
  // declared workforce role. A construction company that also supplies
  // people is BOTH — an agency to its clients and a client of other agencies.
  const isStaffingAgency = await readActsAsAgency(
    companyRow.companyType,
    employerCtx.kind === "ok" ? employerCtx.organizationId : null,
  );
  if (offerNotice !== undefined) {
    return <OfferNoticePanel employer={isStaffingAgency ? employerCtx : null}
      surface="partners" rawKind={offerNotice} rawOfferId={offer} rawOrganizationId={org} backLabel={t("title")} />;
  }
  // ORG-2: also a client unless agency-ONLY (a staffing type that did not
  // declare the employer role); every other organization buys people too.
  const alsoClient = actsAsClient(
    companyRow.companyType,
    isStaffingAgency &&
      employerCtx.kind === "ok" &&
      employerCtx.organizationId
      ? await readOrganizationCapabilities(employerCtx.organizationId)
      : [],
  );
  const ownCompany = { id: companyRow.id };

  const header = (
    <header className="flex flex-col gap-1">
      <PageTitle>{t("title")}</PageTitle>
      <p className="text-sm text-text-secondary">{t("subtitle")}</p>
    </header>
  );

  if (isStaffingAgency) {
    // The agency-as-client chain (its own connections, then the requests it
    // shared over them) depends on nothing in the agency's own wave below, so
    // both start together: the page waits for the slower of the two, not for
    // their sum. Same reads, same order inside each chain.
    const dualChain = alsoClient
      ? (async () => {
          const client = await Promise.all([
            listMyClientBridgeConnections(ownCompany.id),
            listAgencyDemands(),
            readClientBridgeLabels(),
          ]);
          const invites = client[0];
          const shares =
            invites.kind === "ok" && invites.rows.length > 0
              ? (localizeTitles(
                  await listSharedRequestsByClient(
                    invites.rows.filter((r) => r.status === "active").map((r) => r.id),
                  ),
                ) as Awaited<ReturnType<typeof listSharedRequestsByClient>>)
              : null;
          return { client, shares };
        })()
      : Promise.resolve(null);
    // Awaited after the wave below; until then a failure must not surface as an
    // unhandled rejection (it still throws, as before, where it is awaited).
    void dualChain.catch(() => undefined);
    const [
      agencyClientsState,
      agencyDemandsState,
      bridgeConnections,
      bridgeShared,
      bridgeProgress,
      workersResult,
      bridgeDeliveries,
      agencyClientsLabels,
      agencyBridgeLabels,
      delegatedDrafts,
      delegatedPlacements,
      tDelegation,
      ownPlacementTerm,
      tTerm,
      cooperation,
    ] = await Promise.all([
      listAgencyClients(),
      listAgencyDemands(),
      listAgencyConnections(ownCompany.id),
      listSharedRequestsForAgency(),
      listAgencyOfferProgress(),
      listActiveCompanyWorkers(ownCompany.id),
      // The invitations that DELIVER the connections (the primitive's own
      // rows), so each pending connection shows its real delivery state.
      listMyClientInviteDeliveries(),
      readAgencyClientsLabels(),
      readAgencyBridgeLabels(),
      listAgencyDraftedNeeds(),
      listAgencyPlacements(),
      getTranslations("agencyDelegation"),
      // The agency's own placement term (migration 20261210120000).
      readOwnPlacementTerm(ownCompany.id),
      getTranslations("agencyPlacementTerm"),
      // Partner agencies and commissions (register 4.30, migration 20261210121000).
      readAgencyCooperation(ownCompany.id),
    ]);
    const dual = await dualChain;
    const dualClient = dual ? dual.client : null;
    const dualShares = dual ? dual.shares : null;
    const dualInvites = dualClient?.[0];
    // The agency's delegated work (owner decisions 2026-09-28 A / D): the
    // needs it drafted for connected clients, and its placements' lifecycle.
    const activeClientConnections =
      bridgeConnections.kind === "ok"
        ? bridgeConnections.rows
            .filter((c) => c.status === "active" && c.clientCompanyId)
            .map((c) => ({ id: c.id, label: c.invitedEmail }))
        : [];
    const requestTitles: Record<string, string> = {};
    if (bridgeShared.kind === "ok") for (const r of bridgeShared.rows) requestTitles[r.requestId] = r.title;
    if (delegatedDrafts.kind === "ok") for (const d of delegatedDrafts.rows) requestTitles[d.requestId] = d.title;
    const awaitingOfferIds = awaitingOfferOnly
      ? new Set(sharedNeedsAwaitingWorker(bridgeShared, bridgeProgress, delegatedPlacements).map((row) => row.requestId))
      : null;
    const visibleShared = awaitingOfferIds && bridgeShared.kind === "ok"
      ? {
          ...bridgeShared,
          rows: bridgeShared.rows.filter((row) =>
            row.status !== "closed" && row.status !== "draft" && awaitingOfferIds.delete(row.requestId),
          ),
        }
      : bridgeShared;
    const sharedReadUnavailable = awaitingOfferOnly && (bridgeShared.kind !== "ok" || bridgeProgress.kind !== "ok");
    const sharedReadMessage = sharedReadUnavailable
      ? (await getTranslations("homeRegions"))("availability.totalTitle")
      : null;
    const bridgeRosterOptions =
      workersResult.kind === "ok"
        ? workersResult.rows
            .filter((w) => w.status === "active")
            .map((w) => ({
              workerId: w.workerId,
              label:
                w.displayName ??
                (w.email ? w.email.split("@")[0] : `#${w.workerId.slice(0, 6)}`),
            }))
        : [];
    return (
      <div className="flex flex-col gap-6" data-testid="company-partners">
        {header}
        {/* Staffing-agency operating MODE (Direction A, owner decision
            2026-07-05): an agency is this same company profile with
            company_type='staffing_agency' — never a separate dashboard. The
            three actions are the agency's doors: its people, its offer, its
            scouting. */}
        <div id="company-agency" className="flex flex-col gap-6 scroll-mt-20">
          {/* THE AGENCY'S WORK FIRST (owner P0 2026-11-24, decision 0034): the
              needs real clients share and the candidate it offers lead; its
              drafts for clients follow; its private client records and the
              mode's doors come after. */}
          {/* REAL two-subject bridge (issue #859) — agency side. */}
          <AgencyBridgeSection
            workerOutcomeByOffer={
              delegatedPlacements.kind === "ok"
                ? Object.fromEntries(
                    delegatedPlacements.rows
                      .filter((pl) => pl.bookingStatus && pl.bookingStatus !== "accepted" && pl.bookingStatus !== "proposed")
                      .map((pl) => [
                        pl.offerId,
                        {
                          label: tDelegation(
                            `lifecycle.${pl.bookingStatus === "declined" ? "workerDeclined" : `booking_${pl.bookingStatus}`}` as never,
                          ),
                          closed: true,
                        },
                      ]),
                  )
                : {}
            }
            agencyCompanyId={ownCompany.id}
            connections={bridgeConnections}
            shared={localizeTitles(visibleShared) as typeof bridgeShared}
            sharedReadMessage={sharedReadMessage}
            progress={bridgeProgress}
            roster={bridgeRosterOptions}
            deliveries={bridgeDeliveries}
            labels={agencyBridgeLabels}
            locale={locale}
          />
          <AgencyDelegationPanel
            connections={activeClientConnections}
            drafts={delegatedDrafts}
            placements={delegatedPlacements}
            requestTitles={requestTitles}
            labels={readDelegationLabels(tDelegation)}
            locale={locale}
            countryOptions={countryOptionsForLocale(locale)}
          />
          {/* P5 "Klientai": client → need → candidates path for the agency. */}
          <AgencyClientsSection
            clients={agencyClientsState}
            demands={localizeTitles(agencyDemandsState) as typeof agencyDemandsState}
            locale={locale}
            labels={agencyClientsLabels}
          />
          {/* The agency's placement term: what its candidates' employers see
              and accept only when accepting a candidate. */}
          <PlacementTermForm
            companyId={ownCompany.id}
            locale={locale}
            unavailable={ownPlacementTerm.kind !== "ok"}
            current={
              ownPlacementTerm.kind === "ok" && ownPlacementTerm.term
                ? {
                    feeLine: tTerm("feeLine", { fee: formatPlacementFee(ownPlacementTerm.term, locale) }),
                    conditionText: ownPlacementTerm.term.conditionText,
                    conditionLanguage: ownPlacementTerm.term.conditionLanguage,
                    termsUrl: ownPlacementTerm.term.termsUrl,
                    feeAmount: ownPlacementTerm.term.feeAmount,
                    currency: ownPlacementTerm.term.currency,
                  }
                : null
            }
            labels={{
              title: tTerm("title"),
              intro: tTerm("intro"),
              current: tTerm("current"),
              none: tTerm("none"),
              amount: tTerm("amount"),
              currency: tTerm("currency"),
              condition: tTerm("condition"),
              conditionHint: tTerm("conditionHint"),
              termsUrl: tTerm("termsUrl"),
              termsUrlHint: tTerm("termsUrlHint"),
              save: tTerm("save"),
              saving: tTerm("saving"),
              retire: tTerm("retire"),
              saved: tTerm("saved"),
              retired: tTerm("retired"),
              unavailable: tTerm("unavailable"),
              errors: {
                invalid: tTerm("errors.invalid"),
                not_agency: tTerm("errors.notAgency"),
                not_found: tTerm("errors.notFound"),
                auth: tTerm("errors.auth"),
                needs_migration: tTerm("unavailable"),
                error: tTerm("errors.error"),
              },
            }}
          />
          {/* Partner agencies and commissions (register 4.30). */}
          <AgencyPartnershipsSection
            companyId={ownCompany.id}
            locale={locale}
            cooperation={cooperation}
            sharedNeeds={
              visibleShared.kind === "ok"
                ? visibleShared.rows.map((r) => ({
                    shareId: r.shareId,
                    requestId: r.requestId,
                    title: resolveDemandTitle(r.title, syntheticTitle),
                  }))
                : []
            }
            roster={bridgeRosterOptions}
          />
          <section
            className="card-border flex flex-col gap-3 p-5"
            data-testid="company-agency-mode"
          >
            <header className="flex flex-col gap-1">
              <h2 className="font-display text-lg font-semibold text-text-primary">
                {tCompany("agencyMode.title")}
              </h2>
              <p className="text-sm text-text-secondary">{tCompany("agencyMode.intro")}</p>
            </header>
            <div className="grid gap-2 sm:grid-cols-3">
              {[
                { key: "roster", href: keepWorkspaceParam("/dashboard/company/people#company-team", currentOrg) },
                { key: "offer", href: keepWorkspaceParam("/dashboard/company/needs?audience=offer#demand-intake", currentOrg) },
                { key: "scouting", href: keepWorkspaceParam("/dashboard/company/scouting", currentOrg) },
              ].map((a) => (
                <Link
                  key={a.key}
                  href={a.href as "/dashboard"}
                  data-testid={`company-agency-mode-action-${a.key}`}
                  className="flex min-h-[3.25rem] w-full flex-col rounded-md border border-ink-500 bg-ink-800/40 px-3 py-2 text-left text-sm text-text-primary transition-colors hover:border-brand-blue"
                >
                  <span className="font-semibold">
                    {tCompany(`agencyMode.actions.${a.key}.label`)}
                  </span>
                  <span className="text-xs text-text-muted">
                    {tCompany(`agencyMode.actions.${a.key}.note`)}
                  </span>
                </Link>
              ))}
            </div>
          </section>
        </div>
        {/* The same organization as a CLIENT of other agencies — shown only
            when such a connection exists. */}
        {dualClient && dualInvites && dualInvites.kind === "ok" && dualInvites.rows.length > 0 && dualShares ? (
          <div id="company-partners-bridge" className="scroll-mt-20">
            <ClientAgencyBridgeSection
              invites={dualInvites}
              clientCompanyId={ownCompany.id}
              demands={
                dualClient[1].kind === "ok"
                  ? dualClient[1].rows.map((d) => ({
                      id: d.id,
                      title: resolveDemandTitle(d.title, syntheticTitle),
                    }))
                  : []
              }
              shared={dualShares}
              labels={dualClient[2]}
              locale={locale}
            />
          </div>
        ) : null}
      </div>
    );
  }

  // Client side: a real (non-agency) company accepts a staffing agency's
  // connection, shares specific OWN requests, and reviews proposed candidates
  // on its OWN scouting surface. "Your agencies" = the invites addressed to
  // the caller's email PLUS every active connection the COMPANY owns (the
  // connection policy already admits both; only the email read ran before).
  const [clientInvites, clientDemands, clientBridgeLabels] = await Promise.all([
    listMyClientBridgeConnections(ownCompany.id),
    listAgencyDemands(),
    readClientBridgeLabels(),
  ]);
  const clientBridgeDemands =
    clientDemands.kind === "ok"
      ? clientDemands.rows.map((d) => ({
          id: d.id,
          title: resolveDemandTitle(d.title, syntheticTitle),
        }))
      : [];
  // Needs an agency DRAFTED for this client — the client confirms them.
  const activeClientInvites =
    clientInvites.kind === "ok" ? clientInvites.rows.filter((r) => r.status === "active") : [];
  // The shared requests and the drafted needs both depend only on the active
  // connections, so they are read together (one round trip, not two).
  const [rawShares, clientDrafts, tClientDrafts] = await Promise.all([
    clientInvites.kind === "ok"
      ? listSharedRequestsByClient(activeClientInvites.map((r) => r.id))
      : Promise.resolve({ kind: "ok", rows: [] } as const),
    listClientDraftedNeeds(activeClientInvites.map((r) => r.id)),
    getTranslations("agencyDelegation.client"),
  ]);
  const clientBridgeShares = localizeTitles(rawShares) as typeof rawShares;

  return (
    <div className="flex flex-col gap-6" data-testid="company-partners">
      {header}
      {safeNotice === "invitation_accepted" && (
        <p
          role="status"
          className="rounded-card border border-brand-blue/40 bg-brand-blue/10 p-4 text-sm text-text-secondary"
          data-testid="company-partners-invitation-accepted"
        >
          {t("invitationAccepted")}
        </p>
      )}
      {clientInvites.kind === "error" ? (
        <p
          role="alert"
          className="rounded-card border border-state-warning/40 bg-state-warning/10 p-4 text-sm text-text-secondary"
          data-testid="company-partners-unavailable"
        >
          {t("unavailable")}
        </p>
      ) : clientInvites.kind === "ok" && clientInvites.rows.length > 0 ? (
        <div id="company-partners-bridge" className="flex flex-col gap-6 scroll-mt-20">
          <ClientDraftedNeedsPanel
            drafts={clientDrafts.kind === "ok" ? clientDrafts.rows : []}
            agencyByConnection={Object.fromEntries(activeClientInvites.map((r) => [r.id, r.agencyName]))}
            labels={{
              title: tClientDrafts("title"),
              intro: tClientDrafts("intro"),
              draftedBy: tClientDrafts("draftedBy"),
              confirm: tClientDrafts("confirm"),
              confirmed: tClientDrafts("confirmed"),
              failed: tClientDrafts("failed"),
            }}
          />
          <ClientAgencyBridgeSection
            invites={clientInvites}
            clientCompanyId={ownCompany.id}
            demands={clientBridgeDemands}
            shared={clientBridgeShares}
            labels={clientBridgeLabels}
            locale={locale}
          />
        </div>
      ) : (
        <p
          className="rounded-card border border-dashed border-ink-500 p-4 text-sm text-text-secondary"
          data-testid="company-partners-empty"
        >
          {t("empty")}
        </p>
      )}
    </div>
  );
}

const LIFECYCLE_KEYS = [
  "presented",
  "clientAccepted",
  "workerProposed",
  "workerAccepted",
  "workerDeclined",
  "booking_withdrawn",
  "booking_expired",
  "assigned",
  "assignmentEnded",
  "engagementEnded",
] as const;

function readDelegationLabels(
  tD: Awaited<ReturnType<typeof getTranslations<"agencyDelegation">>>,
): AgencyDelegationLabels {
  return {
    title: tD("title"),
    intro: tD("intro"),
    clientLabel: tD("clientLabel"),
    needTitle: tD("needTitle"),
    role: tD("role"),
    location: tD("location"),
    country: tD("country"),
    teamSize: tD("teamSize"),
    summary: tD("summary"),
    draftSubmit: tD("draftSubmit"),
    draftSaved: tD("draftSaved"),
    draftFailed: tD("draftFailed"),
    draftsTitle: tD("draftsTitle"),
    awaitingClient: tD("awaitingClient"),
    confirmedShared: tD("confirmedShared"),
    openScouting: tD("openScouting"),
    placementsTitle: tD("placementsTitle"),
    placementsEmpty: tD("placementsEmpty"),
    unavailable: tD("unavailable"),
    lifecycle: Object.fromEntries(LIFECYCLE_KEYS.map((k) => [k, tD(`lifecycle.${k}`)])),
  };
}
