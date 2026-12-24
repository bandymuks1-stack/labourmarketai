import { OrganizationDoorsServer } from "@/components/app/organization/organization-doors-server";
import { redirect } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { TelemetryView } from "@/components/app/telemetry-view";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";
import {
  ArrowRight,
  Briefcase,
  CalendarDays,
  ClipboardList,
  MapPin,
  NotebookPen,
  Package,
  ShoppingBag,
  UserSearch,
} from "lucide-react";

import { Link } from "@/lib/i18n/navigation";
import { PremiumActionDeck } from "@/components/ui/premium-action-card";
import { createClient } from "@/lib/supabase/server";
import {
  getServiceRequestsSeenAt,
  listDiscoverableOfferings,
  listOutgoingRequests,
  listIncomingRequests,
} from "@/lib/marketplace/service-requests";
import {
  filterByCategory,
  normalizeDiscoveryCategory,
  normalizeDiscoveryCountry,
  incomingServiceUpdatesSince,
  outgoingServiceResponsesSince,
} from "@/lib/marketplace/service-requests-shared";
import { listOwnServiceOfferings } from "@/lib/services/service-offerings";
import { resolveEmployerCompanyContext } from "@/lib/company/employer-company-context";
import { getWorkspaceContext } from "@/lib/company/active-organization";
import { PERSONAL_WORKSPACE_ID } from "@/lib/company/organization-switch";
import { supportsServiceRequestProposals } from "@/lib/commercial/commercial";
import {
  MarketplaceLoopSection,
  type MarketplaceLabels,
} from "@/components/app/marketplace-loop-section";
import { MarkServiceRequestsSeen } from "@/components/app/mark-service-requests-seen";
import { PageTitle } from "@/components/app/premium/page-title";
import { CollaborationChecksNote } from "@/components/app/collaboration-checks-note";
import { dashboardPageMetadata } from "@/lib/navigation/dashboard-metadata";

// The document title names this page (WCAG 2.4.2) — lib/navigation/dashboard-metadata.ts.
export const generateMetadata = dashboardPageMetadata("/dashboard/service-requests");


/**
 * Service requests — P0 marketplace request loop (Phase 1). Authenticated
 * surface: a buyer discovers active service offerings and requests one; sees
 * their outgoing request status; and (as a provider) responds to incoming
 * requests for their own offerings. RLS scopes every row to the caller.
 *
 * NOTE: this is the service-offering request loop, NOT the doctrine-killed
 * job-matching "discover" browse (see matching-ui-neutralized.test.ts). It lives
 * at /dashboard/service-requests and never reintroduces the removed matching UI.
 *
 * Honest degradation: until the owner applies the service_offering_requests
 * migration, the actions return `needs-migration` and the section shows a calm
 * "not available yet" state — never an error, never a fake offering/request.
 */
export default async function ServiceRequestsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  /** Discovery filter (G-E1): `?country=LT&category=buhalterija` — plain GET
   *  params so the URL is the truth and the filter survives a reload. */
  searchParams?: Promise<{ country?: string; category?: string; view?: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user)
    redirect(`/${locale}/auth/login?next=/${locale}/dashboard/service-requests`);

  const sp = (await searchParams) ?? {};
  const country = normalizeDiscoveryCountry(sp.country);
  const category = normalizeDiscoveryCategory(sp.category);
  const incomingOnly = sp.view === "incoming-pending";
  const responsesOnly = sp.view === "responses";
  const updatesOnly = sp.view === "updates";
  // What the other side did since my last visit, on either list. One visit
  // marks both lists as seen, so news on the second list is shown with it.
  const newsOnly = responsesOnly || updatesOnly;
  const focused = incomingOnly || newsOnly;

  const t = await getTranslations("marketplace");
  const tNotice = focused ? await getTranslations("auth.notifications.types") : null;
  const tDoors = await getTranslations("organizationDoors");
  // The caller's OWN offerings are read alongside the loop (RLS-scoped, own
  // rows only) so the provider inbox's empty state can tell the truth: no
  // active service → no request can arrive; N active → nobody asked yet.
  const [disc, out, inc, own, employer, seenAt] = await Promise.all([
    listDiscoverableOfferings({ country }),
    listOutgoingRequests(),
    listIncomingRequests(),
    listOwnServiceOfferings(),
    resolveEmployerCompanyContext(),
    newsOnly ? getServiceRequestsSeenAt() : null,
  ]);
  let proposalCta: string | null = null;
  if (!focused && inc.kind === "ok" && inc.rows.some((request) => request.status === "accepted")) {
    const workspace = await getWorkspaceContext();
    if (workspace.activeWorkspaceId === PERSONAL_WORKSPACE_ID && await supportsServiceRequestProposals(supabase)) {
      const commercial = await getTranslations("commercial");
      proposalCta = commercial("proposalsTitle");
    }
  }
  const isCompany = employer.kind === "ok";
  const needsMigration =
    (!focused && (disc.kind === "needs-migration" || disc.kind === "unavailable")) ||
    (!incomingOnly && out.kind === "needs-migration") ||
    inc.kind === "needs-migration";
  const readFailed = (!incomingOnly && out.kind === "error") || inc.kind === "error";
  const outgoing =
    out.kind !== "ok" ? [] : newsOnly ? outgoingServiceResponsesSince(out.rows, seenAt) : out.rows;
  const incoming =
    inc.kind !== "ok" ? []
    : newsOnly ? incomingServiceUpdatesSince(inc.rows, seenAt)
    : incomingOnly ? inc.rows.filter((row) => row.status === "sent")
    : inc.rows;
  const view =
    incomingOnly ? "incoming"
    : !newsOnly ? "all"
    : outgoing.length > 0 && incoming.length > 0 ? "both"
    : incoming.length > 0 || (updatesOnly && outgoing.length === 0) ? "incoming"
    : "outgoing";
  const ownActive =
    own.kind === "ok" ? own.rows.filter((r) => r.status === "active").length : 0;
  const discoverable = filterByCategory(disc.kind === "ok" ? disc.rows : [], category);
  const filter = {
    country: country ?? "",
    category: category ?? "",
    active: country !== null || category !== null,
  };
  // ONE "manage the services you offer" link on the page (owner P0 2026-11-24,
  // decision 0032): the empty discover list carries it when it shows; else the
  // empty incoming list when you have no active service; else the quiet line.
  const discoverCarriesServicesLink = discoverable.length === 0 && !filter.active;
  const incomingCarriesServicesLink = !focused && !discoverCarriesServicesLink && ownActive === 0 &&
    inc.kind === "ok" && inc.rows.length === 0;

  const labels: MarketplaceLabels = {
    notAvailable: t("notAvailable"),
    discoverHeading: t("discoverHeading"),
    discoverEmpty: t("discoverEmpty"),
    request: t("request"),
    requested: t("requested"),
    partnershipBadge: t("partnershipBadge"),
    partnershipRequest: t("partnershipRequest"),
    requestMessagePlaceholder: t("requestMessagePlaceholder"),
    requestProfileNote: t("requestProfileNote"),
    remoteBadge: t("remoteBadge"),
    outgoingHeading: newsOnly && tNotice ? tNotice("service_request_responses") : t("outgoingHeading"),
    outgoingEmpty: newsOnly ? "0" : t("outgoingEmpty"),
    incomingHeading: tNotice
      ? tNotice(newsOnly ? "service_request_updates" : "incoming_service_requests")
      : t("incomingHeading"),
    incomingEmpty: focused ? "0" : t("incomingEmpty"),
    // Reuses the existing linkToServices affordance inside the empty state
    // (audit finding F-E2) — no new copy key needed.
    discoverEmptyCta: t("linkToServices"),
    discoverEmptyWhy: t("discoverEmptyWhy"),
    discoverEmptyNext: t("discoverEmptyNext"),
    discoverFilteredEmpty: t("discoverFilteredEmpty"),
    discoverFilteredEmptyCta: t("filterClear"),
    outgoingEmptyWhy: t("outgoingEmptyWhy"),
    incomingEmptyWhy:
      ownActive === 0
        ? t("incomingEmptyNoActive")
        : t("incomingEmptyHasActive", { count: ownActive }),
    incomingEmptyCta: incomingCarriesServicesLink ? t("linkToServices") : null,
    filterCountry: t("filterCountry"),
    filterCategory: t("filterCategory"),
    filterApply: t("filterApply"),
    filterClear: t("filterClear"),
    responseNoteLabel: t("responseNoteLabel"),
    responseNotePlaceholder: t("responseNotePlaceholder"),
    accept: t("accept"),
    decline: t("decline"),
    withdraw: t("withdraw"),
    messageCta: t("messageCta"),
    experienceCta: t("experienceCta"),
    acceptedNextNotYet: t("acceptedNextNotYet"),
    outcome: {
      buyer: t("outcome.buyer"),
      provider: t("outcome.provider"),
      cancelled: t("outcome.cancelled"),
      completed: t("outcome.completed"),
      cancelledBy: t("outcome.cancelledBy"),
      completedBy: t("outcome.completedBy"),
      problemBy: t("outcome.problemBy"),
      complete: t("outcome.complete"),
      completeConfirm: t("outcome.completeConfirm"),
      cancel: t("outcome.cancel"),
      cancelReason: t("outcome.cancelReason"),
      problem: t("outcome.problem"),
      problemReason: t("outcome.problemReason"),
      close: t("outcome.close"),
      changed: t("outcome.changed"),
    },
    proposalCta,
    errorGeneric: t("errorGeneric"),
    duplicate: t("duplicate"),
    requesterMessage: t("requesterMessage"),
    providerNote: t("providerNote"),
    responded: t("responded"),
    requestedBy: t("requestedBy"),
    requesterFallback: t("requesterFallback"),
    // Repeat action (Capability G, PR 6b): re-request a concluded outgoing
    // request — a NEW request via the same RPC, previous message prefilled.
    requestAgain: t("requestAgain"),
    requestAgainNote: t("requestAgainNote"),
    cancel: t("cancel"),
    offeringInactive: t("offeringInactive"),
    status: {
      sent: t("status.sent"),
      accepted: t("status.accepted"),
      declined: t("status.declined"),
      withdrawn: t("status.withdrawn"),
    },
  };

  return (
    <div className="flex flex-col gap-4" data-testid="service-requests-page">
      {/* The marketplace is one of the organization's doors: the strip stays
          in view here too (carousel spec N7a). Nothing renders outside an
          organization context. */}
      {!focused && <OrganizationDoorsServer ariaLabel={tDoors("label")} />}
      <TelemetryView
        event={FUNNEL_EVENTS.marketplaceOrOpportunitiesViewed}
        metadata={{ surface: "service_requests" }}
      />
      {/* Visiting the loop marks it seen → clears the dashboard "new" markers. */}
      {!incomingOnly && out.kind === "ok" && inc.kind === "ok" && <MarkServiceRequestsSeen />}
      <header className="flex flex-col gap-1">
        <PageTitle>{t("pageTitle")}</PageTitle>
        <p className="text-sm leading-relaxed text-text-secondary">{t("pageLead")}</p>
      </header>
      {/* Mutual, neutral pre-agreement recommendation — advice to both
          parties, never a gate (decision 0021 extension, 2026-10-24). */}
      {!focused && <CollaborationChecksNote context={{ dealKind: "service" }} testId="service-requests-collaboration-checks" />}
      {readFailed ? (
        <p role="alert" className="text-sm text-state-warning" data-testid="service-requests-read-failed">
          {t("loopReadFailed")}
        </p>
      ) : null}
      {(!focused || !readFailed) && <MarketplaceLoopSection
        discoverable={discoverable}
        outgoing={outgoing}
        incoming={incoming}
        needsMigration={needsMigration}
        labels={labels}
        filter={filter}
        view={view}
      />}
      {/* Cross-link to the other half of the loop — manage / activate the
          services that make you discoverable here. Quiet, secondary affordance. */}
      {!focused && !discoverCarriesServicesLink && !incomingCarriesServicesLink ? (
        <Link
          href={"/dashboard/services" as "/dashboard"}
          data-testid="requests-to-services-link"
          className="inline-flex w-fit items-center gap-1.5 text-xs font-medium text-text-muted transition-colors hover:text-brand-blue"
        >
          {t("linkToServices")}
          <ArrowRight className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
        </Link>
      ) : null}

      {/* Marketplace connections (§8.4): a request is not a dead end — it links
          onward to matching (find the right people), planning (bookings live
          there; NO automatic accepted-request → booking bridge exists, so the
          copy must never claim one — concept cleanup PR7), map (where), and
          the diary (completed work as fact). Reuses existing canonical routes;
          navigation only, no fake data. */}
      {!focused && <MarketplaceConnections t={t} isCompany={isCompany} />}
    </div>
  );
}

/** Compact, mobile-first bridge from the request loop to the rest of the system
 *  (matching / planning / map / diary). Existing routes only — no duplicates. */
function MarketplaceConnections({
  t,
  isCompany,
}: {
  t: Awaited<ReturnType<typeof getTranslations>>;
  /** Acting for a company workspace. `/dashboard/opportunities` is the
   *  WORKER's board — a company is redirected away from it with a "no
   *  personal space" notice (walked 2026-10-01), so a company's matching
   *  door is its own candidate search, and its diary slot is the needs
   *  it publishes. */
  isCompany: boolean;
}) {
  const links = [
    isCompany
      ? {
          key: "matching",
          icon: UserSearch,
          href: "/dashboard/company/scouting",
          label: t("connections.scouting"),
          note: t("connections.scoutingNote"),
        }
      : {
          key: "matching",
          icon: Briefcase,
          href: "/dashboard/opportunities",
          label: t("connections.matching"),
          note: t("connections.matchingNote"),
        },
    {
      key: "listings",
      icon: Package,
      href: "/dashboard/listings",
      label: t("connections.listings"),
      note: t("connections.listingsNote"),
    },
    {
      key: "calendar",
      icon: CalendarDays,
      href: "/dashboard/bookings",
      label: t("connections.calendar"),
      note: t("connections.calendarNote"),
    },
    {
      key: "map",
      icon: MapPin,
      href: "/dashboard/market-map",
      label: t("connections.map"),
      note: t("connections.mapNote"),
    },
    isCompany
      ? {
          key: "needs",
          icon: ClipboardList,
          href: "/dashboard/company/needs",
          label: t("connections.needs"),
          note: t("connections.needsNote"),
        }
      : {
          key: "diary",
          icon: NotebookPen,
          href: "/dashboard/journal",
          label: t("connections.diary"),
          note: t("connections.diaryNote"),
        },
    // A person ordering services can keep a customer record and their own
    // requests: the buyer lane of the Activity Setup Hub (it edits the record
    // once it exists). A company orders through its needs, above.
    ...(isCompany
      ? []
      : [
          {
            key: "buyer",
            icon: ShoppingBag,
            href: "/dashboard/start/buyer",
            label: t("connections.buyer"),
            note: t("connections.buyerNote"),
          },
        ]),
  ];
  return (
    <section
      className="flex flex-col gap-2 rounded-md border border-ink-600 bg-ink-800/30 p-4"
      data-testid="marketplace-connections"
    >
      <span className="font-mono text-meta uppercase tracking-label text-text-muted">
        {t("connections.title")}
      </span>
      <p className="text-xs text-text-secondary">{t("connections.intro")}</p>
      {/* The ONE action-choice tile (owner 2026-11-03: no second card system). */}
      <PremiumActionDeck
        ariaLabel={t("connections.title")}
        layout="list"
        items={links.map((l) => ({
          key: l.key,
          href: l.href,
          icon: l.icon,
          label: l.label,
          hint: l.note,
          hintAlways: true,
          testId: `marketplace-connection-${l.key}`,
        }))}
      />
    </section>
  );
}
