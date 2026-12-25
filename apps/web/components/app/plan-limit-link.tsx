"use client";

import { ExternalLink } from "lucide-react";
import { useTranslations } from "next-intl";

import { Link } from "@/lib/i18n/navigation";
import { accountPlanHref } from "@/lib/navigation/account-plan-href";

/**
 * THE ONE link from a plan-limit refusal to the plan (register 7.2, 7.13,
 * 7.22), to the organization that refused (`accountPlanHref`). It opens the
 * plan in a NEW TAB, so the half-written form, its state and the chat stay
 * exactly as they were (DESIGN.md draft preservation: nothing is navigated
 * away from). The external-link icon (the public-profile link's pattern)
 * shows it and screen readers hear it. A 44 x 44 px hit area (DESIGN.md)
 * even inside a sentence.
 */
export function PlanLimitLink({
  workspaceId,
  testId,
}: {
  /** The organization that refused (its workspace id). */
  readonly workspaceId: string | null | undefined;
  readonly testId: string;
}) {
  const t = useTranslations("bookings.propose");
  return (
    <Link
      href={accountPlanHref(workspaceId)}
      target="_blank"
      rel="noopener noreferrer"
      className="ms-1 inline-flex min-h-11 min-w-11 items-center gap-1 font-medium text-brand-blue underline-offset-2 hover:underline"
      data-testid={testId}
    >
      {t("seePlan")}
      <ExternalLink aria-hidden className="h-3.5 w-3.5" />
      <span className="sr-only">{t("opensInNewTab")}</span>
    </Link>
  );
}
