import type { ReactNode } from "react";

import { Link } from "@/lib/i18n/navigation";
import { businessHistoryHeader } from "@/lib/organization-evidence/business-history-header";
import { historyYearHref } from "@/lib/organization-evidence/company-work-history";
import type { OrganizationLivingHistory, OrganizationLivingWorkRecord } from "@/lib/company/team-profile-model";

const BUSINESS_HISTORY = "companyWorkHistory.business";

type Translate = (key: string, values?: Record<string, string | number>) => string;

function recordDetails(
  details: readonly OrganizationLivingWorkRecord[],
  locale: string,
  t: Translate,
) {
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  return (
    <ul className="flex min-w-0 flex-col gap-3" data-testid="org-living-work-details">
      {details.map((record) => {
        const context = record.contexts.length > 0
          ? record.contexts.map((item) => `${t(item.kind === "project" ? "companyWorkHistory.facts.project" : "companyWorkHistory.place")}: ${item.label}`)
          : record.fallbackPlace
            ? [`${t("companyWorkHistory.place")}: ${record.fallbackPlace}`]
            : [];
        return (
          <li key={record.id} className="min-w-0 rounded-xl border border-border-subtle bg-surface-1 px-3 py-2.5" data-testid="org-living-work-detail">
            <p className="text-sm leading-relaxed text-text-primary [overflow-wrap:anywhere]">
              {record.description ?? t("companyWorkHistory.descriptionNotInSource")}
            </p>
            <div className="mt-1 flex min-w-0 flex-wrap gap-x-3 gap-y-1 text-meta text-text-secondary">
              <span>
                {record.when ?? t(BUSINESS_HISTORY + ".boundsNotDocumented")}
              </span>
              {context.map((label) => <span key={label}>{label}</span>)}
              {record.hours !== null ? (
                <span className="font-medium tabular-nums text-text-primary">
                  {record.period
                    ? t("companyWorkHistory.periodShort", { hours: number.format(record.hours) })
                    : t("businessProfile.team.living.hours", { hours: number.format(record.hours) })}
                </span>
              ) : null}
            </div>
            {record.attributed ? (
              <p className="mt-1 text-meta leading-relaxed text-text-muted">
                {t("companyWorkHistory.attributedNote", { count: 1 })}
              </p>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

const CARD = "flex min-w-0 flex-col gap-4 rounded-card border border-border-subtle bg-surface-1 p-4 sm:p-5";

type Bar = {
  readonly key: string;
  readonly label: string;
  /** The figure the bar draws, against the largest one in its card. */
  readonly value: number;
  readonly shown: string;
  readonly detail?: ReactNode;
  /** The records behind the bar, when they have a page of their own. */
  readonly href?: string;
};

/** One card of labelled bars. A row with records behind it opens them. */
function BarCard({ title, bars, testId, action }: {
  readonly title: string;
  readonly bars: readonly Bar[];
  readonly testId: string;
  readonly action?: ReactNode;
}) {
  if (bars.length === 0) return null;
  const largest = Math.max(...bars.map((bar) => bar.value));
  const line = (bar: Bar) => (
    <>
      <span className="min-w-0 flex-1 text-sm font-medium text-text-primary [overflow-wrap:anywhere]">{bar.label}</span>
      <span className="shrink-0 text-right text-sm tabular-nums text-text-secondary">{bar.shown}</span>
      {bar.detail || bar.href ? <span className="shrink-0 text-text-muted transition-transform group-open:rotate-90 motion-reduce:transition-none" aria-hidden="true">›</span> : null}
      {largest > 0 && bar.value > 0 ? (
        <span className="block h-1.5 w-full overflow-hidden rounded-full bg-surface-2" aria-hidden="true">
          <span className="block h-full rounded-full bg-brand-blue" style={{ width: `${(bar.value / largest) * 100}%` }} />
        </span>
      ) : null}
    </>
  );
  const row = "flex min-h-11 min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5";
  return (
    <section aria-label={title} className={CARD} data-testid={testId}>
      <header className="flex min-w-0 flex-wrap items-center justify-between gap-x-3">
        <h3 className="font-display text-card-title font-semibold text-text-primary">{title}</h3>
        {action}
      </header>
      <ul className="flex min-w-0 flex-col">
        {bars.map((bar) => (
          <li key={bar.key} className="min-w-0 border-b border-border-subtle last:border-b-0" data-testid={`${testId}-row`}>
            {bar.detail ? (
              <details className="group min-w-0">
                <summary className={`${row} cursor-pointer list-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue [&::-webkit-details-marker]:hidden`}>
                  {line(bar)}
                </summary>
                <div className="pb-4">{bar.detail}</div>
              </details>
            ) : bar.href ? (
              <Link
                href={bar.href as "/dashboard"}
                prefetch={false}
                className={`${row} transition-colors hover:text-brand-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue`}
              >
                {line(bar)}
              </Link>
            ) : (
              <div className={row}>{line(bar)}</div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * What the organization did, when and where (owner's final standard
 * 2026-11-26): the work its records describe, the hours of each recorded year
 * and the projects and places the records name. A work, project or place opens
 * its latest records; the years are the one business history's own, each hour once,
 * and only recorded years stand here, so no gap between them is claimed.
 */
export function OrganizationLivingActivity({
  historyDetail,
  locale,
  t,
  action,
}: {
  readonly historyDetail: OrganizationLivingHistory | null;
  readonly locale: string;
  readonly t: Translate;
  readonly action?: ReactNode;
}) {
  if (!historyDetail) return null;
  const split = historyDetail.business
    ? businessHistoryHeader(historyDetail.business, historyDetail.identity).split
    : false;
  const countFormat = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 });
  const groupLabel = (label: string, shown: number, total: number) =>
    shown < total ? `${label} (${countFormat.format(shown)} / ${countFormat.format(total)})` : label;
  const entries = (count: number) => t("companyWorkHistory.entries", { count });
  const work: Bar[] = historyDetail.workDescriptions.map((item) => ({
    key: item.id,
    label: item.label,
    value: item.records,
    shown: entries(item.records),
    detail: recordDetails(item.details, locale, t),
  }));
  const contexts: Bar[] = historyDetail.workContexts.map((item) => ({
    key: item.id,
    label: item.label,
    value: item.records,
    shown: entries(item.records),
    detail: recordDetails(item.details, locale, t),
  }));
  const contextTitle = (["project", "place"] as const)
    .filter((kind) => historyDetail.workContextKinds.includes(kind))
    .map((kind) => t(`${BUSINESS_HISTORY}.totals.${kind === "project" ? "projects" : "places"}`))
    .join(" · ");
  // A year whose records state no hours says how many records it has, never "0 h".
  const hourFormat = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const undated = historyDetail.business?.undated ?? 0;
  const years: Bar[] = [...(historyDetail.business?.years ?? [])]
    .sort((a, b) => b.year - a.year)
    .map((year): Bar => ({
      key: String(year.year),
      href: historyYearHref(year.year, historyDetail.organizationId),
      label: String(year.year),
      value: year.hours,
      shown: year.hours > 0
        ? t("businessProfile.team.living.hours", { hours: hourFormat.format(year.hours) })
        : entries(year.records),
    }))
    .concat(undated > 0 ? [{ key: "undated", href: historyYearHref("undated", historyDetail.organizationId), label: t(`${BUSINESS_HISTORY}.spanUnknown`), value: 0, shown: entries(undated) }] : []);
  const hasNotice = historyDetail.truncated || historyDetail.partnerWorkUnreadable ||
    historyDetail.attributedCount > 0 || split;
  if (work.length + contexts.length + years.length === 0 && !hasNotice) return null;

  return (
    <div className="flex min-w-0 flex-col gap-4" data-testid="org-living-activity">
      {split ? (
        <p className="text-meta leading-relaxed text-text-muted" data-testid="org-living-activity-held">
          {t(BUSINESS_HISTORY + ".totalsHeld", { name: historyDetail.organizationName })}
        </p>
      ) : null}
      {historyDetail.attributedCount > 0 ? (
        <p className="text-meta leading-relaxed text-text-muted" data-testid="org-living-activity-attributed">
          {t("companyWorkHistory.attributedNote", { count: historyDetail.attributedCount })}
        </p>
      ) : null}
      {historyDetail.truncated ? (
        <p className="text-meta leading-relaxed text-text-muted" data-testid="org-living-activity-truncated">
          {t("companyWorkHistory.truncated", { count: historyDetail.recordsRead })}
        </p>
      ) : null}
      {historyDetail.partnerWorkUnreadable ? (
        <p className="text-meta leading-relaxed text-text-muted" data-testid="org-living-activity-partner-unreadable">
          {t("companyWorkHistory.forClient.unreadable")}
        </p>
      ) : null}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2 lg:[&>*:only-child]:col-span-2">
        <BarCard
          title={groupLabel(t("companyWorkHistory.timeline"), work.length, historyDetail.workDescriptionCount)}
          bars={work}
          testId="org-living-work-done"
          action={action}
        />
        <div className="flex min-w-0 flex-col gap-4 empty:hidden">
          <BarCard title={t(`${BUSINESS_HISTORY}.yearsTitle`)} bars={years} testId="org-living-years" action={work.length === 0 ? action : undefined} />
          <BarCard title={groupLabel(contextTitle, contexts.length, historyDetail.workContextCount)} bars={contexts} testId="org-living-contexts" />
        </div>
      </div>
    </div>
  );
}
