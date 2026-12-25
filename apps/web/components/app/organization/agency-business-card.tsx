import { getLocale, getTranslations } from "next-intl/server";
import { Link } from "@/lib/i18n/navigation";
import { buttonLinkClassName } from "@/components/ui/Button";
import { AgencyFollowUpForm, AgencyProposeConfirm } from "@/components/app/organization/agency-propose-confirm";
import { loadAgencyBusiness } from "@/lib/agency/agency-business-read";
import type { FitReason, NextAction, PipelineCounts } from "@/lib/agency/agency-business-model";
import { formatMinor } from "@/lib/finance/invoice-currency";

/** Where each step lands — existing screens only. */
export const AGENCY_BUSINESS_HREFS = {
  needs: "/dashboard/company/partners#shared-requests-awaiting-offer",
  pipeline: "/dashboard/company/partners",
  invite: "/dashboard/company/partners#invite-client",
  roster: "/dashboard/company/people#company-team",
  finance: "/dashboard/finance",
  /** The ONE map: its demand layer already draws the needs clients shared
   *  with this agency (customer_requests under the agency-share RLS policy). */
  map: "/dashboard/market-map",
} as const;

const PIPELINE_ORDER: readonly (keyof PipelineCounts)[] = ["proposed", "accepted", "assigned", "declined", "didNotProceed"];

/**
 * THE AGENCY'S BUSINESS ON ITS HOME (owner priority 2026-12-14). Under the
 * agency's one primary ("Offer workers"), the agency sees in one place:
 *
 *   1. next steps   — at most three, each one click: propose the best-fitting
 *                     person (prepare → confirm), follow up a proposal the
 *                     client has not answered, invite a client / add people;
 *   2. needs to fill — open client needs with nobody on the way, and who in
 *                     its own pool fits each, with the reason in words;
 *   3. pipeline     — every proposal in its furthest proven stage;
 *   4. earnings     — ONLY issued invoices it recorded for this organization.
 *
 * Read by `loadAgencyBusiness` (existing reads, RLS); derived by the pure
 * `buildAgencyBusinessView`. A part whose read failed says "could not read",
 * never zero. Renders nothing outside an agency workspace.
 */
export async function AgencyBusinessCard() {
  const read = await loadAgencyBusiness();
  if (read.kind !== "ok") return null;
  const { view } = read;
  const [t, locale] = await Promise.all([getTranslations("agencyBusiness"), getLocale()]);

  const reasonLabel = (r: FitReason) => t(`fitReason.${r}`);
  const sectionTitle = "font-mono text-meta uppercase tracking-label text-text-muted";
  const linkClass = "inline-flex min-h-11 items-center text-sm font-medium text-brand-blue hover:underline";

  const renderAction = (a: NextAction, i: number) => {
    switch (a.kind) {
      case "propose":
        return (
          <li key={`propose-${i}`} className="flex flex-col gap-2" data-testid="agency-business-action" data-action="propose">
            <p className="text-sm text-text-secondary">{t("actions.proposeWhy", { worker: a.workerLabel, need: a.needTitle })}</p>
            <AgencyProposeConfirm
              shareId={a.shareId}
              workerId={a.workerId}
              labels={{
                prepare: t("actions.propose", { worker: a.workerLabel }),
                confirmQuestion: t("actions.proposeConfirm", { worker: a.workerLabel, need: a.needTitle }),
                confirm: t("actions.proposeConfirmButton"),
                cancel: t("actions.cancel"),
                working: t("actions.working"),
                done: t("actions.proposeDone"),
                refused: t("actions.proposeRefused"),
                rateLimited: t("actions.proposeRateLimited"),
                failed: t("actions.proposeFailed"),
              }}
            />
          </li>
        );
      case "follow-up":
        return (
          <li key={`follow-${i}`} className="flex flex-col gap-2" data-testid="agency-business-action" data-action="follow-up">
            <p className="text-sm text-text-secondary">{t("actions.followUpWhy", { need: a.needTitle, days: a.days })}</p>
            <AgencyFollowUpForm connectionId={a.connectionId} locale={locale} label={t("actions.followUp")} />
          </li>
        );
      case "invite-client":
        return (
          <li key={`invite-${i}`} className="flex flex-col gap-2" data-testid="agency-business-action" data-action="invite-client">
            <p className="text-sm text-text-secondary">{t("actions.inviteClientWhy")}</p>
            <Link href={AGENCY_BUSINESS_HREFS.invite as "/dashboard/company/partners"} className={buttonLinkClassName("secondary", "sm") + " w-fit"}>
              {t("actions.inviteClient")}
            </Link>
          </li>
        );
      case "add-workers":
        return (
          <li key={`workers-${i}`} className="flex flex-col gap-2" data-testid="agency-business-action" data-action="add-workers">
            <p className="text-sm text-text-secondary">{t("actions.addWorkersWhy")}</p>
            <Link href={AGENCY_BUSINESS_HREFS.roster as "/dashboard/company/people"} className={buttonLinkClassName("secondary", "sm") + " w-fit"}>
              {t("actions.addWorkers")}
            </Link>
          </li>
        );
    }
  };

  return (
    <section
      aria-labelledby="agency-business-title"
      data-testid="agency-business"
      className="card-border flex flex-col gap-5 p-4 sm:p-5"
    >
      <h3 id="agency-business-title" className="font-display text-base font-semibold text-text-primary">
        {t("title")}
      </h3>

      {/* 1. NEXT STEPS */}
      <div className="flex flex-col gap-2" data-testid="agency-business-next">
        <h4 className={sectionTitle}>{t("next.title")}</h4>
        {view.nextActions.length === 0 ? (
          <p className="text-sm text-text-muted">{t("next.none")}</p>
        ) : (
          <ol className="flex flex-col gap-4">{view.nextActions.map(renderAction)}</ol>
        )}
      </div>

      {/* 2. NEEDS TO FILL, AND WHO FITS */}
      <div className="flex flex-col gap-2" data-testid="agency-business-needs">
        <h4 className={sectionTitle}>{t("needs.title")}</h4>
        {view.needs === null ? (
          <p role="status" className="text-sm text-text-muted">{t("unknown")}</p>
        ) : view.needs.length === 0 ? (
          <p className="text-sm text-text-muted">
            {view.activeClients === 0 ? t("needs.noClients") : t("needs.none")}
          </p>
        ) : (
          <ul className="flex flex-col gap-3">
            {view.needs.map((n) => (
              <li key={n.shareId} className="flex flex-col gap-1 rounded-md border border-ink-600 p-3" data-testid="agency-business-need">
                <span className="break-words text-sm font-semibold text-text-primary">{n.title}</span>
                {n.reason === "placement_did_not_proceed" ? (
                  <span className="text-xs text-state-warning">{t("needs.didNotProceed")}</span>
                ) : null}
                {n.fits.length > 0 ? (
                  <ul className="flex flex-col gap-1" aria-label={t("needs.fitsLabel", { need: n.title })}>
                    {n.fits.map((f) => (
                      <li key={f.workerId} className="text-sm text-text-secondary" data-testid="agency-business-fit">
                        <span className="text-text-primary">{f.label}</span>
                        {" — "}
                        {f.reasons.map(reasonLabel).join(", ")}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-text-muted">
                    {n.proposable > 0 ? t("needs.noFit", { count: n.proposable }) : t("needs.nobodyLeft")}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap gap-x-4">
          <Link href={AGENCY_BUSINESS_HREFS.needs as "/dashboard/company/partners"} className={linkClass}>
            {t("needs.open")}
          </Link>
          <Link href={AGENCY_BUSINESS_HREFS.map as "/dashboard/market-map"} className={linkClass} data-testid="agency-business-needs-map">
            {t("needs.onMap")}
          </Link>
        </div>
      </div>

      {/* 3. PIPELINE */}
      <div className="flex flex-col gap-2" data-testid="agency-business-pipeline">
        <h4 className={sectionTitle}>{t("pipeline.title")}</h4>
        {view.pipeline === null ? (
          <p role="status" className="text-sm text-text-muted">{t("unknown")}</p>
        ) : PIPELINE_ORDER.every((k) => view.pipeline![k] === 0) ? (
          <p className="text-sm text-text-muted">{t("pipeline.none")}</p>
        ) : (
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            {PIPELINE_ORDER.map((k) => (
              <div key={k} className="flex flex-col rounded-md border border-ink-600 p-2" data-testid={`agency-business-stage-${k}`}>
                <dt className="text-xs text-text-muted">{t(`pipeline.${k}`)}</dt>
                <dd className="font-display text-lg font-semibold tabular-nums text-text-primary">{view.pipeline![k]}</dd>
              </div>
            ))}
          </dl>
        )}
        <Link href={AGENCY_BUSINESS_HREFS.pipeline as "/dashboard/company/partners"} className={linkClass}>
          {t("pipeline.open")}
        </Link>
      </div>

      {/* 4. EARNINGS — recorded invoices only */}
      <div className="flex flex-col gap-2" data-testid="agency-business-earnings">
        <h4 className={sectionTitle}>{t("earnings.title")}</h4>
        {view.earnings.kind === "unknown" ? (
          <p role="status" className="text-sm text-text-muted">{t("unknown")}</p>
        ) : view.earnings.kind === "none" ? (
          <p className="text-sm text-text-muted">{t("earnings.none")}</p>
        ) : (
          <dl className="flex flex-col gap-1">
            {view.earnings.totals.map((c) => (
              <div key={c.currency} className="flex flex-wrap gap-x-4 gap-y-1 text-sm" data-testid="agency-business-earnings-row">
                <div className="flex gap-1">
                  <dt className="text-text-muted">{t("earnings.earned")}</dt>
                  <dd className="font-semibold tabular-nums text-text-primary">{formatMinor(c.earnedCents, c.currency, locale)}</dd>
                </div>
                <div className="flex gap-1">
                  <dt className="text-text-muted">{t("earnings.owed")}</dt>
                  <dd className="font-semibold tabular-nums text-text-primary">{formatMinor(c.owedCents, c.currency, locale)}</dd>
                </div>
              </div>
            ))}
          </dl>
        )}
        {view.earnings.kind === "ok"
          ? view.earnings.totals
              .filter((c) => c.partlyPaidCount > 0)
              .map((c) => (
                <p key={`partly-${c.currency}`} className="text-xs text-text-muted" data-testid="agency-business-partly-paid">
                  {c.currency} · {t("earnings.partlyPaid", { count: c.partlyPaidCount })}
                </p>
              ))
          : null}
        <p className="text-xs text-text-muted">{t("earnings.source")}</p>
        <Link href={AGENCY_BUSINESS_HREFS.finance as "/dashboard/finance"} className={linkClass}>
          {t("earnings.open")}
        </Link>
      </div>
    </section>
  );
}
