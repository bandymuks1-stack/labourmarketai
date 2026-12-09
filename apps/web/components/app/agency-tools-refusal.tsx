"use client";

import { useTranslations } from "next-intl";

import { PlanLimitLink } from "@/components/app/plan-limit-link";

/**
 * THE ONE rendering of the agency-tools refusal (OI-191: the plan's client
 * limit for agency tools is reached — FREE 1, START 3, BUSINESS+ no limit). The plan-cap refusal's pattern
 * (components/app/plan-cap-refusal.tsx): one plain sentence, then the link to
 * the organization's plan in a new tab, so the half-written form stays as it
 * was. The sentence says that nothing already here was removed: existing
 * connections, offers and clients stay; only the NEW agency action was refused.
 */
export function AgencyToolsRefusal({
  organizationId,
  testId,
}: {
  /** The agency organization that refused (its workspace id). */
  readonly organizationId: string | null | undefined;
  readonly testId: string;
}) {
  const t = useTranslations("agencyTools");
  return (
    <p className="text-xs text-state-warning" role="alert" data-testid={testId}>
      {t("refused")}
      <PlanLimitLink workspaceId={organizationId} testId={`${testId}-plan`} />
    </p>
  );
}
