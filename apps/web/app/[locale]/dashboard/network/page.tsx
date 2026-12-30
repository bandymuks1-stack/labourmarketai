import { getTranslations, setRequestLocale } from "next-intl/server";
import { PageBack } from "@/components/app/premium/page-back";
import { HomeRetry } from "@/components/app/home/home-retry";
import { Notice } from "@/components/ui/Notice";
import { isUuid } from "@/lib/journal/counterparty-review-model";
import { workspaceDisplayLabels } from "@/lib/company/organization-switch";
import { redirect } from "next/navigation";

import { Link } from "@/lib/i18n/navigation";
import { createClient } from "@/lib/supabase/server";
import { getOwnedOrganizations } from "@/lib/company/owned-organizations";
import {
  getGovernedOrganizations,
  getInvitationOrganizations,
} from "@/lib/company/managed-organizations";
import { readOrganizationCapabilities } from "@/lib/organizations/capability-read";
import { listManagedProjects } from "@/lib/projects/projects";
import { LocalDictationButton } from "@/components/app/voice/local-dictation-button";
import { WorkerInvitations } from "@/components/app/worker-invitations";
import { resolveWorkerInvitations } from "@/lib/worker/invitation-view";
import { listMyPendingWorkerInvitationsResult } from "@/lib/worker/invitations";
import {
  listInvitationsForMe,
  readIncomingInvitationById,
  listMyEngagementsResult,
  listMySentInvitations,
  listMyTeamLeadEngagements,
  searchPeopleAndCompanies,
} from "@/lib/invitations/network";
import { listMyTeamEnquiries } from "@/lib/company/team-enquiries";
import { getEmployerOwnerProfileId } from "@/lib/communication/employer-resolution";
import { InvitePanel } from "@/components/app/invite-panel";
import { loadCanonicalDemand } from "@/lib/demand/canonical-demand";
import {
  IncomingInvitationList,
  SentInvitationList,
} from "@/components/app/invitation-list";
import { MessageButton } from "@/components/app/message-button";
import { VerifyEmailPrompt } from "@/components/app/verify-email-prompt";
import { resolveContactPermission } from "@/lib/communication/contact-permission";
import { isContactPermitted } from "@/lib/communication/communication-eligibility";
import {
  MyTeamEnquiriesList,
  TeamEnquiryButton,
} from "@/components/app/team-enquiry-entry";
import { isWorkflowNotice, parseWorkflowInstanceId, workflowApprovalsHref } from "@/lib/approvals/approvals-model";
import {
  isEmployeeRequestNotice,
  isValidEmployeeRequestStatus,
  isValidEmployeeRequestType,
} from "@/lib/requests/requests-model";
import { DevelopmentReviewsSection } from "@/components/app/development-reviews-section";
import { ManagementDecisionsSection } from "@/components/app/management-decisions-section";
import { ApprovalsSection } from "./approvals-section";
import { EndedEngagementNotice } from "./ended-engagement-notice";
import { parseEndedEngagementId } from "@/lib/engagements/engagements-result-contract";
import { RequestsSection } from "./requests-section";
import { PageTitle } from "@/components/app/premium/page-title";
import { focusedIncomingInvitationId, incomingInvitationsReturnPath } from "@/lib/planning/planning-model";
import { resolveFocusedIncomingInvitation } from "@/lib/invitations/model";
import { dashboardPageMetadata } from "@/lib/navigation/dashboard-metadata";
import { NEW_ORGANIZATION_HREF } from "@/lib/navigation/work-areas";
import { CARD_LINK_CLASS } from "@/components/ui/card-link";
import { workspaceHref } from "@/lib/navigation/workspace-href";
import { repeatedWorkspaceParamNotice } from "@/lib/navigation/workspace-link-gate";

// The document title names this page (WCAG 2.4.2) — lib/navigation/dashboard-metadata.ts.
export const generateMetadata = dashboardPageMetadata("/dashboard/network", "network.title");


/**
 * "Mano tinklas" (core-network area B) — a SUB-SURFACE of the person /
 * company context, never a second dashboard: my organizations, my active
 * relationships, people & company search, and the canonical "Pakviesti"
 * action with real invitation lifecycle (sent / resend / revoke / accepted).
 *
 * Privacy by construction: the people search runs under the fail-closed
 * `can_view_worker` RLS (consented discoverability or a real work
 * relationship); no email, phone or exact location is ever selected or
 * rendered; exact-email invitations never reveal whether an account exists.
 */

export const dynamic = "force-dynamic";

export default async function NetworkPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{
    q?: string;
    type?: string;
    org?: string;
    project?: string;
    /** Pre-selects the relationship in the invite panel (e.g. `student` from
     *  the institution's "Invite learners"); validated inside the panel. */
    relationship?: string;
    /** `1` opens the invite panel on arrival — the exit the empty search and
     *  the empty relationships list offer (no preset, nothing pre-selected). */
    invite?: string;
    wf?: string;
    instance?: string | string[];
    engagement?: string | string[];
    req?: string;
    reqStatus?: string;
    reqType?: string;
    /** Development-review and management-decision outcome notices (closed
     *  vocabularies, validated inside each section — never rendered raw). */
    rev?: string;
    dec?: string;
    /** Which administration area the reader explicitly opened. Absent on the
     *  default screen, which is the whole point — see ADMIN_AREAS below. */
    area?: string;
    /** Result of the progressive email proof the auth callback appended
     *  (`ok` | `failed`); only ever used to word the prompt, never to claim
     *  a verified state (the database alone establishes that). */
    email_verify?: string;
    view?: string;
    sentInvitation?: string | string[];
    /** The incoming invitation a calendar item points at (review round 21):
     *  compared with the listed ids only, never rendered. */
    invitation?: string | string[];
  }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  // A repeated `org` (`?org=A&org=B`) names no workspace (PR #4014 round 15):
  // "unavailable" instead of the page, before any read — never the active
  // workspace's data for a link that named another.
  const repeatedOrg = await repeatedWorkspaceParamNotice(searchParams);
  if (repeatedOrg) return repeatedOrg;
  const { q, type, org, project, relationship, invite, wf, instance, engagement, req, reqStatus, reqType, rev, dec, area, email_verify, view, sentInvitation, invitation } =
    await searchParams;
  // The invitation door, for the two empty states below. The search text is
  // kept so the reader lands back on the same screen with the panel open.
  const inviteHref = `/dashboard/network?${q ? `q=${encodeURIComponent(q)}&` : ""}invite=1#network-invite` as "/dashboard";
  // Approvals-area outcome notice (Workflow & Approval Engine v1) —
  // validated against the closed notice vocabulary, never rendered raw.
  const workflowNotice = wf && isWorkflowNotice(wf) ? wf : null;
  // Requests-area outcome notice + register filters (typed employee
  // requests v1) — same closed-vocabulary validation, never rendered raw.
  const requestNotice = req && isEmployeeRequestNotice(req) ? req : null;
  const requestsFilter = {
    ...(reqStatus && isValidEmployeeRequestStatus(reqStatus)
      ? { status: reqStatus }
      : {}),
    ...(reqType && isValidEmployeeRequestType(reqType)
      ? { requestType: reqType }
      : {}),
  };

  /**
   * ADMINISTRATION IS OPENED, NOT SERVED.
   *
   * "Ryšiai" means relationships, and the reader comes here to answer four
   * questions: who am I connected to, what relationship do we have, is
   * something happening, what can I do about it. Underneath those answers the
   * page also rendered — unconditionally, for everyone — approval templates,
   * multi-stage workflow configuration, default-workflow installation, the
   * employee-request register, leave limits, development conversations and
   * management decisions. Owner audit, verbatim: "unacceptable information
   * architecture".
   *
   * The cost was not only cognitive. Those four sections issue their own
   * server reads on every visit — ApprovalsSection three, RequestsSection
   * four PLUS one leave-policy query per member organization (an N+1),
   * DevelopmentReviewsSection one, ManagementDecisionsSection one — so a
   * person who only wanted to see who invited them paid for the entire
   * governance stack. Collapsing them behind a `<details>` would have hidden
   * the clutter and kept every query, which is the wrong half of the fix.
   *
   * Gating on an explicit `?area=` does both: the default screen neither
   * renders nor FETCHES administration, and each area is one click away with
   * nothing moved, renamed or deleted. No new route, no new nav entry — the
   * same "expanded inside an existing surface" rule these sections already
   * shipped under.
   *
   * An outcome notice re-opens its own area: a form inside approvals redirects
   * back to `?wf=…`, and the reader must land on the section that just
   * answered them, not on a screen that looks like nothing happened.
   */
  const ADMIN_AREAS = ["approvals", "requests", "reviews", "decisions"] as const;
  type AdminArea = (typeof ADMIN_AREAS)[number];
  const requestedArea = ADMIN_AREAS.includes(area as AdminArea)
    ? (area as AdminArea)
    : null;
  const openArea: AdminArea | null =
    requestedArea ??
    (workflowNotice ? "approvals" : null) ??
    (requestNotice ? "requests" : null) ??
    (rev ? "reviews" : null) ??
    (dec ? "decisions" : null);
  const approvalInstanceId = openArea === "approvals" ? parseWorkflowInstanceId(instance) : undefined;
  const engagementId = parseEndedEngagementId(engagement);

  // W7 marketplaceHub reconciliation: the three strings the W7-S4 move
  // carried here were the LAST live keys of the `marketplaceHub` namespace —
  // a misnomer since the marketplace hub surface itself was removed. The
  // values moved verbatim per locale to `network.organizations.*` and the
  // dead namespace (title "Marketplace", map/offers/shop cards, prepareBadge)
  // was deleted; the user reads exactly the same sentences.
  const t = await getTranslations("network");
  // The unnamed-organization phrases live with the switcher's vocabulary so
  // both surfaces say the same thing (owner walk 2026-09-07).
  const tChat = await getTranslations("conversation.chat");
  const tTeams = await getTranslations("teamBrigades");
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    if (!openArea && sentInvitation !== undefined) {
      const target = isUuid(sentInvitation) ? sentInvitation : "unavailable";
      redirect(`/${locale}/auth/login?next=${encodeURIComponent(`/${locale}/dashboard/network?sentInvitation=${target}`)}`);
    }
    const next = approvalInstanceId
      ? encodeURIComponent(`/${locale}${workflowApprovalsHref(approvalInstanceId)}`)
      : encodeURIComponent(`/${locale}/dashboard/network${engagementId ? `?engagement=${engagementId}` : view === "pending-invitations" ? "?view=pending-invitations" : ""}`);
    redirect(`/${locale}/auth/login?next=${next}`);
  }

  if (approvalInstanceId) {
    return (
      <div className="flex flex-col gap-6" data-testid="network-page">
        <ApprovalsSection
          locale={locale}
          notice={workflowNotice}
          instanceId={approvalInstanceId}
        />
      </div>
    );
  }

  if (!openArea && engagement !== undefined) {
    return <EndedEngagementNotice engagementId={engagementId} backLabel={t("title")} />;
  }

  if (!openArea && sentInvitation !== undefined) {
    const notice = await getTranslations("auth.notifications");
    const result = await listMySentInvitations(isUuid(sentInvitation) ? sentInvitation : "");
    const invitation = result.status === "ok" ? result.items[0] : null;
    if (invitation) return <section className="flex flex-col gap-4" data-testid="sent-invitation-notice">
      <PageTitle>{t("sent.title")}</PageTitle>
      <SentInvitationList items={[invitation]} locale={locale} />
    </section>;
    if (result.status !== "ok") {
      const retry = await getTranslations("homeRegions");
      return <Notice tone="warning" title={<h1>{t("sent.title")}</h1>}
        action={<HomeRetry label={retry("retry")} pendingLabel={retry("retrying")} testid="sent-invitation-retry" />}>
        {notice("recordReadFailed")}
      </Notice>;
    }
    return <Notice title={<h1>{t("sent.title")}</h1>} destination={{ href: "/dashboard/communication?support=access", label: (await getTranslations("communication.launcher"))("openLabel") }}>
      {notice("recordUnavailable")}
    </Notice>;
  }

  if (!openArea && view === "pending-invitations") {
    const incoming = await listInvitationsForMe();
    // A calendar item named an invitation that is no longer on this list
    // (answered, withdrawn or past its window): one short note, never a list
    // that silently lacks it (review round 21). A FULL list (the 50-row cap)
    // proves nothing: the row is asked for by id first, and shown when it is
    // still the caller's (review round 22).
    const focusedId = focusedIncomingInvitationId(invitation);
    const focused = incoming.status === "ok"
      ? await resolveFocusedIncomingInvitation(
          focusedId,
          incoming.items,
          readIncomingInvitationById,
        )
      : { items: [], gone: false, unread: false };
    const focusedGone = focused.gone;
    // A FULL list whose by-id read did not answer (review round 28): the
    // focused row is neither shown nor called gone, and the page says so.
    const focusedUnread = focused.unread;
    // The same mailbox proof as the bell gates both sources together.
    const rosterRead = incoming.status === "ok" ? await listMyPendingWorkerInvitationsResult() : null;
    const roster = rosterRead ? await resolveWorkerInvitations(locale, rosterRead.items) : null;
    const readFailed = incoming.status !== "email_unverified" &&
      (incoming.status !== "ok" || rosterRead?.status !== "ok");
    const emptyLabel = rosterRead?.status === "ok" && !roster && !focusedId && focused.items.length === 0
      ? tChat("invitationsEmpty")
      : undefined;
    const retry = readFailed ? await getTranslations("homeRegions") : null;
    const notice = readFailed ? await getTranslations("auth.notifications") : null;
    return (
      <div className="flex flex-col gap-4" data-testid="network-pending-invitations">
        <PageTitle>{t("incoming.title")}</PageTitle>
        {incoming.status === "email_unverified" ? (
          <VerifyEmailPrompt
            locale={locale}
            next={incomingInvitationsReturnPath(focusedId)}
            result={email_verify ?? null}
          />
        ) : incoming.status === "ok" ? (
          <>
            {/* Always in this one place, so a decision's notice survives the
                refresh that empties the list, and "not found" is not said
                for the row answered here a moment ago (review round 27). */}
            <IncomingInvitationList
              items={focused.items}
              locale={locale}
              focusedId={focusedId}
              focusedGone={focusedGone}
              focusedUnread={focusedUnread}
              emptyLabel={emptyLabel}
            />
            {roster && <WorkerInvitations invitations={roster.rows} labels={roster.labels} />}
          </>
        ) : null}
        {retry && notice && (
          <Notice tone="warning" action={<HomeRetry label={retry("retry")} pendingLabel={retry("retrying")} testid="incoming-invitations-retry" />}>
            {notice("recordReadFailed")}
          </Notice>
        )}
      </div>
    );
  }

  // The organization list is the ONE read both screens need: the relationship
  // screen lists them, and the two org-scoped administration sections are
  // parameterised by them. Everything else belongs to exactly one screen and
  // is fetched only by the screen that renders it — an administration area
  // must not pay for the relationship reads, and the relationship screen must
  // not pay for the governance stack (which is the regression this whole
  // change exists to remove).
  // Approvals additionally needs the GOVERNED set (owner OR admin
  // membership — the exact authority the engine's RPCs re-check), because
  // gating that panel on ownership alone hid it from admin members the
  // server would have accepted. Read ONLY when the approvals area is open —
  // the relationship screen must not pay for the governance stack.
  //
  // ONE ROUND TRIP, NOT FIVE (screen-to-screen speed, 2026-12-02). The
  // relationship screen's own batch (below) and the people search depend on
  // nothing the organization reads return, so they START here, beside them,
  // instead of after four serial stages (owned organizations → their
  // capabilities → invitation organizations → their capabilities). An
  // administration area still never starts them. A rejection surfaces where
  // the batch is awaited, exactly as before; the no-op catch only stops an
  // early return from leaving it unhandled.
  const readRelationshipScreen = () =>
    Promise.all([
      listManagedProjects(),
      listMyEngagementsResult(),
      listMySentInvitations(),
      listInvitationsForMe(),
      listMyTeamEnquiries(),
      getEmployerOwnerProfileId(),
      loadCanonicalDemand(),
      listMyTeamLeadEngagements(),
    ]);
  const relationshipScreenRead = openArea ? null : readRelationshipScreen();
  relationshipScreenRead?.catch(() => {});
  const searchRead = !openArea && invite !== "1" && q ? searchPeopleAndCompanies(q) : null;
  searchRead?.catch(() => {});
  const [orgsResult, governedOrganizations, invitationOrganizationsRead] = await Promise.all([
    getOwnedOrganizations(),
    openArea === "approvals" ? getGovernedOrganizations() : Promise.resolve([]),
    getInvitationOrganizations(),
  ]);
  /**
   * ONE LABEL, RESOLVED ONCE, FOR EVERY CONSUMER OF THIS LIST.
   *
   * `getOwnedOrganizations` reports a missing name as the EMPTY STRING (it
   * used to substitute a literal "—", which is where the dash rows in the
   * switcher came from). That is right for a data module, but every surface
   * downstream renders this array directly — the company list here, and the
   * approvals and requests sections, which put the name in a select option, a
   * "mark overdue — {org}" button and a per-template suffix. Passing "" down
   * would turn those into a blank option and a trailing dash: a different
   * defect, not a fixed one.
   *
   * So the honest label is applied HERE, once, where the translator is in
   * scope. It also matters for a reason that is not cosmetic: the owner's
   * account owns TWO unnamed organizations, each with its own correct set of
   * eight default approval templates — which is exactly why that section
   * appeared to show "duplicated approval templates". The rows were never
   * duplicates; the two owners of them were indistinguishable.
   */
  /**
   * ONE resolver, not a second copy of the rule (owner walk 2026-09-07).
   *
   * This block used to hand-roll the switcher's positional suffix —
   * `${unnamed} ${n}` — which is the same invented identity the owner read on
   * production as "Įmonės erdvė 1 / 2". Two surfaces, one lie, and only one of
   * them would ever have been fixed. It now calls `workspaceDisplayLabels`,
   * so the honest type-aware phrase and the id-fragment tiebreak are defined
   * in exactly one place.
   */
  const organizations =
    orgsResult.kind === "ok"
      ? (() => {
          const infos = orgsResult.organizations.map((o) => ({
            id: o.id,
            name: o.name,
            kind: "organization" as const,
            organizationType: o.organizationType,
            accentIndex: 0,
          }));
          const byId = workspaceDisplayLabels(infos, {
            personal: "",
            unnamedOrganization: {
              company: tChat("workspaceUnnamedCompany"),
              agency: tChat("workspaceUnnamedAgency"),
              team: tChat("workspaceUnnamedTeam"),
              other: tChat("workspaceUnnamed"),
            },
          });
          return infos.map((o) => ({ id: o.id, name: byId.get(o.id) ?? o.name }));
        })()
      : [];

  /**
   * The approvals area is parameterised by the orgs the caller GOVERNS, not
   * only the orgs they OWN: the engine's authoring/install/mark-overdue RPCs
   * authorize owner OR admin membership (`membership_actor_role_v1`), so an
   * admin member must see the same panel the server would already act for.
   * Owners keep exactly the labeled list they had; governed extras append
   * with the same honest unnamed fallback.
   */
  const approvalOrganizations = [
    ...organizations,
    ...governedOrganizations
      .filter((g) => !organizations.some((o) => o.id === g.id))
      .map((g) => ({ id: g.id, name: g.name || t("organizations.unnamed") })),
  ];

  /**
   * What each organization has DECLARED it does, for the invite panel's
   * capacity control: an organization that has never said it provides
   * education must be told so before it tries to invite a learner, rather than
   * after `create_invitation_v1` refuses the send.
   *
   * Read under the caller's OWN RLS (`organization_roles_select` already fences
   * it to owners/members) and per organization the caller already owns, so this
   * discloses nothing the page did not already show. A failed read returns an
   * empty list, which fails CLOSED — the capacity shows as unavailable rather
   * than being silently offered.
   */
  /**
   * The invite panel's organizations: the owned ones above, plus every other
   * organization whose invitations this person may manage — an owner/admin
   * membership, or a member the owner delegated invitation management to
   * (owner direction 2026-09-24; never a job title). The mirror of
   * `invitation_org_authority_v1`; `create_invitation_v2` re-checks it.
   * (Read in the organization batch above.)
   */
  const invitationOrganizations = invitationOrganizationsRead
    .filter((g) => !organizations.some((o) => o.id === g.id))
    .map((g) => ({ id: g.id, name: g.name || t("organizations.unnamed") }));
  // Both capability sets in one round trip.
  const capabilityReads = await Promise.all(
    [...organizations, ...invitationOrganizations].map((o) => readOrganizationCapabilities(o.id)),
  );
  const organizationCapabilities = capabilityReads.slice(0, organizations.length);
  const invitationCapabilities = capabilityReads.slice(organizations.length);
  const organizationsWithCapabilities = organizations.map((o, i) => ({
    ...o,
    capabilities: organizationCapabilities[i] ?? [],
  }));
  const inviteOrganizations = [
    ...organizationsWithCapabilities,
    ...invitationOrganizations.map((o, i) => ({
      ...o,
      capabilities: invitationCapabilities[i] ?? [],
    })),
  ];

  // The strip reads each area its OWN title, from the namespace that section
  // already owns — so a link can never drift from the heading it opens, and
  // no fifth copy of these four names enters the catalogue.
  const [tApprovals, tRequests, tReviews, tDecisions] = await Promise.all([
    getTranslations("approvals"),
    getTranslations("requests"),
    getTranslations("developmentReviews"),
    getTranslations("managementDecisions"),
  ]);
  const adminAreaLabels: Record<AdminArea, string> = {
    approvals: tApprovals("title"),
    requests: tRequests("title"),
    reviews: tReviews("title"),
    decisions: tDecisions("title"),
  };

  if (openArea) {
    return (
      <div className="flex flex-col gap-6" data-testid="network-page">
        <header className="flex flex-col gap-1">
          <PageBack href={"/dashboard/network" as "/dashboard"} data-testid="network-admin-back">{t("admin.back")}</PageBack>
        </header>
        {openArea === "approvals" && (
          <ApprovalsSection
            locale={locale}
            notice={workflowNotice}
            organizations={approvalOrganizations}
          />
        )}
        {openArea === "requests" && (
          <RequestsSection
            locale={locale}
            notice={requestNotice}
            organizations={organizations}
            filter={requestsFilter}
          />
        )}
        {openArea === "reviews" && (
          <DevelopmentReviewsSection locale={locale} notice={rev} />
        )}
        {openArea === "decisions" && (
          <ManagementDecisionsSection locale={locale} notice={dec} />
        )}
      </div>
    );
  }

  const [
    projects,
    engagementsRead,
    sent,
    incoming,
    myTeamEnquiries,
    // W7-S4: joins the existing batch rather than adding a serial stage — the
    // move must not re-introduce the waterfall W7-S3 removed from the profile.
    employerOwnerProfileId,
    // Universal network v1: the caller's OWN open needs, as targets of an
    // employer → person invitation. Composed from the ONE canonical demand
    // read (never a second `customer_requests` reader).
    canonicalDemand,
    teamLeadEngagements,
    // Started beside the organization reads above; `openArea` returned before
    // this line, so the started read is always there.
  ] = await (relationshipScreenRead ?? readRelationshipScreen());
  // A failed engagement read is UNKNOWN: the section says "could not load"
  // rather than showing the empty state that invites a first invitation.
  const engagements = engagementsRead.kind === "ok" ? engagementsRead.rows : [];
  const myDemands =
    canonicalDemand.state === "ok"
      ? canonicalDemand.rows
          .filter((r) => r.ownedByViewer && r.source === "customer_request" && r.actionable)
          .map((r) => ({
            id: r.id,
            label: [r.roleText, r.country].filter(Boolean).join(" · ") || r.id.slice(0, 8),
          }))
      : [];
  /**
   * THE BUTTON IS THE ACTION (owner directive 2026-11-21, P1).
   *
   * "Kviesti studentus" led here with `?type=…&org=…&relationship=student`,
   * and the person landed on the whole relationships page: its title and
   * first screen are about "your companies, teams, partners", then an e-mail
   * proof card and a people search — the invite form was the fourth block,
   * below the first screen. The button named one action and opened a page
   * about the organisation.
   *
   * `?invite=1` is the explicit action (every invite CTA carries it), so the
   * page opens AS that action: the form first, titled after it, with the
   * invitations already sent under it and one way back to every relationship.
   * Nothing is removed — the full page is one tap away, unchanged.
   */
  if (invite === "1") {
    const tLearners = await getTranslations("roleDashboards.company.learners");
    const actionTitle = relationship === "student" ? tLearners("invite") : t("invite.title");
    return (
      <div className="flex flex-col gap-6" data-testid="network-page" data-view="invite">
        <PageBack href={"/dashboard/network" as "/dashboard"} data-testid="network-invite-back">
          {t("admin.back")}
        </PageBack>
        <div id="network-invite">
          <InvitePanel
            locale={locale}
            organizations={inviteOrganizations}
            projects={projects.map((p) => ({ id: p.id, title: p.title }))}
            demands={myDemands}
            defaultType={type}
            defaultOrganizationId={org}
            defaultProjectId={project}
            defaultRelationshipSlug={relationship}
            defaultOpen
            pageTitle={actionTitle}
          />
        </div>
        <section className="flex flex-col gap-2" data-testid="network-sent">
          <h2 className="font-mono text-meta uppercase tracking-label text-text-secondary">
            {t("sent.title")}
          </h2>
          {sent.status === "ok" ? (
            <SentInvitationList items={sent.items} locale={locale} />
          ) : sent.status === "needs-migration" ? (
            <p className="text-xs text-text-muted" data-testid="network-sent-not-enabled">
              {t("notEnabled")}
            </p>
          ) : (
            <p className="text-xs text-text-muted">{t("sent.error")}</p>
          )}
        </section>
      </div>
    );
  }

  const search = q ? await (searchRead ?? searchPeopleAndCompanies(q)) : null;
  // WHICH discovered people may actually be messaged (§8.1, default-closed):
  // the same resolver the open-conversation action uses, so the button is
  // drawn only where pressing it can succeed.
  const contactable = new Set<string>();
  if (search) {
    await Promise.all(
      search.people.map(async (p) => {
        if (!p.profileId) return;
        try {
          if (isContactPermitted(await resolveContactPermission(p.profileId))) {
            contactable.add(p.profileId);
          }
        } catch {
          /* unknown → not contactable (default-closed) */
        }
      }),
    );
  }

  return (
    <div className="flex flex-col gap-6" data-testid="network-page">
      <header className="flex flex-col gap-1">
        <p className="font-mono text-meta uppercase tracking-label text-text-muted">
          {t("eyebrow")}
        </p>
        <PageTitle>{t("title")}</PageTitle>
      </header>

      {/* Invitations addressed to ME — the most actionable thing first. */}
      {/* An invitation addressed to an EMAIL is only shown to that mailbox's
          proven owner. An unverified person is not blocked from anything else
          — they are offered the one-tap proof, here, where it is needed. */}
      {incoming.status === "email_unverified" && (
        <section className="flex flex-col gap-2" data-testid="network-email-unverified">
          <VerifyEmailPrompt
            locale={locale}
            next="/dashboard/network"
            result={email_verify ?? null}
          />
        </section>
      )}
      {incoming.status === "ok" && incoming.items.length > 0 && (
        <section className="flex flex-col gap-2" data-testid="network-incoming">
          <h2 className="font-mono text-meta uppercase tracking-label text-text-secondary">
            {t("incoming.title")}
          </h2>
          <IncomingInvitationList items={incoming.items} locale={locale} />
        </section>
      )}

      {/* People & company search. */}
      <section className="flex flex-col gap-3" data-testid="network-search">
        <h2 className="font-mono text-meta uppercase tracking-label text-text-secondary">
          {t("search.title")}
        </h2>
        <form
          action={`/${locale}/dashboard/network`}
          method="get"
          className="flex flex-wrap items-center gap-2"
        >
          <label className="sr-only" htmlFor="network-search-input">
            {t("search.label")}
          </label>
          <input
            id="network-search-input"
            type="search"
            name="q"
            defaultValue={q ?? ""}
            minLength={2}
            maxLength={80}
            placeholder={t("search.placeholder")}
            data-testid="network-search-input"
            className="min-h-11 min-w-0 flex-1 rounded-md border border-ink-500 bg-ink-800/40 px-3 py-2 text-sm text-text-primary"
          />
          <LocalDictationButton key={q} fieldId="network-search-input" />
          <button
            type="submit"
            className="inline-flex min-h-11 items-center rounded-md border border-brand-blue/50 px-4 py-2 text-sm font-medium text-brand-blue hover:border-brand-blue"
          >
            {t("search.submit")}
          </button>
        </form>
        {search && (
          <div className="flex flex-col gap-3" data-testid="network-search-results">
            {/* Why these people are visible (owner UX recovery v1): the
                fail-closed visibility rule, stated once above the results —
                every listed person has a reason to be here. */}
            {search.people.length > 0 && (
              <p
                className="text-meta leading-relaxed text-text-muted"
                data-testid="network-visibility-reason"
              >
                {t("search.visibilityReason")}
              </p>
            )}
            {search.people.length === 0 && search.companies.length === 0 ? (
              <p className="text-xs text-text-muted" data-testid="network-search-empty">
                {t("search.empty")}{" "}
                {/* Zero results is not a dead end: the person who is not on the
                    platform (or not discoverable) is reached by invitation. */}
                <Link
                  href={inviteHref}
                  className="font-medium text-brand-blue underline-offset-2 hover:underline"
                  data-testid="network-search-empty-cta"
                >
                  {t("search.emptyCta")}
                </Link>
              </p>
            ) : (
              <>
                {search.people.length > 0 && (
                  <ul className="flex flex-col gap-2">
                    {search.people.map((p) => (
                      <li
                        key={p.workerId}
                        className="relative flex flex-wrap items-center gap-2 rounded-md border border-ink-600 bg-ink-800/30 px-3 py-2 hover:border-brand-blue"
                        data-testid={`network-person-${p.workerId}`}
                      >
                        {/* The same `can_view_worker` rule that listed this
                            person decides what their page shows. */}
                        <Link
                          href={`/dashboard/people/${p.workerId}` as "/dashboard"}
                          className={`inline-flex min-h-11 min-w-0 items-center [overflow-wrap:anywhere] text-sm font-medium text-text-primary ${CARD_LINK_CLASS}`}
                          data-testid={`network-person-open-${p.workerId}`}
                        >
                          {p.displayName}
                        </Link>
                        {(p.city ?? p.country) && (
                          <span className="text-meta text-text-muted">
                            {[p.city, p.country].filter(Boolean).join(", ")}
                          </span>
                        )}
                        <span className="relative z-20 ml-auto">
                          {/* Contact goes through the existing permission-
                              gated message flow — never a raw channel. */}
                          {p.profileId && contactable.has(p.profileId) ? (
                            <MessageButton
                              profileId={p.profileId}
                              labelKey="messageWorker"
                            />
                          ) : (
                            // WAS A DEAD END (walked 2026-10-01): the button
                            // was drawn for every discovered person, but
                            // opening a thread needs a recorded relationship
                            // (§8.1) — so for anyone without one it bounced
                            // to the inbox with "cannot open". Say so, and
                            // point at the two real ways in.
                            <Link
                              href={inviteHref}
                              className="max-w-xs text-meta leading-snug text-text-muted underline-offset-2 hover:text-brand-blue hover:underline"
                              data-testid={`network-person-no-contact-${p.workerId}`}
                            >
                              {t("search.noContactYet")}
                            </Link>
                          )}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                {search.companies.length > 0 && (
                  <ul className="flex flex-col gap-2">
                    {search.companies.map((c) => (
                      <li
                        key={c.organizationId}
                        className="flex flex-wrap items-center gap-2 rounded-md border border-ink-600 bg-ink-800/30 px-3 py-2"
                        data-testid={`network-company-${c.organizationId}`}
                      >
                        <span className="text-sm font-medium text-text-primary">
                          {c.displayName}
                        </span>
                        <span className="text-meta text-text-muted">
                          {t(`search.orgType.${c.organizationType}`)}
                        </span>
                        {c.country && (
                          <span className="text-meta text-text-muted">{c.country}</span>
                        )}
                        {/* Trust Connect Teams v1: where a TEAM is already
                            legitimately visible (this public-display search),
                            the structured enquiry replaces off-platform
                            contact hunting. Not a directory — nothing new is
                            exposed. */}
                        {c.organizationType === "team" && (
                          <TeamEnquiryButton teamOrgId={c.organizationId} locale={locale} />
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>
        )}
      </section>

      {/* The canonical Pakviesti action. `id` is the anchor the two empty
          states above link to; `?invite=1` opens it on arrival. */}
      <div id="network-invite">
        <InvitePanel
          locale={locale}
          organizations={inviteOrganizations}
          projects={projects.map((p) => ({ id: p.id, title: p.title }))}
          demands={myDemands}
          defaultType={type}
          defaultOrganizationId={org}
          defaultProjectId={project}
          defaultRelationshipSlug={relationship}
          defaultOpen={invite === "1"}
        />
      </div>

      {/* My sent invitations with the real lifecycle. */}
      <section className="flex flex-col gap-2" data-testid="network-sent">
        <h2 className="font-mono text-meta uppercase tracking-label text-text-secondary">
          {t("sent.title")}
        </h2>
        {sent.status === "ok" ? (
          <SentInvitationList items={sent.items} locale={locale} />
        ) : sent.status === "needs-migration" ? (
          <p className="text-xs text-text-muted" data-testid="network-sent-not-enabled">
            {t("notEnabled")}
          </p>
        ) : (
          <p className="text-xs text-text-muted">{t("sent.error")}</p>
        )}
      </section>

      {/* My enquiries to teams (Trust Connect Teams v1) — shown once at
          least one real enquiry exists; the entry point lives on the team
          rows in the search above. */}
      {myTeamEnquiries.status === "ok" && myTeamEnquiries.items.length > 0 && (
        <section className="flex flex-col gap-2" data-testid="network-team-enquiries">
          <h2 className="font-mono text-meta uppercase tracking-label text-text-secondary">
            {t("teamEnquiriesTitle")}
          </h2>
          <MyTeamEnquiriesList items={myTeamEnquiries.items} locale={locale} />
        </section>
      )}

      {/* My organizations — the ONE surface (W7-S4).
          `/dashboard/profile#managed-companies` rendered this SAME
          `getOwnedOrganizations()` list with the SAME `/dashboard/company`
          destination, so the person-identity page and this page disagreed
          about nothing except which of them you happened to be on. The profile
          copy is gone; the three things it carried that this section did not
          are folded in below: the add-company action, the honest zero-company
          state, and the individual-activity note.

          Why here and not `/dashboard/company` (which `W7_S1_PROFILE_HUB_
          OVERVIEW.md` §11 proposed): that route is role-gated by
          `requireRoleOrRedirect(locale, "company")` and renders only the
          ACTIVE workspace's single company. A person with zero companies —
          exactly the reader the add-company action is for — is redirected away
          from it. Moving the block there would have deleted the capability
          instead of rehoming it. */}
      <section className="flex flex-col gap-2" data-testid="network-organizations">
        <h2 className="font-mono text-meta uppercase tracking-label text-text-secondary">
          {t("organizations.title")}
        </h2>
        {organizations.length > 0 ? (
          <>
            <ul className="flex flex-col gap-2">
              {organizations.map((o) => (
                <li key={o.id}>
                  <Link
                    href={workspaceHref("/dashboard/company", o.id) as "/dashboard"}
                    className="flex min-h-11 items-center gap-2 rounded-md border border-ink-600 bg-ink-800/30 px-3 py-2 text-sm text-text-primary transition-colors hover:border-brand-blue"
                    data-testid={`network-org-${o.id}`}
                  >
                    {/* Already resolved above — an organization with neither
                        display_name nor legal_name carries the localized
                        fallback by the time it reaches any renderer, so this
                        row can never be the bare "—" it used to be. */}
                    {o.name}
                  </Link>
                </li>
              ))}
            </ul>
            {/* Absorbed from the profile: owning one company must never hide
                the way to add a second. The header role-switcher only offers
                the "add Įmonė" path to a profile that holds NO company
                identity, so without this link a one-company owner had no
                route to a second organization anywhere in the product. */}
            <Link
              href={NEW_ORGANIZATION_HREF as "/dashboard/start/company"}
              className="inline-flex min-h-11 w-fit items-center font-mono text-meta uppercase tracking-label text-brand-blue hover:underline"
              data-testid="network-add-company"
            >
              + {t("organizations.noCompanyCta")}
            </Link>
          </>
        ) : (
          /* Absorbed from the profile: this page used to render NOTHING at
             zero organizations, so the move would have silently dropped both
             the explanation and the first-company action. */
          <>
            <p className="text-sm text-text-secondary">
              {t("organizations.noCompanyDesc")}
            </p>
            <Link
              href={NEW_ORGANIZATION_HREF as "/dashboard/start/company"}
              className="inline-flex min-h-11 w-fit items-center gap-1.5 rounded-md border border-brand-blue/40 bg-brand-blue/5 px-3 py-1.5 text-sm text-brand-blue hover:bg-brand-blue/10"
              data-testid="network-add-company"
            >
              + {t("organizations.noCompanyCta")}
            </Link>
          </>
        )}
        {/* Absorbed from the profile: self-employed / individual activity is
            the person acting WITHOUT a company. Said once, next to the company
            list it contrasts with — and it now points at the personal profile
            from a different page instead of at the page you are already on. */}
        <p className="text-xs leading-relaxed text-text-muted">
          {t("organizations.individualDesc")}
        </p>
      </section>

      {/* My active relationships (the other side of the network). */}
      <section className="flex flex-col gap-2" data-testid="network-relationships">
        <h2 className="font-mono text-meta uppercase tracking-label text-text-secondary">
          {t("relationships.title")}
        </h2>
        {/* W7-S4: the worker→employer "Rašyti įmonei" entry, moved here from
            `/dashboard/profile`. Same reader, same RLS scope (the caller's own
            accepted `company_worker_invitations` row), same no-dead-button
            rule — null resolves to nothing rendered.

            NOT `/dashboard/communication`, which
            `W7_S1_PROFILE_HUB_OVERVIEW.md` §11 named: the counterpart-trust
            P0 guard (`message-counterpart-restricted.test.ts`) forbids ANY
            contact button on the two thread surfaces, because a CTA beside a
            permission-restricted counterparty is a route to a stranger. This
            page is the relationships surface and already contacts people the
            viewer has a real relationship with through this exact component
            (`messageWorker`, on the search rows). Being employed by someone
            is such a relationship, so the entry sits with the others. */}
        {employerOwnerProfileId && (
          <div data-testid="network-message-employer">
            <MessageButton
              profileId={employerOwnerProfileId}
              labelKey="messageCompany"
            />
          </div>
        )}
        {/* Why each row is here: only ACTIVE work relationships appear, and
            the chip on every row names the relationship (owner UX recovery
            v1: no unexplained people). */}
        {engagements.length > 0 && (
          <p
            className="text-meta leading-relaxed text-text-muted"
            data-testid="network-relationships-why"
          >
            {t("relationships.why")}
          </p>
        )}
        {engagementsRead.kind !== "ok" ? (
          <p
            role="alert"
            className="text-xs text-text-secondary"
            data-testid="network-relationships-unavailable"
          >
            {t("relationships.unavailable")}
          </p>
        ) : engagements.length === 0 ? (
          <p className="text-xs text-text-muted" data-testid="network-relationships-empty">
            {t("relationships.empty")}{" "}
            <Link
              href={inviteHref}
              className="font-medium text-brand-blue underline-offset-2 hover:underline"
              data-testid="network-relationships-empty-cta"
            >
              {t("relationships.emptyCta")}
            </Link>
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {engagements.map((e) => (
              <li
                key={e.engagementId}
                data-testid={`network-engagement-${e.engagementId}`}
              >
                {/* An organization of the viewer's own opens its workspace; any
                    other relationship opens the viewer's own work history. */}
                <Link
                  href={
                    (organizations.some((o) => o.id === e.organizationId)
                      ? workspaceHref("/dashboard/company", e.organizationId)
                      : "/cv?tab=experience#cv-work-history") as "/dashboard"
                  }
                  className="flex min-h-11 flex-wrap items-center gap-2 rounded-md border border-ink-600 bg-ink-800/30 px-3 py-2 transition-colors hover:border-brand-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
                >
                  <span className="text-sm text-text-primary">
                    {e.organizationName ?? t("relationships.noOrg")}
                  </span>
                  <span className="text-meta text-text-muted">
                    {t(`relationships.slug.${e.relationshipSlug}`)}
                  </span>
                  {teamLeadEngagements.has(e.engagementId) && (
                    <span className="text-meta text-text-muted" data-testid="network-engagement-team-lead">
                      {tTeams("structure.lead")}
                    </span>
                  )}
                  {e.title && (
                    <span className="text-meta text-text-muted">{e.title}</span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* ADMINISTRATION — four links where four full sections used to be.
          Approvals (Workflow & Approval Engine v1), typed employee requests
          and their leave limits, development conversations and the management
          decision register are all still here, unchanged and unmoved; they
          now open on request instead of unrolling under every visit. Each
          keeps its own namespace, its own notices and its own honest
          degrade-when-unapplied behaviour — the only thing that changed is
          WHEN it renders. This is one compact strip, not four new nav
          entries. */}
      <section className="flex flex-col gap-2" data-testid="network-admin">
        <h2 className="font-mono text-meta uppercase tracking-label text-text-secondary">
          {t("admin.title")}
        </h2>
        <ul className="grid gap-2 sm:grid-cols-2">
          {ADMIN_AREAS.map((a) => (
            <li key={a}>
              <Link
                href={`/dashboard/network?area=${a}` as "/dashboard"}
                className="flex min-h-11 items-center rounded-md border border-ink-600 bg-ink-800/30 px-3 py-2 text-sm text-text-primary transition-colors hover:border-brand-blue"
                data-testid={`network-admin-${a}`}
              >
                {adminAreaLabels[a]}
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
