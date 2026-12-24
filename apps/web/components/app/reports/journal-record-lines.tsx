import { Link } from "@/lib/i18n/navigation";
import type { JournalReviewState, JournalWindowRecord } from "@/lib/journal/journal-window-report";
import { workspaceHref } from "@/lib/navigation/workspace-href";
import { createUtcFormatter } from "@/lib/time/display";

/**
 * One person's journal entries behind the report's figures, by the month the
 * work was done: day, kind of work, time and what was decided. The text of an
 * entry is not part of this report; an entry this reader may decide on opens in
 * the review inbox. Another one that waits (an ended engagement, the reader's
 * own or a co-manager's) is not in their inbox and stays plain.
 */
export function JournalRecordLines({
  records,
  reviewable,
  organizationId,
  locale,
  words,
}: {
  readonly records: readonly JournalWindowRecord[];
  /** The review inbox's own set (`reviewable_journal_entry_ids`). */
  readonly reviewable: ReadonlySet<string>;
  readonly organizationId: string | null;
  readonly locale: string;
  readonly words: {
    readonly entries: string;
    readonly review: Record<Exclude<JournalReviewState, "not_enabled">, string>;
    readonly hours: (n: number) => string;
    readonly days: (n: number) => string;
    readonly untimed: (n: number) => string;
    readonly activity: (key: string) => string;
  };
}) {
  const monthName = createUtcFormatter(locale, { month: "long", year: "numeric" });
  const dayName = createUtcFormatter(locale, { weekday: "short", day: "numeric", month: "short" });
  const months = new Map<string, JournalWindowRecord[]>();
  for (const record of records) {
    const month = record.day.slice(0, 7);
    months.set(month, [...(months.get(month) ?? []), record]);
  }

  const time = ({ work }: JournalWindowRecord) =>
    [
      work.hours > 0 ? words.hours(work.hours) : null,
      work.dayUnits > 0 ? words.days(work.dayUnits) : null,
      work.hours === 0 && work.dayUnits === 0 ? words.untimed(1) : null,
    ]
      .filter(Boolean)
      .join(" ");

  const review = (record: JournalWindowRecord) =>
    record.review === "not_enabled" ? null : record.review === "awaiting" && reviewable.has(record.id) ? (
      <Link
        href={workspaceHref(`/dashboard/inbox#inbox-entry-${record.id}`, organizationId) as "/dashboard"}
        className="inline-flex min-h-11 items-center text-brand-blue underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
      >
        {words.review.awaiting}
      </Link>
    ) : (
      <span className={record.review === "confirmed" ? "text-state-success" : record.review === "returned" ? "text-state-warning" : undefined}>
        {words.review[record.review]}
      </span>
    );

  return (
    <div className="flex flex-col gap-2" data-testid="journal-window-records">
      {[...months].map(([month, lines], i) => (
        <details
          key={month}
          open={i === 0}
          className="group rounded-md border border-ink-500"
          data-testid="journal-window-records-month"
        >
          <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-3 px-3 py-2 text-sm font-semibold text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue">
            {monthName(`${month}-01`) ?? month}
            <span className="font-normal tabular-nums text-text-secondary">
              {words.entries}: {lines.length}
            </span>
          </summary>
          <ul className="border-t border-ink-600/60">
            {lines.map((record) => (
              <li
                key={record.id}
                className="flex min-h-11 flex-wrap items-center gap-x-4 gap-y-1 border-b border-ink-600/60 px-3 py-1.5 text-sm text-text-secondary last:border-b-0"
                data-testid="journal-window-record"
              >
                <span className="flex-1 text-text-primary sm:w-28 sm:flex-none">{dayName(record.day) ?? record.day}</span>
                <span className="order-last min-w-0 basis-full [overflow-wrap:anywhere] empty:hidden sm:order-none sm:flex-1 sm:basis-0 sm:empty:block">
                  {record.work.mainActivity ? words.activity(record.work.mainActivity.key) : null}
                </span>
                <span className="tabular-nums text-text-primary">{time(record)}</span>
                {review(record)}
              </li>
            ))}
          </ul>
        </details>
      ))}
    </div>
  );
}
