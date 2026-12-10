import "server-only";

import { getTranslations } from "next-intl/server";

import type { OfferPlacementTerm, OfferPlacementTermLabels } from "@/components/app/offer-placement-term-box";
import { formatPlacementFee, readPlacementTermsForOffers, type PlacementTerm } from "@/lib/agency/placement-terms";

/**
 * THE AGENCY'S PLACEMENT TERM AS THE EMPLOYER READS IT, one wording for every
 * place where an agency's candidate can be accepted (scouting, the pending
 * list, the notice, an open need). The amount is the agency's own.
 */
export type OfferTermView = { readonly term: OfferPlacementTerm; readonly labels: OfferPlacementTermLabels };
type ViewFacts = Pick<
  PlacementTerm,
  "id" | "feeAmount" | "currency" | "conditionText" | "conditionLanguage" | "termsUrl"
>;

export async function placementTermView(term: ViewFacts, agencyName: string, locale: string): Promise<OfferTermView> {
  const t = await getTranslations({ locale, namespace: "scoutingAgencyOffers" });
  return {
    term: {
      id: term.id,
      feeLine: t("placementTerm.feeLine", { fee: formatPlacementFee(term, locale) }),
      conditionText: term.conditionText,
      conditionLanguage: term.conditionLanguage,
      termsUrl: term.termsUrl,
    },
    labels: {
      title: t("placementTerm.title", { agency: agencyName }),
      conditionLabel: t("placementTerm.conditionLabel"),
      termsLink: t("placementTerm.termsLink"),
      termsPending: t("placementTerm.termsPending"),
      onlyOnPlacement: t("placementTerm.onlyOnPlacement"),
      accept: t("placementTerm.accept"),
      mustAccept: t("placementTerm.mustAccept"),
      changed: t("placementTerm.changed"),
    },
  };
}

/** Offer id -> the term to show. Offers whose agency states no term are absent. */
export async function loadOfferTermViews(
  offers: readonly { readonly offerId: string; readonly agencyName: string | null }[],
  locale: string,
): Promise<ReadonlyMap<string, OfferTermView>> {
  const terms = await readPlacementTermsForOffers(offers.map((o) => o.offerId));
  const out = new Map<string, OfferTermView>();
  if (terms.kind !== "ok") return out;
  const listed = new Map(offers.map((o) => [o.offerId, o.agencyName] as const));
  for (const [offerId, term] of terms.byOffer) {
    // A partner agency's candidate carries the LEAD agency's term: name whose it is.
    const agency = terms.agencyNameByOffer.get(offerId) ?? listed.get(offerId) ?? "";
    out.set(offerId, await placementTermView(term, agency, locale));
  }
  return out;
}
