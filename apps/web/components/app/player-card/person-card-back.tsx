import { hoursRangeText } from "@/lib/journal/hours-range";
import type { ReactNode } from "react";
import { ArrowDownRight, BadgeCheck, CalendarRange, Hammer, History } from "lucide-react";

import { Link } from "@/lib/i18n/navigation";
import type { PersonCardAccess, PersonCardRecord } from "@/lib/player-card/person-card-record";

/**
 * THE RECORD FACE of the person card. Presentational: the caller resolves
 * every word and every figure's format; this lays them out. Each block opens
 * the factual records it summarises (an anchor on the same page), so a figure
 * is never the end of the road. The latest confirmed work opens its project
 * where the caller hands a link (`links.latestProject`): the page gives one
 * only for a project this viewer may open.
 *
 * Facts only: recorded and confirmed hours side by side in words, the record
 * by calendar year and by kind of work, skills with the evidence that backs
 * them. No rank, no position among other people, no percentage.
 *
 * Entries that state no duration are said as entries, and work recorded in
 * days as days, beside the hours: recorded work never reads as "0 h" alone.
 */
export type PersonCardBackLabels = {
  readonly title: string;
  readonly recorded: (hours: string) => string;
  readonly confirmed: (hours: string) => string;
  readonly noConfirmed: string;
  /** Every entry the viewer may read states no duration. */
  readonly noDuration: (entries: number) => string;
  /** Some entries state no duration. */
  readonly untimed: (entries: number) => string;
  /** Work recorded in days, kept apart from the hours. */
  readonly dayUnits: (days: string) => string;
  /** Work recorded in days when no hours stand before it. */
  readonly daysOnly: (days: number) => string;
  readonly byYear: string;
  readonly byKind: string;
  readonly undated: string;
  readonly unnamedKind: string;
  readonly topSkills: string;
  readonly latestConfirmed: string;
  readonly lastWorked: (date: string) => string;
  readonly openRecords: string;
  readonly unknown: string;
  readonly withheld: string;
  readonly empty: string;
  readonly skillVerified: string;
  readonly skillWorkBacked: string;
  readonly hours: (n: number) => string;
  readonly day: (iso: string) => string;
  readonly kindName: (key: string) => string;
};

export type PersonCardBackLinks = {
  /** The work-in-numbers section (hours, years, kinds of work). */
  readonly record: string | null;
  readonly skills: string | null;
  readonly work: string | null;
  /** The project page of the latest confirmed work; null = no link. */
  readonly latestProject?: string | null;
};

function Block({
  icon,
  title,
  href,
  open,
  children,
  testid,
}: {
  readonly icon: ReactNode;
  readonly title: string;
  readonly href: string | null;
  readonly open: string;
  readonly children: ReactNode;
  readonly testid: string;
}) {
  return (
    <section className="flex flex-col gap-2" data-testid={testid}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="inline-flex items-center gap-2 font-mono text-meta uppercase tracking-label text-text-muted">
          {icon}
          {title}
        </h2>
        {href ? (
          <a
            href={href}
            className="inline-flex min-h-11 items-center gap-1 rounded-sm px-1 text-meta font-medium text-brand-cyan hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-blue"
          >
            {open}
            <ArrowDownRight className="h-3.5 w-3.5" aria-hidden />
          </a>
        ) : null}
      </div>
      {children}
    </section>
  );
}

export function PersonCardBack({
  heading,
  access,
  record,
  labels,
  links,
}: {
  /** The face's heading element: the page's level-one heading while this
   *  face is up (the front's is hidden with its face). Blocks sit under it. */
  readonly heading: ReactNode;
  readonly access: PersonCardAccess;
  readonly record: PersonCardRecord;
  readonly labels: PersonCardBackLabels;
  readonly links: PersonCardBackLinks;
}) {
  const showRecord = access === "record";
  const journal = record.journal;
  const untimed = journal?.entriesWithoutDuration ?? 0;
  const dayUnits = journal?.dayUnits ?? 0;
  // Entries exist and none states hours: they are said instead of "0 h".
  const noHours = (record.totals?.recordedHours ?? 0) === 0 && (dayUnits > 0 || untimed > 0);
  const onlyUntimed = noHours && dayUnits === 0;
  const yearLabel = (y: PersonCardRecord["years"][number]) =>
    y.fromYear === null || y.toYear === null
      ? labels.undated
      : y.fromYear === y.toYear
        ? String(y.fromYear)
        : `${y.fromYear}–${y.toYear}`;

  return (
    <div
      className="relative isolate flex flex-col gap-5 overflow-hidden rounded-2xl border border-ink-600 bg-surface-1/60 p-4 sm:p-6"
      data-testid="person-card-back"
      data-access={access}
    >
      {heading}

      {showRecord && record.totals ? (
        <Block
          icon={<History className="h-3.5 w-3.5" aria-hidden />}
          title={labels.title}
          href={links.record}
          open={labels.openRecords}
          testid="person-card-totals"
        >
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div className="flex flex-col gap-1 rounded-xl border border-ink-600 bg-surface-2/60 p-3">
              {noHours ? null : (
                <p className="text-sm text-text-primary" data-testid="person-card-recorded">
                  {labels.recorded(hoursRangeText(record.totals.recordedMinHours, record.totals.recordedHours, labels.hours))}
                </p>
              )}
              {dayUnits > 0 ? (
                <p className="text-sm text-text-primary" data-testid="person-card-day-units">
                  {noHours ? labels.daysOnly(dayUnits) : labels.dayUnits(labels.hours(dayUnits))}
                </p>
              ) : null}
              {journal && untimed > 0 ? (
                <p
                  className={onlyUntimed ? "text-sm text-text-primary" : "text-sm text-text-secondary"}
                  data-testid="person-card-untimed"
                >
                  {untimed === journal.entries ? labels.noDuration(journal.entries) : labels.untimed(untimed)}
                </p>
              ) : null}
            </div>
            <div className="rounded-xl border border-ink-600 bg-surface-2/60 p-3">
              <p className="text-sm text-text-primary" data-testid="person-card-confirmed">
                {record.totals.confirmedHours > 0
                  ? labels.confirmed(labels.hours(record.totals.confirmedHours))
                  : labels.noConfirmed}
              </p>
            </div>
          </div>
        </Block>
      ) : (
        <p className="text-sm text-text-secondary" data-testid="person-card-record-state">
          {access === "withheld" ? labels.withheld : access === "empty" ? labels.empty : labels.unknown}
        </p>
      )}

      {showRecord && record.years.length > 0 ? (
        <Block
          icon={<CalendarRange className="h-3.5 w-3.5" aria-hidden />}
          title={labels.byYear}
          href={links.record}
          open={labels.openRecords}
          testid="person-card-years"
        >
          <ol className="flex flex-col divide-y divide-ink-600 rounded-xl border border-ink-600">
            {record.years.map((y) => (
              <li
                key={y.key}
                className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-3 py-2"
                data-testid="person-card-year"
              >
                <span className="font-mono text-sm text-text-primary">{yearLabel(y)}</span>
                <span className="text-sm text-text-secondary">
                  {labels.recorded(labels.hours(y.hours))}
                  {y.confirmedHours > 0 ? ` · ${labels.confirmed(labels.hours(y.confirmedHours))}` : ""}
                </span>
              </li>
            ))}
          </ol>
        </Block>
      ) : null}

      {showRecord && record.professions && (record.professions.length > 0 || record.unnamedHours > 0) ? (
        <Block
          icon={<Hammer className="h-3.5 w-3.5" aria-hidden />}
          title={labels.byKind}
          href={links.record}
          open={labels.openRecords}
          testid="person-card-kinds"
        >
          <ul className="flex flex-col gap-1.5">
            {record.professions.map((p) => (
              <li key={p.key} className="flex flex-wrap items-baseline justify-between gap-x-3" data-testid="person-card-kind">
                <span className="text-sm text-text-primary">{labels.kindName(p.key)}</span>
                <span className="text-meta text-text-muted">
                  {labels.recorded(labels.hours(p.hours))}
                  {p.lastWorkedDay ? ` · ${labels.lastWorked(labels.day(p.lastWorkedDay))}` : ""}
                </span>
              </li>
            ))}
            {record.unnamedHours > 0 ? (
              <li className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="text-sm text-text-secondary">{labels.unnamedKind}</span>
                <span className="text-meta text-text-muted">{labels.recorded(labels.hours(record.unnamedHours))}</span>
              </li>
            ) : null}
          </ul>
        </Block>
      ) : null}

      {showRecord && record.latestConfirmed ? (
        <Block
          icon={<BadgeCheck className="h-3.5 w-3.5" aria-hidden />}
          title={labels.latestConfirmed}
          href={links.work}
          open={labels.openRecords}
          testid="person-card-latest-confirmed"
        >
          <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            {links.latestProject ? (
              <Link
                href={links.latestProject as "/dashboard"}
                prefetch={false}
                className="inline-flex min-h-11 items-center text-sm font-medium text-text-primary underline underline-offset-4 hover:text-brand-cyan focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-blue"
                data-testid="person-card-latest-project"
              >
                {record.latestConfirmed.label ?? record.latestConfirmed.organizationName ?? "—"}
              </Link>
            ) : (
              <span className="text-sm font-medium text-text-primary">
                {record.latestConfirmed.label ?? record.latestConfirmed.organizationName ?? "—"}
              </span>
            )}
            {record.latestConfirmed.label && record.latestConfirmed.organizationName ? (
              <span className="text-sm text-text-secondary">{record.latestConfirmed.organizationName}</span>
            ) : null}
            {record.latestConfirmed.to ?? record.latestConfirmed.from ? (
              <span className="font-mono text-meta text-text-muted">
                {labels.day((record.latestConfirmed.to ?? record.latestConfirmed.from) as string)}
              </span>
            ) : null}
            <span className="text-meta text-text-muted">
              {labels.confirmed(labels.hours(record.latestConfirmed.confirmedHours))}
            </span>
          </p>
        </Block>
      ) : null}

      {record.topSkills.length > 0 ? (
        <Block
          icon={<BadgeCheck className="h-3.5 w-3.5" aria-hidden />}
          title={labels.topSkills}
          href={links.skills}
          open={labels.openRecords}
          testid="person-card-skills"
        >
          <ul className="flex flex-wrap gap-2">
            {record.topSkills.map((s) => (
              <li
                key={s.id}
                className="flex items-center gap-2 rounded-xl border border-ink-600 px-3 py-2"
                data-testid="person-card-skill"
              >
                <span className="text-sm text-text-primary">{s.label}</span>
                <span
                  className={
                    s.state === "verified"
                      ? "rounded-full border border-state-success/40 bg-state-success/10 px-2 py-0.5 font-mono text-meta uppercase tracking-label text-state-success"
                      : "rounded-full border border-brand-cyan/40 bg-brand-cyan/10 px-2 py-0.5 font-mono text-meta uppercase tracking-label text-brand-cyan"
                  }
                >
                  {s.state === "verified" ? labels.skillVerified : labels.skillWorkBacked}
                </span>
                {s.hours !== null && s.hours > 0 && showRecord ? (
                  <span className="text-meta text-text-muted">{labels.recorded(labels.hours(s.hours))}</span>
                ) : null}
              </li>
            ))}
          </ul>
        </Block>
      ) : null}
    </div>
  );
}
