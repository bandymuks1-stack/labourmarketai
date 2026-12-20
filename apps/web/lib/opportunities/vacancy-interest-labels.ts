import "server-only";

import { getTranslations } from "next-intl/server";

import type { CommercialIneligibilityCode } from "@/lib/commercial/handoff-rule";
import type { VacancyInterestLabelBag } from "@/lib/marketplace/worker-opportunities-contract";

/**
 * The canonical `VacancyInterestButton` copy ("I want this job" on a public
 * ad), resolved from the ONE `opportunities.vacancyInterest.*` namespace —
 * the sibling of `resolveInterestLabels` for the platform-demand control.
 *
 * ONE BAG FOR EVERY SURFACE that mounts the control: the opportunities board,
 * the public job page and the Context Panel all take it from here, so the
 * action speaks the same words everywhere and a new handoff code is worded
 * once, not once per surface.
 *
 * The ineligibility codes are the stable codes the handoff rule returns
 * (typed against it, so an unknown code does not compile); a code without its
 * own sentence falls back to the plain "interest recorded" line.
 */
export const VACANCY_INTEREST_INELIGIBLE_CODES = [
  "worker_not_matchable",
  "not_public_vacancy",
  "vacancy_not_live",
  "interest_not_active",
  "employer_not_identifiable",
  "publication_date_unusable",
] as const satisfies readonly CommercialIneligibilityCode[];

/**
 * @param locale The page's active locale, for a surface that resolves its
 *   copy for an explicit locale (the public job page). Omitted = the request
 *   locale, as every other workspace read does.
 */
export async function resolveVacancyInterestLabels(
  locale?: string,
): Promise<VacancyInterestLabelBag> {
  const t = locale
    ? await getTranslations({ locale, namespace: "opportunities.vacancyInterest" })
    : await getTranslations("opportunities.vacancyInterest");
  return {
    express: t("express"),
    sent: t("sent"),
    withdraw: t("withdraw"),
    consentLabel: t("consentLabel"),
    consentHint: t("consentHint"),
    handoffQueued: t("handoffQueued"),
    handoffQueuedConsentWithheld: t("handoffQueuedConsentWithheld"),
    handoffDelivered: t("handoffDelivered"),
    handoffClosed: t("handoffClosed"),
    handoffTooNew: t("handoffTooNew"),
    handoffIneligible: Object.fromEntries(
      VACANCY_INTEREST_INELIGIBLE_CODES.map((code) => [
        code,
        t.has(`ineligible.${code}`) ? (t(`ineligible.${code}` as never) as string) : t("sent"),
      ]),
    ),
    handoffPending: t("handoffPending"),
    scopeNote: t("scopeNote"),
    error: t("error"),
  };
}
