import { getLocale, getTranslations } from "next-intl/server";

import { OfferDecisionButtons } from "@/components/app/offer-decision-buttons";
import { PageBack } from "@/components/app/premium/page-back";
import { PageTitle } from "@/components/app/premium/page-title";
import { OfferProgressPanel } from "@/components/app/offer-progress-panel";
import { TeamOfferTerms } from "@/components/app/team-offer-terms";
import { TeamOffersReceived } from "@/components/app/team-offers-received";
import { Card } from "@/components/ui/Card";
import { Notice } from "@/components/ui/Notice";
import { Link } from "@/lib/i18n/navigation";
import { StatusChip } from "@/components/app/status-chip";
import { loadOfferTermViews } from "@/lib/agency/placement-term-view";
import type { EmployerCompanyContext } from "@/lib/company/employer-company-context";
import {
  offerNoticeId, offerNoticeKind, readReceivedOfferNotice,
  readSentCandidateOfferNotice, readSentTeamOfferNotice,
} from "@/lib/company/offer-notice-read";
import { resolveDemandTitle } from "@/lib/demand/sanitize-demand-title";
import { listManagedProjects } from "@/lib/projects/projects";
import { linkedWorkspaceNotice } from "@/lib/navigation/linked-workspace-notice";
import { anonymizedToken } from "@/lib/scouting/scout-safe-view";
import { anonymizedWorkerLabel } from "@/lib/visibility/worker-profile-visibility";
import { offerDecisionLabels } from "./scouting/pending-received-offers";

async function demandTitle(value: string) {
  const t = await getTranslations("demandReadback");
  return resolveDemandTitle(value, {
    hiringWorkers: t("syntheticTitle.hiringWorkers"),
    agencyPartnership: t("syntheticTitle.agencyPartnership"),
  }) || t("untitledInquiry");
}

export async function OfferNoticePanel({
  employer, surface, rawKind, rawOfferId, rawRequestId, rawOrganizationId, backLabel,
}: {
  employer: EmployerCompanyContext | null;
  surface: "scouting" | "people" | "partners";
  rawKind: unknown;
  rawOfferId: unknown;
  rawRequestId?: unknown;
  /** `?org=`: the organization the notice was sent for (workspace-href.ts). */
  rawOrganizationId?: unknown;
  backLabel: string;
}) {
  const offerId = offerNoticeId(rawOfferId);
  const requestId = offerNoticeId(rawRequestId);
  const kind = offerNoticeKind(rawKind);
  const [tTeam, tCandidate, tAgency] = await Promise.all([
    getTranslations("teamDemandOffer"),
    getTranslations("scoutingAgencyOffers"),
    surface === "partners" ? getTranslations("agencyBridge") : null,
  ]);
  const title = surface === "people" ? tTeam("sent.heading")
    : tAgency ? tAgency("progressHeading")
    : kind === "team" ? tTeam("received.title")
    : kind === "candidate" ? tCandidate("title") : backLabel;

  const result = offerId && employer?.kind === "ok"
    ? surface === "scouting" && kind && (requestId || kind === "candidate")
      ? await readReceivedOfferNotice(employer, kind, requestId, offerId)
      : surface === "people" && kind === "team"
        ? await readSentTeamOfferNotice(employer, offerId)
        : surface === "partners" && kind === "candidate"
          ? await readSentCandidateOfferNotice(employer, offerId)
          : null
    : null;

  let content;
  if ((result?.kind === "team" || result?.kind === "candidate") && offerId) {
    const name = await demandTitle(result.title);
    if (result.kind === "team" && requestId) {
      const projects = result.offer.status === "accepted" && result.offer.offerKind === "team"
        ? (await listManagedProjects()).filter((project) => project.status !== "completed")
        : [];
      content = <TeamOffersReceived requestId={requestId} demandTitle={name}
        offers={[{ offer: result.offer, match: null }]} projects={projects} needOpen={result.needOpen} workCountry={result.country} linkNeed />;
    }
    if (result.kind === "candidate") {
      const { offer } = result;
      const decides = offer.offerStatus === "offered" && result.needOpen;
      // The agency's placement term, shown before the employer decides.
      const termView = decides
        ? (await loadOfferTermViews([{ offerId, agencyName: offer.agencyName }], await getLocale())).get(offerId)
        : undefined;
      content = (
        <section data-testid="scouting-agency-offers">
          <Card compact className="flex flex-col gap-3" data-offer-id={offerId}>
            <h2 className="text-base font-semibold text-text-primary">
              {requestId ? (
                <Link
                  href={`/dashboard/company/scouting?request=${requestId}` as "/dashboard"}
                  prefetch={false}
                  className="inline-flex min-h-11 min-w-0 items-center break-words underline-offset-4 hover:text-brand-blue hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan"
                  data-testid="offer-notice-need"
                >
                  {name}
                </Link>
              ) : (
                name
              )}
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <span>{anonymizedToken(anonymizedWorkerLabel(offer.workerId ?? offer.offerId))}</span>
              <span className="text-xs text-text-muted">{tCandidate("via")}: {offer.agencyName}</span>
              <StatusChip variant="neutral" testid={`scout-offer-status-${offer.offerStatus}`}>
                {tCandidate(`status.${offer.offerStatus}`)}
              </StatusChip>
            </div>
            {offer.note ? <p className="break-words text-xs text-text-secondary">{offer.note}</p> : null}
            {decides ? (
              <OfferDecisionButtons
                offerId={offerId}
                labels={offerDecisionLabels(tCandidate)}
                placementTerm={termView?.term ?? null}
                termLabels={termView?.labels}
              />
            ) : null}
          </Card>
        </section>
      );
    }
  } else if (result?.kind === "sent-team" || result?.kind === "sent-candidate") {
    const summary = result.kind === "sent-team" ? result.summary : undefined;
    const label = result.kind === "sent-team" ? tTeam(`status.${result.status}`) : tCandidate(`status.${result.status}`);
    const row = (
      <Card compact className="flex flex-wrap items-center gap-3" data-testid="supplier-offer-notice-row" data-status={result.status}>
        {summary?.roleText ? <span className="text-sm font-semibold">{summary.roleText}</span> : null}
        {summary?.companyName && (result.status === "accepted" || result.status === "assigned") ? <span className="text-sm">{summary.companyName}</span> : null}
        <StatusChip variant="neutral">{label}</StatusChip>
      </Card>
    );
    // The notice is about the offer's terms or its next step: the supplier
    // reads and answers it here, on the same panels its offer list shows.
    content = result.kind === "sent-team" && offerId && (result.status === "offered" || result.status === "accepted") ? (
      <div className="flex flex-col gap-3">
        {row}
        <TeamOfferTerms offerId={offerId} offerStatus={result.status} workCountry={summary?.country ?? null} canAgree />
        <OfferProgressPanel offerId={offerId} side="supplier" />
      </div>
    ) : row;
  }
  // Not readable here, and the notice named ANOTHER of the person's
  // workspaces: the record lives there. Say so and offer that workspace,
  // never "not enabled" (audit 2026-12-04 P2).
  const elsewhere = content || result?.kind === "unavailable" ? null
    : await linkedWorkspaceNotice(rawOrganizationId, { testId: "offer-notice-workspace" });
  const unavailable = result?.kind === "unavailable" || (employer?.kind === "unavailable" && employer.reason === "error");
  const tWaiting = unavailable ? await getTranslations("homeRegions.waiting") : null;
  return (
    <div className="mx-auto flex w-full max-w-content flex-col gap-4" data-testid="offer-notice-target">
      <header className="flex flex-col gap-2">
        <PageBack href={`/dashboard/company/${surface}`} prefetch={false}>{backLabel}</PageBack>
        <PageTitle>{title}</PageTitle>
      </header>
      {content ?? elsewhere ?? <Notice tone="warning">{tWaiting ? tWaiting("unknown") : tTeam("refusal.needs_migration")}</Notice>}
    </div>
  );
}
