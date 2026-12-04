"use client";

import { useTranslations } from "next-intl";

import { Link } from "@/lib/i18n/navigation";
import { accountPlanHref } from "@/lib/navigation/account-plan-href";

/**
 * THE ONE link from a plan-limit refusal to the plan (register 7.2, 7.13,
 * 7.22), to the organization that refused (`accountPlanHref`). A 44 x 44 px
 * hit area (DESIGN.md) even inside a sentence.
 */
export function PlanLimitLink({
  workspaceId,
  testId,
  onNavigate,
}: {
  /** The organization that refused (its workspace id). */
  readonly workspaceId: string | null | undefined;
  readonly testId: string;
  /** Runs before leaving, e.g. to keep a half-written form as a tab draft. */
  readonly onNavigate?: () => void;
}) {
  const t = useTranslations("bookings.propose");
  return (
    <Link
      href={accountPlanHref(workspaceId)}
      onClick={onNavigate}
      className="ms-1 inline-flex min-h-11 min-w-11 items-center font-medium text-brand-blue underline-offset-2 hover:underline"
      data-testid={testId}
    >
      {t("seePlan")}
    </Link>
  );
}
