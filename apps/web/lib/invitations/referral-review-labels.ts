import "server-only";

import { getLocale, getTranslations } from "next-intl/server";

import type { ReferralReviewLabels } from "@/components/app/referral-context-review";
import { PROFESSION_SLUGS } from "@/lib/taxonomy/profession-skills";
import { WORKER_LANGUAGE_LEVELS } from "@/lib/worker/worker-languages-model";

/**
 * The review's words, resolved on the SERVER for every surface that shows it
 * (the invite page, the profile). One builder, so the two never drift. The
 * /invite tree ships no `network` messages to the client
 * (client-messages-allowlist), which is why the component takes strings.
 */
export async function loadReferralReviewLabels(): Promise<ReferralReviewLabels> {
  const [tReview, tLangs, tProfession, locale] = await Promise.all([
    getTranslations("network.referralReview"),
    getTranslations("workerLanguages"),
    getTranslations("professions"),
    getLocale(),
  ]);
  // The registry trades in the language on screen, for the correction chips
  // and for naming what a confirm writes (the same names onboarding shows).
  const collator = new Intl.Collator(locale);
  const professions = PROFESSION_SLUGS.filter((slug) => tProfession.has(slug))
    .map((slug) => ({ slug, label: tProfession(slug) }))
    .sort((a, b) => collator.compare(a.label, b.label));
  return {
    title: tReview("title", { source: "{source}" }),
    intro: tReview("intro"),
    groups: {
      professions: tReview("groups.professions"),
      sectors: tReview("groups.sectors"),
      skills: tReview("groups.skills"),
      languages: tReview("groups.languages"),
      destinations: tReview("groups.destinations"),
      freeText: tReview("groups.freeText"),
    },
    decisions: {
      accepted: tReview("decisions.accepted"),
      rejected: tReview("decisions.rejected"),
      corrected: tReview("decisions.corrected"),
    },
    accept: tReview("accept"),
    reject: tReview("reject"),
    correct: tReview("correct"),
    save: tReview("save"),
    cancel: tReview("cancel"),
    correctionPlaceholder: tReview("correctionPlaceholder"),
    failed: {
      not_enabled: tReview("failed.not_enabled"),
      error: tReview("failed.error"),
      profile: tReview("failed.profile"),
    },
    boundary: tReview("boundary"),
    toProfile: tReview("toProfile"),
    professions,
    level: tLangs("level"),
    levels: WORKER_LANGUAGE_LEVELS.map((l) => ({
      value: l,
      label: l === "native" ? tLangs("levelNative") : l,
    })),
  };
}
