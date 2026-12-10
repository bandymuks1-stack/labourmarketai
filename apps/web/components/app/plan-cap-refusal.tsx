"use client";

import { useTranslations } from "next-intl";

import { PlanLimitLink } from "@/components/app/plan-limit-link";
import type { PlanCapRefusal as PlanCapRefusalData } from "@/lib/billing/plan-caps-core";

/**
 * THE ONE rendering of a plan-cap refusal (FN-7.15: users, people, projects).
 * The open-needs refusal's pattern: one plain sentence with the figure, said
 * once, then the link to the organization's plan (`PlanLimitLink`, a new tab,
 * so the half-written form stays as it was).
 *
 * The sentence always says that NOTHING already here was removed: an
 * organization above its plan's figure after a downgrade keeps everyone and
 * everything; only the NEW addition was refused.
 *
 * `audience="invitee"`: the person accepting an invitation cannot change the
 * inviting organization's plan, so they get the sentence for them and no link.
 */
export function PlanCapRefusal({
  refusal,
  workspaceId,
  testId,
  batch = false,
  audience = "organization",
}: {
  readonly refusal: Pick<PlanCapRefusalData, "cap" | "limit" | "used" | "next">;
  /** The organization that refused (its workspace id). */
  readonly workspaceId: string | null | undefined;
  readonly testId: string;
  /** People only: a whole list was refused (it does not fit), not one person. */
  readonly batch?: boolean;
  readonly audience?: "organization" | "invitee";
}) {
  const t = useTranslations("planCaps");
  const values = { limit: refusal.limit, used: refusal.used };
  const text =
    audience === "invitee"
      ? t("usersAcceptReached", values)
      : refusal.cap === "organization_users"
        ? t("usersReached", values)
        : refusal.cap === "organization_people"
          ? batch
            ? t("peopleBatchReached", values)
            : t("peopleReached", values)
          : t("projectsReached", values);
  return (
    <p
      className="text-xs text-state-warning"
      role="alert"
      data-testid={testId}
      data-cap={refusal.cap}
      data-next={refusal.next}
    >
      {text}
      {audience === "organization" ? <PlanLimitLink workspaceId={workspaceId} testId={`${testId}-plan`} /> : null}
    </p>
  );
}
