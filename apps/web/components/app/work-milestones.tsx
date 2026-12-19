"use client";

import { useState } from "react";

import { Link } from "@/lib/i18n/navigation";
import {
  WORK_MILESTONE_ROWS_SHOWN,
  type WorkMilestoneRow,
  type WorkMilestonesView,
} from "@/lib/journal/work-milestone-rows";
import { WORK_MILESTONE_PERIODS, type WorkMilestonePeriod } from "@/lib/journal/work-milestones";

/**
 * Work milestones — the dated facts a person's recorded work states
 * (`lib/journal/work-milestones.ts`), inside the achievements block of the
 * profile, the Living CV and an organization's view of a member. Each row
 * says what the fact rests on (the person's own record, an organization's
 * record, another party's confirmation) and opens the record behind it.
 *
 * The period switch shows what was newly reached in that period. Every text
 * arrives ready from the server (`buildWorkMilestonesView`), so the block
 * reads no message catalogue of its own and renders the same on every
 * surface.
 */
export function WorkMilestones({
  view,
  unreadable = null,
  testId = "work-milestones",
}: {
  /** null = the work history could not be read (UNKNOWN, never empty). */
  view: WorkMilestonesView | null;
  /** The sentence that says so; without it an unread history prints nothing. */
  unreadable?: { readonly title: string; readonly text: string } | null;
  testId?: string;
}) {
  const [period, setPeriod] = useState<WorkMilestonePeriod>("all");

  if (!view) {
    if (!unreadable) return null;
    return (
      <div className="flex flex-col gap-2" data-testid={testId} data-reading="unknown">
        <h3 className="text-sm font-semibold text-text-primary">{unreadable.title}</h3>
        <p className="text-sm text-text-secondary" role="status" data-testid={`${testId}-unreadable`}>
          {unreadable.text}
        </p>
      </div>
    );
  }

  const { rows, byPeriod, labels } = view;
  if (rows.length === 0 && labels.unknown.length === 0) return null;

  const byKey = new Map(rows.map((r) => [r.key, r] as const));
  const listed = byPeriod[period].flatMap((key) => {
    const row = byKey.get(key);
    return row ? [row] : [];
  });
  const first = listed.slice(0, WORK_MILESTONE_ROWS_SHOWN);
  const rest = listed.slice(WORK_MILESTONE_ROWS_SHOWN);
  const hasDated = rows.some((r) => r.date !== null);

  return (
    <div className="flex flex-col gap-2" data-testid={testId} data-reading="known" data-period={period}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-text-primary">{labels.title}</h3>
        {hasDated ? (
          <div role="group" aria-label={labels.periodLabel} className="flex flex-wrap gap-1 print:hidden">
            {WORK_MILESTONE_PERIODS.map((p) => (
              <button
                key={p}
                type="button"
                aria-pressed={period === p}
                onClick={() => setPeriod(p)}
                className={`inline-flex min-h-11 items-center rounded-md border px-3 text-xs transition-colors motion-reduce:transition-none ${
                  period === p
                    ? "border-brand-blue text-text-primary"
                    : "border-ink-600 text-text-secondary hover:border-brand-blue hover:text-text-primary"
                }`}
                data-testid={`${testId}-period-${p}`}
              >
                {labels.periods[p]}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {listed.length > 0 ? (
        <>
          <ul className="flex flex-col gap-2" data-testid={`${testId}-list`}>
            {first.map((row) => (
              <MilestoneRow key={row.key} row={row} open={labels.open} testId={testId} />
            ))}
          </ul>
          {rest.length > 0 ? (
            <details className="flex flex-col gap-2 print:hidden" data-testid={`${testId}-rest`}>
              <summary className="inline-flex min-h-11 cursor-pointer items-center text-xs text-text-secondary hover:text-text-primary">
                {labels.more[rest.length] ?? `+${rest.length}`}
              </summary>
              <ul className="mt-2 flex flex-col gap-2">
                {rest.map((row) => (
                  <MilestoneRow key={row.key} row={row} open={labels.open} testId={testId} />
                ))}
              </ul>
            </details>
          ) : null}
        </>
      ) : rows.length > 0 ? (
        <p className="text-sm text-text-secondary" role="status" data-testid={`${testId}-none`}>
          {labels.nonePeriod}
        </p>
      ) : null}

      {period !== "all" && labels.undatedCount ? (
        <p className="text-xs text-text-muted" data-testid={`${testId}-undated-count`}>
          {labels.undatedCount}
        </p>
      ) : null}

      {labels.unknown.map((note) => (
        <p key={note} className="text-xs text-text-muted" role="status" data-testid={`${testId}-unknown`}>
          {note}
        </p>
      ))}
    </div>
  );
}

function MilestoneRow({ row, open, testId }: { row: WorkMilestoneRow; open: string; testId: string }) {
  return (
    <li
      className="flex items-start justify-between gap-3 rounded-md border border-ink-600 px-3 py-2"
      data-testid={`${testId}-row`}
      data-kind={row.kind}
      data-state={row.state}
      data-dated={row.date !== null ? "true" : "false"}
    >
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="text-sm font-medium text-text-primary [overflow-wrap:anywhere]">{row.title}</span>
        <span className="text-xs text-text-secondary [overflow-wrap:anywhere]">
          {row.dateTime !== null ? <time dateTime={row.dateTime}>{row.dateLabel}</time> : row.dateLabel}
          {row.detail ? ` · ${row.detail}` : ""}
        </span>
        <span
          className="font-mono text-meta uppercase tracking-label text-text-muted"
          data-testid={`${testId}-state`}
        >
          {row.stateLabel}
        </span>
      </div>
      {row.href ? (
        <Link
          href={row.href}
          aria-label={`${open}: ${row.title}`}
          className="inline-flex min-h-11 shrink-0 items-center rounded-md border border-ink-600 px-2 py-1 text-xs text-text-secondary transition-colors hover:border-brand-blue hover:text-text-primary motion-reduce:transition-none print:hidden"
          data-testid={`${testId}-evidence`}
        >
          {open}
        </Link>
      ) : null}
    </li>
  );
}
