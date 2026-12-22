import type { ReactNode } from "react";

import { OwnFactLink } from "@/components/app/cv/own-fact-link";
import { Link } from "@/lib/i18n/navigation";

export interface CvSkillOverviewRow {
  readonly key: string;
  readonly name: string;
  readonly tier: string;
  readonly level: "confirmed" | "recorded" | "declared";
  /** A specific activity from the canonical work source, never inferred from the skill label. */
  readonly activity: string | null;
  /** Project, engagement or work context for the activity, when the source provides it. */
  readonly context: string | null;
  /** Exact time attributed to this skill alone; null when the source does not allocate it. */
  readonly attributedHours: string | null;
  /** Overall participation time whose individual skill share is unknown; never a skill total. */
  readonly involvementHours: string | null;
  /** Separate confirmation/provenance statement; never imply confirmation from activity alone. */
  readonly confirmation: string | null;
  readonly detail: string | null;
  /** Share of attributed journal time, never a proficiency score. */
  readonly share: number | null;
  readonly shareLabel: string | null;
  readonly connections: readonly {
    readonly key: string;
    readonly label: string;
    readonly detail?: string;
    readonly meta?: string;
    /** The record, or the job, this line is read from. */
    readonly href?: string;
  }[];
}

const CARD = "flex min-w-0 flex-col gap-4 rounded-2xl border border-border-subtle bg-surface-1/70 p-4 sm:p-5";
const CARD_TITLE = "min-w-0 font-display text-lg font-semibold text-text-primary";

const WHOLE_CARD = "transition-colors has-[a]:hover:border-brand-blue has-[a]:hover:bg-surface-2";

/** The title is the one link; its hit area is the whole card around it. */
function CardTitleLink({ href, children }: { readonly href?: string; readonly children: ReactNode }) {
  return href ? (
    <Link
      href={href as "/dashboard"}
      prefetch={false}
      className="after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-brand-blue"
    >
      {children}
    </Link>
  ) : (
    children
  );
}

function CardHeader({ id, title, action }: { readonly id: string; readonly title: string; readonly action: ReactNode }) {
  return (
    <header className="flex min-w-0 flex-wrap items-center justify-between gap-x-3">
      <h2 id={id} className={CARD_TITLE}>{title}</h2>
      {action}
    </header>
  );
}

const LEVEL_DOT: Record<CvSkillOverviewRow["level"], string> = {
  confirmed: "bg-state-success",
  recorded: "bg-brand-blue",
  declared: "border border-dashed border-text-muted",
};

/**
 * Skills and experience (owner's final standard 2026-11-26): one row per
 * skill with the time the journal gives to that skill alone, as a bar of the
 * journal's attributed time, and under it the time worked together with other work,
 * never added to it. A skill with no time of its own has no bar. A row
 * opens the work behind it. Never a proficiency level and never a score.
 */
export function CvSkillOverview({
  title,
  basis,
  attributedLabel,
  activityLabel,
  locale,
  rows,
  action,
}: {
  readonly title: string;
  readonly basis: string | null;
  readonly attributedLabel?: string | null;
  readonly activityLabel?: string | null;
  readonly locale?: string;
  readonly rows: readonly CvSkillOverviewRow[];
  readonly action: ReactNode;
}) {
  if (rows.length === 0) return null;
  return (
    <section className={CARD} aria-labelledby="cv-overview-skills-title" data-testid="cv-overview-skills">
      <CardHeader id="cv-overview-skills-title" title={title} action={action} />
      <ul className="flex min-w-0 flex-col">
        {rows.slice(0, 6).map((row) => (
          <li
            key={row.key}
            className="border-b border-border-subtle last:border-b-0"
            data-testid="cv-overview-skill"
            data-node-id={`skill:${encodeURIComponent(row.key)}`}
            data-level={row.level}
          >
            <details className="group min-w-0">
              <summary className="grid min-h-11 cursor-pointer list-none grid-cols-[minmax(0,1fr)_auto_1rem] items-center gap-x-3 gap-y-1.5 py-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue [&::-webkit-details-marker]:hidden">
                <span className="flex min-w-0 items-center gap-2 text-sm font-medium text-text-primary">
                  <span className={`size-2 shrink-0 rounded-full ${LEVEL_DOT[row.level]}`} aria-hidden="true" />
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    {row.name}
                    <span className="block text-meta font-normal text-text-muted">{row.tier}</span>
                  </span>
                </span>
                <span className="shrink-0 text-right text-sm tabular-nums text-text-primary">
                  {row.attributedHours && attributedLabel ? <span className="sr-only">{attributedLabel}: </span> : null}
                  {row.attributedHours ? <span className="font-semibold">{row.attributedHours}</span> : null}
                  {row.shareLabel ? <span className="ml-1.5 text-text-muted">{row.shareLabel}</span> : null}
                </span>
                <span className="text-text-muted transition-transform group-open:rotate-90 motion-reduce:transition-none" aria-hidden="true">›</span>
                {row.share !== null ? (
                  <span className="col-span-3 block h-1.5 overflow-hidden rounded-full bg-surface-2" aria-hidden="true">
                    <span className="block h-full rounded-full bg-brand-blue" style={{ width: `${row.share * 100}%` }} data-testid="cv-overview-skill-share" />
                  </span>
                ) : null}
                {row.involvementHours ? <span className="col-span-3 block pl-4 text-meta tabular-nums text-text-secondary">{row.involvementHours}</span> : null}
              </summary>
              <div className="flex min-w-0 flex-col gap-2 pb-4 pl-4">
                {row.confirmation ? <p className="text-meta font-medium text-state-success">{row.confirmation}</p> : null}
                {row.connections.length > 0 ? (
                  <ul className="flex min-w-0 flex-col gap-2">
                    {row.connections.map((work) => (
                      <li
                        key={work.key}
                        className="min-w-0 border-l-2 border-border-subtle pl-3 text-sm leading-relaxed text-text-primary [overflow-wrap:anywhere]"
                        data-testid="cv-overview-skill-work"
                        data-node-id={`connection:${encodeURIComponent(work.key)}`}
                      >
                        {work.href ? (
                          <OwnFactLink href={work.href}>{work.detail && work.key.startsWith("entry:") ? work.detail : work.label}</OwnFactLink>
                        ) : work.detail && work.key.startsWith("entry:") ? work.detail : work.label}
                        {work.meta ? <span className="block text-meta text-text-muted">{work.meta}</span> : null}
                      </li>
                    ))}
                  </ul>
                ) : row.activity ? (
                  <figure className="min-w-0">
                    {activityLabel ? <figcaption className="text-meta text-text-muted" lang={locale}>{activityLabel}</figcaption> : null}
                    <blockquote className="text-sm leading-relaxed text-text-primary [overflow-wrap:anywhere]">{row.activity}</blockquote>
                  </figure>
                ) : null}
                {row.context ? <p className="text-meta text-text-secondary [overflow-wrap:anywhere]">{row.context}</p> : null}
                {row.detail ? <p className="text-meta text-text-muted [overflow-wrap:anywhere]">{row.detail}</p> : null}
              </div>
            </details>
          </li>
        ))}
      </ul>
      {basis ? <p className="text-meta leading-relaxed text-text-muted">{basis}</p> : null}
    </section>
  );
}

export interface CvProjectCard {
  readonly key: string;
  readonly title: string;
  /** Organization and dates, from the project's own records. */
  readonly detail: string;
  readonly confirmation: string | null;
  readonly hours: string | null;
  /** The project itself, or its row in the projects block. */
  readonly href?: string;
}

/** The projects of the one experience reading, as cards; all of them stay in their own block. */
export function CvProjectCards({
  title,
  projects,
  action,
}: {
  readonly title: string;
  readonly projects: readonly CvProjectCard[];
  readonly action: ReactNode;
}) {
  if (projects.length === 0) return null;
  return (
    <section className={CARD} aria-labelledby="cv-overview-projects-title" data-testid="cv-overview-projects">
      <CardHeader id="cv-overview-projects-title" title={title} action={action} />
      <ul className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {projects.slice(0, 6).map((p) => (
          <li key={p.key} className={`relative flex min-w-0 flex-col gap-1.5 rounded-xl border border-border-subtle bg-surface-2/50 p-3.5 ${WHOLE_CARD}`} data-testid="cv-overview-project">
            <h3 className="text-sm font-semibold text-text-primary [overflow-wrap:anywhere]"><CardTitleLink href={p.href}>{p.title}</CardTitleLink></h3>
            {p.detail ? <p className="text-meta text-text-secondary [overflow-wrap:anywhere]">{p.detail}</p> : null}
            {p.hours ? <p className="text-sm font-semibold tabular-nums text-text-primary">{p.hours}</p> : null}
            {p.confirmation ? <p className="mt-auto text-meta text-state-success [overflow-wrap:anywhere]">{p.confirmation}</p> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

export interface CvTimelineStop {
  readonly key: string;
  readonly title: string;
  readonly subtitle: string | null;
  /** Dates and recorded hours, as the career journey states them. */
  readonly meta: string | null;
  readonly level: CvSkillOverviewRow["level"];
  /** The evidence state in words: the dot's colour never says it alone. */
  readonly levelLabel: string;
  /** Its row in the experience block. */
  readonly href?: string;
}

/** The newest stops of the career journey, latest first; the whole route is one tap away. */
export function CvTimeline({
  title,
  stops,
  action,
}: {
  readonly title: string;
  readonly stops: readonly CvTimelineStop[];
  readonly action: ReactNode;
}) {
  if (stops.length === 0) return null;
  return (
    <section className={CARD} aria-labelledby="cv-overview-timeline-title" data-testid="cv-overview-timeline">
      <CardHeader id="cv-overview-timeline-title" title={title} action={action} />
      <ol className="flex min-w-0 flex-col">
        {stops.map((stop) => (
          <li key={stop.key} className="relative flex min-w-0 gap-3 pb-4 before:absolute before:bottom-0 before:left-[0.3125rem] before:top-4 before:w-px before:bg-ink-500 last:pb-0 last:before:hidden" data-testid="cv-overview-stop">
            <span className={`mt-1.5 size-2.5 shrink-0 rounded-full ${LEVEL_DOT[stop.level]}`} aria-hidden="true" />
            <div className={`relative min-h-11 min-w-0 flex-1 rounded-control ${WHOLE_CARD}`}>
              <h3 className="text-sm font-semibold text-text-primary [overflow-wrap:anywhere]"><CardTitleLink href={stop.href}>{stop.title}</CardTitleLink></h3>
              {stop.subtitle ? <p className="text-meta text-text-secondary [overflow-wrap:anywhere]">{stop.subtitle}</p> : null}
              <p className="text-meta tabular-nums text-text-muted">{[stop.meta, stop.levelLabel].filter(Boolean).join(" · ")}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

export interface CvEvidenceSlice {
  readonly key: "actual" | "reported" | "estimated" | "confirmed";
  readonly label: string;
  readonly hours: number;
  readonly value: string;
}

const SLICE_STROKE: Record<CvEvidenceSlice["key"], string> = {
  actual: "stroke-text-secondary",
  reported: "stroke-brand-blue",
  estimated: "stroke-ink-500",
  confirmed: "stroke-brand-cyan",
};
const SLICE_DOT: Record<CvEvidenceSlice["key"], string> = {
  actual: "bg-text-secondary",
  reported: "bg-brand-blue",
  estimated: "bg-ink-500",
  confirmed: "bg-brand-cyan",
};
const SLICE_FILL: Record<CvEvidenceSlice["key"], string> = {
  actual: "bg-text-secondary",
  reported: "bg-brand-blue",
  estimated: "bg-ink-500",
  confirmed: "bg-brand-cyan",
};

/** Mutually exclusive states from the canonical, capacity-adjusted hours ledger. */
export function CvEvidenceMix({
  title,
  total,
  totalValue,
  totalLabel,
  locale,
  slices,
  scope,
  action,
}: {
  readonly title: string;
  readonly total: number;
  /** Already localized/formatted total, including its unit. */
  readonly totalValue: string;
  /** Existing localized label describing what the total represents. */
  readonly totalLabel: string;
  readonly locale: string;
  readonly slices: readonly CvEvidenceSlice[];
  readonly scope: readonly string[];
  readonly action: ReactNode;
}) {
  if (!Number.isFinite(total) || total <= 0) return null;
  if (slices.some((slice) => !Number.isFinite(slice.hours) || slice.hours < 0)) return null;
  const shown = slices.filter((slice) => slice.hours > 0);
  const sum = shown.reduce((value, slice) => value + slice.hours, 0);
  // A composition must describe the actual total, never a second total.
  // Four individually rounded states and a rounded total can differ by up
  // to 0.025 h. Larger differences are not a valid composition.
  if (shown.length === 0 || Math.abs(sum - total) > 0.025) return null;
  const percent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 });
  let offset = 0;
  return (
    <details open className="min-w-0 rounded-2xl border border-border-subtle bg-surface-1/70 p-4 sm:p-5" data-testid="cv-overview-evidence">
      <summary className="cursor-pointer list-none font-display text-lg font-semibold text-text-primary marker:text-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue">{title}</summary>
      <div className="mt-3 flex min-w-0 flex-col gap-3">
        <header className="flex flex-wrap items-center justify-end gap-2">{action}</header>
        <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-border-subtle pb-2 text-meta" data-testid="cv-evidence-total">
          <span className="text-text-muted">{totalLabel}</span>
          <span className="font-semibold tabular-nums text-text-secondary">{totalValue}</span>
        </div>
        <div className="grid min-w-0 grid-cols-[4.5rem_minmax(0,1fr)] items-center gap-x-3 gap-y-2 sm:grid-cols-[5rem_minmax(0,1fr)]">
          <div className="relative mx-auto size-[4.5rem] sm:size-[5rem]" data-testid="cv-evidence-chart">
            <svg viewBox="0 0 80 80" className="size-full -rotate-90" aria-hidden="true">
              {shown.map((slice) => {
                const share = slice.hours / sum * 100;
                const start = offset;
                offset += share;
                return <circle key={slice.key} cx="40" cy="40" r="31" pathLength="100" fill="none" strokeWidth="9" className={SLICE_STROKE[slice.key]} strokeDasharray={`${share} ${100 - share}`} strokeDashoffset={-start} />;
              })}
            </svg>
          </div>

          <dl className="flex min-w-0 flex-col gap-1.5" data-testid="cv-evidence-legend">
            {shown.map((slice) => {
              const share = slice.hours / sum;
              return (
                <div key={slice.key} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1" data-evidence-state={slice.key}>
                    <dt className="flex min-w-0 items-center gap-1.5 text-meta leading-snug text-text-secondary [overflow-wrap:anywhere]">
                      <span className={`inline-block size-2 shrink-0 rounded-full ${SLICE_DOT[slice.key]}`} aria-hidden="true" />
                      {slice.label}
                    </dt>
                    <dd className="shrink-0 tabular-nums text-meta font-semibold text-text-primary">{slice.value}<span className="ml-1 font-normal text-text-muted">{percent.format(share)}</span></dd>
                  <dd className="h-1.5 w-full overflow-hidden rounded-full bg-surface-2" aria-hidden="true" data-testid="cv-evidence-share-track">
                    <div className={`h-full rounded-full ${SLICE_FILL[slice.key]}`} style={{ width: `${share * 100}%` }} data-testid="cv-evidence-share" data-share={share} />
                  </dd>
                </div>
              );
            })}
          </dl>
        </div>
        {scope.length > 0 ? <div className="flex flex-col gap-1.5 border-t border-border-subtle pt-3 text-meta leading-relaxed text-text-muted">{scope.map((line) => <p key={line}>{line}</p>)}</div> : null}
      </div>
    </details>
  );
}
