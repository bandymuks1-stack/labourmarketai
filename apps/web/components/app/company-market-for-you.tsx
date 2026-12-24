import { getTranslations } from "next-intl/server";
import { ArrowRight, Briefcase, Handshake, Store } from "lucide-react";

import { Link } from "@/lib/i18n/navigation";
import type { EmployerCompanyContext } from "@/lib/company/employer-company-context";
import { projectOrganizationAuthority } from "@/lib/company/organization-authority";
import type { HomeReadbackSlice } from "@/lib/company/company-home-field-model";
import { listOfferableDemand, offerNegotiationAvailable } from "@/lib/company/team-offer";
import { listDiscoverableOfferings } from "@/lib/marketplace/service-requests";
import type { OfferableDemand } from "@/lib/market/team-offer-model";
import type { DiscoverableOfferingRow } from "@/lib/marketplace/service-requests-shared";
import {
  nearCountries,
  offerOnNeedHref,
  openNeedsBoardHref,
  requestOfferingHref,
  selectOrdersToTake,
  selectPartnerOfferings,
  type ReadState,
} from "@/lib/company/company-market-for-you-model";

/**
 * THE MARKET FOR YOU — the company home's outward half (owner priority
 * 2026-12-14). Inside the organisation the home field already says what is
 * happening; this section says what LabourMarket.ai brings in from outside,
 * each row with its ONE next step on the canonical surface:
 *
 *   orders we could take → "Offer our company" opens the existing offer form
 *                          on the "What we offer" page with THAT need chosen
 *                          (the organisation's own offer is the confirmation
 *                          the database records — nothing is sent from here);
 *   partners who offer   → "Request" opens the existing service-request
 *                          surface anchored on that offering.
 *
 * Real reads only (the same ones those pages make); a failed read says it
 * could not be read, never "nothing"; an empty market says what is true and
 * offers the step that makes the company findable. No client is named: an
 * open need carries WHAT is needed, never whose it is.
 */

const ACTION_LINK =
  "inline-flex min-h-11 items-center gap-1.5 rounded-control border border-ink-500 bg-ink-800/40 px-3 py-2 text-xs font-medium text-text-primary transition-colors hover:border-brand-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan";
const PRIMARY_LINK =
  "inline-flex min-h-11 items-center gap-1.5 rounded-control border border-brand-blue/50 bg-brand-blue/10 px-3 py-2 text-xs font-semibold text-brand-blue transition-colors hover:border-brand-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan";

export interface CompanyMarketData {
  readonly organizationId: string;
  readonly orders: ReadState<OfferableDemand>;
  readonly partners: ReadState<DiscoverableOfferingRow>;
}

/**
 * The two market reads, started by the page beside its other reads (so the
 * home gains no sequential wave) and awaited inside this section's boundary. The orders read is the one the
 * "What we offer" page's form makes (`listOfferableDemand`), with its own
 * readiness probe run alongside, and only for a person that page lets offer
 * the organisation (`projectOrganizationAuthority(...).canManageInvitations`;
 * the database re-checks on the offer itself).
 */
export async function loadCompanyMarket(context: EmployerCompanyContext): Promise<CompanyMarketData | null> {
  if (context.kind !== "ok") return null;
  const organizationId = context.organizationId;
  const canOffer = projectOrganizationAuthority({
    role: context.role,
    isCreator: context.isCreator,
    invitationDelegate: context.invitationDelegate,
  }).canManageInvitations;
  const [ready, demands, offerings] = await Promise.all([
    canOffer ? offerNegotiationAvailable().catch(() => false) : null,
    canOffer ? listOfferableDemand(organizationId).catch(() => ({ status: "unavailable" as const })) : null,
    listDiscoverableOfferings().catch(() => ({ kind: "unavailable" as const })),
  ]);
  const orders: ReadState<OfferableDemand> =
    demands === null
      ? { kind: "hidden" }
      : ready && demands.status === "ok"
        ? { kind: "ok", rows: demands.rows }
        : { kind: "unreadable" };
  const partners: ReadState<DiscoverableOfferingRow> =
    offerings.kind === "ok"
      ? { kind: "ok", rows: offerings.rows }
      : offerings.kind === "not-authed"
        ? { kind: "hidden" }
        : { kind: "unreadable" };
  return { organizationId, orders, partners };
}

export async function CompanyMarketForYou({
  market: marketRead,
  companyCountry,
  needs: needsRead,
}: {
  /** `loadCompanyMarket`'s answer (null = no organisation: not shown). */
  readonly market: CompanyMarketData | null | Promise<CompanyMarketData | null>;
  readonly companyCountry: string | null;
  /** The organisation's own needs (the home's one read) — only their countries are used. */
  readonly needs: HomeReadbackSlice | Promise<HomeReadbackSlice>;
}) {
  const [market, needs] = await Promise.all([marketRead, needsRead]);
  if (!market) return null;
  const { organizationId, orders, partners } = market;
  if (orders.kind === "hidden" && partners.kind === "hidden") return null;
  const needCountries = needs.kind === "ok" ? needs.rows.map((r) => r.country) : [];
  const [t, tProf, tStart] = await Promise.all([
    getTranslations("companyMarketForYou"),
    getTranslations("professions"),
    getTranslations("opportunities.urgency"),
  ]);

  const near = nearCountries(companyCountry, needCountries);
  // A catalogue slug reads as its name; anything else is shown as written.
  const roleLabel = (slug: string | null) =>
    slug ? (tProf.has(slug as never) ? tProf(slug as never) : slug) : t("orders.anyRole");
  const startLabel = (v: string) => (tStart.has(v as never) ? tStart(v as never) : v);

  return (
    <section
      aria-labelledby="company-market-title"
      data-testid="company-market-for-you"
      className="flex flex-col gap-3"
    >
      <div className="flex flex-col gap-1">
        <h2 id="company-market-title" className="font-display text-lg font-semibold tracking-tightest text-text-primary">
          {t("title")}
        </h2>
        <p className="max-w-prose text-sm text-text-secondary">{t("lead")}</p>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {orders.kind !== "hidden" ? (
          <section
            aria-labelledby="company-market-orders-title"
            data-testid="company-market-orders"
            className="flex min-w-0 flex-col gap-2 rounded-card border border-ink-600 bg-ink-800/40 p-3"
          >
            <h3 id="company-market-orders-title" className="inline-flex items-center gap-1.5 font-display text-sm font-semibold text-text-primary">
              <Briefcase className="h-4 w-4 text-brand-cyan" aria-hidden />
              {t("orders.heading")}
            </h3>
            {orders.kind === "unreadable" ? (
              <p className="text-sm text-text-muted" data-testid="company-market-orders-unreadable">{t("orders.unreadable")}</p>
            ) : (() => {
              const sel = selectOrdersToTake(orders.rows, near);
              return (
                <>
                  <p className="text-sm text-text-secondary" data-testid="company-market-orders-summary">
                    {sel.open === 0 ? t("orders.empty") : t("orders.summary", { count: sel.open })}
                    {sel.offered > 0 ? ` ${t("orders.offered", { count: sel.offered })}` : ""}
                  </p>
                  {sel.shown.length > 0 ? (
                    <ul className="flex flex-col gap-1">
                      {sel.shown.map((d) => (
                        <li
                          key={d.requestId}
                          className="relative flex flex-col gap-1 rounded-control border-l-4 border-l-brand-cyan bg-ink-900/40 px-2.5 py-1.5"
                          data-testid="company-market-order"
                        >
                          <span className="min-w-0 break-words text-sm font-medium text-text-primary">{roleLabel(d.roleText)}</span>
                          <span className="font-mono text-meta text-text-muted">
                            {[
                              d.country,
                              d.teamSize ? t("orders.people", { count: d.teamSize }) : null,
                              d.startPeriod ? startLabel(d.startPeriod) : null,
                              d.duration,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                          <Link
                            href={offerOnNeedHref(d.requestId, organizationId) as "/dashboard"}
                            className={`${PRIMARY_LINK} w-fit after:absolute after:inset-0 after:content-['']`}
                            data-testid="company-market-order-offer"
                          >
                            {t("orders.offer")}
                            <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                          </Link>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {/* With open orders this is the organization's board (bound to
                      it); with none it is the person's own "publish an offer". */}
                  <Link
                    href={(sel.open === 0 ? "/dashboard/services" : openNeedsBoardHref(organizationId)) as "/dashboard"}
                    className={`${ACTION_LINK} mt-auto w-fit`}
                    data-testid="company-market-orders-all"
                  >
                    <Store className="h-3.5 w-3.5" aria-hidden />
                    {sel.open === 0 ? t("orders.publishOffer") : t("orders.all")}
                  </Link>
                </>
              );
            })()}
          </section>
        ) : null}

        {partners.kind !== "hidden" ? (
          <section
            aria-labelledby="company-market-partners-title"
            data-testid="company-market-partners"
            className="flex min-w-0 flex-col gap-2 rounded-card border border-ink-600 bg-ink-800/40 p-3"
          >
            <h3 id="company-market-partners-title" className="inline-flex items-center gap-1.5 font-display text-sm font-semibold text-text-primary">
              <Handshake className="h-4 w-4 text-brand-blue" aria-hidden />
              {t("partners.heading")}
            </h3>
            {partners.kind === "unreadable" ? (
              <p className="text-sm text-text-muted" data-testid="company-market-partners-unreadable">{t("partners.unreadable")}</p>
            ) : (() => {
              const sel = selectPartnerOfferings(partners.rows, near);
              return (
                <>
                  <p className="text-sm text-text-secondary" data-testid="company-market-partners-summary">
                    {sel.total === 0 ? t("partners.empty") : t("partners.summary", { count: sel.total })}
                  </p>
                  {sel.shown.length > 0 ? (
                    <ul className="flex flex-col gap-1">
                      {sel.shown.map((o) => (
                        <li
                          key={o.id}
                          className="relative flex flex-col gap-1 rounded-control border-l-4 border-l-brand-blue bg-ink-900/40 px-2.5 py-1.5"
                          data-testid="company-market-partner"
                        >
                          <span className="min-w-0 break-words text-sm font-medium text-text-primary">{o.title}</span>
                          <span className="font-mono text-meta text-text-muted">
                            {[o.locationCountry, o.remote ? t("partners.remote") : null].filter(Boolean).join(" · ") ||
                              t("partners.anyPlace")}
                          </span>
                          <Link
                            href={requestOfferingHref(o.id) as "/dashboard"}
                            className={`${PRIMARY_LINK} w-fit after:absolute after:inset-0 after:content-['']`}
                            data-testid="company-market-partner-request"
                          >
                            {t("partners.request")}
                            <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                          </Link>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  <Link
                    href={"/dashboard/service-requests" as "/dashboard"}
                    className={`${ACTION_LINK} mt-auto w-fit`}
                    data-testid="company-market-partners-all"
                  >
                    {t("partners.all")}
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                  </Link>
                </>
              );
            })()}
          </section>
        ) : null}
      </div>
    </section>
  );
}
