"use client";

import { createContext, useContext, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";

import { Link } from "@/lib/i18n/navigation";
import { keepWorkspaceParam } from "@/lib/navigation/workspace-href";

/** Imported people with no account connected to the organization; `null` =
 *  the count could not be read, which is said and never shown as none. */
const UnconnectedPeople = createContext<number | null>(0);

export function UnconnectedPeopleProvider({ count, children }: { count: number | null; children: ReactNode }) {
  return <UnconnectedPeople.Provider value={count}>{children}</UnconnectedPeople.Provider>;
}

/**
 * Who is missing from the worker list of the hours screen, and the one door
 * that connects them: the existing employee invitation. `noWorkers` = the list
 * is empty; otherwise it renders only while imported people are unconnected.
 */
export function UnconnectedPeopleNotice({ noWorkers }: { noWorkers: boolean }) {
  const t = useTranslations("workHours");
  const count = useContext(UnconnectedPeople);
  const currentOrg = useSearchParams().get("org");
  if (!noWorkers && count === 0) return null;
  return (
    <div
      className={
        noWorkers
          ? "flex flex-col gap-3 rounded-card border border-ink-600 bg-surface-1/40 p-5"
          : "flex flex-col gap-1 text-sm"
      }
      data-testid={noWorkers ? "hours-no-workers" : "hours-unconnected"}
      role="status"
    >
      {noWorkers ? <p className="text-base text-text-primary">{t("noWorkers")}</p> : null}
      {count === null ? (
        <p className="text-sm text-state-danger" data-testid="hours-unconnected-error">
          {t("unconnectedError")}
        </p>
      ) : count > 0 ? (
        <p className="text-sm text-text-secondary" data-testid="hours-unconnected-count">
          {t("unconnected", { count })}
        </p>
      ) : null}
      <Link
        href={keepWorkspaceParam("/dashboard/network?invite=1&type=join_as_employee", currentOrg) as "/dashboard"}
        data-testid="hours-invite-workers"
        className={
          noWorkers
            ? "inline-flex min-h-11 w-fit items-center rounded-control bg-brand-blue px-4 text-sm font-semibold text-text-on-brand"
            : "inline-flex min-h-11 w-fit items-center text-sm font-semibold text-brand-blue hover:underline"
        }
      >
        {t("inviteWorkers")}
      </Link>
    </div>
  );
}
