import "server-only";

import { getTranslations } from "next-intl/server";

import type { ReferralReviewLabels } from "@/components/app/referral-context-review";
import { WORKER_LANGUAGE_LEVELS } from "@/lib/worker/worker-languages-model";

/**
 * The review's words, resolved on the SERVER for every surface that shows it
 * (the invite page, the profile). One builder, so the two never drift. The
 * /invite tree ships no `network` messages to the client
 * (client-messages-allowlist), which is why the component takes strings.
 */
export async function loadReferralReviewLabels(): Promise<ReferralReviewLabels> {
  const [tReview, tLangs] = await Promise.all([
    getTranslations("network.referralReview"),
    getTranslations("workerLanguages"),
  ]);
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
    level: tLangs("level"),
    levels: WORKER_LANGUAGE_LEVELS.map((l) => ({
      value: l,
      label: l === "native" ? tLangs("levelNative") : l,
    })),
  };
}
