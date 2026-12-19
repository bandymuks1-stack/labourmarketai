import "server-only";

import { getTranslations } from "next-intl/server";

import type { VacancyInterestLabelBag } from "@/lib/marketplace/worker-opportunities-contract";

/**
 * The canonical `VacancyInterestButton` copy ("I want this job" on a public
 * ad), resolved from the ONE `opportunities.vacancyInterest.*` namespace —
 * the sibling of `resolveInterestLabels` for the platform-demand control.
 *
 * The opportunities board and the public job page each build this same bag
 * inline from the same keys. A surface that mounts the control through the
 * workspace (the Context Panel) takes it from here, so the action speaks the
 * words those two already speak and no surface words it on its own.
 *
 * The ineligibility codes are the stable codes the handoff rule returns; a
 * code without its own sentence falls back to the plain "interest recorded"
 * line, exactly as the board and the job page fall back.
 */
export const VACANCY_INTEREST_INELIGIBLE_CODES = [
  "worker_not_matchable",
  "not_public_vacancy",
  "vacancy_not_live",
  "interest_not_active",
  "employer_not_identifiable",
  "publication_date_unusable",
] as const;

export async function resolveVacancyInterestLabels(): Promise<VacancyInterestLabelBag> {
  const t = await getTranslations("opportunities.vacancyInterest");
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
