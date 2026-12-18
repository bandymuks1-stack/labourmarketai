import { getLocale, getTranslations } from "next-intl/server";

import { OfferDecisionButtons, type OfferDecisionLabels } from "@/components/app/offer-decision-buttons";
import { PageBack } from "@/components/app/premium/page-back";
import { PageTitle } from "@/components/app/premium/page-title";
import { TeamOffersReceived } from "@/components/app/team-offers-received";
import { Card } from "@/components/ui/Card";
import { Notice } from "@/components/ui/Notice";
import { readPendingCandidateOffers } from "@/lib/agency/bridge-read";
import { loadOfferTermViews } from "@/lib/agency/placement-term-view";
import { readPendingTeamOffers } from "@/lib/company/team-offer";
import { resolveDemandTitle } from "@/lib/demand/sanitize-demand-title";
import { anonymizedToken } from "@/lib/scouting/scout-safe-view";
import { anonymizedWorkerLabel } from "@/lib/visibility/worker-profile-visibility";

export function offerDecisionLabels(t: (key: `decision.${keyof OfferDecisionLabels}`) => string): OfferDecisionLabels {
  return {
    accept: t("decision.accept"),
    decline: t("decision.decline"),
    accepted: t("decision.accepted"),
    declined: t("decision.declined"),
    notReady: t("decision.notReady"),
    forbidden: t("decision.forbidden"),
    closed: t("decision.closed"),
    error: t("decision.error"),
    limitOpen: t("decision.limitOpen"),
    limitDaily: t("decision.limitDaily"),
    limitUnknown: t("decision.limitUnknown"),
    openBookings: t("decision.openBookings"),
  };
}

export async function PendingReceivedOffers({ kind }: { kind: "teams" | "candidates" }) {
  const [team, candidate, tNotice, tWaiting, tScouting, tNeed, tOffered] = await Promise.all([
    kind === "teams" ? readPendingTeamOffers() : null,
    kind === "candidates" ? readPendingCandidateOffers() : null,
    getTranslations("auth.notifications.types"),
    getTranslations("homeRegions.waiting"),
    getTranslations("scouting"),
    getTranslations("demandReadback"),
    kind === "candidates" ? getTranslations("scoutingAgencyOffers") : null,
  ]);
  const result = team ?? candidate;
  const demandTitleLabels = {
    hiringWorkers: tNeed("syntheticTitle.hiringWorkers"),
    agencyPartnership: tNeed("syntheticTitle.agencyPartnership"),
  };
  const title = (value: string) => resolveDemandTitle(value, demandTitleLabels) || tNeed("untitledInquiry");
  const labels = tOffered ? offerDecisionLabels(tOffered) : null;
  // The agency's placement term, shown before the employer decides.
  const offerTerms = candidate
    ? await loadOfferTermViews(candidate.groups.flatMap((g) => g.offers), await getLocale())
    : null;

  return (
    <div className="mx-auto flex w-full max-w-content flex-col gap-4" data-testid={`scouting-pending-offers-${kind}`}>
      <header className="flex flex-col gap-2">
        <PageBack href="/dashboard/company/scouting" prefetch={false}>{tScouting("title")}</PageBack>
        <PageTitle>{tNotice(kind === "teams" ? "open_team_offers" : "open_candidate_offers")}</PageTitle>
      </header>
      {result?.unreadable ? <Notice tone="warning">{tWaiting("unknown")}</Notice> : null}
      {result && !result.unreadable && result.groups.length === 0 ? <Notice>{tWaiting("clear")}</Notice> : null}
      {team?.groups.map(({ demand, offers }) => (
        <TeamOffersReceived
          key={demand.id}
          requestId={demand.id}
          demandTitle={title(demand.title)}
          offers={offers.map((offer) => ({ offer, match: null }))}
          projects={[]}
          needOpen
        />
      ))}
      {tOffered && labels && candidate?.groups.map(({ demand, offers }) => (
        <section key={demand.id} aria-labelledby={`pending-offer-need-${demand.id}`} className="flex flex-col gap-3">
          <h2 id={`pending-offer-need-${demand.id}`} className="font-display text-base font-semibold text-text-primary">
            {title(demand.title)}
          </h2>
          <ul className="flex flex-col gap-3">
            {offers.map((offer) => (
              <li key={offer.offerId} data-testid={`scout-offered-${offer.offerId}`} data-offer-id={offer.offerId}>
                <Card compact className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full border border-brand-blue/40 bg-brand-blue/10 px-2 py-0.5 font-mono text-meta uppercase tracking-label text-brand-blue">
                      {anonymizedToken(anonymizedWorkerLabel(offer.workerId ?? offer.offerId))}
                    </span>
                    <span className="text-xs text-text-muted">{tOffered("via")}: {offer.agencyName}</span>
                    {offer.note ? <p className="w-full break-words text-xs text-text-secondary">{offer.note}</p> : null}
                  </div>
                  <OfferDecisionButtons
                    offerId={offer.offerId}
                    labels={labels}
                    placementTerm={offerTerms?.get(offer.offerId)?.term ?? null}
                    termLabels={offerTerms?.get(offer.offerId)?.labels}
                  />
                </Card>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
