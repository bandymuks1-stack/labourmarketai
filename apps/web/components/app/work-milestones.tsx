"use client";

import { useState } from "react";

import { Link } from "@/lib/i18n/navigation";
import {
  WORK_MILESTONE_ROWS_SHOWN,
  type WorkCompetenceRow,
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
 * First recorded and confirmed work, finished projects and steps of
 * confirmed work come first; competences follow under one disclosure, one
 * row each. The period switch shows what was newly reached in that period.
 *
 * Every text arrives ready from the server (`buildWorkMilestonesView`), so
 * the block reads no message catalogue of its own and renders the same on
 * every surface.
 *
 * `printAll` (the Living CV, which is the print-to-PDF document): paper
 * carries the whole list, unfolded, whatever period the screen shows; the
 * period switch and the notes about unread parts are screen-only.
 */
export function WorkMilestones({
  view,
  unreadable = null,
  testId = "work-milestones",
  printAll = false,
}: {
  /** null = the work history could not be read (UNKNOWN, never empty). */
  view: WorkMilestonesView | null;
  /** The sentence that says so; without it an unread history prints nothing. */
  unreadable?: { readonly title: string; readonly text: string } | null;
  testId?: string;
  printAll?: boolean;
}) {
  const [period, setPeriod] = useState<WorkMilestonePeriod>("all");

  if (!view) {
    if (!unreadable) return null;
    return (
      <div className="flex flex-col gap-2 print:hidden" data-testid={testId} data-reading="unknown">
        <h3 className="text-sm font-semibold text-text-primary">{unreadable.title}</h3>
        <p className="text-sm text-text-secondary" role="status" data-testid={`${testId}-unreadable`}>
          {unreadable.text}
        </p>
      </div>
    );
  }

  const { rows, competences, byPeriod, competencesByPeriod, labels } = view;
  const hasFacts = rows.length > 0 || competences.length > 0;
  if (!hasFacts && labels.unknown.length === 0) return null;

  const rowByKey = new Map(rows.map((r) => [r.key, r] as const));
  const competenceByKey = new Map(competences.map((c) => [c.key, c] as const));
  const rowsOf = (p: WorkMilestonePeriod) => byPeriod[p].flatMap((key) => rowByKey.get(key) ?? []);
  const competencesOf = (p: WorkMilestonePeriod) => competencesByPeriod[p].flatMap((key) => competenceByKey.get(key) ?? []);

  const listed = rowsOf(period);
  const first = listed.slice(0, WORK_MILESTONE_ROWS_SHOWN);
  const rest = listed.slice(WORK_MILESTONE_ROWS_SHOWN);
  const listedCompetences = competencesOf(period);
  const hasDated = rows.some((r) => r.date !== null) || competences.some((c) => c.date !== null);
  const screenOnly = printAll ? " print:hidden" : "";

  return (
    <div
      // A block that holds only a note about an unread part is not for paper.
      className={`flex flex-col gap-2${hasFacts ? "" : " print:hidden"}`}
      data-testid={testId}
      data-reading="known"
      data-period={period}
    >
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

      {first.length > 0 ? (
        <ul className={`flex flex-col gap-2${screenOnly}`} data-testid={`${testId}-list`}>
          {first.map((row) => (
            <MilestoneRow key={row.key} row={row} open={labels.open} testId={testId} />
          ))}
        </ul>
      ) : null}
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
      {listedCompetences.length > 0 ? (
        <details className="flex flex-col gap-2 print:hidden" data-testid={`${testId}-competences`}>
          <summary className="inline-flex min-h-11 cursor-pointer items-center text-xs text-text-secondary hover:text-text-primary">
            {labels.competences[listedCompetences.length] ?? String(listedCompetences.length)}
          </summary>
          <ul className="mt-2 flex flex-col gap-2">
            {listedCompetences.map((row) => (
              <CompetenceRow key={row.key} row={row} open={labels.open} testId={testId} />
            ))}
          </ul>
        </details>
      ) : null}

      {hasFacts && listed.length === 0 && listedCompetences.length === 0 ? (
        <p className="text-sm text-text-secondary print:hidden" role="status" data-testid={`${testId}-none`}>
          {labels.nonePeriod}
        </p>
      ) : null}

      {period !== "all" && labels.undatedCount ? (
        <p className="text-xs text-text-muted print:hidden" data-testid={`${testId}-undated-count`}>
          {labels.undatedCount}
        </p>
      ) : null}

      {labels.unknown.map((note) => (
        <p key={note} className="text-xs text-text-muted print:hidden" role="status" data-testid={`${testId}-unknown`}>
          {note}
        </p>
      ))}

      {printAll && hasFacts ? (
        // Paper: every fact of all time, nothing folded, no period state.
        <div className="hidden print:flex print:flex-col print:gap-2" data-testid={`${testId}-print`}>
          {rowsOf("all").length > 0 ? (
            <ul className="flex flex-col gap-2">
              {rowsOf("all").map((row) => (
                <MilestoneRow key={row.key} row={row} open={labels.open} testId={`${testId}-print`} />
              ))}
            </ul>
          ) : null}
          {competencesOf("all").length > 0 ? (
            <>
              <p className="text-xs text-text-secondary">
                {labels.competences[competencesOf("all").length] ?? String(competencesOf("all").length)}
              </p>
              <ul className="flex flex-col gap-2">
                {competencesOf("all").map((row) => (
                  <CompetenceRow key={row.key} row={row} open={labels.open} testId={`${testId}-print`} />
                ))}
              </ul>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

const ROW_CLASS = "flex items-start justify-between gap-3 rounded-md border border-ink-600 px-3 py-2";
const STATE_CLASS = "font-mono text-meta uppercase tracking-label text-text-muted";

function EvidenceLink({ href, open, title, testId }: { href: string | null; open: string; title: string; testId: string }) {
  if (!href) return null;
  return (
    <Link
      href={href}
      aria-label={`${open}: ${title}`}
      className="inline-flex min-h-11 shrink-0 items-center rounded-md border border-ink-600 px-2 py-1 text-xs text-text-secondary transition-colors hover:border-brand-blue hover:text-text-primary motion-reduce:transition-none print:hidden"
      data-testid={`${testId}-evidence`}
    >
      {open}
    </Link>
  );
}

function MilestoneRow({ row, open, testId }: { row: WorkMilestoneRow; open: string; testId: string }) {
  return (
    <li
      className={ROW_CLASS}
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
        <span className={STATE_CLASS} data-testid={`${testId}-state`}>
          {row.stateLabel}
        </span>
      </div>
      <EvidenceLink href={row.href} open={open} title={row.title} testId={testId} />
    </li>
  );
}

/** One competence: when it was first recorded in work, and whether another
 *  party confirmed it — each fact in its own state. */
function CompetenceRow({ row, open, testId }: { row: WorkCompetenceRow; open: string; testId: string }) {
  return (
    <li className={ROW_CLASS} data-testid={`${testId}-competence`} data-dated={row.date !== null ? "true" : "false"}>
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="text-sm font-medium text-text-primary [overflow-wrap:anywhere]">{row.title}</span>
        {row.facts.map((fact) => (
          <span key={fact.label} className="text-xs text-text-secondary [overflow-wrap:anywhere]" data-state={fact.state}>
            {fact.label}
            {fact.dateLabel !== null ? " · " : ""}
            {fact.dateTime !== null ? <time dateTime={fact.dateTime}>{fact.dateLabel}</time> : fact.dateLabel}
            {fact.stateLabel !== null ? <span className={`ml-2 ${STATE_CLASS}`}>{fact.stateLabel}</span> : null}
          </span>
        ))}
      </div>
      <EvidenceLink href={row.href} open={open} title={row.title} testId={testId} />
    </li>
  );
}
