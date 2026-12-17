import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";
import Link from "next/link";

import type {
  WeeklyIntelligenceSignal,
  WeeklyPersonalIntelligence,
} from "@/lib/worker/weekly-intelligence-model";
import { buildWorkTypeLabelMap } from "@/lib/taxonomy/work-categories";
import { createUtcFormatter } from "@/lib/time/display";
import type { WeeklyReceiptBounds } from "@/lib/worker/weekly-intelligence";
import { PageTitle } from "@/components/app/premium/page-title";

/**
 * WEEKLY PERSONAL INTELLIGENCE — the render half (value train 2+, wagon C-r1).
 *
 * The B1 view-model has been merged and emitting weekly_digest bell rows
 * since B2, but nothing RENDERED it — the digest's href landed the worker on
 * this page with no weekly summary in sight. This section closes that loop:
 * it localizes the codes-only signal list, nothing more. All honesty rules
 * live in the model (tested there): unavailable ≠ zero, "new since last
 * week" omitted while the seen store is absent, every count with its §19
 * basis. This component adds no derivation of its own.
 *
 * Renders nothing when neither the journal nor the market could be read —
 * the same rule the digest emitter applies (no signal, no surface).
 */
export async function WeeklyIntelligenceSection({
  intel,
  locale,
  journalReceipt,
  pageTitle = false,
}: {
  intel: WeeklyPersonalIntelligence;
  locale: string;
  journalReceipt?: WeeklyReceiptBounds;
  pageTitle?: boolean;
}) {
  if (!intel.journal.available && (journalReceipt || !intel.opportunities.available)) return null;

  const t = await getTranslations("opportunities");
  const tSkill = await getTranslations("skillNames");
  const tReport = journalReceipt ? await getTranslations("reports.worker") : null;
  const workLabels = buildWorkTypeLabelMap(locale);
  const dateFmt = createUtcFormatter(locale, journalReceipt
    ? { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit" }
    : { dateStyle: "medium" });
  const start = journalReceipt?.gteIso ?? intel.window.startIso;
  const end = journalReceipt?.ltIso ?? intel.window.endIso;
  const skillLabel = (slug: string) => (tSkill.has(slug) ? tSkill(slug) : slug);
  const roleLabel = (slug: string | null) =>
    (slug && workLabels[slug]) || t("fieldRoleUnknown");

  // A full RPC page means board-derived counts are lower bounds — say so
  // ("12+"), never an unqualified total (no silent caps).
  const count = (n: number): string =>
    intel.opportunities.boardTruncated ? `${n}+` : String(n);

  const line = (signal: WeeklyIntelligenceSignal): ReactNode => {
    switch (signal.code) {
      case "journal_active":
        return t("weekly.journalActive", {
          entries: signal.entries,
          confirmed: signal.confirmed,
        });
      case "journal_inactive":
        return (
          <>
            {t("weekly.journalInactive")}{" "}
            <Link
              href={`/${locale}/dashboard/journal`}
              className="font-medium text-brand-blue hover:text-brand-champagne"
              data-testid="weekly-journal-cta"
            >
              {t("weekly.journalCta")} →
            </Link>
          </>
        );
      case "journal_unavailable":
        return t("weekly.journalUnavailable");
      case "matching_opportunities":
        return (
          <>
            {t("weekly.matching", { count: count(signal.count) })}
            {signal.exemplar ? (
              <span className="text-text-muted">
                {" "}
                {t("weekly.matchingExemplar", {
                  role: roleLabel(signal.exemplar.roleSlug),
                  matched: signal.exemplar.basis.matchedTotal,
                  total: signal.exemplar.basis.needTotal,
                  confirmed: signal.exemplar.basis.matchedConfirmed,
                })}
              </span>
            ) : null}
          </>
        );
      case "no_matching_opportunities":
        return t("weekly.noMatching");
      case "opportunities_unavailable":
        return t("weekly.opportunitiesUnavailable");
      case "new_opportunities":
        return t("weekly.newOpportunities", { count: signal.count });
      case "appeared_this_week":
        return t("weekly.appearedThisWeek", { count: count(signal.count) });
      case "missing_evidence":
        return t("weekly.skillsToAdd", {
          skills: signal.skillSlugs.map(skillLabel).join(", "),
        });
      case "journal_backed_matches":
        return t("weekly.journalBackedMatches", {
          skills: signal.skillSlugs.map(skillLabel).join(", "),
        });
    }
  };

  return (
    <section
      className="flex flex-col gap-2 rounded-lg border border-ink-600 bg-ink-800/40 p-4"
      data-testid="opportunities-weekly"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        {pageTitle ? <PageTitle>{t("weekly.title")}</PageTitle> : (
          <h2 className="font-display text-base font-semibold text-text-primary">{t("weekly.title")}</h2>
        )}
        {/* Locale-formatted date range — punctuation only, no i18n key. */}
        <span className="font-mono text-meta uppercase tracking-label text-text-muted">
          {dateFmt(start) ?? start} – {dateFmt(end) ?? end}{journalReceipt ? " UTC" : ""}
        </span>
      </div>
      {tReport ? (
        <>
          <dl className="grid grid-cols-2 gap-2 text-sm text-text-secondary" data-testid="historical-journal-counts">
            <div><dt>{tReport("activity.entries")}</dt><dd>{intel.journal.entryCount}</dd></div>
            <div><dt>{tReport("evidence.confirmations")}</dt><dd>{intel.journal.confirmedCount}</dd></div>
          </dl>
          <Link href={`/${locale}/dashboard/journal`} prefetch={false}
            className="inline-flex min-h-11 self-start items-center text-sm font-medium text-brand-blue hover:underline">
            {tReport("activity.link")}
          </Link>
        </>
      ) : (
      <ul className="flex flex-col gap-1.5">
        {intel.signals.map((signal) => (
          <li
            key={signal.code}
            className="text-sm leading-relaxed text-text-secondary"
            data-testid={`weekly-signal-${signal.code}`}
          >
            {line(signal)}
          </li>
        ))}
      </ul>
      )}
    </section>
  );
}
