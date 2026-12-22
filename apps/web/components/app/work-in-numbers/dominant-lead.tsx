import { Link } from "@/lib/i18n/navigation";
import { journalRecordReviewHref } from "@/lib/journal/journal-record-selection";
import type { WorkPeriodTotals } from "@/lib/journal/work-intelligence";
import type { DominantAnswer } from "@/lib/journal/work-in-numbers-view";

import { fmtHours, fmtPct, type Translate } from "./format";

const LEAD_LINK =
  "inline-flex min-h-11 items-center rounded-control underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue";

/**
 * THE FIRST ANSWER — "Kokie įgūdžiai užima didžiausią mano veiklos dalį?"
 * in one sentence, with the scope named in the same breath, then the
 * period's hours. Rendered identically by the station's lead and the
 * journal page's compact summary (one composition of the figure).
 *
 * Each `DominantAnswer` kind is its own sentence: UNKNOWN says it could not
 * read; ZERO entries says so; an empty window names the window; a window
 * whose entries carry no attributed hour says THAT — never "0 h of X".
 */
export function DominantLead({
  answer,
  period,
  scope,
  locale,
  t,
  untimedWords,
  compact = false,
}: {
  answer: DominantAnswer;
  /** The focus period row (null when the model is unknown). */
  period: WorkPeriodTotals | null;
  /** The scope in words (`scopeText`). */
  scope: string;
  locale: string;
  /** Bound to `journal.intelligence`. */
  t: Translate;
  /** How many records state no duration, in words. */
  untimedWords: (n: number) => string;
  /** The journal page's summary: one sentence + one hours line. */
  compact?: boolean;
}) {
  const sentence = (() => {
    switch (answer.kind) {
      case "unknown":
        return t("numbers.unknown");
      case "no_entries":
        return t("emptyNoEntries");
      case "period_empty":
        return t("numbers.periodEmpty", { scope });
      case "untimed":
        return t("numbers.dominantUntimed", { scope, entries: answer.entries });
      case "dominant":
        return t("numbers.dominant", {
          skill: answer.row.name ?? answer.row.slug,
          hours: fmtHours(answer.row.attributedHours, locale),
          percent: fmtPct(answer.row.share, locale),
          scope,
        });
    }
  })();
  // Several sentences open with the scope ("visas laikas: 25 įrašai, …");
  // a sentence still starts with a capital letter.
  const shown = sentence.charAt(0).toLocaleUpperCase(locale) + sentence.slice(1);
  // Both surfaces are the person's own, so the sentence opens their records.
  const skillHref =
    period && answer.kind === "dominant"
      ? journalRecordReviewHref("recorded", period, answer.row.slug)
      : period && answer.kind === "untimed" && period.entries > 0
        ? journalRecordReviewHref("recorded", period)
        : null;
  const hoursLine = period
    ? [
        // Records without a duration are unknown hours, never "0 h".
        period.hours > 0 || (period.dayUnits === 0 && period.entriesWithoutDuration === 0)
          ? t("numbers.periodHours", { hours: fmtHours(period.hours, locale), scope })
          : null,
        period.dayUnits > 0 ? t("plusDayUnits", { days: fmtHours(period.dayUnits, locale) }) : null,
        period.entries > 0 ? t("glance", { days: period.daysWorked, entries: period.entries }) : null,
      ].filter(Boolean).join(" · ")
    : null;
  return (
    <div
      className="flex flex-col gap-1.5"
      data-testid="wi-dominant"
      data-answer={answer.kind}
      data-scope={scope}
    >
      <p
        className={
          compact
            ? "text-body font-medium leading-relaxed text-text-primary"
            : "font-display text-card-title font-semibold leading-snug text-text-primary sm:text-title"
        }
        data-testid="wi-dominant-sentence"
      >
        {skillHref ? (
          <Link href={skillHref as "/dashboard"} className={LEAD_LINK} data-testid="wi-dominant-link" prefetch={false}>
            <span>{shown}</span>
          </Link>
        ) : (
          shown
        )}
      </p>
      {period && answer.kind !== "unknown" && answer.kind !== "no_entries" ? (
        <p
          className="text-support tabular-nums text-text-secondary"
          data-testid="wi-dominant-period-hours"
          data-hours={period.hours}
        >
          {period.entries > 0 ? (
            <Link
              href={journalRecordReviewHref("recorded", period) as "/dashboard"}
              className={LEAD_LINK}
              data-testid="wi-dominant-period-link"
              prefetch={false}
            >
              <span>{hoursLine}</span>
            </Link>
          ) : (
            hoursLine
          )}
        </p>
      ) : null}
      {period && period.entriesWithoutDuration > 0 ? (
        <p className="text-support tabular-nums text-text-secondary">
          <Link
            href={journalRecordReviewHref("untimed", period) as "/dashboard"}
            className={LEAD_LINK}
            data-testid="wi-dominant-untimed-link"
            data-entries={period.entriesWithoutDuration}
            prefetch={false}
          >
            <span>{untimedWords(period.entriesWithoutDuration)}</span>
          </Link>
        </p>
      ) : null}
    </div>
  );
}
