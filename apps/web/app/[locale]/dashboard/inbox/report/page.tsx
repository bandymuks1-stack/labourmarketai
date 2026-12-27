import { redirect } from "next/navigation";
import { getTranslations, setRequestLocale, getLocale } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import { getReviewReport } from "@/lib/journal/review-report";
import { PrintButton } from "@/components/app/print-button";
import { formatUtcDate } from "@/lib/time/display";
import { CARD_LINK_CLASS } from "@/components/ui/card-link";
import { Link } from "@/lib/i18n/navigation";
import { workspaceHref } from "@/lib/navigation/workspace-href";
import { PageTitle } from "@/components/app/premium/page-title";
import { dashboardPageMetadata } from "@/lib/navigation/dashboard-metadata";
import { isUuid } from "@/lib/journal/counterparty-review-model";
import { getWorkspaceContext } from "@/lib/company/active-organization";
import { REVIEW_ACCESS_HELP, reviewOrganizationAccess } from "@/lib/journal/review-scope";
import { Notice } from "@/components/ui/Notice";
import { WorkspaceChangedNotice } from "@/components/app/organization/workspace-changed-notice";
import { workspaceNoticeLabels } from "@/lib/navigation/workspace-notice-labels";
import { repeatedWorkspaceParamNotice } from "@/lib/navigation/workspace-link-gate";

// The document title names this page (WCAG 2.4.2) — lib/navigation/dashboard-metadata.ts.
export const generateMetadata = dashboardPageMetadata("/dashboard/inbox/report");


/**
 * Company review report preview (v1). Read-only summary of the entries the
 * caller can currently review, grouped by worker, with recognized works,
 * explicit hours, uncertainty notes, and honest totals. No PDF export (browser
 * print only), no project/client layer (honest absence note), no fake totals.
 */
export default async function ReviewReportPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  /** `?org=`: the organization inbox's report (PR #4014 round 8). */
  searchParams?: Promise<{ org?: string | string[] }>;
}) {
  const { locale } = await params;
  const rawOrg = (await searchParams)?.org;
  const organizationId = isUuid(rawOrg) ? rawOrg.toLowerCase() : null;
  setRequestLocale(locale);
  // A repeated `org` (`?org=A&org=B`) names no workspace (PR #4014 round 15):
  // "unavailable" instead of the page, before any read — never the active
  // workspace's data for a link that named another.
  const repeatedOrg = await repeatedWorkspaceParamNotice(searchParams);
  if (repeatedOrg) return repeatedOrg;
  const t = await getTranslations("reviewReport");
  const tSkill = await getTranslations("skillNames");
  const tUnit = await getTranslations("productivityUnits");
  const tJournal = await getTranslations("journal");
  const displayLocale = await getLocale();

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/${locale}/auth/login`);

  // `?org=X` is read for X only while the caller may still review for X
  // (round 9): the SAME check the `org` inbox runs (reviewOrganizationAccess).
  // A well-formed id is not enough — a revoked membership, another active
  // workspace or a malformed value answers with the notice and the way back,
  // never with an empty report that reads as "nothing to review".
  if (rawOrg !== undefined) {
    const access = reviewOrganizationAccess(organizationId, await getWorkspaceContext());
    if (access.kind !== "active") {
      const [labels, review] = await Promise.all([workspaceNoticeLabels(), getTranslations("companyModel.today")]);
      const title = <h1>{t("title")}</h1>;
      return (
        <div className="flex flex-col gap-4" data-testid="review-report-organization-notice">
          {access.kind === "no-review-access" ? (
            // A member without review authority (round 10): "no approval
            // rights here", never an empty report.
            <Notice title={title} testId="review-report-no-review-access"
              destination={{ href: REVIEW_ACCESS_HELP, label: review("reviewHelp") }}>{review("notReviewer")}</Notice>
          ) : access.kind === "changed" ? (
            <WorkspaceChangedNotice state="changed" organizationId={access.organizationId} labels={labels} title={title} />
          ) : access.kind === "read-failed" ? (
            <WorkspaceChangedNotice state="read-failed" labels={labels} title={title} />
          ) : (
            <WorkspaceChangedNotice state="unavailable" labels={labels} title={title}
              unavailableDestination={{ href: "/dashboard/inbox", label: review("reviewTitle") }} />
          )}
        </div>
      );
    }
  }

  const report = await getReviewReport(
    (slug) => tSkill(slug),
    (slug) => tUnit(slug),
    { organizationId },
  );
  const pendingUnknown = report.loadFailed || report.mayBeIncomplete;

  // The inbox of the same organization this report was read for.
  const inboxHref = (hash: string) => workspaceHref(`/dashboard/inbox${hash}`, organizationId);
  const fmtDate = (iso: string) => formatUtcDate(iso, displayLocale) ?? "";

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <PageTitle>{t("title")}</PageTitle>
          <PrintButton label={t("print")} />
        </div>
        <p className="text-xs text-text-secondary">{t("origin")}</p>
        <div
          className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-secondary"
          data-testid="review-report-totals"
        >
          <span>
            {t("totals.pending")}:{" "}
            {!pendingUnknown && report.totals.pendingEntries > 0 ? (
              <Link
                href={inboxHref("") as "/dashboard"}
                className="inline-flex min-h-11 min-w-11 items-center font-semibold text-text-primary underline underline-offset-4 hover:text-brand-blue"
                data-testid="review-report-pending-open"
              >
                {report.totals.pendingEntries}
              </Link>
            ) : (
              <span className="font-semibold text-text-primary">
                {pendingUnknown ? "—" : report.totals.pendingEntries}
              </span>
            )}
          </span>
          <span>
            {t("totals.workers")}:{" "}
            <span className="font-semibold text-text-primary">{pendingUnknown ? "—" : report.totals.workers}</span>
          </span>
          <span>
            {t("totals.confirmations")}:{" "}
            <span className="font-semibold text-text-primary">
              {report.totals.confirmations ?? "—"}
            </span>
          </span>
          <span>
            {t("totals.corrections")}:{" "}
            <span className="font-semibold text-text-primary">
              {report.totals.correctionsRequested ?? "—"}
            </span>
          </span>
        </div>
        <p className="text-meta leading-relaxed text-text-muted" data-testid="review-report-project-note">
          {t("projectNote")}
        </p>
      </header>

      {report.loadFailed ? (
        // A read that did not answer is UNKNOWN, never "nothing to review" —
        // the same line, and the same rule, as the inbox this report summarises.
        <p role="status" className="text-sm text-state-warning" data-testid="review-report-load-failed">
          {tJournal("inbox.loadFailed")}
        </p>
      ) : report.mayBeIncomplete && report.workers.length === 0 ? (
        <p role="status" className="text-sm text-text-secondary" data-testid="review-report-may-be-incomplete">
          {tJournal("inbox.mayBeIncomplete")}
        </p>
      ) : report.workers.length === 0 ? (
        <p className="text-sm text-text-secondary">{t("empty")}</p>
      ) : (
        <div className="flex flex-col gap-5">
          {report.mayBeIncomplete ? (
            <p role="status" className="text-sm text-text-secondary" data-testid="review-report-may-be-incomplete">
              {tJournal("inbox.mayBeIncomplete")}
            </p>
          ) : null}
          {report.workers.map((w) => (
            <section key={w.workerKey} className="card-border flex flex-col gap-3 p-4">
              <h2 className="break-words font-display text-base font-semibold text-text-primary">
                {w.personHref ? (
                  <Link
                    href={w.personHref as "/dashboard"}
                    data-testid="review-report-person"
                    className="inline-block min-h-11 max-w-full py-2.5 underline-offset-4 hover:text-brand-blue hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue break-words"
                  >
                    {w.workerName}
                  </Link>
                ) : (
                  w.workerName
                )}
              </h2>
              <ul className="flex flex-col gap-2">
                {w.entries.map((e) => (
                  <li key={e.id} className="relative flex flex-col gap-1 border-t border-border/60 pt-2 first:border-0 first:pt-0">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                      {/* The whole row opens the record where it is decided. */}
                      <Link
                        href={inboxHref(`#inbox-entry-${e.id}`) as "/dashboard"}
                        className={`inline-flex min-h-11 items-center text-text-muted hover:text-brand-blue ${CARD_LINK_CLASS}`}
                        data-testid="review-report-entry-open"
                      >
                        {fmtDate(e.date)}
                      </Link>
                      <span className="rounded-full bg-state-warning/10 px-2 py-0.5 text-meta font-medium text-state-warning">
                        {t("status.pending")}
                      </span>
                      {e.hours && (
                        <span className="text-text-secondary">
                          {e.hours.value} {e.hours.unit}
                        </span>
                      )}
                    </div>
                    {e.works.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {e.works.map((name, i) => (
                          <span
                            key={`${e.id}-${i}`}
                            className="min-w-0 rounded-full border border-brand-blue/40 bg-brand-blue/10 px-2 py-0.5 text-meta text-brand-blue [overflow-wrap:anywhere]"
                          >
                            {name}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <span className="text-meta text-text-muted">{t("noWorks")}</span>
                    )}
                    {e.needsClarification && (
                      <span className="text-meta text-state-warning">{t("uncertaintyNote")}</span>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
